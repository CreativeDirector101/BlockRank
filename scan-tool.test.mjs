import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createContext, runInContext } from "node:vm";
import test from "node:test";

// This is the same self-contained function body sent to Keiki's tools endpoint.
const code = await readFile(new URL("./scan-tool.js", import.meta.url), "utf8");
const run = runInContext("(" + code + ")",createContext({}));
const fixture = JSON.parse(await readFile(new URL("./examples/williamsburg.json", import.meta.url)));
const input = {request_id:"test.original-message", business:fixture.business,
               address:"254 S 2nd St, Brooklyn, NY 11211", keyword:"pizza",
               started_at:"2026-12-11T20:40:00Z"};
const lookupCall = (await run({...input, action:"lookup"})).call;
const shop = fixture.runs.Shop.output[0].items.find(t => t.place_id === fixture.place_id);
// Fixture supplies real observed listing names, positions, coordinates and page contents.
// Supply receipt IDs, arrival timestamps and the address-lookup envelope for an isolated test.
const lookup = {
  status:"COMPLETED",provider:"dataforseo",endpoint:"/serp/google-maps",
  runId:"test-identity",createdAt:"2026-12-11T20:40:05Z",providerResponse:{httpStatus:200},
  input:lookupCall.args.input, cost:{currency:"USD",value:0.002},
  output:[{type:"maps",keyword:lookupCall.args.input.body.keyword,
           items:[{...shop,latitude:fixture.lat,longitude:fixture.lon}]}]
};
const runs = Object.entries(fixture.runs).map(([pos,r]) =>
  ({...r, runId:"test-pin-"+pos,tag:input.request_id,createdAt:"2026-12-11T20:42:00Z"}));
const report = (extra={}) => run({...input,lookup,runs,action:"report",...extra});

test("real fixture yields nine verified pins, stable billable arguments and free competitor detail",async () => {
  const {calls} = await run({...input,lookup,action:"grid"});
  assert.equal(calls.length,9);
  assert.equal(new Set([lookupCall,...calls].map(c=>c.args.idempotencyKey)).size,10);
  for (const c of [lookupCall,...calls]) {
    assert.equal(c.args.maxCost,0.002);
    assert.equal(c.args.tag,input.request_id);
    assert.equal(c.args.endpoint,"/serp/google-maps");
  }
  for (const c of calls) assert.deepEqual({...c.args.input.body},fixture.runs[c.pos].input.body);
  const g = await report();
  assert.equal(g.checked_count,9);
  assert.equal(g.cost_usd,0.020);
  assert.equal(g.points.find(p=>p.pos==="Shop").rank,1);
  assert.equal(g.points.find(p=>p.pos==="E").items[0].title,"Da Francesco Pizza & Cucina");
  assert.equal(g.points.find(p=>p.pos==="E").rank,null);
  assert.equal(g.state,"complete");
});

test("a storefront lookup cannot establish a neighborhood rank",async () => {
  const g=await report({runs:{Shop:lookup}});
  assert.equal(g.checked_count,0);
  assert.equal(g.points.find(p=>p.pos==="Shop").checked,false);
  assert.equal(g.cost_usd,null);
  assert.equal(g.known_cost_usd,0.002);
});

test("wrong storefront, ambiguous matches and a stale lookup never generate a grid",async () => {
  for (const wrong of [
    {...lookup,input:{body:{...lookup.input.body,keyword:"different location"}}},
    {...lookup,status:"FAILED"},
    {...lookup,createdAt:"2020-01-01T00:00:00Z"},
    {...lookup,providerResponse:{httpStatus:503}}
  ]) assert.equal((await run({...input,lookup:wrong,action:"grid"})).state,"unverified_lookup");
  const ambiguous=structuredClone(lookup);
  ambiguous.output[0].items.push({...ambiguous.output[0].items[0],place_id:"another-storefront"});
  assert.equal((await run({...input,lookup:ambiguous,action:"grid"})).state,"choose_listing");
  assert.equal((await run({...input,place_id:fixture.place_id,lookup:ambiguous,action:"grid"})).state,"grid");
});

test("wrong-position, duplicate, stale and failed receipts preserve uncertainty and the observed charge",async () => {
  const modified=structuredClone(runs);
  const pin = name=>modified.find(r=>r.runId==="test-pin-"+name);
  pin("E").status="FAILED"; pin("E").cost.value=0;
  pin("W").output[0].check_url=pin("NW").output[0].check_url;
  pin("SW").createdAt="2026-12-10T20:00:00Z";
  pin("Shop").output[0].keyword="L’industrie Pizzeria";
  pin("S").runId=pin("N").runId;
  const g=await report({runs:modified});
  assert.equal(g.checked_count,3);
  for (const pos of ["E","W","SW","Shop","S","N"]) assert.equal(g.points.find(p=>p.pos===pos).checked,false,pos);
  assert.equal(g.cost_usd,null);
  const partial=await report({runs:runs.map(r=>r.runId==="test-pin-E"?{...r,status:"FAILED",cost:{currency:"USD",value:0}}:r)});
  assert.equal(partial.cost_usd,0.018);
});

test("a wrong city or a coordinate changed on the receipt does not verify",async () => {
  const wrongCity=structuredClone(lookup);
  wrongCity.output[0].items[0].address="254 S 2nd St, Albany, NY 12201";
  assert.equal((await run({...input,lookup:wrongCity,action:"grid"})).state,"choose_listing");
  const changed=structuredClone(runs);
  changed[0].input.body.location_coordinate="40.51,-73.11,1000";
  assert.equal((await report({runs:changed})).checked_count,8);
});
