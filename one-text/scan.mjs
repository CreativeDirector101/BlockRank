import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

// Keep the legacy serial planner intact. Adapt only geometry, the optional
// previously verified listing and totals for the one-text runner at build time.
const verifier = await readFile(new URL("../scan-tool.js", import.meta.url), "utf8");
function adapt(source) {
  function edit(from,to) {
    const prior = source;
    source = source.replace(from,()=>to);
    if (source === prior) throw Error("Review changes to the shared scan planner.");
  }
  edit(/const positions = .*;/, "const {pins,size,spacing_miles}=ctx.grid;");
  edit("  const source = page(identity, lookupBody);",
       "  let shop = ctx.anchor;\n  if (!shop) {\n  const source = page(identity, lookupBody);");
  edit("const shop = matches[0];","shop = matches[0];\n  }");
  edit('if (input.action === "grid") return', 'if(typeof shop.cid==="string" && /^[0-9]+$/.test(shop.cid)) listing.cid=shop.cid; if (input.action === "grid") return');
  edit("804.672 / 111195","spacing_miles * 1609.344 / 111195");
  edit("positions.map((pos,i) => {","pins.map(({pos,row,col}) => {");
  edit("1 - Math.floor(i / 3)","(size-1)/2 - row");
  edit("i % 3 - 1","col - (size-1)/2");
  edit("const matchedReceipts = [identity];","const matchedReceipts = identity ? [identity] : [];");
  edit("r.runId !== identity.runId","r.runId !== identity?.runId");
  edit("checked === 9","checked === pins.length");
  edit("matchedReceipts.length === 10","matchedReceipts.length === pins.length + Number(!!identity)");
  edit(/cells\.slice\(0,3\)[\s\S]*?checked \+ "\/9 verified\./, 'cells.join(" · "),checked + "/" + pins.length + " verified.');
  return source;
}
export const planner = adapt(verifier);
const plan = runInNewContext("(" + planner + ")");
export {layout};
const catalog = {provider: "dataforseo", endpoint: "/serp/google-maps"};
const origin = "https://api.monid.ai";
const feeMicros = 2_000;
const scanLimitMicros = 50_000;
const active = new Set(["READY", "RUNNING", "STOPPING"]);

function layout({size=3,spacing_miles=.5,exclude=[],cut_corners=false}) {
  if (![1,3,5].includes(size) || !Number.isFinite(spacing_miles) ||
      spacing_miles<.1 || spacing_miles>5 || typeof cut_corners!=="boolean" ||
      (cut_corners && size!==5) || !Array.isArray(exclude) || exclude.length>=size*size)
    return null;
  const skip=new Set(exclude);
  if (cut_corners) for(const k of ["N2W2","N2E2","S2W2","S2E2"]) skip.add(k);
  const mid=(size-1)/2,pins=[],excluded=[];
  for(let row=0;row<size;row++) for(let col=0;col<size;col++) {
    const pos=["N2","N","","S","S2"][row-mid+2]+["W2","W","","E","E2"][col-mid+2] || "Shop";
    if (skip.has(pos)) excluded.push(pos);
    else pins.push({pos,row,col});
  }
  if (skip.has("Shop") || skip.size!==excluded.length) return null;
  return {size,spacing_miles,exclude:excluded,pins};
}

/**
 * Run under a restricted Monid credential injected by a trusted host. The caller must
 * bind event.id, event.receivedAt and event.approvedMicros to the original inbound
 * message. They are separate from the model-supplied fields and must survive retries.
 * The host should supply only a host-bound token or placeholder, never user input.
 */
export async function scan(query, event, {
  token, depth = 5, anchor, fetchApi = fetch, now = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms))
}) {
  if (!token) throw Error("BlockRank's Monid credential is unavailable.");
  if (typeof event?.id !== "string" || !/^[A-Za-z0-9_.:-]{1,128}$/.test(event.id))
    throw Error("Missing original message ID.");
  function checkWindow() {
    const age = now() - Date.parse(event.receivedAt);
    if (!Number.isFinite(age) || age < 0 || age >= 7 * 86400_000)
      throw Error("This request is outside the safe replay window.");
  }
  checkWindow();
  const gridSpec=layout(query);
  if (!gridSpec) throw Error("Invalid grid.");
  const maxCalls=gridSpec.pins.length+Number(!anchor);
  if (!Number.isSafeInteger(event.approvedMicros) ||
      Math.min(event.approvedMicros, scanLimitMicros) < maxCalls * feeMicros)
    throw Error("Insufficient authorization for the complete scan.");
  const {business, address, keyword, location_name, place_id} = query;
  const request = {business, address, keyword, location_name, place_id,
                   request_id: event.id, started_at: event.receivedAt};
  const config = {blockrankDepth:depth,grid:gridSpec,anchor};
  const lookupPlan = await plan({...request, action: "lookup"}, config);
  const headers = {authorization: "Bearer " + token, "content-type": "application/json"};

  async function json(path, body, key) {
    const response = await fetchApi(origin + path, {
      method: body ? "POST" : "GET",
      headers: key ? {...headers, "idempotency-key": key} : headers,
      ...(body ? {body: JSON.stringify(body)} : {}),
      redirect: "error",
      signal: AbortSignal.timeout(30_000)
    });
    if (response.ok) return response.json();
    // Some non-2xx provider responses carry a completed, billable Monid receipt.
    if (key) {
      const receipt = await response.json().catch(() => null);
      if (typeof receipt?.runId === "string") return receipt;
    }
    const failure = Error("Monid returned HTTP " + response.status + ".");
    failure.status = response.status;
    throw failure;
  }

  async function confirmScanPrice() {
    const listing = await json("/v1/inspect", catalog);
    const p = listing?.price;
    if (listing.provider !== catalog.provider || listing.endpoint !== catalog.endpoint ||
        p?.type !== "PER_CALL" || p.amount?.currency !== "USD" ||
        !Number.isFinite(p.amount.value) || p.amount.value < 0 || p.amount.value > feeMicros/1e6)
      throw Error("The Maps endpoint did not confirm its one-page price within the limit.");
  }

  // The fixed maxCost also protects each leg if the price changes after inspection.
  async function executePoint(call) {
    const {input, tag, idempotencyKey} = call.args;
    async function submit() {
      checkWindow();
      return json("/v1/run", {...catalog, input, maxCost: feeMicros/1e6, tag}, idempotencyKey);
    }
    let submission;
    try {
      submission = await submit();
    } catch (error) {
      // Delivery can fail after Monid has charged. Reuse the exact same run/charge.
      if (error.status === 429 || error.status >= 500 || error instanceof TypeError ||
          ["TimeoutError", "AbortError"].includes(error.name)) {
        await sleep(1000);
        submission = await submit();
      } else {
        throw error;
      }
    }
    const id = submission?.runId;
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(id))
      throw Error("Monid did not return a valid run ID.");
    const path = "/v1/runs/" + encodeURIComponent(id);
    for (let poll = 0; poll < 8; poll++) {
      const receipt = await json(path);
      if (receipt?.runId !== id) throw Error("Monid returned a different receipt.");
      if (!active.has(receipt.status)) return receipt;
      if (poll < 7) await sleep(Math.min(1000 * (poll + 1), 4000));
    }
    throw Error("Monid is still processing the run.");
  }

  function reason(error) {
    // A network exception could include request internals. Return only controlled text.
    const known = ["The Maps endpoint did not confirm its one-page price within the limit.",
      "This request is outside the safe replay window.",
      "Monid did not return a valid run ID.", "Monid returned a different receipt.",
      "Monid is still processing the run."];
    return known.includes(error?.message) || /^Monid returned HTTP \d{3}\.$/.test(error?.message)
      ? error.message : "Monid did not return a readable response.";
  }

  let lookup;
  try {
    await confirmScanPrice();
    if (!anchor) lookup = await executePoint(lookupPlan.call);
  } catch (error) {
    return {state: "unverified_lookup", queries_completed: 0, checked_count: 0, text: reason(error)};
  }
  const grid = await plan({...request, action: "grid", lookup}, config);
  if (grid.state !== "grid") return {...grid, queries_completed: 0, checked_count: 0};
  const receipts = [];
  const errors = {};
  await Promise.all(grid.calls.map(async call => {
    try {
      receipts.push(await executePoint(call));
    } catch (error) {
      errors[call.pos] = reason(error);
    }
  }));
  const report = await plan({...request, action: "report", lookup, runs: receipts}, config);
  const queriesCompleted = report.points.filter(point => point.valid_page).length;
  const {size,spacing_miles,exclude,pins}=gridSpec;
  report.points.forEach((p,i)=>Object.assign(p,pins[i]));
  return {...report,size,spacing_miles,exclude,queries_completed:queriesCompleted,errors};
}
