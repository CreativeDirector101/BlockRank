import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {research} from "./research.mjs";

const phone="+12025550100";
const owner=createHash("sha256").update("blockrank:"+phone.slice(1)).digest("hex");
function fixture(modify=x=>x) {
  const q={keyword:"coffee",state:"complete",queries_completed:9,
    listing:{business:"Corner Cafe",address:"12 Pine St, Example, NY",place_id:"fixture",cid:"123456789012345678"},
    points:[{pos:"Shop",coords:[40.1,-73.5]}]};
  const state=new Map([["blockrank_last",q]]);
  const requests=[],runs=[],keys=[];
  const reply=x=>({ok:true,json:async()=>structuredClone(x)});
  const ctx={phone,channel:{isDirect:true},secrets:{get:async()=>"private-test-value"},
    userState:{get:async k=>structuredClone(state.get(k)),set:async(k,v)=>state.set(k,structuredClone(v))},
    async fetch(url,options){
      assert.ok(url.startsWith("https://api.monid.ai/v1/"));
      const path=url.split("/v1/")[1];
      requests.push(path);
      if(path==="inspect"){
        const data=JSON.parse(options.body);
        return reply(modify({...data,price:{type:"PER_CALL",amount:{currency:"USD",value:data.provider==="crawl4ai"?.00014:.002}}},path));
      }
      if(path==="run"){
        keys.push(options.headers["idempotency-key"]);
        runs.push(JSON.parse(options.body));
        return reply(modify({runId:"run-"+runs.length},path));
      }
      const runId=path.slice(5), run=runs[Number(runId.slice(4))-1];
      const body=run.input.body;
      const common={type:"local_pack",rank_group:1,title:"Example Store",place_id:"other"};
      const output=body.place?{rows:[
        {review_id:"row-1",place_id:"fixture",rating:3,owner_reply:null,author:{name:"PrivateName"},text:"The service needed work. PrivateName"},
        {review_id:"row-2",place_id:"fixture",rating:5,owner_reply:{text:"private"},text:"Great service. Nice food."}
      ]}:[{keyword:body.keyword,language_code:"en",items:[
        {type:"autocomplete",suggestion:"Coffee Near Me"},
        {type:"organic",domain:"www.example.org"},{type:"organic",domain:"google.com"},
        {type:"organic",domain:"malicious.com?query=hidden"},
        common,{...common,rank_group:2,title:"Corner Cafe",place_id:"fixture"},
        {...common,rank_group:3,title:"Example Tea",is_paid:true}]}];
      return reply(modify({...run,runId,createdAt:new Date().toISOString(),status:"COMPLETED",
        providerResponse:{httpStatus:200},cost:{currency:"USD",value:run.maxCost},output},path));
    }};
  return {ctx,q,runs,keys,state,requests,go:(action,args={})=>research({action,...args},ctx,owner)};
}
test("all four checks target a fixed product and reuse charged results",async()=>{
  const {go,runs,requests,state}=fixture();
  for (const [action,provider,endpoint,fee,expected] of [
    ["reviews","crawl4ai","/google/maps-reviews",.00014,/4.0\/5.*\nMentions · service 2/],
    ["local","dataforseo","/serp/google-local-finder",.002,/Finder · #2/],
    ["citations","dataforseo","/serp/google-organic",.002,/example.org/],
    ["suggest","dataforseo","/serp/google-autocomplete",.002,/coffee near me/]
  ]){
    const report=await go(action);
    assert.equal(report.state,"research_complete");
    assert.equal(report.cost_usd,fee);
    assert.match(report.text,expected);
    assert.doesNotMatch(report.text,/PrivateName|Example Tea|malicious|google.com|private-test-value/);
    const run=runs.at(-1);
    assert.equal(run.maxCost,fee);
    assert.equal(run.provider,provider);
    assert.equal(run.endpoint,endpoint);
    assert.deepEqual(await go(action,{limit_cents:0}),{...report,saved:true});
  }
  assert.equal(runs.length,4);
  assert.equal(requests.length,12);
  assert.deepEqual(runs[0].input.body,{place:"fixture",sort:"newest",limit:10});
  assert.equal(runs[1].input.body.depth,20);
  assert.equal(runs[2].input.body.depth,10);
  assert.equal(runs[3].input.body.location_coordinate,"40.1,-73.5,1000");
  assert.doesNotMatch(JSON.stringify([...state.values()]),/PrivateName|private-test-value|Great service/);
});
test("invalid sender, mismatched target and budget fail before fetching",async()=>{
  const {q,go,ctx,requests}=fixture();
  ctx.channel.isDirect=false;
  assert.equal((await go("local")).state,"owner_only");
  ctx.channel.isDirect=true;
  ctx.phone="+12025550101";
  assert.equal((await go("reviews")).state,"owner_only");
  ctx.phone=phone;
  assert.equal((await go("local",{keyword:"tea"})).state,"no_saved_report");
  assert.equal((await go("reviews",{limit_cents:.013})).state,"budget");
  assert.equal((await go("suggest",{limit_cents:6})).state,"budget");
  assert.equal((await go("citations",{limit_cents:.1})).state,"budget");
  q.platform="apple";
  assert.equal((await go("reviews")).state,"no_saved_report");
  assert.equal(requests.length,0);
});
test("the quoted price is required and capped",async()=>{
  for(const change of [{amount:{value:.0021,currency:"USD"}},{type:"PER_RESULT"},{amount:{value:0,currency:"CAD"}}]){
    const {go,runs}=fixture((data,path)=>path==="inspect"?{...data,price:{...data.price,...change}}:data);
    assert.equal((await go("suggest")).state,"price_unverified");
    assert.equal(runs.length,0);
  }
});
test("wrong receipt, listing, duplicate reviews and missing costs are unverified",async()=>{
  for(const change of [r=>r.runId="no",r=>r.tag="no",r=>r.input.body.place="elsewhere",
    r=>r.status="FAILED",r=>r.output.rows[0].place_id="other",
    r=>r.output.rows[0].review_id="row-2",r=>r.cost.value=.2,r=>r.cost=null,r=>r.createdAt="2021-01-01"]){
    const {go}=fixture((data,path)=>{if(path.startsWith("runs/"))change(data);return data});
    assert.equal((await go("reviews")).state,"unverified");
  }
});
test("Local Finder only accepts exact ID matches and supports microdollar receipts",async()=>{
  for(const cid of ["123456789012345678","1234"]){
    const {go}=fixture((r,path)=>{
      if(path.startsWith("runs/")){
        const item=r.output[0].items.find(x=>x.place_id==="fixture");
        delete item.place_id;
        item.cid=cid;
        delete r.cost;
        r.billing={reportedCost:{value:2000,currency:"USD",unit:"MICRO_DOLLAR"}};
      }
      return r;
    });
    const result=await go("local");
    assert.match(result.text,cid==="1234"?/shop rank unverified/:/Finder · #2/);
    assert.equal(result.cost_usd,.002);
  }
});
test("a lost acknowledgement reuses the same billing key",async()=>{
  let lose=true;
  const {go,keys}=fixture((r,path)=>{
    if(path==="run"&&lose){lose=false;throw Error("private-test-value");}
    return r;
  });
  const failed=await go("reviews");
  assert.equal(failed.state,"unverified");
  assert.doesNotMatch(failed.text,/private-test-value/);
  assert.equal((await go("reviews")).state,"research_complete");
  assert.equal(keys[0],keys[1]);
});
