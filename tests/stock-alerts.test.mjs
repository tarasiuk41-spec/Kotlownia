import test from 'node:test';
import assert from 'node:assert/strict';
import {kotlowniaAlertPlan} from '../stock-alerts.js';
const day=86400000,filled=Date.parse('2026-12-01T10:00:00+01:00');
const metrics={avgDailyKg:10,ongoingCycle:{id:912,date:'2026-12-01T10:00:00+01:00',weightKg:50},closedCycles:[{id:910}]};
test('threshold schedule matches the displayed reserve estimate',()=>{
  assert.deepEqual(kotlowniaAlertPlan(metrics,filled+day),{cycle:'912',filled,due10:filled+4*day,due5:filled+4.5*day});
  const next={...metrics,ongoingCycle:{...metrics.ongoingCycle,id:913,date:'2026-12-03T10:00:00+01:00'}};
  assert.equal(kotlowniaAlertPlan(next,filled+4*day).due10,filled+6*day);
});
test('does not alert for seeded demo cycles, an unknown burn rate, missing fills, or future fills',()=>{
  for(const candidate of [null,{...metrics,closedCycles:[{id:203}]},{...metrics,ongoingCycle:{...metrics.ongoingCycle,id:204}},
    {...metrics,avgDailyKg:0},{...metrics,closedCycles:[]}])assert.equal(kotlowniaAlertPlan(candidate,filled+day),null);
  assert.equal(kotlowniaAlertPlan(metrics,filled-day),null);
});
