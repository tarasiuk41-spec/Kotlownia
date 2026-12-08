import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeRows,parseGniazdkoCsv,todayReading} from '../gniazdko-import.js';

const header='kind;time;end;value;known_ms;source\n';
const now=Date.parse('2026-12-08T12:00:00Z');
const sample=(at,kg,source='LAN')=>parseGniazdkoCsv(header+'feeder_estimate;'+at+';;'+kg+';;'+source)[0];
test('the meter estimate wins over the run time estimate and carries the measured timestamp',()=>{
 const fallback=parseGniazdkoCsv(header+'feeder_day;2026-12-07T23:00:00Z;2026-12-08T23:00:00Z;60000;120000;LAN')[0];
 const meter=sample('2026-12-08T11:00:00Z',1.23456);
 assert.equal(todayReading([fallback],now).kg,0.24);
 assert.deepEqual(todayReading([fallback,meter],now),{kg:1.23456,source:'LAN',at:meter.time});
 assert.equal(todayReading([meter],now+86400000),null);
});
test('only the freshest meter estimate for a Warsaw day is retained',()=>{
 const old=sample('2026-12-08T10:00:00Z',1.1,'TUYA');
 const fresh=sample('2026-12-08T11:00:00Z',1.2);
 assert.deepEqual(mergeRows([old],[fresh,old]).rows,[fresh]);
 assert.equal(todayReading([sample('2026-12-08T10:00:00Z',0)],now).kg,0);
 assert.throws(()=>sample('2026-12-08T10:00:00Z',-1));
});
