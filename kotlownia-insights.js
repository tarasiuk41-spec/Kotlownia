/* Verified daily register summaries; no interpolation of missing dates. */
(function(root){
  'use strict';
  const dayMs=86400000;
  const dayFmt=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Warsaw',dateStyle:'short'});
  const fmtDay=t=>dayFmt.format(t);
  const number=v=>typeof v==='number'&&Number.isFinite(v);
  function dates(days=30,now=Date.now()){
    const end=Date.parse(fmtDay(now)+'T00:00:00Z');
    return Array.from({length:days},(_,i)=>new Date(end-(days-i)*dayMs).toISOString().slice(0,10));
  }
  function parseHistory(payload,days=30,now=Date.now()){
    const expected=dates(days,now);
    if(!payload||payload.from!==expected[0]||payload.to!==expected.at(-1)||!Array.isArray(payload.days)||
      payload.days.length!==days||!Number.isSafeInteger(payload.asOf)||payload.asOf>now+60000||
      !number(payload.watts)||payload.watts<=0||!number(payload.rate)||payload.rate<=0)return null;
    const rows=expected.map(date=>payload.days.filter(r=>r?.date===date));
    if(rows.some(r=>r.length!==1))return null;
    const normalized=rows.map(([r])=>{
      const valid=number(r.kg)&&r.kg>=0&&r.kg<=1000&&Number.isSafeInteger(r.at)&&r.at>0&&r.at<=now&&
        ['lan','tuya','panel','archive','lan-runtime'].includes(r.source);
      return {date:r.date,kg:valid?r.kg:null,at:valid?r.at:null,source:valid?r.source:null,reason:valid?null:r.reason||'missing'};
    });
    return {days:normalized,asOf:payload.asOf,from:payload.from,to:payload.to,watts:payload.watts,rate:payload.rate,calibration:payload.calibration};
  }
  function sliceSummary(history,days,priceForDate){
    if(!history||!Array.isArray(history.days))return null;
    const rows=history.days.slice(-days),valid=rows.filter(r=>number(r.kg)&&r.kg>=0);
    const total=valid.reduce((sum,r)=>sum+r.kg,0);
    let cost=0,priced=0;
    for(const row of valid){if(row.kg===0){priced++;continue;}const p=priceForDate?.(row.date);if(number(p)&&p>=0){cost+=row.kg*p;priced++;}}
    return {count:valid.length,days,total:valid.length?total:null,average:valid.length?total/valid.length:null,cost:valid.length&&priced===valid.length?cost:null};
  }
  // Match exactly one calendar day, never substitute a model or interpolate a gap.
  function reportRows(history,weather,calendarDates,priceForDate){
    const map=new Map();
    for(const row of history?.days||[]){
      if(map.has(row.date))map.set(row.date,null);
      else map.set(row.date,row);
    }
    return calendarDates.map(date=>{
      const row=map.get(date);
      const kg=number(row?.kg)&&row.kg>=0?row.kg:null;
      const price=priceForDate?.(date);
      const temp=weather?.[date]?.mean;
      return {date,kg,temp:number(temp)?temp:null,cost:kg===null?null:kg===0?0:number(price)&&price>=0?kg*price:null};
    });
  }
  function reportMeasuredMonths(rows,today){
    const map=new Map();
    for(const row of rows){
      const month=row.date.slice(0,7);
      if(!map.has(month)){
        const [year,m]=month.split('-').map(Number);
        const days=new Date(Date.UTC(year,m,0)).getUTCDate();
        map.set(month,{month,expected:month===today.slice(0,7)?Number(today.slice(8,10))-1:days,days:0,priced:0,kg:0,cost:0});
      }
      const entry=map.get(month);
      if(number(row.kg)&&row.kg>=0){
        entry.kg+=row.kg;entry.days++;
        if(number(row.cost)&&row.cost>=0){entry.cost+=row.cost;entry.priced++;}
      }
    }
    return [...map.values()].sort((a,b)=>a.month.localeCompare(b.month)).map(r=>({...r,kg:r.days?r.kg:null,cost:r.days&&r.days===r.priced?r.cost:null}));
  }
  function weatherComparison(history,weather,base=18){
    const paired=(history?.days||[]).flatMap(r=>{
      const temp=weather?.[r.date]?.mean;
      return number(r.kg)&&r.kg>=0&&number(temp)?[{date:r.date,kg:r.kg,temp,hdd:Math.max(0,base-temp)}]:[];
    });
    if(paired.length<7)return {count:paired.length,kgPerDegreeDay:null,slope:null};
    const degreeDays=paired.reduce((sum,r)=>sum+r.hdd,0),kg=paired.reduce((sum,r)=>sum+r.kg,0);
    const meanTemp=paired.reduce((sum,r)=>sum+r.temp,0)/paired.length,meanKg=kg/paired.length;
    const spread=paired.reduce((sum,r)=>sum+(r.temp-meanTemp)**2,0);
    const range=Math.max(...paired.map(r=>r.temp))-Math.min(...paired.map(r=>r.temp));
    const slope=spread>0&&range>=2?paired.reduce((sum,r)=>sum+(r.temp-meanTemp)*(r.kg-meanKg),0)/spread:null;
    return {count:paired.length,degreeDays,kg,kgPerDegreeDay:degreeDays>0?kg/degreeDays:null,slope,base};
  }
  // A forecast is intentionally withheld for stale/unshared stock or sparse daily history.
  function refillForecast({kg,sharedFresh,history,now=Date.now(),reserveKg=15}){
    if(!sharedFresh||!number(kg)||kg<0||!number(now)||!number(reserveKg)||reserveKg<0)return null;
    const rows=reportRows(history,{},dates(7,now));
    const valid=rows.filter(r=>number(r.kg));
    const rate=valid.length?valid.reduce((sum,r)=>sum+r.kg,0)/valid.length:null;
    const due=kg<=reserveKg;
    if(valid.length<5||!(rate>0))return due?{due,rate:null,count:valid.length,reserveKg}:null;
    const untilEmpty=kg/rate,untilReserve=Math.max(0,kg-reserveKg)/rate;
    if(!number(untilEmpty)||untilEmpty>365)return due?{due,rate:null,count:valid.length,reserveKg}:null;
    return {due,rate,count:valid.length,reserveKg,untilEmpty,untilReserve,at:now+untilReserve*dayMs};
  }
  // Mutually exclusive fixed bands, paired dates only; unobserved bands stay null.
  function temperatureBands(rows){
    const labels=['< -5','-5 do < 0','0 do < 5','5 do < 10','≥ 10'];
    const bins=labels.map(label=>({label,count:0,mean:null,low:null,high:null,total:0}));
    for(const row of rows||[]){
      if(!number(row.temp)||!number(row.kg)||row.kg<0)continue;
      const i=row.temp< -5?0:row.temp<0?1:row.temp<5?2:row.temp<10?3:4;
      const bin=bins[i];bin.count++;bin.total+=row.kg;
      bin.low=bin.low===null?row.kg:Math.min(bin.low,row.kg);
      bin.high=bin.high===null?row.kg:Math.max(bin.high,row.kg);
    }
    return bins.map(b=>({...b,mean:b.count?b.total/b.count:null}));
  }
  function calibration(startKg,endKg,addedKg,kwh){
    if(![startKg,endKg,addedKg,kwh].every(number)||startKg<0||endKg<0||addedKg<0||kwh<=0)return null;
    const consumed=startKg+addedKg-endKg,ratio=consumed/kwh;
    return consumed>0&&number(ratio)&&ratio>=1&&ratio<=1000?{consumed,ratio,kwh,addedKg}:null;
  }
  root.KotlowniaInsights={dates,parseHistory,sliceSummary,reportRows,reportMeasuredMonths,weatherComparison,refillForecast,temperatureBands,calibration};
})(typeof window==='undefined'?globalThis:window);
