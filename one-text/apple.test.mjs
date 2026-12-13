import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appleScan } from './apple.mjs';

const request={action:'apple',business:'Example Cafe',address:'123 Kings Highway, Brooklyn, NY 11223',keyword:'coffee'};
const shop={name:request.business,address:'123 Kings Hwy, Brooklyn, NY 11223, United States',
  place_id:'9876543210123456789',apple_place_id:'I7922FFC0405EEC54',lat:40.605,lng:-73.95,rank:1,
  category:'Cafe',rating:4.6,rating_scale:5,review_count:93};
const rival=i=>({name:'Neighbor '+i,place_id:String(i),apple_place_id:'I'+i,rank:i,rating_scale:10,rating:8});
function mock({price=.001,edit=()=>{}}={}){
  const state=new Map(), queue=new Map(), costs=new Map(), posts=[];
  let count=0;
  const ctx={phone:'owner-test-only',
    secrets:{get:async k=>k==='BLOCKRANK_MONID_API_KEY'?'fixture-key':null},
    userState:{get:async k=>state.get(k),set:async(k,v)=>state.set(k,v)},
    fetch:async (url,options)=>{
      assert.equal(options.headers.authorization,'Bearer fixture-key');
      assert.equal(options.redirect,'error');
      assert.ok(url.startsWith('https://api.monid.ai/v1/'));
      const msg=x=>({ok:true,json:async()=>x});
      const body=options.body && JSON.parse(options.body);
      if(url.endsWith('/inspect'))return msg({...body,price:{type:'PER_CALL',amount:{currency:'USD',value:price}}});
      if(url.endsWith('/run')){
        assert.equal(body.provider,'everyinfra');
        assert.equal(body.endpoint,'/apple_maps/search');
        assert.equal(body.maxCost,.001);
        const key=options.headers['idempotency-key'];
        if(costs.has(key))return msg({runId:costs.get(key)});
        const runId='r'+(++count);
        costs.set(key,runId); posts.push(body);
        const point=key.split('-').at(-1);
        let rows=Array.from({length:5},(_,n)=>rival(n+1));
        if(point==='Lookup')rows=[shop];
        if(point==='Shop')rows=[rival(1),{...shop,rank:2}];
        if(point==='NE')rows=rows.slice(0,3);
        const completion={...body,runId,createdAt:new Date().toISOString(),status:'COMPLETED',
          cost:{currency:'USD',value:.001},providerResponse:{httpStatus:200},
          output:{platform:'apple_maps',action:'search',results:structuredClone(rows)}};
        edit(point,completion);
        queue.set(runId,completion);
        return msg({runId});
      }
      return msg(queue.get(url.split('/').at(-1)));
    }
  };
  return {ctx,posts,state,costs};
}
test('Apple lookup and nine ordered searches, no rounding of large Apple place identifiers',async()=>{
  const {ctx,state,posts}=mock();
  const r=await appleScan(request,ctx);
  assert.equal(r.state,'partial');
  assert.equal(r.queries_completed,9);
  assert.equal(r.checked_count,8);
  assert.equal(r.platform,'apple');
  assert.equal(r.listing.place_id,'apple:'+shop.apple_place_id);
  assert.equal(r.points[4].rank,2);
  assert.equal(r.points[4].rows[1][6],93);
  assert.equal(r.points[4].rows[0][5],null);
  assert.equal(r.points[2].value,'?');
  assert.equal(r.points[3].value,'>5');
  assert.equal(r.cost_usd,.010);
  assert.equal(posts.length,10);
  assert.equal(new Set(posts.slice(1).map(p=>JSON.stringify(p.input.body))).size,9);
  assert.equal(state.get('blockrank_last').listing.business,request.business);
  assert.equal((await appleScan({...request,keyword:'COFFEE'},ctx)).saved,true);
  assert.equal(posts.length,10);
});
test('Apple supports storefront, full 25-point scan and clipped grids',async()=>{
  const {ctx,posts}=mock({edit:(p,r)=>{r.output=r.output.results;}});
  const one=await appleScan({...request,size:1,limit_cents:.2},ctx);
  assert.equal(one.points.length,1);
  assert.equal(one.points[0].pos,'Shop');
  assert.equal(one.cost_usd,.002);
  const r=await appleScan({...request,spacing_miles:1,size:5,limit_cents:2.6},ctx);
  assert.equal(r.points.length,25);
  assert.equal(r.points[0].pos,'N2W2');
  assert.equal(r.cost_usd,.026);
  assert.equal(posts.at(-1).input.body.limit,5);
  const cut=await appleScan({...request,size:5,exclude:['E'],cut_corners:true},ctx);
  assert.equal(cut.points.length,20);
  assert.equal(cut.cost_usd,.021);
  assert.equal(cut.points.some(p=>p.pos==='E'),false);
});
test('Apple fails closed before any paid work for pricing, identity inputs and invalid grid options',async()=>{
  const {ctx,posts}=mock({price:.0011});
  for(const v of [0,.99,5.1,NaN])assert.equal((await appleScan({...request,limit_cents:v},ctx)).state,'budget');
  assert.equal((await appleScan({...request,size:5,limit_cents:2.5},ctx)).state,'budget');
  assert.equal((await appleScan({...request,size:7},ctx)).state,'invalid_grid');
  assert.equal((await appleScan({...request,exclude:['Shop']},ctx)).state,'invalid_grid');
  assert.equal((await appleScan({...request,address:'Brooklyn'},ctx)).state,'missing_details');
  assert.equal((await appleScan(request,ctx)).state,'price_unverified');
  ctx.secrets.get=async()=>null;
  assert.equal((await appleScan(request,ctx)).state,'credential_unavailable');
  assert.equal(posts.length,0);
});
test('Apple receipt and identity checks refuse stale, mismatched, blocked, duplicate, ambiguous or incomplete evidence',async()=>{
  const {ctx}=mock({edit:(p,r)=>{
    if(p==='W')r.input.body.latitude=35;
    if(p==='E')r.createdAt='2020-01-01';
    if(p==='NE')r.status='BLOCKED';
    if(p==='NW')r.output.results.push(r.output.results[0]);
    if(p==='S')r.output.results[0].rank=8;
    if(p==='N')r.runId='substituted';
    if(p==='SW'){delete r.output.results[0].apple_place_id;r.output.results[0].place_id=10**19;}
  }});
  const r=await appleScan(request,ctx);
  assert.equal(r.checked_count,2);
  assert.equal(r.queries_completed,3);
  assert.equal(r.cost_usd,null);
  assert.equal(r.points[4].rank,2);
  for(const x of [r=>r.output.results.push(shop),r=>r.output.results[0].address='123 Kings Hwy, Miami, FL',r=>r.output.results[0].name='Other branch']){
    const block=mock({edit:(p,r)=>{if(p==='Lookup')x(r);}});
    assert.equal((await appleScan(request,block.ctx)).state,'choose_listing');
    assert.equal(block.posts.length,1);
  }
});
test('Apple can match decimal-string IDs without rounding and never treats a mixed identity scheme as an exclusion',async()=>{
  const plain=mock({edit:(_,r)=>{for(const x of r.output.results)delete x.apple_place_id;}});
  const r=await appleScan(request,plain.ctx);
  assert.equal(r.listing.place_id,'apple:'+shop.place_id);
  assert.equal(r.points[4].rank,2);
  const mixed=mock({edit:(p,r)=>{if(p==='N')delete r.output.results[0].apple_place_id;}});
  assert.equal((await appleScan(request,mixed.ctx)).points[1].value,'?');
});
