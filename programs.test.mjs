import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { makePrograms } from "./programs.mjs";

const programs = await makePrograms();
const fixture = JSON.parse(await readFile(new URL("./examples/williamsburg.json", import.meta.url)));
const input = {request_id:"msg-12",started_at:"2026-12-11T20:40:00Z",approved_usd:0.02,
               business:fixture.business,address:"254 S 2nd St, Brooklyn, NY 11211",keyword:"pizza"};
class Clock extends Date {
  static now() { return Date.parse("2026-12-11T21:00:00Z"); }
}
const price = {type:"PER_CALL",amount:{value:0.002,currency:"USD"}};
const wrap = body => ({content:[{type:"text",text:JSON.stringify(body)}]});
const shop = fixture.runs.Shop.output[0].items.find(item => item.place_id === fixture.place_id);
const lookupBody = {keyword:input.business + ", " + input.address,location_name:"United States",language_code:"en",depth:5};
const lookup = {runId:"lookup-receipt",tag:input.request_id,status:"COMPLETED",provider:"dataforseo",
                endpoint:"/serp/google-maps",createdAt:"2026-12-11T20:40:01Z", providerResponse:{httpStatus:200},
                input:{body:lookupBody}, cost:{currency:"USD",value:0.002},
                output:[{type:"maps",keyword:lookupBody.keyword,
                  items:[{...shop,latitude:fixture.lat,longitude:fixture.lon}]}]};
const runIds = Object.fromEntries(Object.keys(fixture.runs).map(pos => [pos, "run-" + pos]));
const receipts = Object.fromEntries(Object.entries(fixture.runs).map(([pos, raw]) => [runIds[pos],{
  ...raw,tag:input.request_id,runId:runIds[pos],createdAt:"2026-12-11T20:42:00Z"
}]));
function service(run, overrides = {}) {
  const calls = [];
  const record = (name, fn) => async args => {
    calls.push({name,args:structuredClone(args)});
    return fn(args);
  };
  const tools = {
    "tools.monid.org.default.monid_inspect":record("inspect",() => wrap({price})),
    "tools.monid.org.default.monid_run":record("run",run ?? (() => { throw Error("Unexpected paid operation"); })),
    "tools.monid.org.default.monid_get_run":record("get",({runId})=>wrap(({[lookup.runId]:lookup,...receipts,...overrides})[runId]))
  };
  return {calls,execute(stage, extra = {}) {
    const code = programs[stage].replace("const input = {};",()=>"const input = " + JSON.stringify({...input,...extra}) + ";");
    return runInNewContext("(" + code + ")()", {tools,Date:Clock});
  }};
}

test("native approval stays pending and preserves the original scoped call on retry",async () => {
  const mock = service(() => wrap({status:"approval_required",actionId:"review-1",epoch:4}));
  const first = await mock.execute("lookup");
  assert.equal(first.state,"pending_approval");
  assert.equal(first.action_id,"review-1");
  assert.equal(first.epoch,4);
  await mock.execute("lookup");
  const [a,b] = mock.calls.filter(c=>c.name==="run").map(c => c.args);
  assert.deepEqual(a,b);
  assert.deepEqual(a.input,{body:lookupBody});
  assert.equal(a.maxCost,0.002);
  assert.equal(a.idempotencyKey,"blockrank-msg-12-Lookup");
  assert.deepEqual(mock.calls[0],{name:"inspect",args:{provider:"dataforseo",endpoint:"/serp/google-maps"}});
});

test("nine native calls use nine coordinates, preserve approvals and distinguish running receipts", async () => {
  const mock = service(args => {
    const pos = args.idempotencyKey.split("-").at(-1);
    return pos==="Shop" ? {actionId:"shop-approval",epoch:2} : wrap({status:"RUNNING",runId:runIds[pos]});
  });
  const result = await mock.execute("grid",{lookup_run_id:lookup.runId});
  assert.equal(result.state,"grid_dispatch");
  assert.equal(result.pins.filter(pin=>pin.state==="RUNNING").length,8);
  assert.equal(result.pins.find(pin=>pin.pos==="Shop").action_id,"shop-approval");
  const calls = mock.calls.filter(c=>c.name==="run");
  assert.equal(calls.length,9);
  for (const {args} of calls) {
    const pos = args.idempotencyKey.split("-").at(-1);
    assert.equal(args.maxCost,0.002);
    assert.deepEqual(args.input.body,fixture.runs[pos].input.body);
  }
});

test("read-only receipt replay gives the observed nine ranks and never accepts supplied raw rows", async () => {
  const mock = service();
  const result = await mock.execute("report",{lookup_run_id:lookup.runId,run_ids:runIds});
  assert.equal(result.state,"complete");
  assert.equal(result.checked_count,9);
  assert.equal(result.points.find(pin => pin.pos==="Shop").rank,1);
  assert.equal(result.points.find(pin => pin.pos==="E").items[0].title,"Da Francesco Pizza & Cucina");
  assert.equal(result.cost_usd,0.020);
  assert.equal(mock.calls.length,10);
  assert.ok(mock.calls.every(c=>c.name==="get"));
  const partial = await mock.execute("report",{lookup_run_id:lookup.runId,run_ids:{Shop:runIds.Shop},runs:receipts});
  assert.equal(partial.checked_count,1);
  await assert.rejects(mock.execute("report",{lookup_run_id:lookup.runId,run_ids:{Shop:runIds.Shop,N:runIds.Shop}}),/more than once/);
});

test("known running, failed and pending work is read or held, and never generates new spend",async () => {
  const mock = service(null,{[runIds.NW]:{runId:runIds.NW,status:"FAILED"},[runIds.E]:{runId:runIds.E,status:"RUNNING"}});
  const known = {...runIds};
  delete known.Shop;
  const result = await mock.execute("grid",{lookup_run_id:lookup.runId,run_ids:known,hold:{Shop:"approval-73"}});
  assert.equal(result.pins.find(p=>p.pos==="NW").state,"FAILED");
  assert.equal(result.pins.find(p=>p.pos==="E").state,"RUNNING");
  assert.equal(result.pins.find(p=>p.pos==="Shop").state,"held");
  assert.ok(mock.calls.every(c=>c.name==="get"));
  const reused = await mock.execute("lookup",{lookup_run_id:lookup.runId});
  assert.equal(reused.run_id,lookup.runId);
});

test("expired approval and insufficient budget reject without starting a search", async () => {
  const mock=service();
  await assert.rejects(mock.execute("lookup",{started_at:"2025-01-01T00:00:00Z"}),/idempotency window/);
  await assert.rejects(mock.execute("lookup",{approved_usd:0.002}),/approval/);
  assert.ok(mock.calls.every(c=>c.name==="inspect"));
});
