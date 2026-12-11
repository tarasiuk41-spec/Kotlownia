import test from 'node:test';
import assert from 'node:assert/strict';
import {energyRequest,energyReserve,summarizeEnergy} from '../feeder-energy.js';
const start=Date.parse('2026-12-08T22:34:00Z'),end=Date.parse('2026-12-09T06:20:00Z'),midnight=Date.parse('2026-12-08T23:00:00Z');
const request=energyRequest(start,end);
const payload={from:'2026-12-08',to:'2026-12-09',timeZone:'Europe/Warsaw',days:[
  {date:'2026-12-08',startAt:start,measuredTo:midnight,kwh:.022,status:'complete',source:'lan-cumulative'},
  {date:'2026-12-09',startAt:midnight,measuredTo:end,kwh:.07,status:'through-sample',source:'lan-cumulative'}
]};
test('energy from the exact start and complete days only, through the latest sample',()=>{
  assert.equal(request.from,'2026-12-08');
  assert.equal(request.to,'2026-12-09');
  const energy=summarizeEnergy(payload,request,end);
  assert.ok(Math.abs(energy.kwh-.092)<1e-10);
  assert.equal(energy.lastAt,end);
});
test('gaps, duplicates, stale samples and an approximate baseline never count as zero',()=>{
  for(const days of [[payload.days[1]], [...payload.days,payload.days[0]],[{...payload.days[0],startAt:start+60000},payload.days[1]]])
    assert.equal(summarizeEnergy({...payload,days},request,end).kwh,null);
  assert.equal(summarizeEnergy(payload,request,end+16*60000).kwh,null);
});
test('only explicit calibration can turn kWh into stock kilograms; topup mass remains included',()=>{
  const energy=summarizeEnergy(payload,request,end);
  const m={ongoingCycle:{id:901,date:new Date(start).toISOString(),weightKg:75},avgDailyKg:12};
  assert.equal(energyReserve(m,energy,end),null);
  const stock=energyReserve({...m,energyKgPerKwh:50},energy,end);
  assert.ok(Math.abs(stock.kg-70.4)<1e-10);
});
test('reported-only Tuya increment can be shown separately but cannot drive alerts or balance',()=>{
  const first={...payload.days[0],source:'tuya-report-log',status:'partial',reason:'tuya-reported-increments',kwh:null,observedKwh:.02};
  const e=summarizeEnergy({...payload,days:[first,payload.days[1]]},request,end);
  assert.equal(e.kwh,null);
  assert.ok(Math.abs(e.reportedKwh-.09)<1e-10);
  assert.deepEqual(e.reportedDays,['2026-12-08']);
});
