import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { buildHostedTool, contactHash } from "./hosted.mjs";

const owner = "+12025550100";
const query = {action:"scan", business:"Example Cafe", address:"123 Test St, Example City", keyword:"coffee"};
const instant = Date.parse("2026-01-18T12:04:00Z");
class FixtureClock extends Date { static now() { return instant; } }

// Exercise the standalone function Keiki receives without loading contact data, a key or a live service.
const source = await buildHostedTool(contactHash(owner));
const run = runInNewContext("(" + source + ")", {crypto:webcrypto, TextEncoder, Date:FixtureClock, AbortSignal});

function fakeHost({mismatchedPos} = {}) {
  const state = new Map();
  const submitted = new Map();
  const counts = {fetch:0, secret:0};
  const shop = {type:"maps_search", title:query.business, address:query.address, place_id:"sample-shop",
    latitude:40, longitude:-74, rank_group:1, rating:{value:4.7,votes_count:127},category:"Cafe"};

  function listings(pos) {
    if (pos === "Lookup") return [shop];
    const size = pos === "E" ? 20 : pos === "NW" ? 4 : 5;
    return Array.from({length:size}, (_,i) => {
      const rank = i + 1;
      if ((pos === "Shop" && rank === 1) || (pos === "W" && rank === 4)) return {...shop,rank_group:rank};
      const other = {type:"maps_search", title:"Example shop " + rank, place_id:"sample-" + rank, rank_group:rank};
      if (rank === 1) Object.assign(other,{latitude:999,longitude:"-74",rating:{value:8,votes_count:-2},
        address:"A".repeat(500),category:"B".repeat(200)});
      return other;
    }).reverse();
  }

  const ctx = {
    phone:owner, channel:{type:"imessage",isDirect:true},
    userState:{get:async k=>state.get(k),set:async (k,v)=>state.set(k,v)},
    secrets:{get:async name=>{
      assert.equal(name,"BLOCKRANK_MONID_API_KEY");
      counts.secret++;
      return "fixture-value";
    }},
    fetch:async (url,options)=>{
      counts.fetch++;
      const {origin,pathname} = new URL(url);
      assert.equal(origin,"https://api.monid.ai");
      assert.equal(options.redirect,"error");
      const body = options.body && JSON.parse(options.body);
      if (pathname === "/v1/inspect") {
        return Response.json({...body,price:{type:"PER_CALL",amount:{currency:"USD",value:0.002}}});
      }
      if (pathname === "/v1/run") {
        const id = options.headers["idempotency-key"];
        assert.equal(body.maxCost,0.002);
        assert.equal(body.provider,"dataforseo");
        assert.equal(body.endpoint,"/serp/google-maps");
        const isLookup = id.endsWith("-Lookup");
        assert.equal(body.input.body.depth,isLookup ? 5 : 20);
        if (!isLookup) assert.equal(body.input.body.max_crawl_pages,1);
        assert.ok(!submitted.has(id),"duplicate submitted in a completed scan");
        submitted.set(id,body);
        return Response.json({runId:id,status:"READY"});
      }
      assert.match(pathname,/^\/v1\/runs\//);
      const id = pathname.slice("/v1/runs/".length);
      const original = submitted.get(id);
      assert.ok(original);
      const pos = id.split("-").at(-1);
      const items = listings(pos);
      return Response.json({...original,runId:id,createdAt:new Date(instant).toISOString(),status:"COMPLETED",
        cost:{currency:"USD",value:0.002},providerResponse:{httpStatus:200},
        output:[{type:"maps",keyword:pos === mismatchedPos ? "unrelated" : original.input.body.keyword,items}]});
    }
  };
  return {ctx,counts,submitted};
}

test("hosted owner and group gates block scans and saved results before accessing credentials", async () => {
  const {ctx,counts} = fakeHost();
  for (const caller of [{...ctx,phone:"+12025550101"},{...ctx,channel:{type:"imessage",isDirect:false}}]) {
    for (const action of ["scan","last"]) {
      assert.equal((await run({...query,action,phone:owner},caller)).state,"owner_only");
    }
  }
  assert.deepEqual(counts,{fetch:0,secret:0});
});

test("hosted limits reject an insufficient or excessive allowance without contacting Monid", async () => {
  const {ctx,counts} = fakeHost();
  for (const limit_cents of [0,1.99,5.01,-1,"5"]) {
    assert.equal((await run({...query,limit_cents},ctx)).state,"budget");
  }
  assert.deepEqual(counts,{fetch:0,secret:0});
});

test("hosted scan distinguishes exact ranks and both exclusion bounds, then reuses the report for free", async () => {
  const {ctx,counts,submitted} = fakeHost();
  assert.equal((await run({action:"last"},ctx)).state,"no_saved_report");
  const report = await run({...query,limit_cents:2},ctx);
  const ranks = Object.fromEntries(report.points.map(p=>[p.pos,p.value]));
  assert.equal(report.queries_completed,9);
  assert.equal(report.checked_count,8);
  assert.equal(report.cost_usd,0.02);
  assert.deepEqual(ranks,{NW:"?",N:">5",NE:">5",W:"#4",Shop:"#1",E:">20",SW:">5",S:">5",SE:">5"});
  assert.equal(submitted.size,10);
  const requestsAfterScan = counts.fetch;
  const duplicate = await run({...query,business:"  Example   Cafe  "},ctx);
  const last = await run({action:"last"},ctx);
  for (const cached of [duplicate,last]) {
    assert.equal(cached.saved,true);
    assert.equal(cached.sampled_at,report.sampled_at);
    assert.deepEqual(cached.points,report.points);
  }
  assert.equal(counts.fetch,requestsAfterScan);
});

test("hosted map coordinates and ordered listing rows are bound to valid receipts", async () => {
  const {ctx,submitted} = fakeHost({mismatchedPos:"S"});
  const {points} = await run(query,ctx);
  const byPos = Object.fromEntries(points.map(p=>[p.pos,structuredClone(p)]));
  for (const [id,request] of submitted) {
    const pos=id.split("-").at(-1);
    if (pos !== "Lookup") {
      const coords=request.input.body.location_coordinate.split(",").slice(0,2).map(Number);
      assert.deepEqual(byPos[pos].coords,coords);
    }
  }
  assert.deepEqual(byPos.Shop.rows[0],[1,"Example Cafe","sample-shop",40,-74,4.7,127,query.address,"Cafe"]);
  assert.deepEqual(byPos.E.rows.map(row=>row[0]),Array.from({length:20},(_,i)=>i+1));
  assert.deepEqual(byPos.E.rows[0].slice(3,7),[null,null,null,null]);
  assert.deepEqual(byPos.E.rows[0].slice(7),["A".repeat(420),"B".repeat(160)]);
  assert.deepEqual(byPos.E.rows[1].slice(3),[null,null,null,null,null,null]);
  assert.equal(byPos.NW.value,"?");
  assert.equal(byPos.NW.rows.length,4,"a valid short page still documents its observed listings");
  assert.deepEqual(byPos.S.rows,[],"a wrong-keyword page cannot supply listing details");
  assert.equal(byPos.S.value,"?");
});

test("one instruction runs the scanner and the offline renderer, then exports with no new requests", async t => {
  const {readFile, mkdtemp, rm} = await import("node:fs/promises");
  const {fileURLToPath} = await import("node:url");
  const {tmpdir} = await import("node:os");
  const {join} = await import("node:path");
  const {spawnSync} = await import("node:child_process");
  const prompt = await readFile(new URL("../AGENT.md",import.meta.url),"utf8");
  const code = prompt.match(/^```javascript\n([\s\S]+?)\n```$/m)?.[1];
  assert.ok(code);
  const cwd = await mkdtemp(join(tmpdir(),"blockrank-test-"));
  t.after(()=>rm(cwd,{recursive:true,force:true}));
  const {ctx,counts,submitted} = fakeHost();
  const observed = [];
  const render = fileURLToPath(new URL("report_render.py",import.meta.url));
  const calls = [];
  const host = {
    blockrank_maps: async input=>{
      calls.push(input.action);
      return run(input,ctx);
    },
    exec: async ({command})=>{
      const m = command.match(/^\/home\/daytona\/\.blockrank-visual-v1\/blockrank-render-v1 (png|pdf|csv|plan|trend|rivals|html|analytics|profile|portfolio|keywords|audit) ([a-zA-Z0-9_.%~-]+)$/);
      assert.ok(m,"expected one fixed renderer and a single encoded argument");
      observed.push(m[1]);
      const output = spawnSync("python3",[render,m[1],m[2]],{cwd,encoding:"utf8"});
      assert.equal(output.status,0,output.stderr);
      return {exitCode:output.status,stdout:output.stdout};
    }
  };
  const show=(INPUT,FORMATS,keiki=host)=>runInNewContext("("+code+")()",{INPUT,FORMATS,keiki});
  const first=await show(query,["png"]);
  assert.equal(first.files.length,1);
  assert.match(first.files[0].caption,/#1 at the shop. #4 half a mile west./);
  const billed=counts.fetch;
  const details=await show({action:"last"},["pdf","csv"]);
  assert.equal(details.files.length,2);
  for (const file of [...first.files,...details.files]) {
    assert.match(file.path,/^BlockRank-[0-9a-f]{14}\.(png|pdf|csv)$/);
    assert.equal((await readFile(join(cwd,file.path))).length,file.bytes);
    assert.equal(file.saved,file.type!=="png");
  }
  const blocked=await show(query,["png"],{...host,blockrank_maps:async()=>({state:"owner_only"})});
  assert.equal(blocked.state,"owner_only");
  assert.equal(blocked.files,undefined);
  const saved=await show({action:"last"},["plan","trend","rivals"]);
  assert.equal(saved.files.length,0);
  assert.equal(saved.notes.length,3);
  assert.equal(saved.unrendered,undefined);
  assert.match(saved.notes[1].answer,/First comparable result/);
  for (const n of saved.notes) {
    assert.ok(n.answer && n.stamp && n.saved);
    assert.equal(n.samples,1);
  }
  const extra=["html","analytics","profile","portfolio","keywords","audit"];
  const more=await show({action:"last",brand:"Example Studio"},extra);
  assert.equal(more.files.length,2);
  assert.equal(more.notes.length,4);
  assert.equal(more.unrendered,undefined);
  const html=await readFile(join(cwd,more.files[0].path),"utf8");
  assert.match(html,/Example Studio/);
  assert.equal((html.match(/name=pin/g)||[]).length,9);
  assert.match((await readFile(join(cwd,more.files[1].path),"utf8")),/spacing_miles/);
  assert.deepEqual(observed,["png","pdf","csv","plan","trend","rivals",...extra]);
  assert.deepEqual(calls,["scan","last","last","last"]);
  assert.equal(submitted.size,10);
  assert.equal(counts.fetch,billed);
});
