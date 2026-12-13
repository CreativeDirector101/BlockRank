import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import {planner,layout} from "./scan.mjs";

import {appleScan} from "./apple.mjs";
import {aiSearch} from "./ai_search.mjs";
import {schedule,scheduleFields,scheduleActions} from "./schedule.mjs";
import {research} from "./research.mjs";

export function contactHash(number) {
  const digits = number.replace(/\D/g, "");
  if (!/^1\d{10}$/.test(digits)) throw Error("Use a US number with its country code.");
  return createHash("sha256").update("blockrank:" + digits).digest("hex");
}

export const schema = {
  type: "object",
  additionalProperties: false,
  properties: {
    action: {type:"string", enum:["scan","last","check",...scheduleActions]},
    ...scheduleFields,
    brand: {type:"string",maxLength:40},
    business: {type:"string", maxLength:220},
    address: {type:"string", maxLength:420},
    keyword: {type:"string", maxLength:700},
    size: {type:"integer", enum:[1,3,5]},
    spacing_miles: {type:"number",minimum:0.1,maximum:5},
    exclude: {type:"array",items:{type:"string",maxLength:4},maxItems:24},
    cut_corners: {type:"boolean"},
    limit_cents: {type:"number", minimum:0, maximum:5}
  },
  required: ["action"]
};

// The host provides the authenticated contact. An input field can never select a caller.
async function hosted(input, ctx, expectedPlace) {
  const digest = async text => {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, "0")).join("");
  };
  const digits = String(ctx.phone || "").replace(/\D/g, "");
  const caller = await digest("blockrank:" + digits);
  const grid=layout(input);
  const count=grid?.pins.length;
  const quote=count ? (count+Number(count<25))/5 : null;
  if (input.action === "check") {
    return {state:grid?"ready":"invalid_grid",data_ceiling_cents:5,quoted_max_cents:quote,
      locations:count,requires_saved_listing:count===25,
      apple_max_cents:count?(count+1)/10:null,ai_max_cents:1.2,per_ai_cents:.4,
      reviews_max_cents:.014,other_check_cents:.2,
      credential_configured: !!(await ctx.secrets.get("BLOCKRANK_MONID_API_KEY"))};
  }
  if (caller !== OWNER || ctx.channel?.isDirect === false || !/^\+?1\d{10}$/.test(ctx.phone)) {
    return {state: "owner_only", text: "Only the authorized iMessage contact can run or retrieve scans."};
  }
  if (input.action?.startsWith("schedule_")) return schedule(input,ctx,hosted,digest);
  if (input.action === "last") {
    const previous = await ctx.userState.get("blockrank_last");
    return previous ? {...previous, saved: true, ...(input.brand ? {report_brand:input.brand} : {})} : {state: "no_saved_report"};
  }
  if (input.action !== "scan") return {state: "invalid_action"};
  if (!grid) return {state:"invalid_grid",text:"Choose size 1, 3 or 5 and spacing from 0.1 to 5 miles. Keep the shop and omit only valid grid points."};
  const cents = input.limit_cents === undefined ? 5 : input.limit_cents;
  if (!Number.isFinite(cents) || cents < quote || cents > 5) {
    return {state:"budget",text:"This grid requires a "+quote+"¢ data allowance. The ceiling is 5¢."};
  }
  const fields = [input.business, input.address, input.keyword];
  if (fields.some(v => typeof v !== "string" || !v.trim()) || !/\d/.test(input.address)) {
    return {state: "missing_details", text: "Send a shop, street address with city and state, and one search term."};
  }
  const [business, address, keyword] = fields.map(s => s.trim().replace(/\s+/g, " "));
  const {size,spacing_miles,exclude}=grid;
  const query = {business,address,keyword,location_name:"United States",size,spacing_miles,exclude};
  const signatureFields=[caller,business,address,keyword];
  if (expectedPlace) {
    query.place_id=expectedPlace;
    signatureFields.push(expectedPlace);
  }
  if(size!==3 || spacing_miles!==.5 || exclude.length) signatureFields.push(size,spacing_miles,exclude);
  const signature = await digest(JSON.stringify(signatureFields).toLowerCase());
  const slot = "blockrank_" + signature.slice(0,32);
  const now = Date.now();
  const last = await ctx.userState.get(slot);
  const interval = 30 * 60 * 1000;
  // Reuse the same receipt keys during retries and duplicate delivery. The host clock
  // selects a common window even for concurrent first calls to the same query.
  let request = last?.request;
  if (!request || now - request.at >= interval) {
    const start = now - (now % interval);
    request = {at:now, id:signature.slice(0,40) + "-" + start,
      receivedAt:new Date(start).toISOString(), query};
    if (count===25) {
      // Only an authenticated contact's previously verified Maps storefront
      // can replace the lookup. Never trust a model-supplied point or place ID.
      const r=await ctx.userState.get("blockrank_last");
      const listing=r?.listing;
      const anchorAt=r?.anchor_at || r?.sampled_at;
      const age=now-Date.parse(anchorAt);
      const coords=r?.points?.find(p=>p.pos==="Shop")?.coords;
      const norm=s=>String(s).toLowerCase().replace(/['’]/g,"").replace(/[^\p{L}\p{N}]+/gu," ").trim();
      const street=s=>norm(s).replace(/\b(street|highway|road|avenue|boulevard)\b/g,
        v=>({street:"st",highway:"hwy",road:"rd",avenue:"ave",boulevard:"blvd"})[v]);
      if (!r?.queries_completed || !["complete","partial"].includes(r.state) ||
          (r.platform && r.platform!=="google") || !listing?.place_id || listing.place_id.startsWith("apple:") ||
          !(age>=0 && age<86400000) || norm(listing.business)!==norm(business) ||
          (expectedPlace && expectedPlace!==listing.place_id) ||
          street(address).split(" ").length<3 || !(street(listing.address)+" ").startsWith(street(address)+" ") ||
          !coords?.every(Number.isFinite) || !(Math.abs(coords[0])<=85 && Math.abs(coords[1])<=180))
        return {state:"budget",text:"A full 5×5 needs a matching saved Google storefront from the last day. With a new lookup, try 21 points without the four corners for up to 4.4¢."};
      request.anchor={cid:listing.cid,title:listing.business,address:listing.address,place_id:listing.place_id,latitude:coords[0],longitude:coords[1]};
      request.anchor_at=anchorAt;
    }
    await ctx.userState.set(slot, {request});
  } else if (last.report) {
    await ctx.userState.set("blockrank_last",last.report);
    return {...last.report, saved:true};
  }
  const token = await ctx.secrets.get("BLOCKRANK_MONID_API_KEY");
  if (typeof token !== "string" || !token) return {state:"credential_unavailable"};
  const event = {id:request.id, receivedAt:request.receivedAt, approvedMicros:Math.floor(cents*10000)};
  const analysis = await scan(request.query, event, {
    token, depth:count>9?5:20,anchor:request.anchor,fetchApi:(url, options) => ctx.fetch(url,options)
  });
  if (!analysis.points) return analysis;
  const {listing, queries_completed, top_three_count, cost_usd} = analysis;
  const points = analysis.points.map(p => {
    const five = p.items.length >= 5 && p.items.slice(0,5).every((v,i) => v.rank === i+1);
    let value = "?";
    if (p.rank !== null) value = "#" + p.rank;
    else if (p.checked) value = count>9 ? ">5" : ">20";
    else if (five) value = ">5";
    const rows = p.valid_page ? p.items.map(v=>[
      v.rank, v.title, v.place_id, v.lat, v.lng, v.rating, v.reviewCount, v.address, v.category
    ]) : [];
    return {pos:p.pos,row:p.row,col:p.col,rank:p.rank,value,verified:value !== "?",observed:p.timestamp,
      returned:p.items.length, leaders:p.items.slice(0,3).map(v=>[v.rank,v.title]), coords:p.coords, rows};
  });
  const checked_count = points.filter(p => p.verified).length;
  const rows=Array.from({length:size},(_,i)=>points.filter(p=>p.row===i).map(p=>p.pos+" "+p.value).join(" · "));
  const text = [listing.business + " · " + keyword,...rows.filter(Boolean),
    checked_count + "/" + count + " verified. ? = unverified."].join("\n");
  const report = {listing,keyword,size,spacing_miles,exclude,depth:count>9?5:20,
    ...(request.anchor_at ? {anchor_at:request.anchor_at}:{}),state:checked_count===count?"complete":"partial",
    text, queries_completed, checked_count, top_three_count, cost_usd,
    sampled_at:new Date(request.at).toISOString(), points, errors:analysis.errors};
  if (queries_completed === count) await ctx.userState.set(slot,{request,report});
  await ctx.userState.set("blockrank_last",report);
  return report;
}

// Emit a complete standalone Keiki function. Owner identifiers stay out of source control.
export async function buildHostedTool(ownerDigest) {
  if (!/^[a-f0-9]{64}$/.test(ownerDigest)) throw Error("Missing authorized contact digest.");
  const runner=await readFile(new URL("scan.mjs",import.meta.url),"utf8");
  const body = runner.slice(runner.indexOf("const catalog =")).replace("export async function scan", "async function scan");
  if (!body.includes("async function scan")) throw Error("Cannot assemble Monid runner.");
  return compact([
    "async function run(input, ctx) {",
    "const OWNER = " + JSON.stringify(ownerDigest) + ";",
    "const plan = " + planner.trim() + ";",
    body.trim(),
    schedule.toString(),
    hosted.toString(),
    "return await hosted(input, ctx);",
    "}"
  ].join("\n"));
}

// The service permits 24,000 characters per tool. Keep line breaks and literal text.
// The planner's legacy text output is unused here. The hosted mapping builds its own.
function compact(source) {
  const noText = source.replace(/  const outside = ">" \+ depth;[\s\S]*?(?=  return \{state:checked)/,'')
    .replace(/,\s*text:\[shop\.title \+ " · "[\s\S]*?\.join\("\\n"\)\};/,'};');
  const lines=noText.replace(/\/\*\*[\s\S]*?\*\//g,'').split('\n')
    .map(l=>l.trim()).filter(l=>l && !l.startsWith('//'));
  return lines.map(line=>line.startsWith("const OWNER = ") ? line : line.split(/("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\x60[^\x60]*\x60|\/(?:[^\/\\]|\\.)+\/[gius]*)/g)
    .map((s,i)=>i%2 ? s : s.replace(/ *([=><,{}()?:;\[\]]) */g,'$1')).join('')).join('\n');
}

async function appleEntry(input, ctx) {
  if(input.action==="check")return {state:"ready",credential_configured:!!await ctx.secrets.get("BLOCKRANK_MONID_API_KEY"),data_ceiling_cents:5};
  if (!/^\+?1\d{10}$/.test(ctx.phone)||ctx.channel?.isDirect===false)
    return {state:"owner_only",text:"Only the authorized iMessage contact can run this scan."};
  const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode("blockrank:"+ctx.phone.replace("+","")));
  if(Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,"0")).join("")!==OWNER)
    return {state:"owner_only",text:"Only the authorized iMessage contact can run this scan."};
  if (input.action==="apple")return appleScan(input,ctx);
  return {state:"invalid_action"};
}
async function checksEntry(input,ctx) {
  if(input.action==="check")return {state:"ready",credential_configured:!!await ctx.secrets.get("BLOCKRANK_MONID_API_KEY"),data_ceiling_cents:5};
  if(input.action==="ai"||input.action==="ai_last")return aiSearch(input,ctx,OWNER);
  return research(input,ctx,OWNER);
}
export async function buildTools(ownerDigest) {
  const google=await buildHostedTool(ownerDigest);
  const pieces=(func,...helpers)=>[
    "async function run(input, ctx) {",'const OWNER = "'+ownerDigest+'";',
    ...helpers.map(h=>h.toString()),func.toString(),"return await "+func.name+"(input, ctx);","}"].join("\n");
  const inputs=(actions,keys,extra={})=>({type:"object",additionalProperties:false,required:["action"],
    properties:{action:{type:"string",enum:["check",...actions]},
      ...Object.fromEntries(keys.map(k=>[k,schema.properties[k]])),...extra}});
  return [
    {name:"blockrank_maps",source:google,inputSchema:schema,
     description:"Owner-only Google Maps grids, free estimates and saved reports across Maps providers. Use scan for a Google request, last for saved detail, check for quotes. Only schedule_* can manage opt-in schedules. Max 5¢ in Monid data per scan."},
    {name:"blockrank_apple",source:pieces(appleEntry,layout,appleScan),
     inputSchema:inputs(["apple"],["business","address","keyword","size","spacing_miles","cut_corners","exclude","limit_cents"]),
     description:"Only for an explicit owner request for Apple Maps. Action apple verifies the shop, scans the grid and saves the report. Maximum 2.6¢ in Monid data. Action check is free."},
    {name:"blockrank_research",source:pieces(checksEntry,aiSearch,research),
     inputSchema:inputs(["ai","ai_last","reviews","suggest","citations","local"],["business","address","keyword","limit_cents"],
       {engine:{type:"string",enum:["all","chatgpt","gemini","google"]}}),
     description:"Only on explicit owner request for an AI name check, live review summary, Google suggestions, citation candidates or Local Finder for the saved shop. AI up to 1.2¢. Others up to 0.2¢ per action. The ai_last and check actions make no searches."}
  ];
}
