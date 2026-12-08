import test from 'node:test';
import assert from 'node:assert/strict';
import {CSV_LIMIT,hopperEstimate,mergeRows,parseGniazdkoCsv,todayReading} from '../gniazdko-import.js';

const header='kind;time;end;value;known_ms;source';
const set=t=>header+'\n'+t;
const feeder='feeder_day;2026-12-07T00:00:00+01:00;2026-12-08T00:00:00+01:00;5400000;79200000;LAN';
const pump='pump;2026-12-07T12:00:00+01:00;2026-12-07T13:35:00+01:00;;;WT-20';

test('semicolons, BOM and decimal comma parse with UTC normalization',()=>{
 const rows=parseGniazdkoCsv('\ufeff'+header+'\r\n'+feeder+'\r\n'+pump+'\r\nsupply;2026-12-07T12:05:00+01:00;;"31,5";;LAN\r\n');
 assert.equal(rows[2].value,31.5);
 assert.equal(rows[1].time,Date.parse('2026-12-07T11:00:00Z'));
 assert.equal(rows[0].knownMs,79200000);
 const reading=todayReading(rows,Date.parse('2026-12-07T23:59:00+01:00'));
 assert.ok(Math.abs(reading.kg-21.6)<1e-6);
 assert.ok(reading.coverage>.91&&reading.coverage<.92);
 assert.equal(todayReading(rows,Date.parse('2026-12-08T08:00:00+01:00')),null);
});
test('re-import deduplicates and never replaces an aggregate with worse coverage',()=>{
 const rows=parseGniazdkoCsv(set(feeder+'\n'+pump));
 const duplicate=mergeRows(rows,rows);
 assert.equal(duplicate.rows.length,2);
 assert.equal(duplicate.unchanged,2);
 const partial=parseGniazdkoCsv(set(feeder.replace('79200000','70000000')));
 assert.equal(mergeRows(rows,partial).rows[0].knownMs,79200000);
 const newer=parseGniazdkoCsv(set(feeder.replace('79200000','85000000')));
 assert.equal(mergeRows(rows,newer).updated,1);
});
test('rejects invalid rows, overlapping cycles, locale-ambiguous dates and oversized CSV',()=>{
 assert.throws(()=>parseGniazdkoCsv(set(feeder.replace(';5400000;',';999999999;'))),/wierszu 2/);
 assert.throws(()=>parseGniazdkoCsv(set(pump.replace('2026-12-07T12:00:00+01:00','2026-02-31T12:00:00+01:00'))),/wierszu 2/);
 assert.throws(()=>parseGniazdkoCsv('1'.repeat(CSV_LIMIT+1)),/512/);
 const overlapping=pump.replace('T12:00','T12:02');
 assert.throws(()=>mergeRows([],parseGniazdkoCsv(set(pump+'\n'+overlapping))),/nakładające/);
});
test('hopper is separate from energy measurements and does not use demo stock',()=>{
 assert.equal(hopperEstimate({avgDailyKg:10,ongoingCycle:{id:204,weightKg:50,durationDays:1}}),null);
 assert.deepEqual(hopperEstimate({avgDailyKg:10,ongoingCycle:{id:101111,weightKg:50,durationDays:1}}),{kg:40,days:4});
 assert.equal(hopperEstimate({avgDailyKg:0}),null);
});
