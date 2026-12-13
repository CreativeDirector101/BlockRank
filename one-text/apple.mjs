import {layout} from "./scan.mjs";

// Embed with the shared layout helper inside the authorized owner-only tool.
export async function appleScan(input, ctx) {
  const fail=(state,text)=>({state,platform:"apple",text});
  const grid=layout(input);
  if (!grid || !grid.pins.length || grid.pins.length>25)
    return fail("invalid_grid","Check the size, spacing and skipped directions.");
  const {size,spacing_miles,exclude,pins}=grid;
  const count=pins.length+1, cents=input.limit_cents===undefined?5:input.limit_cents;
  if (!Number.isFinite(cents) || cents>5 || cents<count/10)
    return fail("budget","This Apple Maps scan needs a "+(count/10)+"¢ data allowance. The ceiling is 5¢.");
  const fields=[input.business,input.address,input.keyword];
  if (fields.some((v,i)=>typeof v!=="string" || !v.trim() || v.length>[220,420,700][i]) || !/\d/.test(input.address) || input.address.trim().split(/\s+/).length<3)
    return fail("missing_details","Send a shop, full street address with city and state, and one search term.");
  const terms=fields.map(v=>v.trim().replace(/\s+/g," "));
  const data=JSON.stringify([ctx.phone,terms,size,spacing_miles,exclude]).toLowerCase();
  const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(data));
  const slot="br_apple_"+Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,"0")).join("").slice(0,40);
  const now=Date.now(), span=1800000;
  let cached=await ctx.userState.get(slot);
  if (!cached || !(now>=cached.at && now-cached.at<span)) {
    cached={at:now,terms};
    await ctx.userState.set(slot,cached);
  } else if (cached.report) {
    await ctx.userState.set("blockrank_last",cached.report);
    return {...cached.report,saved:true};
  }
  const [business,address,keyword]=cached.terms;
  const start=cached.at-cached.at%span, tag=slot+"-"+start;
  const token=await ctx.secrets.get("BLOCKRANK_MONID_API_KEY");
  if (!token) return fail("credential_unavailable","Apple Maps needs BlockRank’s Monid connection.");
  const catalog={provider:"everyinfra",endpoint:"/apple_maps/search"};
  const fee=.001,depth=pins.length>9?5:20;
  const send=async(path,body,key)=>{
    const headers={authorization:"Bearer "+token,"content-type":"application/json"};
    if(key) headers["idempotency-key"]=key;
    const r=await ctx.fetch("https://api.monid.ai/v1/"+path,{
      method:body?"POST":"GET",headers,redirect:"error",signal:AbortSignal.timeout(18000),
      ...(body?{body:JSON.stringify(body)}:{})
    });
    if(!r.ok) throw Error();
    return r.json();
  };
  let quote;
  try{quote=await send("inspect",catalog);}catch{}
  const rate=quote?.price?.amount;
  if(quote?.provider!==catalog.provider || quote.endpoint!==catalog.endpoint ||
     quote.price?.type!=="PER_CALL" || rate?.currency!=="USD" || !Number.isFinite(rate.value) ||
     rate.value<0 || rate.value>fee)
    return fail("price_unverified","Apple Maps price could not be confirmed. No search started.");

  const seen=new Set(), costs=[];
  async function read(pos,body) {
    const x=await send("run",{...catalog,input:{body},maxCost:fee,tag},tag+"-"+pos);
    const id=x?.runId;
    if(typeof id!=="string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(id) || seen.has(id))throw Error();
    seen.add(id);
    let r;
    for(let n=0;n<6;n++){
      if(n)await new Promise(ok=>setTimeout(ok,1200));
      r=await send("runs/"+id);
      if (r?.runId!==id) throw Error();
      if (!["READY","RUNNING","STOPPING"].includes(r.status)) break;
    }
    const http=r.providerResponse?.httpStatus, echoed=r.input?.body;
    if (r.provider!==catalog.provider || r.endpoint!==catalog.endpoint || r.status!=="COMPLETED" ||
        !Number.isInteger(http) || http<200 || http>=300 || r.tag && r.tag!==tag ||
        !(Date.parse(r.createdAt)>=start) || !echoed ||
        Object.keys(body).length!==Object.keys(echoed).length ||
        Object.keys(body).some(k=>body[k]!==echoed[k]))throw Error();
    if(r.cost?.currency==="USD" && Number.isFinite(r.cost.value) && r.cost.value>=0)
      costs.push(Math.round(r.cost.value*1e6));
    // EveryInfra returns {results:[...]}. Monid can expose those rows directly.
    const o=r.output, rows=o?.results??o;
    if(!Array.isArray(rows) || o.platform && o.platform!=="apple_maps" || o.action && o.action!=="search")throw Error();
    return {rows,observed:r.completedAt??r.createdAt};
  }
  const norm=v=>String(v??"").normalize("NFKC").toLowerCase().replace(/['’]/g,"").replace(/[^\p{L}\p{N}]+/gu," ").trim();
  const street=v=>norm(v).replace(/\b(highway|street|avenue|road|boulevard|drive|lane|place|east|west|north|south)\b/g,
    t=>({highway:"hwy",street:"st",avenue:"ave",road:"rd",boulevard:"blvd",drive:"dr",lane:"ln",place:"pl",east:"e",west:"w",north:"n",south:"s"})[t]);
  const idOf=(v,scheme="")=>{
    const x=v?.place_id, alt=v?.apple_place_id;
    if(scheme!=="decimal" && typeof alt==="string" && /^I[0-9a-f]{1,16}$/i.test(alt))return "apple:"+alt.toUpperCase();
    if(scheme!=="hex" && (typeof x==="string" && /^[1-9]\d{0,19}$/.test(x) || Number.isSafeInteger(x) && x>0))return "apple:"+x;
    return null;
  };
  const clean=(x,n)=>typeof x==="string"?x.trim().replace(/\s+/g," ").slice(0,n):"";
  const coord=(v,m)=>Number.isFinite(v) && Math.abs(v)<=m?v:null;
  let matches;
  try{
    const {rows}=await read("Lookup",{keyword:business+", "+address,limit:5});
    matches=rows.filter(v=>idOf(v) && norm(v.name)===norm(business) &&
      (street(v.address)+" ").startsWith(street(address)+" ") &&
      coord(v.lat,85)!==null && coord(v.lng,180)!==null);
  }catch{return fail("unverified_lookup","Apple Maps could not verify the storefront lookup. No grid started.");}
  if(matches.length!==1)return fail("choose_listing","Apple Maps did not match one exact business and address. Check the Apple Maps listing.");
  const shop=matches[0];
  const listing={business:clean(shop.name,220),address:clean(shop.address,420),place_id:idOf(shop)};
  const scheme=listing.place_id.startsWith("apple:I")?"hex":"decimal";
  const dy=spacing_miles*1609.344/111195,dx=dy/Math.cos(shop.lat*Math.PI/180),m=(size-1)/2;
  let queries_completed=0;
  const points=await Promise.all(pins.map(async({pos,row,col})=>{
    const latitude=+(shop.lat+(m-row)*dy).toFixed(6);
    const longitude=+(((shop.lng+(col-m)*dx+540)%360)-180).toFixed(6);
    const p={pos,row,col,coords:[latitude,longitude],rank:null,value:"?",leaders:[],rows:[],verified:false,returned:0};
    try{
      const {rows,observed}=await read(pos,{keyword,latitude,longitude,limit:depth});
      const ids=new Set(), ranks=new Set();
      const list=rows.map(v=>{
        const id=idOf(v,scheme),name=clean(v.name,100),n=v?.rank;
        if(!id || !name || ids.has(id) || ranks.has(n) || !Number.isInteger(n) || n<1 || n>depth)throw Error();
        ids.add(id);ranks.add(n);
        const stars=v.rating_scale===5 && Number.isFinite(v.rating) && v.rating>=0 && v.rating<=5?v.rating:null;
        return [n,name,id,coord(v.lat,90),coord(v.lng,180),stars,
          Number.isSafeInteger(v.review_count)&&v.review_count>=0?v.review_count:null,clean(v.address,180),clean(v.category,65)];
      }).sort((a,b)=>a[0]-b[0]);
      const rank=list.find(a=>a[2]===listing.place_id)?.[0]??null;
      const through=n=>list.length>=n && list.slice(0,n).every((a,i)=>a[0]===i+1);
      const value=rank?"#"+rank:through(20)?">20":through(5)?">5":"?";
      queries_completed++;
      return {...p,observed,rank,value,verified:value!=="?",returned:list.length,rows:list,leaders:list.slice(0,3).map(a=>a.slice(0,2))};
    }catch{return p;}
  }));
  if(!queries_completed)return fail("no_results","No verified Apple Maps results were returned. Charges are unconfirmed.");
  const checked_count=points.filter(p=>p.verified).length;
  const report={platform:"apple",listing,keyword,size,spacing_miles,exclude,depth,points,queries_completed,checked_count,
    state:checked_count===points.length?"complete":"partial",sampled_at:new Date(cached.at).toISOString(),
    cost_usd:costs.length===count?costs.reduce((a,b)=>a+b,0)/1e6:null,
    top_three_count:points.filter(p=>p.rank && p.rank<=3).length,
    text:"Apple Maps · "+listing.business+" · "+keyword+"\n"+points.map(p=>p.pos+" "+p.value).join(" · ")+"\n? = unverified."};
  if(queries_completed===points.length)await ctx.userState.set(slot,{...cached,report});
  await ctx.userState.set("blockrank_last",report);
  return report;
}
