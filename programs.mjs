import { readFile } from "node:fs/promises";

// These helpers are serialized into the Keiki Executor. All external calls go through
// the connected Monid source so its OAuth identity, Ask policy and wallet still apply.
function unpack(value) {
  for (let n = 0; value && n < 8; n++) {
    if (typeof value === "string") {
      try { value = JSON.parse(value); } catch { return {error:value.slice(0,250)}; }
    } else if (value.runId || value.price || value.error || value.actionId || value.action_id || value.approvalId ||
               value.status && !["ok","success"].includes(String(value.status).toLowerCase())) {
      return value;
    } else if (value.structuredContent && Object.keys(value.structuredContent).length) {
      value = value.structuredContent;
    } else if (value.content?.some(t => t.type === "text")) {
      value = value.content.find(t => t.type === "text").text;
    } else if (value.data != null) {
      value = value.data;
    } else if (value.result != null) {
      value = value.result;
    } else break;
  }
  return value ?? {};
}

function outcome(pos, value) {
  const r = unpack(value);
  const status = String(r.status ?? r.code ?? r.type ?? r.error?.code ?? "");
  const action = r.actionId ?? r.action_id ?? r.approvalId ?? r.action?.id ?? r.error?.action_id;
  const hasApproval = /^(?:approval_requested|approval_required|needs_approval|pending_approval|awaiting_approval)$/i.test(status);
  if (hasApproval || action && !status) return {pos,state:"pending_approval",action_id:action ?? r.id ?? null,
                           epoch:r.epoch ?? r.approvalEpoch ?? r.action?.epoch ?? null};
  if (r.runId && /^(READY|RUNNING|STOPPING|COMPLETED|FAILED|BLOCKED|TIMED_OUT|STOPPED)$/.test(status)) {
    const reason = r.reason ?? r.providerResponse?.error ?? r.error?.message;
    return {pos,state:status,run_id:r.runId,...(reason ? {reason:typeof reason === "string" ?
      reason.slice(0,300) : JSON.stringify(reason).slice(0,300)} : {}),...(r.hints ? {hints:r.hints} : {})};
  }
  return {pos,state:"unverified",error:String(r.reason ?? r.error?.message ?? r.error ?? (status || "No run receipt")).slice(0,300)};
}

function validRunId(id) {
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw Error("Invalid Monid run ID.");
  return id;
}

async function getRun(id) {
  validRunId(id);
  const r = unpack(await tools["tools.monid.org.default.monid_get_run"]({runId:id}));
  if (r.runId !== id) throw Error("Monid did not return the requested run ID.");
  return r;
}

async function checkPrice(input, count) {
  const age = Date.now() - Date.parse(input.started_at);
  if (!Number.isFinite(age) || age < -60000 || age >= 7 * 86400000)
    throw Error("This operation is outside the original idempotency window. No search was started.");
  const r = unpack(await tools["tools.monid.org.default.monid_inspect"]({provider:"dataforseo",endpoint:"/serp/google-maps"}));
  const p = r.price;
  if (p?.type !== "PER_CALL" || p.amount?.currency !== "USD" || !Number.isFinite(p.amount.value)
      || p.amount.value < 0 || p.amount.value > 0.002) throw Error("Fixed one-page price unavailable or above 0.2 cents.");
  // A provider could raise its price up to maxCost after inspection. Check that ceiling.
  if (!Number.isFinite(input.approved_usd) || input.approved_usd < count * 0.002)
    throw Error("The lookup plus nine positions require approval for up to $0.020.");
}

function held(pos, input) {
  // A pending native approval resumes as the exact original call in Keiki.
  // A previous terminal failure never creates a replacement call in this operation.
  const prior = input.hold?.[pos];
  return prior ? {pos,state:"held",detail:String(prior).slice(0,160)} : null;
}

async function lookupStage(input) {
  const plan = await run({...input, action:"lookup"});
  if (input.lookup_run_id) return outcome("Lookup", await getRun(input.lookup_run_id));
  const waiting = held("Lookup",input);
  if (waiting) return waiting;
  await checkPrice(input,10);
  return outcome("Lookup",await tools["tools.monid.org.default.monid_run"](plan.call.args));
}

async function gridStage(input) {
  const lookup = await getRun(input.lookup_run_id);
  if (lookup.status !== "COMPLETED") return outcome("Lookup",lookup);
  const plan = await run({...input, action:"grid",lookup});
  if (plan.state !== "grid") return plan;
  const ids = input.run_ids ?? {};
  if (plan.calls.some(c => !ids[c.pos] && !held(c.pos,input))) await checkPrice(input,10);
  const all = await Promise.allSettled(plan.calls.map(async ({pos,args}) => {
    if (ids[pos]) return outcome(pos,await getRun(ids[pos]));
    const waiting = held(pos,input);
    if (waiting) return waiting;
    return outcome(pos,await tools["tools.monid.org.default.monid_run"](args));
  }));
  return {state:"grid_dispatch",listing:plan.listing, pins:all.map((result,i) =>
    result.status === "fulfilled" ? result.value : outcome(plan.calls[i].pos,
      typeof result.reason === "string" ? result.reason : (result.reason?.message ?? result.reason)))};
}

async function reportStage(input) {
  const lookup = await getRun(input.lookup_run_id);
  if (lookup.status !== "COMPLETED") return outcome("Lookup",lookup);
  const ids = input.run_ids ?? {};
  const allowed = ["NW","N","NE","W","Shop","E","SW","S","SE"];
  if (Object.keys(ids).some(pos => !allowed.includes(pos))) throw Error("Unknown grid position.");
  const supplied = Object.entries(ids).filter(([,id]) => id != null);
  const unique = new Set(supplied.map(([,id]) => validRunId(id)));
  if (unique.size !== supplied.length || unique.has(input.lookup_run_id)) throw Error("A receipt was supplied more than once.");
  const fetched = await Promise.allSettled(supplied.map(([,id]) => getRun(id)));
  const runs = fetched.filter(r=>r.status==="fulfilled").map(r=>r.value);
  return run({...input, action:"report",lookup,runs});
}

export async function makePrograms() {
  const source = (await readFile(new URL("./scan-tool.js",import.meta.url),"utf8")).trim();
  // End at the return for the chosen phase. No second implementation of validation,
  // coordinates, receipt matching or spend keys is maintained in the Executor code.
  function until(marker) {
    const start = source.indexOf(marker);
    if (start < 0) throw Error("Scan helper's phase marker changed: " + marker);
    return source.slice(0,source.indexOf("\n", start)) + "\n}";
  }
  const lookupPlan = until('if (input.action === "lookup") return');
  const gridPlan = until('if (input.action === "grid") return');
  function program(helper, common, stage) {
    return ["async () => {","const input = {};",helper,...common.map(f=>f.toString()),
            stage.toString(),"return " + stage.name + "(input);","}"].join("\n");
  }
  const readers = [unpack,outcome,validRunId,getRun];
  const writers = [...readers,checkPrice,held];
  return {lookup:program(lookupPlan,writers,lookupStage),grid:program(gridPlan,writers,gridStage),
          report:program(source,readers,reportStage)};
}
