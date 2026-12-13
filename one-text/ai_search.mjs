// Standalone for Keiki. No user-controlled endpoint, prompt, model or identity.
export async function aiSearch(input,ctx,owner) {
  const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",
    new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,"0")).join("");
  if (!/^\+?1\d{10}$/.test(ctx.phone) || ctx.channel?.isDirect===false ||
      await hash("blockrank:"+ctx.phone.replace("+",""))!==owner)
    return {state:"owner_only",text:"Only the authorized iMessage contact can check AI mentions."};
  const engines={chatgpt:["ChatGPT","/ai/chatgpt-search"],gemini:["Gemini","/ai/gemini-search"],
    google:["Google AI Mode","/serp/google-ai-mode"]};
  const {action,engine="all",limit_cents=5}=input;
  const names=engine==="all"?Object.keys(engines):[engine];
  if (!["ai","ai_last"].includes(action)||names.some(x=>typeof x!=="string"||!Object.hasOwn(engines,x)))
    return {state:"invalid_action"};
  const r=await ctx.userState.get("blockrank_last");
  const shop=r?.listing, term=r?.keyword;
  const norm=s=>String(s||"").normalize("NFKC").toLowerCase().replace(/['’]/g,"")
    .replace(/[^\p{L}\p{N}]+/gu," ").trim();
  const area=shop?.address?.match(/,\s*([^,]+,\s*[A-Z]{2}(?:\s+\d{5}(?:-\d{4})?)?)(?:,\s*USA)?$/)?.[1];
  if (!["complete","partial"].includes(r?.state)||!r.queries_completed||!shop?.place_id||
      !area||!norm(shop.business)||!norm(term)||term.length>180||area.length>120||
      ["business","address","keyword"].some(k=>input[k]&&norm(input[k])!==norm(k==="keyword"?term:shop[k])))
    return {state:"no_saved_report",text:"First get a matching US Maps report with a city, state and short search term."};
  const query="Which places do you recommend for "+term+" in "+area+"?";
  const key="br_ai_"+(await hash(JSON.stringify([owner,shop.place_id,query]))).slice(0,32);
  const saved=await ctx.userState.get(key);
  if (action==="ai_last") return saved?{...saved,saved:true}:{state:"no_saved_report",text:"No AI check saved for this shop and phrase."};
  if (!Number.isFinite(limit_cents)||limit_cents>5||Math.floor(limit_cents*10000)<4000*names.length)
    return {state:"budget",text:"Allow up to 0.4¢ per answer, 1.2¢ for all three."};
  const now=Date.now(), span=1800000, fee=0.004, provider="dataforseo";
  const jobs=await Promise.all(names.map(async name=>{
    const slot=key+"_"+name;
    const cache=await ctx.userState.get(slot);
    const [label,endpoint]=engines[name];
    const job=cache && now>=cache.at && now-cache.at<span?cache:{at:now,start:now-now%span};
    return {name,slot,label,endpoint,job};
  }));
  const needed=jobs.filter(x=>!x.job.result);
  const token=needed.length&&await ctx.secrets.get("BLOCKRANK_MONID_API_KEY");
  if(needed.length&&!token)return {state:"credential_unavailable",text:"The Monid credential is unavailable."};
  async function api(path,body,id) {
    const res=await ctx.fetch("https://api.monid.ai/v1/"+path,{method:body?"POST":"GET",
      headers:{authorization:"Bearer "+token,"content-type":"application/json",...(id?{"idempotency-key":id}:{})},
      ...(body?{body:JSON.stringify(body)}:{}),redirect:"error",signal:AbortSignal.timeout(30000)});
    const data=await res.json();
    if(!res.ok&&!(id&&data?.runId))throw Error();
    return data;
  }
  try {
    await Promise.all(needed.filter(x=>!x.job.id).map(async({endpoint})=>{
      const d=await api("inspect",{provider,endpoint}),p=d.price;
      if(d.provider!==provider||d.endpoint!==endpoint||p?.type!=="PER_CALL"||p.amount?.currency!=="USD"||
        !Number.isFinite(p.amount.value)||p.amount.value<0||p.amount.value>fee)throw Error();
    }));
  }catch{return {state:"price_unverified",text:"Could not confirm the AI search price. No new AI search was sent."};}
  const results=await Promise.all(jobs.map(async({name,slot,label,endpoint,job})=>{
    if(job.result)return {...job.result,saved:true};
    const tag=slot+"_"+job.start;
    const body={keyword:query,location_code:2840,language_code:"en",...(name==="chatgpt"?{force_web_search:true}:{})};
    const fail={engine:label,mentioned:null,cost_usd:null};
    try{
      if(!job.id){
        await ctx.userState.set(slot,job);
        const ack=await api("run",{provider,endpoint,input:{body},maxCost:fee,tag},tag);
        if(typeof ack.runId!=="string"||!/^[a-zA-Z0-9_-]{1,128}$/.test(ack.runId))throw Error();
        job.id=ack.runId;
        await ctx.userState.set(slot,job);
      }
      let v;
      for(let i=0;i<9;i++){
        v=await api("runs/"+job.id);
        if(v.runId!==job.id)throw Error();
        if(!["READY","RUNNING","STOPPING"].includes(v.status))break;
        if(i<8)await new Promise(resolve=>setTimeout(resolve,3000));
      }
      const out=v.output?.[0], date=Date.parse(v.createdAt??v.completedAt);
      if(v.status!=="COMPLETED"||v.provider!==provider||v.endpoint!==endpoint||v.tag&&v.tag!==tag||
         !Number.isFinite(date)||date<job.start||date>Date.now()+60000||
         !Number.isInteger(v.providerResponse?.httpStatus)||v.providerResponse.httpStatus<200||v.providerResponse.httpStatus>299||
         !v.input?.body||Object.keys(v.input.body).length!==Object.keys(body).length||
         Object.keys(body).some(k=>body[k]!==v.input.body[k])||!Array.isArray(v.output)||v.output.length!==1||
         norm(out?.keyword)!==norm(query)||out.location_code!=null&&out.location_code!==2840||
         out.language_code!=null&&out.language_code!=="en"||out.spell?.type==="showing_results_for")throw Error();
      const c=v.cost??v.billing?.reportedCost;
      const cost=c?.currency==="USD"&&Number.isFinite(c.value)?(v.cost?c.value:c.unit==="MICRO_DOLLAR"?c.value/1e6:null):null;
      if(cost===null||cost<0||cost>fee)throw Error();
      const items=(out.items||[]).filter(x=>name==="google"?x.type==="ai_overview":!x.type?.endsWith("_ad"));
      const sections=[out,...items,...items.flatMap(x=>x.items||[])];
      const answer=norm(sections.map(x=>x.original_text||x.text||x.markdown||"").join(" ")
        .replace(/https?:\/\/[^\s)]+/gi,""));
      if(!answer)throw Error();
      const domains=[...new Set(sections.flatMap(x=>x.sources||x.references||[])
        .map(s=>s.domain?.toLowerCase().replace(/^www\./,""))
        .filter(d=>d&&/^(?:[a-z0-9-]+\.)+[a-z]{2,24}$/.test(d)&&d.length<=80))].slice(0,4);
      const mentioned=(" "+answer+" ").includes(" "+norm(shop.business)+" ");
      const result={engine:label,mentioned,domains,cost_usd:cost,sampled_at:new Date(date).toISOString()};
      await ctx.userState.set(slot,{...job,result});
      return result;
    }catch{return fail;}
  }));
  const n=results.filter(x=>x.mentioned!==null).length;
  const report={state:n===names.length?"ai_complete":n?"ai_partial":"ai_unverified",results,
    sampled_at:results.find(x=>!x.saved&&x.sampled_at)?.sampled_at??results[0].sampled_at,
    saved:!needed.length,cost_usd:n===names.length?Math.round(results.reduce((a,x)=>a+(x.saved?0:x.cost_usd),0)*1e6)/1e6:null,
    text:[shop.business+" · "+query,...results.map(x=>x.engine+" · "+(x.mentioned===null?"unverified":x.mentioned?"name found":"name absent")+
      (x.saved?" (saved)":"")+(x.domains?.length?" · "+x.domains.slice(0,2).join(", "):"")),
      "Name matches only. Sources cover the whole answer."].join("\n")};
  if(n)await ctx.userState.set(key,report);
  return report;
}
