import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
const js=await readFile(new URL('../kotlownia-insights.js',import.meta.url),'utf8');
const api=new Function(js+';return globalThis.KotlowniaInsights')();
const now=Date.parse('2026-12-30T12:00:00+01:00');
const ds=api.dates(30,now), weather={}, history={days:ds.map((date,i)=>{
  weather[date]={mean:i<23?0:4};return {date,kg:i<23?12:8};
})};
const rows=api.reportRows(history,weather,ds);
test('empirical calculator uses three nearby days, no extrapolation, no null substitution',()=>{
  assert.equal(api.temperatureEstimate(rows,0).mean,12);
  assert.equal(api.temperatureEstimate(rows,4).mean,8);
  assert.equal(api.temperatureEstimate(rows,-2).mean,null);
  assert.equal(api.temperatureEstimate(rows.slice(-2),4).mean,null);
  assert.equal(api.temperatureEstimate([{temp:0,kg:0},{temp:0,kg:3},{temp:0,kg:6},{temp:0,kg:null}],0).mean,3);
  assert.equal(api.temperatureEstimate(rows,null).mean,null);
});
const coldForecast={fetchedAt:now,days:{'2026-12-30':0,'2026-12-31':0,'2027-01-01':0}};
test('colder forecast accelerates refill with contiguous comparable days and historical range',()=>{
  const base=api.refillForecast({kg:50,sharedFresh:true,history,now});
  const adjusted=api.refillForecast({kg:50,sharedFresh:true,history,weather,forecast:coldForecast,now});
  assert.ok(adjusted.at<base.at&&adjusted.weatherDays===3&&adjusted.earliestAt<=adjusted.at&&adjusted.latestAt>=adjusted.at);
  assert.equal(adjusted.baselineAt,base.at);
});
test('forecast stale, unsupported or gaps fall back to baseline; stale stock hides all forecast',()=>{
  const base=api.refillForecast({kg:50,sharedFresh:true,history,now});
  for(const f of [{...coldForecast,fetchedAt:now-13*3600000},{...coldForecast,days:{'2026-12-30':-10}},{...coldForecast,days:{'2026-12-31':0}}]){
    assert.equal(api.refillForecast({kg:50,sharedFresh:true,history,weather,forecast:f,now}).at,base.at);
  }
  assert.equal(api.refillForecast({kg:50,sharedFresh:false,history,weather,forecast:coldForecast,now}),null);
});
test('weather day fraction respects Warsaw summer clock change',()=>{
  const spring=Date.parse('2027-03-28T12:00:00+02:00');
  const h={days:api.dates(30,spring).map(date=>({date,kg:23}))};
  const w=Object.fromEntries(h.days.map(r=>[r.date,{mean:5}]));
  const f=api.refillForecast({kg:27,sharedFresh:true,history:h,weather:w,forecast:{fetchedAt:spring,days:{'2027-03-28':5}},now:spring});
  assert.equal(f.at,Date.parse('2027-03-29T00:00:00+02:00'));
});
