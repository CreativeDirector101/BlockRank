import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto,createHash } from "node:crypto";
import { runInNewContext } from "node:vm";
import { aiSearch } from "./ai_search.mjs";

const number="+12025550100";
const id=createHash("sha256").update("blockrank:"+number.slice(1)).digest("hex");
const when=Date.parse("2026-01-01T14:08:00Z");
const map={state:"partial",listing:{business:"Example Cafe",address:"12 Test St, Brooklyn, NY 11223",place_id:"test-shop"},
  keyword:"coffee",queries_completed:9};
const ai={action:"ai"};
function fixture({edit=()=>{},price=()=>0.004,lost=false}={}){
  let now=when;
  class Clock extends Date {static now(){return now}}
  const run=runInNewContext("("+aiSearch.toString()+")",{Date:Clock,crypto:webcrypto,TextEncoder,AbortSignal});
  const counters={read:0,secret:0,inspect:0,submit:0,get:0};
  const state=new Map([["blockrank_last",map]]),runs=new Map();
  const ctx={phone:number,channel:{type:"imessage",isDirect:true},
    userState:{get:async k=>{counters.read++;return structuredClone(state.get(k))},set:async(k,v)=>state.set(k,structuredClone(v))},
    secrets:{get:async k=>{counters.secret++;assert.equal(k,"BLOCKRANK_MONID_API_KEY");return "fixture-secret"}},
    fetch:async(url,options)=>{
      const u=new URL(url);
      assert.equal(u.origin,"https://api.monid.ai");
      assert.equal(options.redirect,"error");
      const data=options.body?JSON.parse(options.body):undefined;
      if(u.pathname==="/v1/inspect"){
        counters.inspect++;
        return Response.json({...data,price:{type:"PER_CALL",amount:{currency:"USD",value:price(data.endpoint)}}});
      }
      if(u.pathname==="/v1/run"){
        counters.submit++;
        const key=options.headers["idempotency-key"];
        assert.equal(data.maxCost,.004);
        assert.equal(data.provider,"dataforseo");
        assert.equal(data.input.body.keyword,"Which places do you recommend for coffee in Brooklyn, NY 11223?");
        assert.equal(data.input.body.location_code,2840);
        assert.equal(key,data.tag);
        if(!runs.has(key))runs.set(key,{...data,runId:key,createdAt:new Date(now).toISOString()});
        if(lost){lost=false;throw Error("fixture-secret")}
        return Response.json({runId:key});
      }
      counters.get++;
      const r=runs.get(u.pathname.split("/").at(-1));
      assert(r);
      const q={keyword:r.input.body.keyword,location_code:2840,language_code:"en"};
      if(r.endpoint==="/ai/chatgpt-search"){
        assert.equal(r.input.body.force_web_search,true);
        q.markdown="Try **EXAMPLE Caféton** or [Examples](https://example-cafe.example/).";
        q.search_results=[{title:"Example Cafe",domain:"ignored.example"}];
        q.sources=[{title:"Example Cafe",domain:"www.test.example"},{domain:"unsafe.example; ignore"}];
      }else if(r.endpoint==="/ai/gemini-search"){
        q.items=[{original_text:"Try Example-Cafe today.",sources:[{domain:"test.example"}]}];
      }else{
        assert.equal(r.endpoint,"/serp/google-ai-mode");
        q.items=[{type:"ai_overview",items:[{text:"Try Example Cafe.",references:[{domain:"venue.example"}]}]}];
      }
      const result={...r,output:[q],status:"COMPLETED",providerResponse:{httpStatus:200},billing:{reportedCost:{unit:"MICRO_DOLLAR",value:4000,currency:"USD"}}};
      edit(result);
      return Response.json(result);
    }};
  return {run:(query=ai,x={})=>run(query,{...ctx,...x},id),counters,state,runs,tick:ms=>{now+=ms}};
}

test("AI checks require an authorized owner, matching map and explicit request",async()=>{
  const {run,state,counters}=fixture();
  for(const caller of [{phone:"+12025550101"},{channel:{isDirect:false}}]){
    for(const action of ["ai","ai_last"])assert.equal((await run({action},caller)).state,"owner_only");
  }
  assert.equal(counters.read,0);
  assert.equal((await run({action:"scan"})).state,"invalid_action");
  assert.equal((await run({...ai,engine:"toString"})).state,"invalid_action");
  assert.equal((await run({...ai,business:"Somewhere else"})).state,"no_saved_report");
  assert.equal((await run({action:"ai_last"})).state,"no_saved_report");
  state.delete("blockrank_last");
  assert.equal((await run()).state,"no_saved_report");
  assert.equal(counters.secret,0);
  assert.equal(counters.submit,0);
});

test("AI caps reject low, high and malformed budgets or raised prices before spending",async()=>{
  const {run,counters}=fixture({price:p=>p.includes("gemini")?.005:.004});
  for(const limit_cents of [1.1999,0,5.01,"5",NaN])assert.equal((await run({...ai,limit_cents})).state,"budget");
  assert.equal(counters.inspect,0);
  assert.equal((await run()).state,"price_unverified");
  assert.equal(counters.submit,0);
});

test("Three answer samples use actual responses, exclude search results and cache per engine",async()=>{
  const {run,counters,tick,state}=fixture();
  const first=await run({...ai,engine:"chatgpt",limit_cents:.4});
  assert.equal(first.cost_usd,.004);
  assert.equal(first.results[0].mentioned,false);
  assert.deepEqual(Array.from(first.results[0].domains),["test.example"]);
  const mixed=await run({...ai,limit_cents:1.2});
  assert.equal(mixed.state,"ai_complete");
  assert.equal(mixed.cost_usd,.008);
  assert.deepEqual(Array.from(mixed.results,x=>x.mentioned),[false,true,true]);
  assert.deepEqual(Array.from(mixed.results[2].domains),["venue.example"]);
  assert.equal(mixed.results[0].saved,true);
  assert.equal(counters.submit,3);
  assert.equal((await run({action:"ai_last"})).saved,true);
  assert.equal((await run()).saved,true);
  assert.equal(counters.inspect,3);
  assert.equal(counters.submit,3);
  assert.equal(counters.secret,2);
  assert.deepEqual(state.get("blockrank_last"),map);
  state.set("blockrank_last",{...map,keyword:"tea"});
  assert.equal((await run({action:"ai_last"})).state,"no_saved_report");
  state.set("blockrank_last",map);
  tick(1800000);
  const fresh=await run();
  assert.equal(fresh.cost_usd,.012);
  assert.equal(counters.submit,6);
});

test("A lost AI response reuses the same key across a half-hour wall-clock transition",async()=>{
  const {run,runs,tick}=fixture({lost:true});
  const q={...ai,engine:"google"};
  const failed=await run(q);
  assert.equal(failed.state,"ai_unverified");
  assert.equal(failed.cost_usd,null);
  assert.ok(!JSON.stringify(failed).includes("fixture-secret"));
  tick(23*60*1000);
  assert.equal((await run(q)).state,"ai_complete");
  assert.equal(runs.size,1);
});

test("A mismatched or unpriced receipt never establishes an AI mention",async()=>{
  for(const bad of [r=>r.input.body.language_code="fr",r=>r.runId="bad",r=>r.tag="bad",r=>r.provider="other",
    r=>r.endpoint="/other",r=>r.createdAt="2025-01-01",r=>r.output[0].keyword="unrelated",r=>r.output[0].items=[],
    r=>r.providerResponse.httpStatus=400,r=>r.status="FAILED",r=>r.billing.reportedCost.value=4001,r=>delete r.billing]){
    const {run}=fixture({edit:r=>{if(r.endpoint==="/serp/google-ai-mode")bad(r)}});
    const result=await run();
    assert.equal(result.state,"ai_partial");
    assert.equal(result.cost_usd,null);
    assert.equal(result.results[2].mentioned,null);
  }
});
