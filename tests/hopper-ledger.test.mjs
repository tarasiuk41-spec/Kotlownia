import test from 'node:test';
import assert from 'node:assert/strict';
import '../hopper-ledger.js';
import {kotlowniaAlertPlan} from '../stock-alerts.js';
import {hopperEstimate} from '../gniazdko-import.js';
const {group,estimate}=globalThis.KotlowniaLedger;
const DAY=86400000,t0=Date.parse('2026-12-01T10:00:00+01:00');
const entry=(id,bags,after=0,kind='full')=>({id,bags,kind,date:new Date(t0+after*DAY).toISOString()});
test('13 kg + 25 kg = 38 kg without closing the existing cycle',()=>{
  const {rows,cycles}=group([entry(900,2),entry(901,1,3.7,'topup')],t0+3.7*DAY);
  assert.equal(cycles.length,1);
  assert.equal(cycles[0].bags,3);
  assert.equal(rows.reduce((n,f)=>n+f.bags,0),3);
  assert.equal(estimate(cycles[0],25,10,t0+3.7*DAY).kg,38);
  assert.equal(estimate(cycles[0],25,10,t0+4.7*DAY).kg,28);
});
test('does not subtract theoretical burn below zero before a late top-up; new fill ends the previous cycle',()=>{
  const {cycles}=group([entry(902,1),entry(903,1,5,'topup'),entry(904,2,6)],t0+7*DAY);
  assert.equal(cycles.length,2);
  assert.equal(estimate(cycles[0],25,10,t0+5*DAY).kg,25);
  assert.equal(estimate(cycles[1],25,10,t0+7*DAY).kg,40);
});
test('dosypka updates thresholds without rewriting the previous fill',()=>{
  const {cycles}=group([entry(900,2),entry(901,1,3.7,'topup')],t0+3.7*DAY);
  const c=cycles[0], stockEstimate=estimate(c,25,10,t0+3.7*DAY);
  const metrics={ongoingCycle:c,stockEstimate,closedCycles:[{id:899}],avgDailyKg:10};
  assert.equal(hopperEstimate(metrics).kg,38);
  assert.equal(kotlowniaAlertPlan(metrics,t0+3.7*DAY).cycle,'901');
  assert.equal(kotlowniaAlertPlan(metrics,t0+3.7*DAY).due10,t0+6.5*DAY);
});
test('unknown burn rate is not interpreted as zero after a fill',()=>{
  const {cycles}=group([entry(900,2)],t0+DAY);
  assert.equal(estimate(cycles[0],25,0,t0+DAY),null);
});
