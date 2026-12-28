import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
const js=await readFile(new URL('../kotlownia-insights.js',import.meta.url),'utf8');
const api=new Function(js+';return globalThis.KotlowniaInsights')();
const now=Date.parse('2026-12-28T15:00:00+01:00');
const ds=api.dates(7,now);
function history(kg){return {days:ds.map((date,i)=>({date,kg:kg[i]??null}))}}
test('refill date: Warsaw finished days, at 15 kg, independent of server days estimate',()=>{
  const f=api.refillForecast({kg:95,sharedFresh:true,history:history([10,10,10,10,10,null,10]),now});
  assert.equal(f.count,6);assert.equal(f.rate,10);assert.equal(f.untilReserve,8);assert.equal(f.at,now+8*86400000);
  assert.equal(f.untilEmpty,9.5);assert.equal(f.due,false);
});
test('refill forecast unavailable for stale stock, 4/7 actual days, zero daily burn and duplicate dates',()=>{
  const h=history([10,10,10,10,10,10,10]);
  assert.equal(api.refillForecast({kg:95,sharedFresh:false,history:h,now}),null);
  assert.equal(api.refillForecast({kg:95,sharedFresh:true,history:history([10,10,null,10,10,null,null]),now}),null);
  assert.equal(api.refillForecast({kg:95,sharedFresh:true,history:history([0,0,0,0,0,0,0]),now}),null);
  assert.equal(api.refillForecast({kg:95,sharedFresh:true,history:{days:[...h.days.slice(0,4),h.days[3]]},now}),null);
});
test('stock at or below reserve prompts physical check even if history missing',()=>{
  for (const kg of [15,5,0])assert.equal(api.refillForecast({kg,sharedFresh:true,history:null,now}).due,true);
});
test('temperature bands preserve zero, exact boundaries and missing pairs',()=>{
  const values=[[-6,10],[-5,12],[-4,8],[0,0],[4,4],[5,7],[9.9,null],[10,3],[null,100]];
  assert.deepEqual(api.temperatureBands(values.map(([temp,kg])=>({temp,kg}))).map(r=>[r.count,r.mean]),[[1,10],[2,10],[2,2],[1,7],[1,3]]);
  assert.ok(api.temperatureBands([]).every(r=>r.mean===null&&r.count===0));
});
test('fuel expense estimates do not invent missing price, true zero burn costs zero',()=>{
  const h=history([10,null,0,20,null,null,null]);
  assert.equal(api.sliceSummary(h,7,()=>2).cost,60);
  assert.equal(api.sliceSummary(h,7,d=>d===ds[2]?null:2).cost,60);
  assert.equal(api.sliceSummary(h,7,d=>d===ds[3]?null:2).cost,null);
});
