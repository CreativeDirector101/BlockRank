// Install schedule.toString() in the authored function and route after the owner gate.
export const scheduleActions = ["schedule_quote","schedule_start","schedule_status","schedule_stop","schedule_run"];
export const scheduleFields = {
  cadence:{type:"string",enum:["daily","weekly","monthly"]}, first_local:{type:"string",maxLength:16},
  timezone:{type:"string",maxLength:64}, occurrences:{type:"integer",minimum:1,maximum:4},
  schedule_id:{type:"string",maxLength:10}, approval:{type:"string",maxLength:18}
};

export async function schedule(input,ctx,hosted,digest) {
  const key="br_schedule_v1",u=ctx.userState,now=Date.now(),minute=60000;
  const bad=text=>({state:"schedule_blocked",text});
  const wall=tz=>{
    const fields=new Intl.DateTimeFormat("en-GB",{timeZone:tz,year:"numeric",month:"2-digit",
      day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date(now));
    const p=Object.fromEntries(fields.map(x=>[x.type,x.value]));
    return Date.parse(p.year+"-"+p.month+"-"+p.day+"T"+p.hour+":"+p.minute+":00Z");
  };
  const s=await u.get(key);
  const zone=input.action==="schedule_quote"?input.timezone||"America/New_York":s?.timezone;
  let t,prior;
  try {t=wall(zone);prior=s&&s.timezone!==zone?wall(s.timezone):t} catch {return bad("A supported time zone is required. No schedule started.")}
  if(!Number.isFinite(t))return bad("The current local time is unavailable.");
  const status=!s?"off":s.state==="pending"?(s.until<=now||s.times[0]<=prior?"expired":"pending"):
    prior>=s.times.at(-1)+20*minute||await u.get(key+"_"+s.id+"_"+(s.times.length-1))?"expired":"active";
  const view=a=>({state:a.state,schedule_id:a.id,first_local:a.first,timezone:a.timezone,
    cadence:a.cadence,cron:a.cron,occurrences:a.times.length,total_cents:+(a.q.limit_cents*a.times.length).toFixed(1),
    ...a.q});
  if(input.action==="schedule_status")return s?{...view(s),state:status}:{state:"off"};
  if(input.action==="schedule_quote"){
    if(status==="active")return bad("Stop the active schedule first.");
    const {cadence:c,first_local:first,occurrences:n=4}=input;
    const start=Date.parse(first?.replace(" ","T")+":00Z");
    const stamp=a=>new Date(a).toISOString().slice(0,16).replace("T"," ");
    if(!["daily","weekly","monthly"].includes(c)||!Number.isInteger(n)||n<1||n>4||
      !Number.isFinite(start)||stamp(start)!==first||start<t+5*minute||start>t+32*86400000)
      return bad("Choose 1–4 runs, daily, weekly or monthly, starting in 5 minutes to 32 days. Use YYYY-MM-DD HH:MM.");
    const date=new Date(start),day=date.getUTCDate();
    if(c==="monthly"&&day>28)return bad("Use a day from 1 to 28 for monthly scans.");
    const cron=[date.getUTCMinutes(),date.getUTCHours(),c==="monthly"?day:"*","*",c==="weekly"?date.getUTCDay():"*"].join(" ");
    const times=Array.from({length:n},(_,i)=>c==="monthly"?
      new Date(start).setUTCMonth(date.getUTCMonth()+i):start+i*(c==="daily"?1:7)*86400000);
    const r=await hosted({action:"last"},ctx);
    if(!["complete","partial"].includes(r?.state)||(r.platform&&r.platform!=="google")||
      !r?.listing?.place_id||r.listing.place_id.startsWith("apple:")||!r.queries_completed||!r.points?.length||!r.keyword)
      return bad("Run a Google Maps scan first.");
    const {business,address,place_id}=r.listing;
    const price=(r.points.length+1)/5;
    const cap=input.limit_cents??5;
    if(!Number.isFinite(cap)||cap>5||price>cap)
      return bad("Choose a saved grid of at most 24 points that fits your budget.");
    const q={business,address,keyword:r.keyword,size:r.size??3,spacing_miles:r.spacing_miles??.5,
      exclude:r.exclude??[],limit_cents:price};
    const id=(await digest(JSON.stringify([now,q,place_id,c,times,zone]))).slice(0,10);
    const a={id,q,place_id,timezone:zone,cron,first,times,cadence:c,state:"pending",until:now+15*minute};
    await u.set(key,a);
    return {...view(a),required_reply:"APPROVE "+id};
  }
  if(!s||s.id!==input.schedule_id)return bad("Schedule not found.");
  if(input.action==="schedule_stop"){
    await u.set(key,null);
    return {state:"off",schedule_id:s.id};
  }
  if(input.action==="schedule_start"){
    const latest=Array.isArray(ctx.messages)?ctx.messages.at(-1):null;
    const text=typeof latest==="string"?latest:latest?.text;
    if(status!=="pending"||input.approval!=="APPROVE "+s.id||ctx.internal||
      (Array.isArray(ctx.messages)&&(text!==input.approval||latest?.role==="assistant"||latest?.direction==="outbound")))
      return bad("A fresh quote and exact owner approval are required.");
    const a={...s,state:"active"};
    await u.set(key,a);
    return view(a);
  }
  if(input.action!=="schedule_run"||status!=="active")return {state:status};
  const i=s.times.findIndex(a=>t>=a&&t<a+20*minute);
  if(i<0)return {state:"not_due"};
  const mark=key+"_"+s.id+"_"+i;
  if(await u.get(mark))return {state:"already_attempted"};
  // Reserve an attempt before any provider request. Never backfill, even after a timeout.
  await u.set(mark,true);
  const check=await u.get(key);
  if(check?.id!==s.id||check.state!=="active")return {state:"off"};
  const end={schedule_finished:i+1===s.times.length,occurrence:i+1};
  try {
    const r=await hosted({...s.q,action:"scan"},ctx,s.place_id);
    if(r?.listing&&r.listing.place_id!==s.place_id)return {...bad("Listing changed. No ranks verified."),...end};
    return {...r,...end};
  } catch {return {...bad("This occurrence failed. No automatic retry."),...end}}
}
