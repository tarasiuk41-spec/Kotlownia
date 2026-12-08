import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareDays, supplyMetrics, warsawLocal } from '../kotlownia-ab.js';

const min=60000;
const dayA='2026-12-07',dayB='2026-12-08';
const ms=(day,time)=>warsawLocal(day,time);
const point=(kind,time,value)=>({kind,time,value,end:null,knownMs:null,source:'LAN'});
const heating=(time,end)=>({kind:'pump',time,end,value:null,knownMs:null,source:'WT-20'});
const observations=(start,points)=>points.map(([off,value])=>point('supply',start+off*min,value));

test('local time is Warsaw time and ambiguous or skipped wall clock times are rejected',()=>{
 assert.equal(ms(dayB,'06:09'),Date.parse('2026-12-08T05:09:00Z'));
 assert.equal(ms('2026-03-29','02:15'),null);
 assert.equal(ms('2026-10-25','02:15'),null);
 assert.equal(ms('2026-02-31','08:00'),null);
});

test('supply uses actual measurements, and does not infer a 33C crossing or recovery over gaps',()=>{
 const start=ms(dayB,'08:00');
 const cycle=heating(start,start+40*min);
 const good=supplyMetrics(cycle,observations(start,[[-1,32],[1,30],[4,28],[8,29],[12,32],[14,33]]));
 assert.equal(good.initial,32);
 assert.equal(good.min,28);
 assert.equal(good.drop,4);
 assert.equal(good.rebound,12);
 assert.equal(good.c33,14);
 const gap=supplyMetrics(cycle,observations(start,[[-1,32],[1,30],[4,28],[8,29],[29,34]]));
 assert.equal(gap.drop,4);
 assert.equal(gap.rebound,null);
 assert.equal(gap.c33,null);
 assert.equal(gap.thresholdObserved,true);
 const earlyGap=supplyMetrics(cycle,observations(start,[[-1,32],[1,30],[9,27],[11,29]]));
 assert.equal(earlyGap.min,null);
 assert.equal(earlyGap.drop,null);
});

test('B only counts complete post-change cycles; unmatched weather is not invented; estimate states coverage',()=>{
 const a=ms(dayA,'08:00'), b=ms(dayB,'08:10'), late=ms(dayB,'15:00');
 const rows=[
  heating(a,a+30*min),heating(b,b+30*min),heating(late,late+30*min),
  heating(ms(dayB,'05:50'),ms(dayB,'06:20')),
  point('outdoor',a-20*min,-1),point('outdoor',b-50*min,.5),point('outdoor',late-61*min,.2),
  ...observations(a,[[-1,32],[1,31],[4,29],[8,30],[10,32],[15,33]]),
  ...observations(b,[[-1,32],[1,31],[4,30],[8,33],[10,32]]),
  ...observations(late,[[-1,32],[1,31],[4,30],[8,33],[10,32]]),
  {kind:'feeder_day',time:ms(dayA,'00:00'),end:ms(dayB,'00:00'),value:100*min,knownMs:20*60*min,source:'LAN'}
 ];
 const result=compareDays(rows,{dayA,dayB,changeTime:'06:09'});
 assert.equal(result.a.length,1);
 assert.equal(result.b.length,2);
 assert.equal(result.pairs.length,1);
 assert.equal(result.pairs[0].diff,1.5);
 assert.equal(result.unmatchedB[0].outside,null);
 assert.equal(result.dailyA.kg,24);
 assert.equal(result.dailyA.coverage,20/24);
 assert.equal(result.dailyB,null);
});
