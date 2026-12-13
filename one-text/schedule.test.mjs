import {createHash} from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import {runInNewContext} from "node:vm";
import {schedule} from "./schedule.mjs";

const quote={action:"schedule_quote",cadence:"daily",first_local:"2026-03-07 09:00"};
const digest=v=>createHash("sha256").update(v).digest("hex");
function fixture(changes={}){
  let now=Date.parse("2026-03-06T20:00Z");
  class Clock extends Date { static now(){return now} }
  const dispatch=runInNewContext("("+schedule.toString()+")",{Date:Clock});
  const state=new Map();
  const ctx={userState:{get:async k=>state.get(k),set:async(k,v)=>state.set(k,v)}};
  const calls=[];
  const report={state:"complete",listing:{business:"Tea",address:"125 Example Ave",place_id:"shop"},
    keyword:"thai tea",points:Array(9).fill({}),queries_completed:9,...changes};
  async function hosted(input,c,id){
    assert.equal(c,ctx);
    if(input.action==="last")return report;
    assert.equal(input.action,"scan");
    calls.push({input,id});
    return report;
  }
  const send=(x,h=hosted)=>dispatch(x,ctx,h,digest);
  const launch=async(options={})=>{
    const q=await send({...quote,...options});
    assert.equal(q.state,"pending");
    const approve={action:"schedule_start",schedule_id:q.schedule_id,approval:q.required_reply};
    const a=await send(approve);
    assert.equal(a.state,"active");
    return {run:{action:"schedule_run",schedule_id:q.schedule_id},approve,q};
  };
  return {send,launch,at:stamp=>{now=Date.parse(stamp)},calls,report,ctx};
}

test("calendar quote is bounded, private and requires an exact fresh approval",async()=>{
  const {send,calls,at,ctx}=fixture();
  assert.equal((await send({action:"schedule_status"})).state,"off");
  const q=await send(quote);
  assert.equal(q.limit_cents,2);
  assert.equal(q.total_cents,8);
  assert.equal(q.cron,"0 9 * * *");
  assert.equal(q.timezone,"America/New_York");
  const a={action:"schedule_start",schedule_id:q.schedule_id,approval:q.required_reply};
  for(const approval of ["yes","APPROVE",undefined])assert.equal((await send({...a,approval})).state,"schedule_blocked");
  for(const messages of [[],["other"],[{role:"assistant",text:q.required_reply}],[{direction:"outbound",text:q.required_reply}]]){
    ctx.messages=messages;
    assert.equal((await send(a)).state,"schedule_blocked");
  }
  ctx.messages=[q.required_reply];
  ctx.internal=true;
  assert.equal((await send(a)).state,"schedule_blocked");
  ctx.internal=false;
  at("2026-03-06T20:16Z");
  assert.equal((await send(a)).state,"schedule_blocked");
  assert.equal(calls.length,0);
});
test("DST, owner approval, pinned identity, duplicate suppression, finite run limit",async()=>{
  const {send,at,calls,report,ctx}=fixture();
  const q=await send(quote);
  ctx.messages=[{role:"user",text:q.required_reply}];
  const a={action:"schedule_start",schedule_id:q.schedule_id,approval:q.required_reply};
  assert.equal((await send(a)).state,"active");
  assert.equal((await send(a)).state,"schedule_blocked");
  const run={action:"schedule_run",schedule_id:q.schedule_id};
  assert.equal((await send(run)).state,"not_due");
  assert.equal((await send({...run,schedule_id:"wrong"})).state,"schedule_blocked");
  at("2026-03-07T14:05Z");
  report.keyword="unrelated";
  assert.equal((await send({...run,keyword:"tamper",limit_cents:5})).occurrence,1);
  assert.equal(calls[0].id,"shop");
  assert.equal(calls[0].input.keyword,"thai tea");
  assert.equal(calls[0].input.limit_cents,2);
  assert.equal((await send(run)).state,"already_attempted");
  at("2026-03-08T13:01Z");
  assert.equal((await send(run)).occurrence,2);
  at("2026-03-09T13:30Z");
  assert.equal((await send(run)).state,"not_due");
  at("2026-03-10T09:10Z");
  assert.equal((await send({...quote,timezone:"Asia/Tokyo",first_local:"2026-03-11 09:00"})).state,"schedule_blocked");
  at("2026-03-10T13:01Z");
  assert.equal((await send(run)).schedule_finished,true);
  assert.equal((await send(run)).state,"expired");
  at("2026-03-11T13:01Z");
  assert.equal((await send(run)).state,"expired");
  assert.equal(calls.length,3);
});
test("weekly and monthly schedules stop before any charged work",async()=>{
  for(const [cadence,cron] of [["weekly","0 9 * * 6"],["monthly","0 9 7 * *"]]){
    const {send,launch,at,calls}=fixture();
    const {run,q}=await launch({cadence,occurrences:2});
    assert.equal(q.cron,cron);
    assert.equal(q.total_cents,4);
    assert.equal((await send({...run,action:"schedule_stop"})).state,"off");
    at("2026-03-07T14:01Z");
    assert.equal((await send(run)).state,"schedule_blocked");
    assert.equal(calls.length,0);
  }
});
test("quotes refuse missing, non-Google, oversized, unsupported and overbudget requests",async()=>{
  for(const changes of [{queries_completed:0},{platform:"apple"},{listing:{place_id:"apple:1"}},{points:Array(25)}]){
    assert.equal((await fixture(changes).send(quote)).state,"schedule_blocked");
  }
  for(const opts of [{cadence:"hourly"},{timezone:"Unreal/Place"},{first_local:"2026-02-07 09:30"},
    {first_local:"2026-03-31 09:00",cadence:"monthly"},{limit_cents:1},{limit_cents:6},
    {occurrences:0},{occurrences:5},{first_local:"2026-03-06 15:02"},{first_local:"2026-05-06 15:00"}]){
    assert.equal((await fixture().send({...quote,...opts})).state,"schedule_blocked");
  }
  const q=await fixture({size:5,points:Array(21)}).send(quote);
  assert.equal(q.limit_cents,4.4);
  assert.equal(q.total_cents,17.6);
});
test("missing receipts and timeouts never authorize a second attempt",async()=>{
  for(const failure of [async()=>{throw Error("network")},async()=>({listing:{place_id:"wrong"}})]){
    const {send,launch,at}=fixture();
    const {run}=await launch();
    at("2026-03-07T14:01Z");
    assert.equal((await send(run,failure)).state,"schedule_blocked");
    assert.equal((await send(run)).state,"already_attempted");
  }
});
