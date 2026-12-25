import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBackup,parseBackup,validateBackup,autoBackup,listBackups,restoreBackup,BACKUP_KEYS as k} from '../kotlownia-backup.js';

const time=Date.parse('2026-12-25T12:00:00+01:00');
function sample(){
  return {
    settings:{bagWeight:25,pricePerTon:1500,energyKgPerKwh:2.4,calorificMJ:26,efficiencyPct:85,city:'Łapy',lat:52.99,lon:22.88},
    deliveries:[{id:100,date:'2026-12-01',bags:40,note:'Ekogroszek',pricePerTon:1300}],
    feeds:[{id:101,date:'2026-12-25T10:00',bags:1,kind:'topup',temp:-5,note:'Dosypka'}],
    cleanings:[{id:102,date:'2026-12-20T14:00',burnedKgAtClean:120,note:'Czyszczenie'}],
    presets:[{id:103,name:'Ekogroszek',feedTime:5,pauseTime:55,fan:32,temp:65,active:true,notes:'OK'}],
    dailyWeather:{'2026-12-25':{min:-5,max:2,mean:-2}}
  };
}
function storage(state=sample()){
  const m=new Map([
    [k.state,JSON.stringify(state)],
    [k.correction,JSON.stringify({kg:25,at:time-30000,cycle:'101/2026-12-25T10:00'})],
    [k.theme,'classic'],[k.view,'android'],
    [k.calibration,JSON.stringify({at:time,kg:25,cycle:'101/2026-12-25T10:00',topups:[{id:'102',kg:25}]})],
    ['kotlownia.gniazdko.sync.v1','secret token']
  ]);
  return {m,getItem:key=>m.get(key)??null,setItem:(key,value)=>m.set(key,value),removeItem:key=>m.delete(key)};
}
test('snapshot includes records, correction, calibration, UI settings, but not a grant',()=>{
  const x=storage(),copy=makeBackup(x,time);
  assert.equal(copy.state.deliveries[0].pricePerTon,1300);
  assert.equal(copy.state.settings.energyKgPerKwh,2.4);
  assert.equal(copy.calibrationDraft.kg,25);
  assert.equal(copy.hopperCorrection.kg,25);
  assert.deepEqual(copy.appearance,{theme:'classic',view:'android'});
  assert.equal(JSON.stringify(copy).includes('secret token'),false);
  assert.deepEqual(parseBackup(JSON.stringify(copy)),copy);
});
test('weather-only saves do not rotate substantive versions',()=>{
  const x=storage();
  assert.equal(autoBackup(x,{now:time}).count,1);
  const state=sample();
  state.dailyWeather['2026-12-24']={mean:1,min:0,max:2};state.settings.lastKnownTemp=-2;
  x.setItem(k.state,JSON.stringify(state));
  assert.equal(autoBackup(x,{now:time+5}).created,false);
  assert.equal(listBackups(x).length,1);
  state.feeds.push({id:104,date:'2026-12-25T12:00',bags:1,kind:'topup'});
  x.setItem(k.state,JSON.stringify(state));
  assert.equal(autoBackup(x,{now:time+6}).count,2);
});
test('retains the latest ten substantive changes',()=>{
  const x=storage();
  for(let i=0;i<15;i++){
    const state=sample();state.feeds[0].bags=i+1;x.setItem(k.state,JSON.stringify(state));
    autoBackup(x,{now:time+i});
  }
  const arr=listBackups(x);
  assert.equal(arr.length,10);
  assert.equal(arr[0].state.feeds[0].bags,15);
  assert.equal(arr[9].state.feeds[0].bags,6);
});
test('restore protects previous state and leaves connection grant untouched',()=>{
  const x=storage(),copy=makeBackup(x,time);
  copy.state.feeds[0].bags=5;copy.hopperCorrection=null;copy.calibrationDraft=null;
  restoreBackup(x,copy,{now:time+10});
  assert.equal(JSON.parse(x.getItem(k.state)).feeds[0].bags,5);
  assert.equal(x.getItem(k.correction),null);
  assert.equal(x.getItem(k.calibration),null);
  assert.equal(x.getItem('kotlownia.gniazdko.sync.v1'),'secret token');
  assert.equal(listBackups(x)[0].state.feeds[0].bags,1);
});
test('invalid backups, HTML, injected IDs and credential fields are rejected',()=>{
  const a=makeBackup(storage(),time),clone=()=>JSON.parse(JSON.stringify(a));
  let b=clone();b.state.feeds[0].note='<img src=x onerror=alert(1)>';
  assert.throws(()=>validateBackup(b),/HTML/);
  b=clone();b.state.feeds[0].id='1);alert(1)//';
  assert.throws(()=>validateBackup(b),/identyfikator/);
  b=clone();b.state.settings.accessToken='hidden';
  assert.throws(()=>validateBackup(b),/niedozwolone pole/);
  b=clone();delete b.calibrationDraft;
  assert.equal(validateBackup(b).calibrationDraft,null);
  assert.throws(()=>parseBackup('{broken'),/JSON/);
});
test('quota failure leaves prior local ring untouched',()=>{
  const x=storage();autoBackup(x,{now:time});
  const prior=x.getItem(k.copies),state=sample();
  state.feeds[0].bags=4;x.setItem(k.state,JSON.stringify(state));
  const set=x.setItem;
  x.setItem=(key,val)=>{if(key===k.copies)throw Error('QuotaExceeded');set(key,val);};
  assert.throws(()=>autoBackup(x,{now:time+10}),/Brak miejsca/);
  assert.equal(x.getItem(k.copies),prior);
});
test('failed restore rolls back to previous state',()=>{
  const x=storage(),copy=makeBackup(x,time);
  copy.state.feeds[0].bags=5;copy.hopperCorrection.kg=75;
  const initial=x.getItem(k.state),set=x.setItem;let once=true;
  x.setItem=(key,val)=>{if(once&&key===k.correction){once=false;throw Error('failed');}set(key,val);};
  assert.throws(()=>restoreBackup(x,copy,{now:time+10}),/pozostawiono/);
  assert.equal(x.getItem(k.state),initial);
  assert.equal(JSON.parse(x.getItem(k.correction)).kg,25);
});
