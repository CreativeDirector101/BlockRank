// Fixed optional checks. The caller supplies the trusted owner digest.
export async function research(input,ctx,owner) {
  const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),v=>v.toString(16).padStart(2,"0")).join("");
  if(!/^\+?1\d{10}$/.test(ctx.phone)||ctx.channel?.isDirect===false||await hash("blockrank:"+ctx.phone.replace("+",""))!==owner)
    return {state:"owner_only",text:"Only the authorized iMessage contact can run checks."};
  const {action:a,limit_cents:c=5}=input,rev=a==="reviews",cite=a==="citations";
  if(!["reviews","suggest","local","citations"].includes(a))return {state:"invalid_action"};
  const q=await ctx.userState.get("blockrank_last"),s=q?.listing,k=q?.keyword,
    xy=q?.points?.find(x=>x.pos==="Shop")?.coords,norm=x=>String(x).toLowerCase().replace(/\s+/g," ").trim();
  if(!q?.queries_completed||!["partial","complete"].includes(q.state)||q.platform&&q.platform!=="google"||
    !s?.place_id||s.place_id.startsWith("apple:")||!s.business||!s.address||!k||
    !rev&&!(xy?.length===2&&xy.every(Number.isFinite)&&Math.abs(xy[0])<=90&&Math.abs(xy[1])<=180)||
    ["business","address","keyword"].some(n=>input[n]&&norm(input[n])!==norm(n==="keyword"?k:s[n])))
    return {state:"no_saved_report",text:"Start with a matching Google Maps scan."};
  const provider=rev?"crawl4ai":"dataforseo",endpoint=rev?"/google/maps-reviews":
    "/serp/google-"+(cite?"organic":a==="local"?"local-finder":"autocomplete");
  const fee=rev?.00014:.002;
  const body=rev?{place:s.place_id,sort:"newest",limit:10}:{keyword:cite?s.business+" "+s.address:k,
    language_code:"en",location_coordinate:xy.join(",")+",1000",...(a==="local"?{depth:20}:cite?{depth:10}:{})};
  const slot="br_"+a+"_"+(await hash(JSON.stringify([owner,s.place_id,body]))).slice(0,32);
  const now=Date.now(),span=1800000,old=await ctx.userState.get(slot);
  const job=old&&now>=old.at&&now-old.at<span?old:{at:now,start:now-now%span};
  if(job.report)return {...job.report,saved:true};
  if(!Number.isFinite(c)||c>5||c<(rev?.014:.2))return {state:"budget",text:rev?"Allow 0.014¢ for reviews.":"Allow 0.2¢ for this check."};
  const token=await ctx.secrets.get("BLOCKRANK_MONID_API_KEY"),tag=slot+"_"+job.start;
  if(!token)return {state:"credential_unavailable"};
  async function api(p,b,id){
    const r=await ctx.fetch("https://api.monid.ai/v1/"+p,{method:b?"POST":"GET",redirect:"error",
      headers:{authorization:"Bearer "+token,"content-type":"application/json",...(id?{"idempotency-key":id}:{})},
      ...(b?{body:JSON.stringify(b)}:{}),signal:AbortSignal.timeout(30000)});
    const v=await r.json();
    if(!r.ok&&!(id&&v?.runId))throw Error();
    return v;
  }
  try{
    if(!job.id){
      const d=await api("inspect",{provider,endpoint}),p=d.price;
      if(d.provider!==provider||d.endpoint!==endpoint||p?.type!=="PER_CALL"||p.amount?.currency!=="USD"||
        !Number.isFinite(p.amount.value)||p.amount.value<0||p.amount.value>fee)
        return {state:"price_unverified",text:"Price unconfirmed. No new check sent."};
      await ctx.userState.set(slot,job);
      const ack=await api("run",{provider,endpoint,input:{body},tag,maxCost:fee},tag);
      if(typeof ack.runId!=="string"||!/^[-\w]{1,128}$/.test(ack.runId))throw Error();
      job.id=ack.runId;
      await ctx.userState.set(slot,job);
    }
    let r;
    for(let i=0;i<10;i++){
      r=await api("runs/"+job.id);
      if(r.runId!==job.id)throw Error();
      if(!["READY","RUNNING","STOPPING"].includes(r.status))break;
      if(i<9)await new Promise(cb=>setTimeout(cb,3000));
    }
    const date=Date.parse(r.createdAt??r.completedAt),h=r.providerResponse?.httpStatus,
      m=r.cost??r.billing?.reportedCost,cost=r.cost?m.value:m?.unit==="MICRO_DOLLAR"?m.value/1e6:null;
    if(r.status!=="COMPLETED"||r.provider!==provider||r.endpoint!==endpoint||r.tag&&r.tag!==tag||
      !Number.isInteger(h)||h<200||h>299||!(date>=job.start&&date<=Date.now()+60000)||
      !r.input?.body||Object.keys(r.input.body).length!==Object.keys(body).length||
      Object.keys(body).some(x=>r.input.body[x]!==body[x])||m?.currency!=="USD"||!Number.isFinite(m.value)||
      cost===null||cost<0||cost>fee)throw Error();
    const out=r.output;
    let text;
    if(rev){
      const rows=out.rows??out;
      if(!Array.isArray(rows)||!rows.length||rows.length>10||new Set(rows.map(x=>x.review_id)).size!==rows.length||
        rows.some(x=>!x.review_id||x.place_id!==s.place_id||![1,2,3,4,5].includes(x.rating)))throw Error();
      const count=f=>rows.filter(f).length;
      const topics=["service","wait","staff","price","food","quality","parking","clean","delivery"]
        .map(w=>[w,count(x=>norm(x.text).split(/\W+/).includes(w))]).filter(x=>x[1]).sort((x,y)=>y[1]-x[1]);
      text=rows.length+" recent reviews · "+(rows.reduce((n,x)=>n+x.rating,0)/rows.length).toFixed(1)+
        "/5 sample average · "+count(x=>x.rating<=3)+" at 3 stars or below · "+count(x=>x.owner_reply===null)+" without replies."+
        (topics.length?"\nMentions · "+topics.slice(0,5).map(x=>x.join(" ")).join(", "):"");
    }else{
      const page=out[0],items=page?.items;
      if(!Array.isArray(out)||out.length!==1||norm(page.keyword)!==norm(body.keyword)||page.spell?.type==="showing_results_for"||
        !Array.isArray(items)||page.language_code&&page.language_code!=="en")throw Error();
      const vals=new Set();
      for(const x of items){
        if(x.type==="autocomplete"&&a==="suggest"&&typeof x.suggestion==="string")vals.add(norm(x.suggestion).slice(0,90));
        if(cite&&x.type==="organic"&&/^(?:[a-z0-9-]+\.)+[a-z]{2,24}$/i.test(x.domain)&&!/(^|\.)google\.com$/i.test(x.domain))
          vals.add(x.domain.toLowerCase().replace(/^www\./,""));
      }
      if(a==="local"){
        const places=items.filter(x=>x.type==="local_pack"&&!x.is_paid&&x.title&&Number.isInteger(x.rank_group)&&x.rank_group>0&&x.rank_group<=20);
        if(!places.length||new Set(places.map(x=>x.rank_group)).size!==places.length)throw Error();
        const match=places.filter(x=>x.place_id?x.place_id===s.place_id:s.cid&&x.cid===s.cid);
        text="Google Local Finder · "+(match.length===1?"#"+match[0].rank_group:"shop rank unverified")+"\n"+
          places.slice(0,3).map(x=>"#"+x.rank_group+" "+x.title.slice(0,42)).join(", ");
      }else text=(cite?"Possible citation sites to verify":"Google suggestions · no volume data")+"\n"+([...vals].slice(0,7).join(", ")||"None confirmed in this sample.");
    }
    const report={state:"research_complete",action:a,listing:s,keyword:k,text,cost_usd:cost,saved:false,sampled_at:new Date(date).toISOString()};
    await ctx.userState.set(slot,{...job,report});
    return report;
  }catch{return {state:"unverified",text:"This check could not be verified. Cost unconfirmed."};}
}
