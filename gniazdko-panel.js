import {CSV_LIMIT,FEEDER_KG_PER_MIN,hopperEstimate,loadGniazdkoRows,mergeRows,parseGniazdkoCsv,todayReading,warsawDay} from './gniazdko-import.js?v=dosypki-1';
import {mountAB} from './kotlownia-ab.js';
import {energyRequest,energyReserve,summarizeEnergy} from './feeder-energy.js?v=dosypki-1';
import {validGrant,mountGniazdkoSync} from './gniazdko-sync.js?v=stock-alerts-1';
import {mountStockAlerts} from './stock-alerts.js?v=dosypki-1';

const byId=id=>document.getElementById(id);
const fmt=new Intl.NumberFormat('pl-PL',{maximumFractionDigits:1});
const meterFmt=new Intl.NumberFormat('pl-PL',{maximumFractionDigits:3});
let rows=loadGniazdkoRows(localStorage);
const dataKey='kotlownia.gniazdko.v1';
const ab=mountAB(byId('kotlowniaAB'),{getRows:()=>rows});
const defaultText=byId('kpiFeederDetails').textContent;
const legacyValue=byId('kpiFeederBurn').textContent;
const grantKey='kotlownia.gniazdko.sync.v1';
const weekCacheKey='kotlownia.feeder-week.v1';
const weekEndpoint='https://moje-gniazdko.tarasiuk41.workers.dev/api/kotlownia/sync.csv?week=1';
const weekFmt=new Intl.NumberFormat('pl-PL',{maximumFractionDigits:2});
let weekPending=null,weekAttempt=null;
function expectedWeek(now=Date.now()){
  const today=warsawDay.format(now),end=Date.parse(today+'T00:00:00Z');
  return Array.from({length:7},(_,i)=>new Date(end-(7-i)*86400000).toISOString().slice(0,10));
}
function validatedWeek(payload,now=Date.now()){
  const dates=expectedWeek(now);
  if(!payload||payload.from!==dates[0]||payload.to!==dates[6]||!Array.isArray(payload.days)||payload.days.length!==7||!Number.isSafeInteger(payload.asOf)||payload.asOf>now+60000)return null;
  const rows=dates.map(date=>payload.days.filter(r=>r?.date===date));
  if(rows.some(r=>r.length!==1))return null;
  const valid=rows.map(r=>r[0]).filter(r=>typeof r.kg==='number'&&Number.isFinite(r.kg)&&r.kg>=0&&r.kg<=1000&&Number.isSafeInteger(r.at)&&r.at>0&&r.at<=now&&
    ['lan','tuya','panel','archive','lan-runtime'].includes(r.source));
  return {count:valid.length,average:valid.length?valid.reduce((sum,row)=>sum+row.kg,0)/valid.length:null,from:dates[0],to:dates[6],defaultCalibration:payload.calibration==='default'};
}
function renderFeederWeek(payload,cached=false){
  const summary=validatedWeek(payload);
  if(!summary)return false;
  const head=byId('kpiFeederWeekly'),detail=byId('kpiFeederWeeklyDetails');
  const short=d=>d.slice(8,10)+'.'+d.slice(5,7);
  head.textContent=summary.average===null?'—':weekFmt.format(summary.average)+' kg/dobę';
  detail.textContent=short(summary.from)+'–'+short(summary.to)+': '+summary.count+'/7 dni z potwierdzonymi odczytami. '+
    (summary.count?'Szacunek z rejestrów licznika lub niemal pełnej historii pracy; braków nie dolicza.':'Brak wystarczających danych pomiarowych.')+
    (summary.defaultCalibration&&summary.count?' Kalibracja domyślna.':'')+(cached?' (ostatni zapis)':'');
  return true;
}
function cachedFeederWeek(){
  try{return renderFeederWeek(JSON.parse(localStorage.getItem(weekCacheKey)||'null'),true);}
  catch{return false;}
}
async function refreshFeederWeek(force=false){
  if(location.origin!=='https://tarasiuk41-spec.github.io')return;
  let grant;
  try{grant=JSON.parse(localStorage.getItem(grantKey)||'null');}catch{}
  if(!validGrant(grant))return;
  if(weekPending?.token===grant.token)return;
  const key=expectedWeek().join(',');
  if(!force&&weekAttempt?.key===key&&weekAttempt?.token===grant.token&&Date.now()-weekAttempt.at<30*60000)return;
  const operation={token:grant.token};weekPending=operation;weekAttempt={key,token:grant.token,at:Date.now()};
  const cached=cachedFeederWeek();
  if(!cached){byId('kpiFeederWeekly').textContent='—';byId('kpiFeederWeeklyDetails').textContent='Pobieram odczyty z ostatnich 7 zakończonych dni…';}
  try{
    const response=await fetch(weekEndpoint,{method:'GET',credentials:'omit',cache:'no-store',headers:{Authorization:'Bearer '+grant.token},signal:AbortSignal.timeout(18000)});
    if(!response.ok)throw Error('unavailable');
    const payload=await response.json();
    if(weekPending!==operation)return;
    let activeGrant;try{activeGrant=JSON.parse(localStorage.getItem(grantKey)||'null');}catch{}
    if(activeGrant?.token!==operation.token)return;
    if(!renderFeederWeek(payload))throw Error('invalid');
    try{localStorage.setItem(weekCacheKey,JSON.stringify(payload));}catch{}
  }catch{
    if(weekPending!==operation)return;
    if(!cachedFeederWeek()){byId('kpiFeederWeekly').textContent='—';byId('kpiFeederWeeklyDetails').textContent='Nie można pobrać historii 7 dni. Spróbuj odświeżyć pomiary z Gniazdka.';}
  }finally{if(weekPending===operation)weekPending=null;}
}

let energy=null, pending=null, attempted=null, energyNote='';
const dayTime=time=>new Intl.DateTimeFormat('pl-PL',{timeZone:'Europe/Warsaw',hour:'2-digit',minute:'2-digit',day:'2-digit',month:'2-digit'}).format(time);
window.currentEnergyReserve=metrics=>energyReserve(metrics,energy);
const correctionKey='kotlownia.hopper-correction.v1';
const activeCycle=m=>m?.ongoingCycle && ![201,202,203,204].includes(Number(m.ongoingCycle.id)) ? m.ongoingCycle : null;
const cycleKey=m=>{const c=activeCycle(m);return c?String(c.id)+'/'+c.date:null;};
function readCorrection(){
  try{return JSON.parse(localStorage.getItem(correctionKey)||'null');}
  catch{return null;}
}
function correctedStock(m, correction, at=Date.now()){
  const c=activeCycle(m);
  if(!correction||!Number.isFinite(correction.kg)||correction.kg<0||
     !Number.isSafeInteger(correction.at)||correction.at>at||cycleKey(m)!==correction.cycle||
     (c&&correction.at<new Date(c.date).getTime()))return null;
  const rate=Number.isFinite(m?.avgDailyKg)&&m.avgDailyKg>0?m.avgDailyKg:0;
  let kg=correction.kg, previous=correction.at;
  const bagWeight=Number(m?.bw)>0?Number(m.bw):25;
  const topups=(c?.topups||[]).map(r=>({at:new Date(r.date).getTime(),kg:Number(r.bags)*bagWeight}))
    .filter(r=>r.at>correction.at&&r.at<=at&&Number.isFinite(r.kg)&&r.kg>0).sort((a,b)=>a.at-b.at);
  for(const entry of topups){
    kg=Math.max(0,kg-rate*(entry.at-previous)/86400000)+entry.kg;
    previous=entry.at;
  }
  kg=Math.max(0,kg-rate*(at-previous)/86400000);
  return {kg,days:rate?kg/rate:null,asOf:correction.at};
}
window.currentHopperCorrection=(metrics,at)=>correctedStock(metrics,readCorrection(),at);
const correctionStatus=byId('hopperCorrectionStatus');
byId('hopperCorrectionForm').addEventListener('submit',e=>{
  e.preventDefault();
  const field=byId('hopperCorrectionKg'), raw=field.value.trim(), value=Number(raw.replace(',','.'));
  const time=byId('hopperCorrectionDate').value, now=Date.now(), at=time?new Date(time).getTime():now;
  const metrics=window.getCalculatedMetrics(), cycle=activeCycle(metrics);
  if(!/^\d+(?:[.,]\d)?$/.test(raw)||!Number.isFinite(value)||value<0){
    correctionStatus.textContent='Wpisz nieujemną liczbę, np. 29 lub 28,5.'; return;
  }
  if(!Number.isSafeInteger(at)||at>now||(cycle&&at<new Date(cycle.date).getTime())){
    correctionStatus.textContent='Podaj godzinę pomiaru z bieżącego cyklu, nie z przyszłości.'; return;
  }
  try{localStorage.setItem(correctionKey,JSON.stringify({kg:value,at,cycle:cycleKey(metrics)}));}
  catch{correctionStatus.textContent='Nie udało się zapisać korekty w tej przeglądarce.';return;}
  e.target.reset();
  correctionStatus.textContent='Zapisano punkt startowy: '+fmt.format(value)+' kg.';
  redraw();
  window.updateFeedPreview?.();
});
byId('hopperCorrectionClear').addEventListener('click',()=>{
  try{localStorage.removeItem(correctionKey);}
  catch{correctionStatus.textContent='Nie udało się usunąć korekty.';return;}
  correctionStatus.textContent='Usunięto ręczną korektę.';
  redraw();
  window.updateFeedPreview?.();
});
async function refreshEnergy(metrics=window.getCalculatedMetrics(),force=false){
  if(location.origin!=='https://tarasiuk41-spec.github.io')return;
  let grant;
  try {grant=JSON.parse(localStorage.getItem(grantKey)||'null')}catch{}
  const cycle=metrics?.ongoingCycle;
  const request=cycle?.id!==204?energyRequest(new Date(cycle?.date??'').getTime()):null;
  if(!validGrant(grant)||!request){
    energy=null;energyNote='';pending=null;attempted=null;
    return;
  }
  const key=request.startAt+':'+request.to;
  if(pending?.key===key&&pending?.grant===grant.token)return;
  if(!force&&attempted?.key===key&&attempted?.grant===grant.token&&Date.now()-attempted.at<5*60000)return;
  attempted={key,grant:grant.token,at:Date.now()};
  const operation={key,grant:grant.token};
  pending=operation;
  try{
    const response=await fetch(request.url,{method:'GET',credentials:'omit',
      headers:{Authorization:'Bearer '+grant.token},cache:'no-store',signal:AbortSignal.timeout(21000)});
    if(!response.ok)throw Error('unavailable');
    const result=summarizeEnergy(await response.json(),request);
    if(pending!==operation)return;
    energy=result;
    energyNote=result?'':'Nie można potwierdzić ciągłości licznika.';
  }catch{
    if(pending!==operation)return;
    energy=null;energyNote='Historia energii chwilowo niedostępna.';
  }finally{
    if(pending===operation){
      pending=null;
      redraw();
      window.updateFeedPreview?.();
      window.dispatchEvent(new Event('kotlownia:energy'));
    }
  }
}

// Opt in only on the browser that owns the user's real Kotlownia data.
// Publish the exact rounded amount shown in renderToday, never the demo data.
const widgetHopperKey='kotlownia.widget-hopper.enabled.v1';
const widgetHopperUrl='https://moje-gniazdko.tarasiuk41.workers.dev/api/kotlownia/widget-hopper';
let widgetPending=false,widgetLastSent=null,widgetLastAt=0,widgetCurrent=null;
const widgetHopperSource=byId('hopperSource');
const widgetHopperToggle=document.createElement('button');
widgetHopperToggle.type='button';widgetHopperToggle.className='btn btn-outline btn-sm';
const widgetHopperStatus=document.createElement('p');widgetHopperStatus.className='kpi-sub';widgetHopperStatus.setAttribute('role','status');
widgetHopperSource.after(widgetHopperToggle,widgetHopperStatus);
function widgetHopperEnabled(){try{return localStorage.getItem(widgetHopperKey)==='1';}catch{return false;}}
function widgetHopperRender(){
  widgetHopperToggle.hidden=location.origin!=='https://tarasiuk41-spec.github.io';
  widgetHopperToggle.textContent=widgetHopperEnabled()?'Wyłącz synchronizację widżetu':'Synchronizuj zasobnik z widżetem';
}
async function publishWidgetHopper(force=false){
  if(location.origin!=='https://tarasiuk41-spec.github.io'||document.hidden||!widgetHopperEnabled()||widgetPending)return;
  let grant;try{grant=JSON.parse(localStorage.getItem(grantKey)||'null');}catch{}
  if(!validGrant(grant)){widgetHopperStatus.textContent='Najpierw połącz Kotłownię z Gniazdkiem w sekcji Pomiary z Gniazdka.';return;}
  if(!widgetCurrent){widgetHopperStatus.textContent='Brak rzeczywistego stanu zasobnika do synchronizacji.';return;}
  const snapshot={...widgetCurrent,at:Date.now()},stamp=JSON.stringify(widgetCurrent);
  if(!force&&stamp===widgetLastSent&&Date.now()-widgetLastAt<300000)return;
  widgetPending=true;let sent=false;
  try{
    const response=await fetch(widgetHopperUrl,{method:'POST',credentials:'omit',cache:'no-store',headers:{Authorization:'Bearer '+grant.token,'Content-Type':'application/json'},body:JSON.stringify(snapshot),signal:AbortSignal.timeout(12000)});
    const result=await response.json().catch(()=>null);
    if(!response.ok||!result?.ok)throw Error(result?.error||'Synchronizacja chwilowo niedostępna.');
    widgetLastAt=Date.now();widgetLastSent=stamp;sent=true;
    widgetHopperStatus.textContent='Widżet: zapisano '+fmt.format(snapshot.kg)+' kg o '+dayTime(snapshot.at)+'. Po zamknięciu Kotłowni widżet pokazuje ostatni zapis.';
  }catch(error){widgetHopperStatus.textContent=error.message||'Nie udało się zsynchronizować widżetu.';}
  finally{widgetPending=false;if(sent&&widgetCurrent&&widgetLastSent!==JSON.stringify(widgetCurrent)&&widgetHopperEnabled())publishWidgetHopper();}
}
widgetHopperToggle.onclick=()=>{
  try{
    if(widgetHopperEnabled()){localStorage.removeItem(widgetHopperKey);widgetHopperStatus.textContent='Synchronizacja wyłączona na tym urządzeniu.';}
    else{localStorage.setItem(widgetHopperKey,'1');widgetLastSent=null;publishWidgetHopper(true);}
  }catch{widgetHopperStatus.textContent='Nie można zapisać ustawienia w przeglądarce.';}
  widgetHopperRender();
};
widgetHopperRender();
document.addEventListener('visibilitychange',()=>{if(!document.hidden){redraw();publishWidgetHopper(true);}});
window.addEventListener('online',()=>publishWidgetHopper(true));
window.addEventListener('kotlownia:grant',()=>publishWidgetHopper(true));
setInterval(()=>{if(!document.hidden&&widgetHopperEnabled()){redraw();publishWidgetHopper();}},300000);

function renderToday(metrics){
  const now=Date.now();
  byId('todayDate').textContent=new Intl.DateTimeFormat('pl-PL',{timeZone:'Europe/Warsaw',day:'numeric',month:'long'}).format(now);
  const reading=todayReading(rows,now);
  const currentEnergy=energy?.startAt===new Date(metrics?.ongoingCycle?.date??'').getTime()?energy:null;
  const measured=energyReserve(metrics,currentEnergy,now);
  const correction=readCorrection();
  const manual=correctedStock(metrics,correction,now);
  const stock=manual??measured??hopperEstimate(metrics);
  byId('hopperCorrectionClear').hidden=!correction;
  const sources=currentEnergy?.sources||[];
  const source=sources.some(s=>s.includes('tuya'))?(sources.length>1||sources.includes('lan+tuya')?'LAN i Tuya':'Tuya'):'LAN';
  const fromMeter=currentEnergy?.kwh!=null
    ? 'Energia od zasypu: '+meterFmt.format(currentEnergy.kwh)+' kWh ('+source+', odczyt do '+dayTime(currentEnergy.lastAt)+').' : '';
  byId('hopperSource').textContent=manual
    ? 'Korekta ręczna: ok. '+fmt.format(correction.kg)+' kg ('+dayTime(correction.at)+'). '+
      (manual.days!=null?'Bieżący szacunek uwzględnia późniejsze dosypki i średnie spalanie.':'Brak średniego spalania do odjęcia zużycia po korekcie.')
    : measured
    ? 'Zapas przeliczony według kalibracji kg/kWh. '+fromMeter
    : 'Zapas to szacunek z historii zasypów. '+(currentEnergy?.missing
      ? (currentEnergy.reportedKwh==null?'Brakuje pełnych odczytów energii.'
        :'Energia według dostępnych raportów LAN i Tuya: '+meterFmt.format(currentEnergy.reportedKwh)+' kWh. Kompletność niepotwierdzona.')
      :fromMeter?fromMeter+(metrics?.energyKgPerKwh?'':' Do przeliczenia na kg potrzebna jest kalibracja kg/kWh.')
      :energyNote);
  byId('todayHopper').textContent=stock?fmt.format(stock.kg)+' kg':'—';
  widgetCurrent=stock&&activeCycle(metrics)&&Number.isFinite(stock.kg)&&stock.kg>=0
    ?{kg:Number(fmt.format(stock.kg).replace(/[\s\u00a0\u202f]/g,'').replace(',','.')),source:manual?'manual':measured?'energy':'history',days:Number.isFinite(stock.days)&&stock.days>=0&&stock.days<=3650?Number(fmt.format(stock.days).replace(/[\s\u00a0\u202f]/g,'').replace(',','.')):null}
    :null;
  publishWidgetHopper();

  byId('todayHopperDays').textContent=stock?.days!=null?fmt.format(stock.days)+' dni':'—';
  byId('todayHopperDays').title=stock?'Liczba dni jest prognozą według średniej z zamkniętych cykli.':'Do prognozy potrzebny jest rzeczywisty zasyp i wcześniejszy zamknięty cykl.';
  if(!reading){
    byId('kpiFeederBurn').textContent=legacyValue;
    byId('kpiFeederDetails').textContent=defaultText;
    byId('todayFuelCost').textContent='—';
  } else {
    const hours=Math.floor(reading.knownMs/3600000),minutes=Math.floor(reading.knownMs/60000)%60;
    const cost=reading.kg*metrics?.pricePerKg;
    const coverage=Math.floor(reading.coverage*100);
    byId('kpiFeederBurn').textContent='ok. '+(reading.source?meterFmt:fmt).format(reading.kg)+' kg';
    byId('todayFuelCost').textContent=Number.isFinite(cost)&&metrics.pricePerKg>0
      ? new Intl.NumberFormat('pl-PL',{style:'currency',currency:'PLN'}).format(cost):'—';
    if(reading.source){
      const time=new Intl.DateTimeFormat('pl-PL',{timeZone:'Europe/Warsaw',hour:'2-digit',minute:'2-digit'}).format(reading.at);
      byId('kpiFeederDetails').textContent='Szacunek z licznika podajnika w Moim gniazdku ('+(reading.source==='TUYA'?'Tuya':'LAN')+'). Odczyt do '+time+
        (reading.source==='LAN-default'?'. Przeliczono według domyślnych ustawień Gniazdka.':'.');
    }else byId('kpiFeederDetails').textContent='Szacunek z czasu pracy podajnika ('+FEEDER_KG_PER_MIN.toLocaleString('pl-PL')+
      ' kg/min). Pokrycie od północy do teraz: '+coverage+'% ('+hours+' godz. '+minutes+' min pomiarów). Braki nie są doliczane.';
  }
  const days=[...new Set(rows.map(r=>warsawDay.format(r.time)))];
  byId('gniazdoStored').textContent=rows.length?'Zapisano '+rows.length+' wierszy z '+days.length+' '+(days.length===1?'dnia.':'dni.'):'Brak wczytanych plików.';
}
const redraw=()=>renderToday(window.getCalculatedMetrics());
function applyIncoming(incoming){
  const {rows:next,added,updated,unchanged}=mergeRows(loadGniazdkoRows(localStorage),incoming);
  try{localStorage.setItem(dataKey,JSON.stringify(next));}
  catch{throw Error('Przeglądarka nie zapisała pomiarów. Dotychczasowe dane pozostają bez zmian.');}
  rows=next;
  redraw();
  ab.render();
  return {added,updated,unchanged};
}
mountGniazdkoSync({connect:byId('gnSyncConnect'),refresh:byId('gnSyncRefresh'),
  disconnect:byId('gnSyncDisconnect'),status:byId('gnSyncStatus'),manage:byId('gnSyncManage'),onRows:applyIncoming});
mountStockAlerts(byId('stockAlerts'),()=>{const m=window.getCalculatedMetrics();return {...m,energyReserve:window.currentEnergyReserve(m)};});

byId('pasteFeederReading').onclick=()=>{
  byId('gniazdoImport').open=true;
  byId('gniazdoFile').focus();
};
byId('gniazdoImportForm').addEventListener('submit',async e=>{
  e.preventDefault();
  const button=byId('gniazdoLoad'),status=byId('gniazdoImportStatus');
  if(button.disabled)return;
  button.disabled=true;
  try{
    const file=byId('gniazdoFile').files[0];
    if(!file||file.size>CSV_LIMIT)throw Error('Wybierz plik CSV do 512 kB.');
    const {added,updated,unchanged}=applyIncoming(parseGniazdkoCsv(await file.text()));
    status.textContent='Dodano: '+added+' · Zaktualizowano: '+updated+' · Pominięto bez zmian: '+unchanged+'.';
  }catch(error){status.textContent=error.message||'Nie udało się wczytać pliku.';}
  finally{button.disabled=false;}
});
window.addEventListener('kotlownia:metrics',event=>{renderToday(event.detail);refreshEnergy(event.detail);});
window.addEventListener('kotlownia:grant',()=>{refreshEnergy(undefined,true);refreshFeederWeek(true);redraw();});
window.addEventListener('online',()=>{refreshEnergy(undefined,true);refreshFeederWeek(true);});
byId('gnSyncRefresh').addEventListener('click',()=>{refreshEnergy(undefined,true);refreshFeederWeek(true);});
setInterval(()=>{if(!document.hidden){refreshEnergy();refreshFeederWeek();}},5*60000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshFeederWeek();});
window.addEventListener('storage',event=>{
  if(event.key===correctionKey){redraw();window.updateFeedPreview?.();return;}
  if(event.key!==dataKey)return;
  rows=loadGniazdkoRows(localStorage);
  redraw();
  ab.render();
});
redraw();

refreshEnergy();
refreshFeederWeek();
