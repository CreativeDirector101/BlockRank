import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { buildDeployment } from "./keiki.mjs";
import { schema as mapsSchema } from "./one-text/hosted.mjs";

test("fresh isolated hosted agent with the approved Monid connection", async () => {
  const plan = await buildDeployment();
  const second = await buildDeployment();
  assert.notEqual(plan.external_ref, second.external_ref);
  assert.match(plan.external_ref, /^blockrank-[0-9a-f-]{36}$/);
  assert.equal(plan.agent.name, "BlockRank");
  assert.equal(plan.agent.model, "google/gemini-3.8-flash");
  assert.equal(plan.agent.harness, "flue");
  assert.deepEqual(plan.agent.features, { sandbox: true, mcp: true, loops: true, subagents: false, auto: false });
  assert.equal("channels" in plan, false);
  assert.deepEqual(plan.mcp_connections, [
    { name: "Monid", endpoint: "https://mcp.monid.ai/v1", auth_mode: "oauth", default_permission: "deny" }
  ]);
  const systemPrompt = await readFile(new URL("./AGENT.md", import.meta.url), "utf8");
  assert.equal(plan.agent.system_prompt, systemPrompt);
});

test("default iMessage instructions match the hosted scan interface", async () => {
  const {agent}=await buildDeployment();
  const primary=agent.system_prompt.split("## Serial Monid fallback")[0];
  assert.match(primary,/`blockrank_maps`/);
  assert.doesNotMatch(primary,/`blockrank_scan`/);
  for (const key of ["business","address","keyword","limit_cents"]) {
    assert.ok(key in mapsSchema.properties);
    assert.ok(primary.includes("`"+key+"`"));
  }
  for (const action of ["scan","last"]) {
    assert.ok(mapsSchema.properties.action.enum.includes(action));
    assert.ok(primary.includes('action:"'+action+'"'));
  }
  assert.equal(mapsSchema.properties.limit_cents.maximum,5);
});

test("iMessage prompt requires same-turn evidence and a short, local-time result even with old rankings in the thread", async () => {
  const {agent}=await buildDeployment();
  const primary=agent.system_prompt.split("## Serial Monid fallback")[0];
  assert.match(primary,/blockrank_maps.*IN THIS TURN/);
  assert.match(primary,/repeated “where does it rank/);
  assert.match(primary,/Saved.*original date and time/);
  assert.match(primary,/America\/New_York/);
  assert.match(primary,/No emoji grid/);
  assert.match(primary,/all nine.*named direction/);
  assert.match(agent.system_prompt.slice(-550),/Never give a ranking from conversation history/);
});

test("unsupported commands cannot send a deployment request", () => {
  for (const command of ["deploy", "bootstrap", "policy"]) {
    const result = spawnSync(process.execPath, ["keiki.mjs", command], {
      cwd: new URL(".", import.meta.url), encoding: "utf8"
    });
    assert.equal(result.status, 2);
  }
});

test("deployed prompt executes one scoped scan and reports only verified Monid receipts", async t => {
  const prompt = (await buildDeployment()).agent.system_prompt;
  const program = prompt.match(/^```js\n([\s\S]+?)\n```$/m)?.[1];
  assert.ok(program, "deployment must include the native scan program");
  const fixture = JSON.parse(await readFile(new URL("./examples/williamsburg.json", import.meta.url)));
  const q = {request_id:"message-91",started_at:"2026-12-11T20:40:00Z",approved_usd:0.02,
    business:fixture.business,address:"254 S 2nd St, Brooklyn, NY 11211",keyword:"pizza",location_name:"United States"};
  const site = fixture.runs.Shop.output[0].items.find(t => t.place_id === fixture.place_id);
  const query = q.business+", "+q.address;
  const lookup = {runId:"original-lookup",tag:q.request_id,status:"COMPLETED",provider:"dataforseo",
    endpoint:"/serp/google-maps",input:{body:{keyword:query,location_name:q.location_name,language_code:"en",depth:5}},
    cost:{currency:"USD",value:0.002},createdAt:"2026-12-11T20:40:01Z",providerResponse:{httpStatus:200},
    output:[{type:"maps",keyword:query,items:[{...site,latitude:fixture.lat,longitude:fixture.lon}]}]};
  const positions = Object.keys(fixture.runs);
  const ids = Object.fromEntries(positions.map(pos => [pos,"receipt-"+pos]));
  const receipts = {[lookup.runId]:lookup};
  for (const pos of positions) {
    receipts[ids[pos]] = {...fixture.runs[pos],runId:ids[pos],tag:q.request_id,createdAt:"2026-12-11T20:45:00Z"};
  }
  const charges = [];
  const tools = {
    "tools.monid.org.default.monid_inspect": async ({provider,endpoint}) => {
      assert.deepEqual([provider,endpoint],["dataforseo","/serp/google-maps"]);
      return {price:{type:"PER_CALL",amount:{currency:"USD",value:0.002}}};
    },
    "tools.monid.org.default.monid_run": async args => {
      charges.push(structuredClone(args));
      return {status:"approval_requested",action_id:"real-action"};
    },
    "tools.monid.org.default.monid_get_run": async ({runId}) => {
      assert.ok(receipts[runId]);
      return {content:[{type:"text",text:JSON.stringify(receipts[runId])}]};
    }
  };
  class Clock extends Date { static now() { return Date.parse("2026-12-11T20:46:00Z"); } }
  const invoke = (stage,extra={}) => {
    const encoded=JSON.stringify({...q,stage,...extra});
    return runInNewContext("("+program.replace("const q = {};",()=>"const q = "+encoded+";")+")()",{Date:Clock,tools});
  };
  const approval = await invoke("lookup");
  assert.equal(approval.action.action_id,"real-action");
  const gridArgs = {lookup_run_id:lookup.runId,dispatch:positions};
  await t.test("serial approvals preserve the original key, wait for pending work and reconcile superseded pins", async () => {
    await assert.rejects(invoke("plan",{...gridArgs,approved_usd:0.001}),/approval/);
    const settled={Shop:ids.Shop};
    const retryable={state:"superseded",unexecuted:true,uncharged:true,no_other_match:true};
    const typedHolds={NW:{state:"failed"},N:retryable};
    const plan=await invoke("plan",{...gridArgs,run_ids:settled,held:typedHolds});
    for (const stage of ["plan","grid"]) {
      for (const hold of ["action-7",{state:"pending"},{state:"executing"},{state:"unknown"}]) {
        const waiting=await invoke(stage,{...gridArgs,run_ids:settled,held:{NW:hold}});
        assert.equal(waiting.state,"wait_for_action");
      }
    }
    for (const hold of [{state:"superseded"},{...retryable,no_other_match:false},{state:"declined"},{state:"completed"}]) {
      const remaining=await invoke("plan",{...gridArgs,held:{N:hold}});
      assert.ok(remaining.calls.every(c=>c.pos!=="N"));
    }
    assert.equal(plan.state,"planned");
    assert.equal(charges.length,1,"planning must only read receipts and pricing");
    const eligible=positions.filter(pos=>pos!=="Shop" && pos!=="NW");
    assert.deepEqual(Array.from(plan.calls,c=>c.pos),eligible);
    const wrapper=Array.from(prompt.matchAll(/^```js\n([\s\S]+?)\n```$/gm))[1][1];
    const proposals=[];
    const gate={mcp_execute:async ({code,connections,approval_reason})=>{
      assert.equal(connections,"workspace");
      assert.match(approval_reason,/\$0\.002/);
      const guardedTools={"tools.monid.org.default.monid_run":async args=>{
        proposals.push(structuredClone(args));
        return {status:"approval_requested",action_id:args.idempotencyKey};
      }};
      return runInNewContext("("+code+")()",{tools:guardedTools});
    }};
    const propose=p=>runInNewContext("("+wrapper.replace("const plan = null;",
      ()=>"const plan = "+JSON.stringify(p)+";")+")()",{keiki:gate});
    const first=await propose(plan);
    assert.equal(first.result.status,"approval_requested");
    assert.equal(proposals.length,1,"one proposal even when seven positions remain");
    assert.equal(first.pos,eligible[0]);
    assert.equal(proposals[0].idempotencyKey,"blockrank-"+q.request_id+"-"+first.pos);
    assert.equal(proposals[0].maxCost,0.002);
    assert.deepEqual(proposals[0].input,fixture.runs[first.pos].input);
    const beforeSupersession=await invoke("plan",{...gridArgs,run_ids:settled,held:{NW:{state:"failed"}}});
    assert.deepEqual(structuredClone(beforeSupersession.calls[0]),structuredClone(plan.calls[0]));
    const next=await invoke("plan",{...gridArgs,run_ids:{...settled,[first.pos]:ids[first.pos]},held:typedHolds});
    assert.equal((await propose(next)).pos,eligible[1]);
    const altered=structuredClone(plan);
    altered.calls[0].args.maxCost=0.2;
    await assert.rejects(propose(altered),/spending controls/);
    assert.equal(proposals.length,2,"invalid spending controls cannot start another call");
  });
  async function finishInSeparateTurns() {
    const completed={};
    for (const pos of positions) {
      const proposal=await invoke("grid",{...gridArgs,run_ids:{...completed}});
      assert.equal(proposal.pos,pos);
      completed[pos]=ids[pos];
    }
  }
  await finishInSeparateTurns();
  assert.equal(charges.length,10);
  assert.deepEqual(charges.map(call=>call.idempotencyKey),
    ["Lookup",...positions].map(pos=>"blockrank-"+q.request_id+"-"+pos));
  assert.ok(charges.every(call=>call.tag===q.request_id && call.maxCost===0.002));
  assert.deepEqual(charges[0].input,lookup.input);
  positions.forEach((pos,i)=>assert.deepEqual(charges[i+1].input,fixture.runs[pos].input));
  // Simulated replay uses identical keys and request bodies on the mocked paid boundary.
  await invoke("lookup"); await finishInSeparateTurns();
  assert.deepEqual(charges.slice(10),charges.slice(0,10));
  const report = (run_ids=ids) => invoke("report",{lookup_run_id:lookup.runId,run_ids});
  const full = await report();
  assert.equal(full.checked,9);
  assert.equal(full.queries_completed,9);
  const top=receipts[ids.E].output[0].items;
  const fifth=top.pop();
  const short=await report();
  assert.equal(short.queries_completed,9);
  assert.equal(short.checked,8);
  assert.equal(short.rows.find(r=>r.pos==="E").value,"?");
  assert.equal(short.rows.find(r=>r.pos==="E").returned_listings,4);
  top.push(fifth);
  assert.equal(full.cost_usd,0.020);
  assert.equal(full.rows.find(r=>r.pos==="E").first,"Da Francesco Pizza & Cucina");
  receipts[ids.Shop].status="FAILED"; receipts[ids.Shop].cost={currency:"USD",value:0};
  const partial = await report();
  assert.equal(partial.checked,8);
  assert.equal(partial.queries_completed,8);
  assert.equal(partial.rows.find(r=>r.pos==="Shop").value,"?");
  assert.equal(partial.cost_usd,0.018);
  receipts[ids.N].tag="different-message";
  const mixed = await report({...ids,E:ids.W});
  assert.equal(mixed.checked,5);
  for (const pos of ["Shop","E","W","N"]) assert.equal(mixed.rows.find(r=>r.pos===pos).value,"?");
  lookup.tag="different-message";
  assert.equal((await report()).state,"unverified_lookup");
  assert.equal(charges.length,20,"reports must never dispatch paid searches");
});
