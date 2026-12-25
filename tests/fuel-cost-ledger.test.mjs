import test from 'node:test';
import assert from 'node:assert/strict';
import '../fuel-cost-ledger.js';
const {calculate,normalizePrice,cycleCost,preview,consumed}=globalThis.KotlowniaFuelCosts;
const now=Date.parse('2026-12-25T10:00:00+01:00');
const d=(id,date,bags,pricePerTon)=>({id,date,bags,pricePerTon});
const f=(id,date,bags,kind='full')=>({id,date,bags,kind});
test('FIFO uses the earlier delivery and prices a mixed feed without changing original records',()=>{
  const deliveries=[d(2,'2026-12-02',2,2000),d(1,'2026-12-01',2,1000)];
  const feeds=[f(4,'2026-12-03T08:00:00+01:00',3)];
  const original=JSON.stringify([deliveries,feeds]);
  const m=calculate(deliveries,feeds,25,5000,now);
  assert.equal(m.byFeed.get(4).costPln,100);
  assert.equal(m.byFeed.get(4).estimatedKg,0);
  assert.equal(m.stockKg,25);
  assert.equal(m.stockPln,50);
  assert.equal(m.totalDeliveredPln,150);
  assert.equal(m.totalFedPln+m.stockPln,m.totalDeliveredPln);
  assert.equal(JSON.stringify([deliveries,feeds]),original);
});
test('a same-day receipt is available to its first fill and the top-up is counted once',()=>{
  const m=calculate([d(1,'2026-12-01',2,1000),d(2,'2026-12-02',2,2000)],[
    f(5,'2026-12-01T10:00',1),f(6,'2026-12-03T10:00',2,'topup')
  ],25,3000,now);
  const c=cycleCost({id:5,topups:[{id:6},{id:6}]},m);
  assert.equal(c.kg,75);
  assert.equal(c.costPln,100);
  assert.equal(consumed(c,60).costPln,70);
  assert.equal(consumed(c,20,3,40).costPln,30);
  assert.equal(preview(m,25).costPln,50);
  assert.equal(preview(m,50).costPln,125);
  assert.equal(preview(m,50).shortageKg,25);
  assert.equal(m.stockKg,25);
});
test('fallback price affects only undocumented values; zero is a known valid price',()=>{
  const deliveries=[d(1,'2026-12-01',1,null),d(2,'2026-12-02',1,0),d(3,'2026-12-03',1,1200)];
  const feeds=[f(5,'2026-12-04T10:00',3)];
  const a=calculate(deliveries,feeds,25,1500,now);
  const b=calculate(deliveries,feeds,25,2000,now);
  assert.equal(a.byDelivery.get(2).costPln,0);
  assert.equal(a.byDelivery.get(2).estimatedKg,0);
  assert.equal(a.byDelivery.get(1).estimatedKg,25);
  assert.equal(a.byFeed.get(5).costPln,67.5);
  assert.equal(b.byFeed.get(5).costPln,80);
  assert.equal(a.byDelivery.get(3).costPln,b.byDelivery.get(3).costPln);
  assert.equal(a.totalFedEstimatedKg,25);
});
test('missing earlier inventory never acquires the price of a later purchase',()=>{
  const m=calculate([d(1,'2026-12-03',2,2000)],[
    f(5,'2026-12-02T10:00',1),f(6,'2026-12-04T10:00',0.5)
  ],25,1000,now);
  assert.equal(m.byFeed.get(5).costPln,25);
  assert.equal(m.byFeed.get(5).estimatedKg,25);
  assert.equal(m.byFeed.get(6).costPln,25);
  assert.equal(m.missingStockKg,25);
  assert.equal(m.reconciledKg,25);
  assert.equal(m.uncoveredKg,0);
  assert.equal(m.stockKg,12.5);
  assert.equal(m.stockPln,25);
});
test('future and invalid entries are excluded and invalid prices are not zero',()=>{
  const m=calculate([d(1,'2026-12-25',1,'1200,5'),d(2,'2026-12-26',1,2000),d(3,'2026-02-31',1,1000)],[
    f(4,'2026-12-26T01:00',1),f(5,'2026-12-25T09:00:00+01:00',0.5)
  ],25,1500,now);
  assert.equal(m.totalDeliveredKg,25);
  assert.equal(m.totalFedKg,12.5);
  assert.equal(m.omittedRows,3);
  assert.equal(normalizePrice(''),null);
  assert.equal(normalizePrice(null),null);
  assert.equal(normalizePrice(true),null);
  assert.equal(normalizePrice(-1),null);
  assert.equal(normalizePrice('abcd'),null);
  assert.equal(normalizePrice('1200,5'),1200.5);
});
