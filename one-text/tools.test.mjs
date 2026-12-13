import {test} from "node:test";
import assert from "node:assert/strict";
import {webcrypto} from "node:crypto";
import {runInNewContext} from "node:vm";
import {readFile} from "node:fs/promises";
import {buildTools,contactHash} from "./hosted.mjs";
const phone="+12025550123";
const tools=await buildTools(contactHash(phone));
const run=tools.map(t=>runInNewContext("("+t.source+")",{crypto:webcrypto,TextEncoder,AbortSignal}));
const base={phone,channel:{isDirect:true},secrets:{get:async()=>"example"}};
test("every published action fits its scope, blocks non-owners and groups, and passes its free readiness check",async()=>{
 for(const [i,{source,inputSchema}] of tools.entries()){
  assert.ok(source.length<=24000);
  assert.equal((await run[i]({action:"check"},base)).state,"ready");
  for (const action of inputSchema.properties.action.enum.filter(a=>a!=="check")){
   const stranger=await run[i]({action},{...base,phone:"+12025550111"});
   const group=await run[i]({action},{...base,channel:{isDirect:false}});
   assert.equal(stranger.state,"owner_only",action);
   assert.equal(group.state,"owner_only",action);
  }
 }
});
test("assembled code shares saved contact state without making a paid call",async()=>{
 const d=new Map(),ctx={...base,userState:{get:async k=>d.get(k),set:async(k,v)=>d.set(k,v)}};
 assert.equal((await run[0]({action:"schedule_status"},ctx)).state,"off");
 assert.equal((await run[1]({action:"apple",limit_cents:.1},ctx)).state,"budget");
 for(const action of ["ai","ai_last","local","citations","suggest","reviews"])
   assert.equal((await run[2]({action},ctx)).state,"no_saved_report");
 d.set("blockrank_last",{state:"complete",listing:{business:"Test",address:"201 Main St, Brooklyn, NY 11223",place_id:"test"},keyword:"tea",queries_completed:1,points:[{pos:"Shop",coords:[40,-74]}]});
 for(const action of ["ai","local","citations","suggest","reviews"])
   assert.equal((await run[2]({action,limit_cents:0},ctx)).state,"budget");
 assert.equal((await run[0]({action:"last",brand:"Agency"},ctx)).report_brand,"Agency");
 assert.equal((await run[0]({action:"last"},ctx)).report_brand,undefined);
});
test("delivery program chooses one scanner and preserves terminal status",async()=>{
 const prompt=await readFile(new URL("../AGENT.md",import.meta.url),"utf8");
 const program=prompt.match(/^```javascript\n([\s\S]+?)\n```$/m)[1];
 const fn=async action=>({state:"stop",text:action,schedule_finished:true});
 for(const [action,key] of [["apple","blockrank_apple"],["scan","blockrank_maps"],["schedule_run","blockrank_maps"]]){
   const result=await runInNewContext("("+program+")()",{INPUT:{action},FORMATS:["png"],keiki:{[key]:v=>fn(v.action)}});
   assert.equal(result.reason,action);
   assert.equal(result.schedule_finished,true);
 }
});
test("saved audit pack keeps keyword ideas in the attachment caption without an extra reply",async()=>{
 const prompt=await readFile(new URL("../AGENT.md",import.meta.url),"utf8");
 const program=prompt.match(/^```javascript\n([\s\S]+?)\n```$/m)[1];
 for(const missing of [false,true]){
  let reads=0;
  const result=await runInNewContext("("+program+")()",{
   INPUT:{action:"last"},FORMATS:["png","pdf","csv","html","keywords"],keiki:{
    blockrank_maps({action}){assert.equal(action,"last");reads++;return {state:"partial",listing:{business:"Cafe"},keyword:"tea",queries_completed:9,points:[{}]};},
    exec({command}){
     const type=command.split(" ")[1];
     if(type==="keywords" && missing) return {exitCode:1};
     return {exitCode:0,stdout:JSON.stringify(type==="keywords"?{type,answer:"No volume data.\ntea near me\ntea shop"}:{type,path:"a."+type,caption:"Saved · 2 unclear",coverage:"saved leaders only"})};
    }
   }});
  assert.equal(reads,1);assert.equal(result.files.length,4);assert.equal(result.auditPack,true);
  const captions=result.files.map(f=>f.deliveryCaption);
  assert.equal(captions[0],"Saved · 2 unclear");
  assert.match(captions[1],missing?/unavailable/:/tea near me, tea shop/);
  assert.match(captions[2],/leaders only/);
  assert.match(captions[3],/Dashboard/);
 }
});
