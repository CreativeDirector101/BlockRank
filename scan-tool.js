async function run(input, ctx) {
  // Shared planner and receipt verifier for the three Keiki programs.
  const endpoint = "/serp/google-maps";
  const fee = 0.002;
  const positions = ["NW", "N", "NE", "W", "Shop", "E", "SW", "S", "SE"];
  function field(value, label, limit) {
    if (typeof value !== "string" || !value.trim() || value.trim().length > limit) {
      throw new Error("Supply a valid " + label + ".");
    }
    return value.trim();
  }

  const token = field(input.request_id, "original request ID", 128);
  if (!/^[A-Za-z0-9_.:-]+$/.test(token)) throw new Error("Invalid original request ID.");
  const business = field(input.business, "business name", 220);
  const address = field(input.address, "street address", 420);
  const keyword = field(input.keyword, "search phrase", 700);
  const country = field(input.location_name ?? "United States", "Monid country name", 100);
  const since = Date.parse(input.started_at);
  if (!Number.isFinite(since)) throw new Error("Supply the original request timestamp.");
  const depth = ctx?.blockrankDepth ?? 5;
  if (depth !== 5 && depth !== 20) throw new Error("Unsupported Maps search depth.");

  function call(pos, body) {
    return {pos, args: {provider: "dataforseo", endpoint, input: {body}, maxCost: fee,
                        idempotencyKey: "blockrank-" + token + "-" + pos, tag: token}};
  }
  const lookupBody = {keyword: business + ", " + address, location_name: country,
                      language_code: "en", depth: 5};
  const lookupCall = call("Lookup", lookupBody);
  if (input.action === "lookup") return {state: "lookup", call: lookupCall};
  if (!["grid", "report"].includes(input.action)) throw new Error("Choose lookup, grid, or report.");

  function receipt(value) { return value?.structuredContent ?? value; }
  function comparable(value) {
    return String(value ?? "").normalize("NFKC").toLowerCase()
      .replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  }
  function street(value) {
    const abbrev = {highway:"hwy", street:"st", avenue:"ave", road:"rd", boulevard:"blvd",
                    drive:"dr", lane:"ln", court:"ct", place:"pl", north:"n", south:"s",
                    east:"e", west:"w"};
    return comparable(value).split(" ").map(word => abbrev[word] ?? word).join(" ");
  }
  function current(r) {
    const time = Date.parse(r?.createdAt ?? r?.completedAt);
    return typeof r?.runId === "string" && !!r.runId &&
      r.provider === "dataforseo" && r.endpoint === endpoint &&
      Number.isFinite(time) && time >= since && (!r.tag || r.tag === token);
  }
  function sameBody(actual, expected) {
    return actual && Object.keys(expected).every(k => actual[k] === expected[k])
      && Object.keys(actual).every(k => Object.prototype.hasOwnProperty.call(expected, k));
  }
  function page(r, body) {
    if (!current(r) || r.status !== "COMPLETED" ||
        !Number.isInteger(r.providerResponse?.httpStatus) ||
        r.providerResponse.httpStatus < 200 || r.providerResponse.httpStatus >= 300 ||
        !sameBody(r.input?.body, body) || !Array.isArray(r.output) || r.output.length !== 1) return null;
    const out = r.output[0];
    if (out?.type !== "maps" || comparable(out.keyword) !== comparable(body.keyword) ||
        !Array.isArray(out.items)) return null;
    if (body.location_coordinate && out.check_url != null) {
      const source = /^https:\/\/(?:www\.)?google\.com\/maps\/[^?#]*\/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),/.exec(out.check_url);
      const [lat, lon] = body.location_coordinate.split(",").map(Number);
      if (!source || Math.abs(Number(source[1]) - lat) >= 0.0001 ||
          Math.abs(Number(source[2]) - lon) >= 0.0001) return null;
    }
    return out;
  }

  const identity = receipt(input.lookup);
  const source = page(identity, lookupBody);
  if (!source) return {state:"unverified_lookup", text:"No matching completed business lookup."};
  const candidates = source.items.filter(t => t?.type === "maps_search" &&
    typeof t.title === "string" && typeof t.place_id === "string" && t.place_id &&
    typeof t.address === "string" && Number.isFinite(t.latitude) && Math.abs(t.latitude) <= 85 &&
    Number.isFinite(t.longitude) && Math.abs(t.longitude) <= 180);
  const matches = candidates.filter(t => {
    const listingStreet = street(t.address);
    const targetStreet = street(address);
    if (listingStreet !== targetStreet && !listingStreet.startsWith(targetStreet + " ")) return false;
    return input.place_id ? t.place_id === input.place_id : comparable(t.title) === comparable(business);
  });
  if (matches.length !== 1) {
    return {state:"choose_listing", candidates:candidates.map(t => ({title:t.title,address:t.address,place_id:t.place_id}))};
  }
  const shop = matches[0];
  const deltaLat = 804.672 / 111195;
  const deltaLon = deltaLat / Math.cos(shop.latitude * Math.PI / 180);
  const round = x => Number(x.toFixed(6));
  const calls = positions.map((pos,i) => {
    const lat = round(shop.latitude + (1 - Math.floor(i / 3)) * deltaLat);
    const lon = round(((shop.longitude + (i % 3 - 1) * deltaLon + 540) % 360) - 180);
    return call(pos, {keyword, location_coordinate:lat + "," + lon + ",1000",
                       language_code:"en", depth, search_this_area:true,
                       ...(depth === 20 ? {max_crawl_pages:1} : {})});
  });
  const listing = {business:shop.title,address:shop.address,place_id:shop.place_id};
  if (input.action === "grid") return {state:"grid",listing,calls};

  // Match real get_run inputs to the planned coordinates; positions supplied by the caller are irrelevant.
  const values = Object.values(input.runs ?? {}).map(receipt);
  const seen = new Map();
  for (const r of values) if (current(r)) seen.set(r.runId, (seen.get(r.runId) ?? 0) + 1);
  const matchedReceipts = [identity];
  const within = (value,min,max) => Number.isFinite(value) && value>=min && value<=max ? value : null;
  const shortText = (value,limit) => typeof value==="string" ? value.trim().slice(0,limit) || null : null;
  const points = calls.map(({pos,args}) => {
    const body = args.input.body;
    const accepted = values.filter(r => current(r) && r.runId !== identity.runId &&
      sameBody(r.input?.body,body));
    const coords = body.location_coordinate.split(",").slice(0,2).map(Number);
    const point = {pos, coords, checked:false, rank:null, items:[]};
    if (accepted.length !== 1 || seen.get(accepted[0]?.runId) !== 1) return point;
    const r = accepted[0];
    matchedReceipts.push(r);
    const src = page(r, body);
    if (!src) return point;
    const listings = src.items.filter(t => t?.type === "maps_search" &&
      Number.isInteger(t.rank_group) && t.rank_group >= 1 && t.rank_group <= depth);
    const ranks = new Set(listings.map(t => t.rank_group));
    const ids = new Set(listings.map(t => t.place_id));
    if (ranks.size !== listings.length || ids.size !== listings.length ||
        listings.some(t => typeof t.title !== "string" || !t.title ||
                      typeof t.place_id !== "string" || !t.place_id)) return point;
    point.valid_page = true;
    point.items = listings.map(t => ({
      rank:t.rank_group, title:t.title, place_id:t.place_id,
      lat:within(t.latitude,-90,90), lng:within(t.longitude,-180,180),
      rating:within(t.rating?.value,0,5),
      reviewCount:Number.isSafeInteger(t.rating?.votes_count) && t.rating.votes_count>=0 ? t.rating.votes_count : null,
      address:shortText(t.address,420), category:shortText(t.category,160)
    }))
      .sort((a,b) => a.rank - b.rank);
    point.rank = point.items.find(t => t.place_id === shop.place_id)?.rank ?? null;
    point.checked = point.rank !== null || point.items.length === depth;
    point.timestamp = src.datetime ?? r.completedAt;
    return point;
  });
  function actualCost(r) {
    if (r.cost?.currency === "USD" && Number.isFinite(r.cost.value) && r.cost.value >= 0) return r.cost.value;
    const v = r.billing?.reportedCost;
    if (v?.currency === "USD" && v.unit === "MICRO_DOLLAR" && Number.isInteger(v.value) && v.value >= 0) return v.value / 1e6;
    return null;
  }
  const costs = matchedReceipts.map(actualCost);
  const knownCost = Math.round(costs.reduce((sum,c) => sum + (c ?? 0),0) * 1e6) / 1e6;
  const checked = points.filter(p => p.checked).length;
  const outside = ">" + depth;
  const depthLabel = depth === 5 ? "five" : "twenty";
  const cells = points.map(p => p.pos + " " + (p.checked ? (p.rank ? "#" + p.rank : outside) : "?"));
  return {state:checked === 9 ? "complete" : "partial", listing, keyword, points,
          checked_count:checked, top_three_count:points.filter(p => p.rank !== null && p.rank <= 3).length,
          receipt_count:matchedReceipts.length, known_cost_usd:knownCost,
          cost_usd:costs.every(v => v !== null) && matchedReceipts.length === 10 ? knownCost : null,
          text:[shop.title + " · " + keyword, cells.slice(0,3).join(" · "),cells.slice(3,6).join(" · "),
                cells.slice(6).join(" · "),checked + "/9 verified. " + outside +
                " = outside top " + depthLabel + ". ? = unverified."].join("\n")};
}
