import {warsawDay} from './gniazdko-import.js?v=dosypki-1';

const endpoint='https://moje-gniazdko.tarasiuk41.workers.dev/api/kotlownia/feeder-energy';
const dayMs=86400000;
export const maxAge=15*60000;
export function energyRequest(startAt,now=Date.now()){
  if(!Number.isSafeInteger(startAt)||startAt>now)return null;
  const from=warsawDay.format(startAt),to=warsawDay.format(now);
  const a=Date.parse(from+'T00:00:00Z'),b=Date.parse(to+'T00:00:00Z');
  if(b-a>=31*dayMs)return null;
  const dates=[];
  for(let t=a;t<=b;t+=dayMs) dates.push(new Date(t).toISOString().slice(0,10));
  return {startAt,from,to,dates,url:endpoint+'?'+new URLSearchParams({from,to,startAt:String(startAt),reconcile:'tuya'})};
}
export function summarizeEnergy(payload,request,now=Date.now()){
  if(payload?.from!==request.from||payload?.to!==request.to||payload?.timeZone!=='Europe/Warsaw'||!Array.isArray(payload.days))return null;
  const counts=new Map();
  for(const entry of payload.days) if(entry?.date) counts.set(entry.date,(counts.get(entry.date)||0)+1);
  const sources=new Set();
  let kwh=0,reportedKwh=0,lastAt=null,missing=0,missingReported=0;
  const reportedDays=[];
  for(const [index,date] of request.dates.entries()){
    const row=counts.get(date)===1?payload.days.find(r=>r?.date===date):null;
    const final=index===request.dates.length-1;
    const covered=row&&(row.status==='complete'||(final&&row.status==='through-sample'))&&
      ['lan-cumulative','tuya-report-log','lan+tuya'].includes(row.source)&&
      Number.isFinite(row.kwh)&&row.kwh>=0&&Number.isSafeInteger(row.startAt)&&
      (index!==0||row.startAt===request.startAt)&&Number.isSafeInteger(row.measuredTo)&&row.measuredTo>=row.startAt;
    if(!covered){
      missing++;
      if(!final&&row?.source==='tuya-report-log'&&row.reason==='tuya-reported-increments'&&
         Number.isFinite(row.observedKwh)&&row.observedKwh>0&&row.startAt!=null&&
         (index!==0||row.startAt===request.startAt)){
        reportedKwh+=row.observedKwh;
        reportedDays.push(date);
      }else missingReported++;
      continue;
    }
    sources.add(row.source);
    kwh+=row.kwh;
    reportedKwh+=row.kwh;
    if(final)lastAt=row.measuredTo;
  }
  if(lastAt!==null&&(lastAt>now+60000||now-lastAt>maxAge)){missing++;missingReported++;lastAt=null}
  return {kwh:missing?null:kwh,reportedKwh:reportedDays.length>0&&!missingReported?reportedKwh:null,reportedDays,missing,sources:[...sources],lastAt,startAt:request.startAt};
}
export function energyReserve(metrics,energy,now=Date.now()){
  const cycle=metrics?.ongoingCycle,base=metrics?.stockEstimate;
  const rate=metrics?.energyKgPerKwh, avg=metrics?.avgDailyKg;
  if(!energy||!cycle||cycle.id===204||energy.startAt!==new Date(cycle.date).getTime()||
      !Number.isFinite(energy.kwh)||!Number.isFinite(rate)||rate<=0||rate>1000||
      !Number.isSafeInteger(energy.lastAt)||now-energy.lastAt>maxAge||
      !Number.isFinite(cycle.weightKg))return null;
  const kg=Math.max(0,cycle.weightKg-energy.kwh*rate);
  return {...base,kg,days:avg>0?kg/avg:null,asOf:energy.lastAt,sources:energy.sources};
}
