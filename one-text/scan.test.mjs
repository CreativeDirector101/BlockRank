import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {scan} from "./scan.mjs";

const fixture = JSON.parse(await readFile(new URL("../examples/williamsburg.json", import.meta.url)));
const query = {business:fixture.business, address:"254 S 2nd St, Brooklyn, NY 11211", keyword:"pizza"};
const event = {id:"original-inbound-1", receivedAt:"2026-12-11T20:40:00Z", approvedMicros:50_000};
const shop = fixture.runs.Shop.output[0].items.find(t => t.place_id === fixture.place_id);

function provider({price = 0.002, missing = "", delayed = "", lostResponse = "", shortPage = "",
                   expectedDepth = 5} = {}) {
  const submitted = new Map();
  const reads = new Map();
  const prices = [];
  let disconnected = false;
  const http = (value, status = 200) => Response.json(value, {status});
  async function fetchApi(url, options) {
    assert.equal(new URL(url).origin, "https://api.monid.ai");
    assert.equal(options.redirect, "error");
    const body = options.body && JSON.parse(options.body);
    const path = new URL(url).pathname;
    if (path === "/v1/inspect") {
      prices.push(body);
      return http({...body,price:{type:"PER_CALL",amount:{value:price,currency:"USD"}}});
    }
    if (path === "/v1/run") {
      const key = options.headers["idempotency-key"];
      const pinDepth = key.endsWith("-Lookup") ? 5 : expectedDepth;
      assert.equal(options.method, "POST");
      assert.equal(body.maxCost, 0.002);
      assert.ok(prices.length > 0);
      assert.equal(body.input.body.depth, pinDepth);
      if (pinDepth === 20) assert.equal(body.input.body.max_crawl_pages,1);
      else assert.equal(Object.hasOwn(body.input.body,"max_crawl_pages"),false);
      assert.equal(body.provider, "dataforseo");
      assert.equal(body.endpoint, "/serp/google-maps");
      if (submitted.has(key)) assert.deepEqual(submitted.get(key),body);
      submitted.set(key,body);
      if (key.split("-").at(-1) === lostResponse && !disconnected) {
        disconnected = true;
        throw TypeError("Lost the response after the charge.");
      }
      return http({runId:key,status:"READY"});
    }
    assert.equal(options.method, "GET");
    assert.match(path, /^\/v1\/runs\//);
    const key = path.slice("/v1/runs/".length);
    const pos = key.split("-").at(-1);
    reads.set(key,(reads.get(key) ?? 0) + 1);
    if (pos === missing) return http({},503);
    if (pos === delayed && reads.get(key) === 1) return http({runId:key,status:"RUNNING"});
    const request = submitted.get(key);
    const output = pos === "Lookup" ? [{type:"maps",keyword:request.input.body.keyword,
      items:[{...shop, longitude:fixture.lon, latitude:fixture.lat}]}] : fixture.runs[pos].output;
    let observed = pos === shortPage ? output.map(page => ({...page,items:page.items
      .filter(item => item.place_id !== shop.place_id).slice(0,2)})) : output;
    if (expectedDepth === 20 && pos !== "Lookup") {
      const count = pos === "NE" ? 7 : pos === "N" ? 14 : 20;
      const items = Array.from({length:count}, (_,i) => ({
        type:"maps_search", rank_group:i+1, place_id:"fixture-" + i, title:"Listing " + (i+1)
      }));
      if (pos === "N") items[12] = {...shop,rank_group:13};
      observed = output.map(page => ({...page,items}));
    }
    return http({...request,runId:key,status:"COMPLETED",createdAt:event.receivedAt,output:observed,
                 cost:{currency:"USD",value:0.002}, providerResponse:{httpStatus:200}});
  }
  return {submitted, reads, prices, runtime:{token:"fixture", fetchApi, sleep:async()=>{},
    now:()=>Date.parse(event.receivedAt) + 1000}};
}

test("one invocation obtains and verifies every position without asking the customer", async () => {
  const p = provider({delayed:"Shop"});
  const result = await scan(query,event,p.runtime);
  assert.equal(result.state,"complete");
  assert.equal(result.queries_completed,9);
  assert.equal(result.checked_count,9);
  assert.equal(result.cost_usd,0.02);
  assert.equal(result.points.find(p=>p.pos==="Shop").rank,1);
  assert.equal(p.submitted.size,10);
  assert.equal(p.prices.length,1);
  assert.equal(p.reads.get("blockrank-original-inbound-1-Shop"),2);
});

test("trusted single-page top-twenty scan verifies rank 13, full absence, and short unknown", async () => {
  const p = provider({expectedDepth:20});
  const result = await scan({...query,depth:5},event,{...p.runtime,depth:20});
  assert.equal(p.prices.length,1);
  assert.equal(p.submitted.size,10);
  assert.equal(result.queries_completed,9);
  assert.equal(result.checked_count,8);
  assert.equal(result.cost_usd,0.02);
  assert.equal(result.points.find(p=>p.pos==="N").rank,13);
  assert.equal(result.points.find(p=>p.pos==="NE").checked,false);
  assert.match(result.text,/NW >20 · N #13 · NE \?/);
  assert.match(result.text,/>20 = outside top twenty/);
});

test("query fields cannot opt a scan into a different depth and unsupported runtime limits fail before spend", async () => {
  const p = provider();
  const result = await scan({...query,depth:20,blockrankDepth:20,max_crawl_pages:99},event,p.runtime);
  assert.equal(result.checked_count,9);
  assert.match(result.text,/>5 = outside top five/);
  await assert.rejects(scan(query,event,{...p.runtime,depth:100}),/Unsupported/);
  assert.equal(p.prices.length,1);
  assert.equal(p.submitted.size,10);
});

test("concurrent deliveries and subsequent retries can charge only the same ten keys", async () => {
  const p = provider();
  await Promise.all([scan(query,event,p.runtime), scan(query,event,p.runtime)]);
  await scan({...query,request_id:"invented",approvedMicros:1e12,endpoint:"/other"},event,p.runtime);
  assert.equal(p.submitted.size,10);
});

test("unknown receipts stay unverified and never trigger a new paid lookup", async () => {
  const p = provider({missing:"NE"});
  const result = await scan(query,event,p.runtime);
  assert.equal(result.state,"partial");
  assert.equal(result.queries_completed,8);
  assert.equal(result.checked_count,8);
  assert.equal(result.points.find(p=>p.pos==="NE").checked,false);
  assert.equal(result.errors.NE,"Monid returned HTTP 503.");
  assert.equal(result.cost_usd,null);
  assert.equal(p.submitted.size,10);
});

test("a short valid page is counted but cannot establish absence from the top five", async () => {
  const p = provider({shortPage:"NE"});
  const result = await scan(query,{...event,approvedMicros:20_000},p.runtime);
  assert.equal(result.queries_completed,9);
  assert.equal(result.checked_count,8);
  assert.equal(result.points.find(p=>p.pos==="NE").checked,false);
  assert.equal(result.cost_usd,0.02);
});

test("a lost response after a charge recovers the same paid receipt", async () => {
  const p = provider({lostResponse:"N"});
  const result = await scan(query,event,p.runtime);
  assert.equal(result.checked_count,9);
  assert.equal(result.cost_usd,0.02);
  assert.equal(p.submitted.size,10);
});

test("unaccepted cost or expired input stops spending", async () => {
  const p = provider({price:0.006});
  const result = await scan(query,event,p.runtime);
  assert.equal(result.state,"unverified_lookup");
  assert.equal(p.submitted.size,0);
  await assert.rejects(scan(query,{...event,approvedMicros:19000},p.runtime),/Insufficient/);
  await assert.rejects(scan(query,{...event,receivedAt:"2020-01-01"},p.runtime),/replay/);
});
