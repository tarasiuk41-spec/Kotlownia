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
  // Empirical estimate for a chosen mean outdoor temperature. Use only actual
  // paired calendar days within ±2.5°C; avoid extrapolation and small samples.
  function temperatureEstimate(rows,temp){
    const paired=(rows||[]).filter(r=>number(r.temp)&&number(r.kg)&&r.kg>=0);
    const nearby=number(temp)?paired.filter(r=>Math.abs(r.temp-temp)<=2.5):[];
    const count=nearby.length;
    const minTemp=paired.length?Math.min(...paired.map(r=>r.temp)):null;
    const maxTemp=paired.length?Math.max(...paired.map(r=>r.temp)):null;
    const base={count,paired:paired.length,minTemp,maxTemp,mean:null,low:null,high:null};
    if(!number(temp)||count<3||temp<minTemp||temp>maxTemp)return base;
    const vals=nearby.map(r=>r.kg);
    return {...base,mean:vals.reduce((sum,v)=>sum+v,0)/count,low:Math.min(...vals),high:Math.max(...vals)};
  }
  // Exact Warsaw midnight, including 23/25-hour DST days.
  function dayStart(date){
    const t=Date.parse(date+'T00:00:00Z');
    let a=t-18*3600000,b=t+18*3600000;
    while(b-a>1){const mid=Math.floor((a+b)/2);if(fmtDay(mid)<date)a=mid;else b=mid;}
    return b;
  }
  function nextDate(date,n=1){return new Date(Date.parse(date+'T00:00:00Z')+n*dayMs).toISOString().slice(0,10);}
  // Use up to seven contiguous weather forecast days, only when we have at least
  // three similar measured days per temperature. Any uncovered future days use
  // the recent seven-day mean (not invented weather). Burn is pro-rated today.
  function weatherSchedule(history,weather,forecast,now){
    if(!forecast||forecast.fetchedAt>now||now-forecast.fetchedAt>12*3600000||
      !Number.isFinite(forecast.fetchedAt)||!forecast.days)return [];
    const source=reportRows(history,weather,dates(30,now));
    const today=fmtDay(now),schedule=[];
    for(let i=0;i<7;i++){
      const date=nextDate(today,i);
      const e=temperatureEstimate(source,forecast.days[date]);
      if(!(e.mean>0))break;
      const start=dayStart(date),end=dayStart(nextDate(date));
      schedule.push({date,start,end,rate:e.mean,low:e.low,high:e.high,count:e.count});
    }
    return schedule;
  }
  function depletionAt(kg,now,schedule,rate,mode='rate'){
    let remain=kg,cursor=now,used=0;
    if(remain<=0)return {at:now,used};
    for(const d of schedule){
      const start=Math.max(cursor,d.start),span=d.end-d.start,capacity=(d.end-start)/span*d[mode];
      if(capacity>0&&remain<=capacity)return {at:start+remain/d[mode]*span,used:used+1};
      remain-=capacity;cursor=d.end;used++;
    }
    const at=remain<=0?cursor:rate>0?cursor+remain/rate*dayMs:null;
    return {at:number(at)&&at-now<=365*dayMs?at:null,used};
  }
  // A forecast is intentionally withheld for stale/unshared stock or sparse daily history.
  function refillForecast({kg,sharedFresh,history,weather,forecast,now=Date.now(),reserveKg=15}){
    if(!sharedFresh||!number(kg)||kg<0||!number(now)||!number(reserveKg)||reserveKg<0)return null;
    const rows=reportRows(history,{},dates(7,now));
    const valid=rows.filter(r=>number(r.kg));
    const rate=valid.length?valid.reduce((sum,r)=>sum+r.kg,0)/valid.length:null;
    const due=kg<=reserveKg;
    if(valid.length<5||!(rate>0))return due?{due,rate:null,count:valid.length,reserveKg}:null;
    const schedule=weatherSchedule(history,weather,forecast,now);
    const reserve=Math.max(0,kg-reserveKg);
    const actual=depletionAt(reserve,now,schedule,rate);
    const empty=depletionAt(kg,now,schedule,rate);
    if(!number(empty.at)||!number(actual.at))return due?{due,rate:null,count:valid.length,reserveKg}:null;
    const low=Math.min(...valid.map(r=>r.kg)),high=Math.max(...valid.map(r=>r.kg));
    const early=depletionAt(reserve,now,schedule,high,'high').at;
    const late=depletionAt(reserve,now,schedule,low,'low').at;
    return {due,rate,count:valid.length,reserveKg,untilEmpty:(empty.at-now)/dayMs,
      untilReserve:(actual.at-now)/dayMs,at:actual.at,baselineAt:now+reserve/rate*dayMs,
      earliestAt:early,latestAt:late,weatherDays:actual.used};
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
  root.KotlowniaInsights={dates,parseHistory,sliceSummary,reportRows,reportMeasuredMonths,weatherComparison,refillForecast,temperatureBands,temperatureEstimate,calibration};
})(typeof window==='undefined'?globalThis:window);
