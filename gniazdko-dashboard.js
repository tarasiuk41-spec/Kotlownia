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
const api=window.KotlowniaInsights;
const weekCacheKey='kotlownia.feeder-history.v2';
const legacyWeekCacheKey='kotlownia.feeder-week.v1';
const historyEndpoint='https://moje-gniazdko.tarasiuk41.workers.dev/api/kotlownia/sync.csv';
const weekFmt=new Intl.NumberFormat('pl-PL',{maximumFractionDigits:2});
const money=new Intl.NumberFormat('pl-PL',{style:'currency',currency:'PLN'});
let weekPending=null,weekAttempt=null,history=null,historyCached=false;
function getGrant(){try{return JSON.parse(localStorage.getItem(grantKey)||'null');}catch{return null;}}
function validHistory(){return history?.to===api.dates(1)[0]?history:null;}
function effectiveHistory(metrics=window.getCalculatedMetrics()){
  const h=validHistory();if(!h)return null;
  const ratio=shared?.calibration==='manual'&&getGrant()?.token===sharedToken?shared.kgPerKwh:metrics.energyKgPerKwh;
  const original=60000/h.watts*h.rate;
  if(!Number.isFinite(ratio)||ratio<1||ratio>1000||!Number.isFinite(original)||original<=0||Math.abs(ratio-original)<0.001)return h;
  return {...h,localCalibration:true,days:h.days.map(row=>({...row,kg:Number.isFinite(row.kg)?row.kg*ratio/original:null}))};
}
function weekRate(){const s=api.sliceSummary(effectiveHistory(),7);return s?.count>=4&&s.average>0?s.average:null;}
function updateHistoryDisplay(metrics=window.getCalculatedMetrics()){
  const data=effectiveHistory(metrics);window.kotlowniaMeasurementHistory=data;
  const price=date=>window.measurementCostForDate?.(date,metrics);
  const summary=api.sliceSummary(data,7,price);
  byId('weekFuelCost').textContent=summary?.cost!=null&&summary.count>0?money.format(summary.cost/summary.count):'-';
  byId('weekFuelCostDetails').textContent=(summary?.count??0)+'/7 dni · szacunek; prąd nieujęty.';
  if(data){
    const from=api.dates(7)[0],to=api.dates(1)[0],short=d=>d.slice(8,10)+'.'+d.slice(5,7);
    byId('kpiFeederWeekly').textContent=summary?.average==null?'—':weekFmt.format(summary.average)+' kg/dobę';
    byId('kpiFeederWeeklyDetails').textContent=short(from)+'–'+short(to)+': '+(summary?.count??0)+'/7 dni z potwierdzonymi odczytami'+(historyCached?' · ostatni zapis':'')+(data.localCalibration?' · kalibracja Kotłowni':data.calibration==='default'?' · kalibracja domyślna':'')+'.';
  }else if(validGrant(getGrant())){byId('kpiFeederWeekly').textContent='—';}
  for(const [id,n] of [['Yesterday',1],['Week',7],['Month',30]]){
    const v=api.sliceSummary(data,n,price);
    byId('meas'+id).textContent=v?.total==null?'—':weekFmt.format(v.total)+' kg';
    byId('meas'+id+'Info').textContent=(v?.count??0)+'/'+n+' dni'+(v?.cost!=null?' · ≈ '+money.format(v.cost):'')+(historyCached?' · zapis':'');
  }
}
function acceptHistory(payload,cached=false){
  const n=payload?.days?.length===30?30:7, data=api.parseHistory(payload,n);
  if(!data)return false;
  history=data;historyCached=cached;window.kotlowniaMeasurementHistory=data;
  updateHistoryDisplay();window.updateMeasurementChart?.();redraw();return true;
}
function cachedFeederWeek(){
  try{
    return acceptHistory(JSON.parse(localStorage.getItem(weekCacheKey)||'null'),true)||
      acceptHistory(JSON.parse(localStorage.getItem(legacyWeekCacheKey)||'null'),true);
  }catch{return false;}
}
async function refreshFeederWeek(force=false){
  if(location.origin!=='https://tarasiuk41-spec.github.io')return;
  const grant=getGrant();
  if(!validGrant(grant)){history=null;window.kotlowniaMeasurementHistory=null;updateHistoryDisplay();return;}
  if(weekPending?.token===grant.token)return;
  const key=api.dates(30).join(',');
  if(!force&&weekAttempt?.key===key&&weekAttempt?.token===grant.token&&Date.now()-weekAttempt.at<30*60000)return;
  const operation={token:grant.token};weekPending=operation;weekAttempt={key,token:grant.token,at:Date.now()};
  const cached=validHistory()||cachedFeederWeek();
  if(!cached){byId('kpiFeederWeekly').textContent='—';byId('kpiFeederWeeklyDetails').textContent='Pobieram historię podajnika…';}
  try{
    let response=await fetch(historyEndpoint+'?days=30',{method:'GET',credentials:'omit',cache:'no-store',headers:{Authorization:'Bearer '+grant.token},signal:AbortSignal.timeout(20000)});
    if(!response.ok&&response.status===400)response=await fetch(historyEndpoint+'?week=1',{method:'GET',credentials:'omit',cache:'no-store',headers:{Authorization:'Bearer '+grant.token},signal:AbortSignal.timeout(18000)});
    if(!response.ok)throw Error('unavailable');
    const payload=await response.json();
    if(weekPending!==operation||getGrant()?.token!==operation.token)return;
    if(!acceptHistory(payload))throw Error('invalid');
    try{localStorage.setItem(weekCacheKey,JSON.stringify(payload));}catch{}
  }catch{
    if(weekPending!==operation)return;
    if(!cachedFeederWeek()){byId('kpiFeederWeekly').textContent='—';byId('kpiFeederWeeklyDetails').textContent='Nie można pobrać historii. Odśwież pomiary.';}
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
  const rate=weekRate()??(Number.isFinite(m?.avgDailyKg)&&m.avgDailyKg>0?m.avgDailyKg:0);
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
  try{window.KotlowniaBackup?.capture();localStorage.setItem(correctionKey,JSON.stringify({kg:value,at,cycle:cycleKey(metrics)}));window.KotlowniaBackup?.capture();}
  catch{correctionStatus.textContent='Nie udało się zapisać korekty w tej przeglądarce.';return;}
  e.target.reset();
  correctionStatus.textContent='Zapisano punkt startowy: '+fmt.format(value)+' kg.';
  setSharedAnchor(value,at,'manual');
  redraw();
  window.updateFeedPreview?.();
});
byId('hopperCorrectionClear').addEventListener('click',()=>{
  try{window.KotlowniaBackup?.capture();localStorage.removeItem(correctionKey);window.KotlowniaBackup?.capture();}
  catch{correctionStatus.textContent='Nie udało się usunąć korekty.';return;}
  correctionStatus.textContent='Usunięto lokalną korektę; wspólny stan serwera pozostaje, aż wpiszesz nowy pomiar.';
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

// Read the exact same server state as the widget. Only deliberate stock entries can re-anchor it.
const widgetHopperUrl='https://moje-gniazdko.tarasiuk41.workers.dev/api/kotlownia/widget-hopper';
let shared=null,sharedKnown=false,sharedReadAt=0,sharedPending=null,sharedWriting=false,sharedWarning='',sharedToken=null;
const widgetHopperStatus=document.createElement('p');widgetHopperStatus.className='kpi-sub';widgetHopperStatus.setAttribute('role','status');
byId('hopperSource').after(widgetHopperStatus);
function validShared(s){
  const now=Date.now();
  return s&&Number.isFinite(s.kg)&&s.kg>=0&&s.kg<=10000&&Number.isSafeInteger(s.anchorAt)&&s.anchorAt>0&&s.anchorAt<=now+60000&&
    Number.isSafeInteger(s.at)&&s.at>0&&s.at<=now+60000&&typeof s.stale==='boolean'&&['manual','energy','history'].includes(s.source);
}
function sharedReadSafe(){return sharedKnown&&getGrant()?.token===sharedToken&&Date.now()-sharedReadAt<=120000;}
window.currentSharedHopper=()=>sharedReadSafe()&&shared&&!shared.stale?{...shared}:null;
async function readSharedHopper(force=false){
  if(location.origin!=='https://tarasiuk41-spec.github.io')return false;
  const grant=getGrant();
  if(!validGrant(grant)){shared=null;sharedKnown=false;sharedToken=null;return false;}
  if(sharedToken!==grant.token){shared=null;sharedKnown=false;sharedPending=null;sharedToken=grant.token;sharedReadAt=0;}
  if(sharedPending)return sharedPending;
  if(!force&&sharedReadSafe())return true;
  const token=grant.token;
  const op=(async()=>{
    try{
      const response=await fetch(widgetHopperUrl,{method:'GET',credentials:'omit',cache:'no-store',headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(15000)});
      if(!response.ok)throw Error('Niedostępny wspólny zasobnik.');
      const data=await response.json();
      if(getGrant()?.token!==token)return false;
      if(data.snapshot!==null&&!validShared(data.snapshot))throw Error('Nieprawidłowa odpowiedź zasobnika.');
      const priorRatio=shared?.kgPerKwh;shared=data.snapshot;sharedReadAt=Date.now();sharedKnown=true;redraw();if(priorRatio!==shared?.kgPerKwh)window.updateMeasurementChart?.();window.updateFeedPreview?.();return true;
    }catch{if(getGrant()?.token===token){sharedKnown=false;redraw();}return false;}
  })();
  sharedPending=op;
  try{return await op;}finally{if(sharedPending===op)sharedPending=null;}
}
async function setSharedAnchor(kg,at,source='manual',baseAtOverride=undefined,ratioOverride=undefined){
  const grant=getGrant();
  if(!validGrant(grant)||location.origin!=='https://tarasiuk41-spec.github.io'){
    sharedWarning='Zapis lokalny. Połącz z Gniazdkiem, aby widżet otrzymał wspólny stan.';redraw();return false;
  }
  if(sharedWriting){sharedWarning='Inny zapis jest w toku. Sprawdź wspólny stan i w razie potrzeby ponów korektę.';redraw();return false;}
  if(!Number.isFinite(kg)||kg<0||kg>10000||!Number.isSafeInteger(at)||Math.abs(Date.now()-at)>120000){sharedWarning='Starszy wpis pozostaje lokalny; aby uaktualnić widżet, zmierz aktualny stan.';redraw();return false;}
  sharedWriting=true;
  try{
    if(!await readSharedHopper(true))throw Error('Nie potwierdzono aktualnej wersji na serwerze. Ponów korektę po połączeniu.');
    const currentBase=shared?.anchorAt??null;
    if(baseAtOverride!==undefined&&baseAtOverride!==currentBase)throw Error('Stan na serwerze zmienił się. Sprawdź aktualny poziom i zapisz korektę.');
    const metrics=window.getCalculatedMetrics();
    const kgPerKwh=ratioOverride??(metrics.energyKgPerKwh||shared?.kgPerKwh);
    let rate=weekRate();
    const raw=validHistory();
    if(raw&&Number.isFinite(kgPerKwh)&&kgPerKwh>=1){const original=60000/raw.watts*raw.rate;const h=api.sliceSummary(raw,7);if(h?.count>=4&&h.average>0&&original>0)rate=h.average*kgPerKwh/original;}
    const days=rate&&kg/rate<=3650?Number((kg/rate).toFixed(1)):null;
    const snapshot={kg:Number(kg.toFixed(1)),at,source,days,baseAt:currentBase,
      kgPerKwh:Number.isFinite(kgPerKwh)&&kgPerKwh>=1&&kgPerKwh<=1000?kgPerKwh:null};
    const response=await fetch(widgetHopperUrl,{method:'POST',credentials:'omit',cache:'no-store',headers:{Authorization:'Bearer '+grant.token,'Content-Type':'application/json'},body:JSON.stringify(snapshot),signal:AbortSignal.timeout(15000)});
    const result=await response.json().catch(()=>null);
    if(!response.ok||!result?.ok)throw Error(result?.error||'Nie zapisano wspólnego stanu.');
    sharedWarning='Wspólny stan zapisano: '+fmt.format(snapshot.kg)+' kg.';
    const confirmed=await readSharedHopper(true);
    if(!confirmed||!shared||shared.stale)sharedWarning+=' Brak potwierdzonego odczytu licznika — stan pozostaje zapisem.';
    return true;
  }catch(error){sharedWarning=error.message||'Nie zapisano wspólnego stanu.';return false;}
  finally{sharedWriting=false;redraw();}
}
window.addEventListener('kotlownia:hopper-change',async event=>{
  const change=event.detail;
  if(!change||!Number.isFinite(change.kg)||Math.abs(Date.now()-change.at)>120000){sharedWarning='Zapis historyczny nie zmienia wspólnego zasobnika.';redraw();return;}
  if(change.kind==='full')await setSharedAnchor(change.kg,change.at,'history');
  else if(change.kind==='topup'){
    const prior=change.priorShared;
    if(!prior||prior.stale||!Number.isSafeInteger(prior.anchorAt)||Math.abs(change.at-prior.at)>180000){
      sharedWarning='Dosypkę zapisano w historii. Wprowadź aktualny całkowity zapas w korekcie, aby widżet pokazał prawidłową wartość.';redraw();return;
    }
    await setSharedAnchor(prior.kg+change.kg,change.at,'history',prior.anchorAt);
  }
});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)readSharedHopper(true);});
window.addEventListener('online',()=>readSharedHopper(true));
window.addEventListener('kotlownia:grant',()=>readSharedHopper(true));
setInterval(()=>{if(!document.hidden&&validGrant(getGrant()))readSharedHopper(true);},60000);

const calibrationKey='kotlownia.calibration.v1';
let calibrationResult=null;
const calStatus=byId('calibrationStatus'),calApply=byId('calibrationApply');
function readCal(){try{return JSON.parse(localStorage.getItem(calibrationKey)||'null');}catch{return null;}}
function getCalKg(){const raw=byId('calibrationKg').value.trim(),v=Number(raw);return raw!==''&&Number.isFinite(v)&&v>=0&&v<=10000?v:null;}
function calMessage(){
  const item=readCal();
  if(item&&Number.isSafeInteger(item.at)&&Number.isFinite(item.kg))calStatus.textContent='Pierwszy pomiar: '+fmt.format(item.kg)+' kg, '+dayTime(item.at)+'. Po zużyciu opału zmierz ponownie.';
}
byId('calibrationStart').onclick=()=>{
  const kg=getCalKg(),cycle=cycleKey(window.getCalculatedMetrics());
  if(kg===null||!cycle){calStatus.textContent='Podaj rzeczywistą ilość i upewnij się, że istnieje aktualny zasyp.';return;}
  if(readCal()&&!confirm('Zastąpić poprzedni pomiar początkowy?'))return;
  try{window.KotlowniaBackup?.capture();localStorage.setItem(calibrationKey,JSON.stringify({kg,at:Date.now(),cycle}));window.KotlowniaBackup?.capture();}
  catch{calStatus.textContent='Nie zapisano pomiaru.';return;}
  calibrationResult=null;calApply.hidden=true;calMessage();byId('calibrationKg').value='';
};
byId('calibrationFinish').onclick=async()=>{
  const start=readCal(),endKg=getCalKg(),endAt=Date.now(),metrics=window.getCalculatedMetrics();
  if(!start||!Number.isSafeInteger(start.at)||!Number.isFinite(start.kg)||cycleKey(metrics)!==start.cycle||endKg===null){
    calStatus.textContent='Potrzebne dwa pomiary w tym samym cyklu. Zapisz początek ponownie, jeśli cykl się zmienił.';return;
  }
  if(endAt-start.at<60*60000){calStatus.textContent='Poczekaj przynajmniej godzinę i zmierz ilość ponownie.';return;}
  const grant=getGrant(),request=energyRequest(start.at,endAt);
  if(!validGrant(grant)||!request){calStatus.textContent='Potrzebne aktywne Gniazdko i pomiar nie starszy niż 30 dni.';return;}
  const button=byId('calibrationFinish');button.disabled=true;calApply.hidden=true;calibrationResult=null;calStatus.textContent='Weryfikuję ciągłość licznika podajnika…';
  try{
    const response=await fetch(request.url,{method:'GET',credentials:'omit',cache:'no-store',headers:{Authorization:'Bearer '+grant.token},signal:AbortSignal.timeout(25000)});
    if(!response.ok)throw Error('Nie można pobrać historii energii.');
    const summary=summarizeEnergy(await response.json(),request,endAt);
    if(!summary||!Number.isFinite(summary.kwh)||summary.missing||!Number.isSafeInteger(summary.lastAt)||Math.abs(endAt-summary.lastAt)>120000)throw Error('Brak pełnego odczytu energii do chwili drugiego pomiaru. Nie wyliczam kalibracji.');
    const cycle=activeCycle(metrics);
    const added=(cycle?.topups||[]).filter(r=>new Date(r.date).getTime()>start.at&&new Date(r.date).getTime()<=endAt)
      .reduce((n,r)=>n+Number(r.bags)*metrics.bw,0);
    const result=api.calibration(start.kg,endKg,added,summary.kwh);
    if(!result||result.consumed<1)throw Error('Potrzeba co najmniej 1 kg potwierdzonego zużycia i dodatniego odczytu kWh.');
    calibrationResult={...result,endKg,endAt,cycle:start.cycle};
    calStatus.textContent='Zużyto '+fmt.format(result.consumed)+' kg (dosypki '+fmt.format(added)+' kg), energia '+meterFmt.format(result.kwh)+' kWh. Wynik: '+weekFmt.format(result.ratio)+' kg/kWh.';
    calApply.hidden=false;
  }catch(error){calStatus.textContent=error.message||'Kalibracja niedostępna.';}
  finally{button.disabled=false;}
};
calApply.onclick=async()=>{
  const r=calibrationResult;
  if(!r||cycleKey(window.getCalculatedMetrics())!==r.cycle||!window.applyKotlowniaCalibration?.(r.ratio))return;
  calApply.hidden=true;
  try{window.KotlowniaBackup?.capture();localStorage.removeItem(calibrationKey);window.KotlowniaBackup?.capture();}catch{}
  calStatus.textContent='Zapisano '+weekFmt.format(r.ratio)+' kg/kWh w ustawieniach Kotłowni. Wspólny zasobnik będzie korzystać z tej kalibracji od nowej kotwicy.';
  if(Date.now()-r.endAt<=120000)await setSharedAnchor(r.endKg,r.endAt,'manual',undefined,r.ratio);
  else calStatus.textContent+=' Wprowadź aktualny pomiar w korekcie zasobnika.';
  calibrationResult=null;
};
calMessage();

// Dashboard-only guidance based on the same stock displayed above.
function dashboardSnapshot({stock,authoritative,sharedFresh,forecast,rate,metrics,now}){
  const validKg=stock&&Number.isFinite(stock.kg)&&stock.kg>=0;
  const stale=!!authoritative&&!sharedFresh;
  let level='unknown',badge='Brak danych';
  if(stale){badge='Nieaktualny zapis';}
  else if(validKg){
    if(stock.kg<=5){level='urgent';badge='Pilnie dosyp';}
    else if(stock.kg<=15){level='low';badge='Sprawdź przed dosypką';}
    else if(sharedFresh&&stock.coverageIncomplete===true){level='low';badge='Szacunek z luką';}
    else if(sharedFresh){level='fresh';badge='Wspólny odczyt';}
    else{badge='Szacunek lokalny';}
  }
  let depletion='-',range='',basis=stale?'Nieaktualny zapis — odśwież stan.':!sharedFresh?'Potrzebny aktualny wspólny stan zasobnika.':'Potrzeba ≥ 5 z 7 zakończonych dni i dodatniego spalania.';
  if(forecast?.due){depletion='Sprawdź teraz';basis='Szacunek ≤ 15 kg. Sprawdź poziom przed dosypką.';}
  else if(forecast){
    const date=v=>new Intl.DateTimeFormat('pl-PL',{timeZone:'Europe/Warsaw',day:'numeric',month:'short'}).format(v);
    depletion=date(forecast.at);
    basis='Szacunek'+(stock?.coverageIncomplete===true?' z luką':'')+' · '+weekFmt.format(forecast.rate)+' kg/d · '+forecast.count+'/7 dni z pomiarem'+(historyCached?' · ostatni zapis':'')+'.';
    if(forecast.weatherDays>0)basis+=' Pogoda: '+forecast.weatherDays+' dni, później średnia 7 dni. Bez korekty pogodowej: '+date(forecast.baselineAt)+'.';
    if(Number.isFinite(forecast.earliestAt)&&Number.isFinite(forecast.latestAt)){
      range=(date(forecast.earliestAt)===date(forecast.latestAt)?'Zakres historyczny: '+date(forecast.earliestAt):'Zakres historyczny: '+date(forecast.earliestAt)+' – '+date(forecast.latestAt))+'. Według min./maks. spalania; nie gwarancja.';
    }else if(Number.isFinite(forecast.earliestAt))range='Przy wysokim spalaniu: już '+date(forecast.earliestAt)+'. Górna granica niepewna.';
    if(Number.isFinite(forecast.untilEmpty)&&forecast.untilEmpty>=0)range+=' Do 0 kg: ≈ '+fmt.format(forecast.untilEmpty)+' dni (tylko szacunek; sprawdź przy 15 kg).';
  }
  const modelRate=Number.isFinite(metrics?.avgDailyKg)&&metrics.avgDailyKg>0?metrics.avgDailyKg:null;
  const reserveRate=Number.isFinite(rate)&&rate>0?rate:modelRate;
  let warehouse='Prognoza magazynu niedostępna';
  if(reserveRate&&Number.isFinite(metrics?.stockKg)&&metrics.stockKg>=0){
    const days=metrics.stockKg/reserveRate;
    warehouse=days<=3650?'≈ '+fmt.format(days)+' dni z magazynu'+(rate?'':' (model)'):'Prognoza magazynu niedostępna';
  }
  return {level,badge,depletion,basis,range,warehouse};
}
function renderDashboardSnapshot(args){
  const el=byId('dashHopperCard');if(!el)return;
  const d=dashboardSnapshot(args);
  el.dataset.level=d.level;
  byId('dashHopperBadge').textContent=d.badge;
  byId('dashDepletion').textContent=d.depletion;
  byId('dashForecastBasis').textContent=d.basis;
  byId('dashForecastRange').textContent=d.range;
  byId('dashWarehouseDays').textContent=d.warehouse;
}

function renderToday(metrics){
  const now=Date.now();
  byId('todayDate').textContent=new Intl.DateTimeFormat('pl-PL',{timeZone:'Europe/Warsaw',day:'numeric',month:'long'}).format(now);
  let reading=todayReading(rows,now);
  const h=validHistory(),eff=effectiveHistory(metrics);
  if(reading?.source&&h&&eff?.localCalibration){const ratio=shared?.calibration==='manual'&&getGrant()?.token===sharedToken?shared.kgPerKwh:metrics.energyKgPerKwh;const original=60000/h.watts*h.rate;if(Number.isFinite(ratio)&&original>0)reading={...reading,kg:reading.kg*ratio/original,localCalibration:true};}
  const currentEnergy=energy?.startAt===new Date(metrics?.ongoingCycle?.date??'').getTime()?energy:null;
  const measured=energyReserve(metrics,currentEnergy,now);
  const correction=readCorrection();
  const manual=correctedStock(metrics,correction,now);
  const authoritative=shared&&getGrant()?.token===sharedToken?shared:null;
  const localStock=manual??measured??hopperEstimate(metrics);
  const stock=authoritative??localStock;
  const sharedFresh=!!authoritative&&sharedReadSafe()&&!authoritative.stale;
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
	if(authoritative){
    const gap=authoritative.coverageIncomplete===true&&sharedFresh;
    const minutes=Number.isFinite(authoritative.gapSpanMs)&&authoritative.gapSpanMs>0?Math.round(authoritative.gapSpanMs/60000):null;
    const gapDuration=minutes!==null?' (ok. '+Math.floor(minutes/60)+' godz. '+minutes%60+' min)':'';
    byId('hopperSource').textContent='Wspólny stan Kotłowni i widżetu · '+(!sharedFresh?'ostatni zapis (brak potwierdzonej ciągłości)':gap?'szacunek z różnicy DP108 mimo luki'+gapDuration+'; do kalibracji':'pomiar podajnika')+' · '+dayTime(authoritative.at)+'.';
  }
  widgetHopperStatus.textContent=sharedWarning||(!authoritative&&validGrant(getGrant())?'Ustaw aktualny stan korektą, aby rozpocząć wspólny odczyt.':'');
  byId('todayHopper').textContent=stock?fmt.format(stock.kg)+' kg':'—';
  const rate=weekRate();
  const forecast=api.refillForecast({kg:stock?.kg,sharedFresh,history:eff,now,...(window.kotlowniaForecastWeather?.()||{})});
  byId('todayHopperDays').textContent=Number.isFinite(forecast?.untilReserve)?'Do 15 kg: '+fmt.format(forecast.untilReserve)+' dni':forecast?.due?'Nie czekaj na opróżnienie.':'Prognoza niedostępna';
  renderDashboardSnapshot({stock,authoritative,sharedFresh,forecast,rate,metrics,now});
  updateHistoryDisplay(metrics);
  if(!reading){
    byId('kpiFeederBurn').textContent=legacyValue;
    byId('kpiFeederDetails').textContent=defaultText;
    byId('todayFuelCost').textContent='—';
  } else {
    const hours=Math.floor(reading.knownMs/3600000),minutes=Math.floor(reading.knownMs/60000)%60;
    const price=window.measurementCostForDate?.(warsawDay.format(now),metrics);
    const cost=reading.kg===0?0:Number.isFinite(price)&&price>=0?reading.kg*price:null;
    const coverage=Math.floor(reading.coverage*100);
    byId('kpiFeederBurn').textContent='ok. '+(reading.source?meterFmt:fmt).format(reading.kg)+' kg';
    byId('todayFuelCost').textContent=Number.isFinite(cost)&&cost>=0
      ? new Intl.NumberFormat('pl-PL',{style:'currency',currency:'PLN'}).format(cost):'—';
    if(reading.source){
      const time=new Intl.DateTimeFormat('pl-PL',{timeZone:'Europe/Warsaw',hour:'2-digit',minute:'2-digit'}).format(reading.at);
      byId('kpiFeederDetails').textContent='Szacunek z licznika podajnika w Moim gniazdku ('+(reading.source==='TUYA'?'Tuya':'LAN')+'). Odczyt do '+time+
        (reading.localCalibration?'. Przeliczono kalibracją Kotłowni.':reading.source==='LAN-default'?'. Przeliczono według domyślnych ustawień Gniazdka.':'.');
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
mountStockAlerts(byId('stockAlerts'),()=>{const m=window.getCalculatedMetrics();const s=window.currentSharedHopper();return {...m,avgDailyKg:weekRate()??m.avgDailyKg,energyReserve:s?{kg:s.kg,asOf:s.at}:window.currentEnergyReserve(m)};});

byId('pasteFeederReading').onclick=()=>{
  byId('gniazdoImport').open=true;
  byId('gniazdoImport').scrollIntoView({block:'nearest',behavior:'smooth'});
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
byId('gnSyncRefresh').addEventListener('click',()=>{refreshEnergy(undefined,true);refreshFeederWeek(true);readSharedHopper(true);});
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
readSharedHopper(true);
