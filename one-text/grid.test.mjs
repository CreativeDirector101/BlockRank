import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {webcrypto} from 'node:crypto';
import {buildHostedTool, contactHash} from './hosted.mjs';
import {layout} from './scan.mjs';

const owner='+12025550101';
const code=await buildHostedTool(contactHash(owner));
const start=Date.parse("2026-12-10T16:36:00Z");
const q={action:'scan',business:'Cafe',address:'312 Main Street, New York, NY',keyword:'coffee'};
const shop={type:'maps_search',title:q.business,address:q.address,place_id:'Cafex',latitude:40,longitude:-74,rank_group:2};
function harness() {
  let now=start;
  const storage=new Map(), submitted=new Map();
  class Clock extends Date {static now(){return now}}
  const tool=runInNewContext("("+code+")",{crypto:webcrypto,TextEncoder,Date:Clock,AbortSignal});
  const ctx={phone:owner,channel:{type:'imessage',isDirect:true},
    userState:{get:async key=>structuredClone(storage.get(key)),set:async (key,val)=>storage.set(key,structuredClone(val))},
    secrets:{get:async()=>"fake"},
    fetch:async(url,options)=>{
      const payload=options.body&&JSON.parse(options.body);
      const path=new URL(url).pathname;
      if(path==="/v1/inspect")return Response.json({...payload,price:{type:'PER_CALL',amount:{currency:'USD',value:.002}}});
      if(path==="/v1/run"){
        const id=options.headers["idempotency-key"];
        assert.equal(payload.maxCost,.002);
        assert.ok(!submitted.has(id));
        submitted.set(id,payload);
        return Response.json({runId:id,status:"READY"});
      }
      const runId=path.split("/").pop();
      const operation=submitted.get(runId);
      const body=operation.input.body;
      const items=body.location_name?[shop]:Array.from({length:body.depth},(_,i)=>
        i===1&&runId.endsWith('-Shop')?shop:{type:'maps_search',title:'Other '+i,place_id:'other-'+i,rank_group:i+1});
      return Response.json({...operation,runId,status:'COMPLETED',providerResponse:{httpStatus:200},createdAt:new Date(now).toISOString(),
        cost:{currency:'USD',value:.002},output:[{type:'maps',keyword:body.keyword,items}]});
    }};
  return {storage,submitted,run:(input={})=>tool({...q,...input},ctx),advance:ms=>now+=ms};
}

test('custom layout preserves legacy labels, masked points have stable positions, invalid grids never run', async()=>{
  assert.equal(layout({}).pins.map(p=>p.pos).join(' '),'NW N NE W Shop E SW S SE');
  assert.equal(layout({size:5}).pins.map(p=>p.pos).join(' '),'N2W2 N2W N2 N2E N2E2 NW2 NW N NE NE2 W2 W Shop E E2 SW2 SW S SE SE2 S2W2 S2W S2 S2E S2E2');
  assert.deepEqual(layout({size:5,cut_corners:true}).exclude,['N2W2','N2E2','S2W2','S2E2']);
  const h=harness();
  for(const values of [{size:0},{size:2},{size:6},{size:'3'},{spacing_miles:NaN},{spacing_miles:.0999},
      {spacing_miles:5.1},{spacing_miles:null},{exclude:'N'},{exclude:['North']},{exclude:['Shop']},{cut_corners:true}]){
    assert.equal((await h.run(values)).state,"invalid_grid");
  }
  assert.equal(h.submitted.size,0);
});

test('shop-only, radius and exclusion changes have distinct saved results and quotes',async()=>{
  const h=harness();
  const result=await h.run({size:1,limit_cents:.4});
  assert.equal(result.cost_usd,.004);
  assert.equal(result.points[0].pos,"Shop");
  assert.equal(result.points[0].rank,2);
  const query={spacing_miles:1,exclude:['E','W'],limit_cents:1.6};
  const quote=await h.run({...query,action:'check'});
  assert.equal(quote.quoted_max_cents,1.6);
  const other=await h.run(query);
  assert.equal(other.cost_usd,.016);
  assert.equal(other.checked_count,7);
  assert.equal(other.points.find(p=>p.pos==='N').coords[0],40.014473);
  assert.equal(other.points.find(p=>p.pos==='Shop').col,1);
  assert.equal((await h.run({...query,exclude:['W','E']})).saved,true);
  assert.equal((await h.run({size:1})).saved,true);
  assert.equal((await h.run({action:'last'})).size,1);
  assert.equal(h.submitted.size,10);
});

test('21-point scan fits a fresh 4.4-cent quote, uses five rows and excludes exactly four corner calls',async()=>{
  const h=harness(),query={size:5,cut_corners:true};
  assert.equal((await h.run({...query,limit_cents:4.39})).state,'budget');
  assert.equal(h.submitted.size,0);
  const r=await h.run({...query,limit_cents:4.4});
  assert.equal(r.cost_usd,.044);
  assert.equal(r.checked_count,21);
  assert.equal(r.points.length,21);
  assert.equal(r.points[0].pos,"N2W");
  assert.equal(r.points[0].value,">5");
  assert.equal(r.points[10].pos,"Shop");
  assert.equal(r.points[10].value,"#2");
  assert.equal(h.submitted.size,22);
  for(const v of h.submitted.values())assert.equal(v.input.body.depth,5);
});

test('25-point scan uses only a matching previously verified Google listing and no extra lookup',async()=>{
  const h=harness();
  assert.equal((await h.run({size:5,anchor:shop})).state,'budget');
  assert.equal(h.submitted.size,0);
  const first=await h.run({size:1});
  assert.equal((await h.run({size:5,business:'Bistro'})).state,'budget');
  assert.equal((await h.run({size:5,address:'313 Main Street, New York, NY'})).state,'budget');
  assert.equal((await h.run({size:5,limit_cents:4.999})).state,'budget');
  assert.equal(h.submitted.size,2);
  const r=await h.run({size:5,address:q.address.replace("Street","St")});
  assert.equal(r.points.length,25);
  assert.equal(r.queries_completed,25);
  assert.equal(r.state,"complete");
  assert.equal(r.cost_usd,.05);
  assert.equal(r.anchor_at,first.sampled_at);
  assert.equal(h.submitted.size,27);
  assert.equal([...h.submitted.keys()].filter(k=>k.endsWith('-Lookup')).length,1);
  assert.equal(new Set(r.points.map(p=>p.coords.join())).size,25);
  assert.equal((await h.run({size:5,address:q.address.replace("Street","St")})).saved,true);
  h.advance(86400000);
  assert.equal((await h.run({size:5})).state,"budget");
  assert.equal(h.submitted.size,27);
});

test('no cached listing from a different platform can authorize a 25-point Google request',async()=>{
  const h=harness();
  await h.run({size:1});
  const r=h.storage.get("blockrank_last");
  r.platform="apple";
  assert.equal((await h.run({size:5})).state,'budget');
  delete r.platform;
  r.listing.place_id='apple:example';
  assert.equal((await h.run({size:5})).state,'budget');
  assert.equal(h.submitted.size,2);
});
