// Local, versioned backup of Kotlownia's own data. No credentials, connection grants
// or network access: these copies live on this device until the user downloads one.
export const BACKUP_KEYS=Object.freeze({
  state:'kotlownia_app_v4',
  legacyState:'kotlownia_app_v3',
  correction:'kotlownia.hopper-correction.v1',
  calibration:'kotlownia.calibration.v1',
  theme:'kotlownia_app_theme_v1',
  view:'kotlownia_view_mode_v1',
  copies:'kotlownia.local-backups.v1'
});
const FORMAT='Kotlownia.backup',VERSION=1,MAX_COPIES=10,MAX_RING=900000,MAX_FILE=2000000;
const THEMES=new Set(['classic','ecogreen','cyber','light','amber']);
const VIEWS=new Set(['auto','desktop','android']);
const STATE_FIELDS=['settings','deliveries','feeds','cleanings','presets','dailyWeather'];
const has=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const plain=o=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&Object.getPrototypeOf(o)===Object.prototype;
const safeNumber=(v,min=0)=>typeof v==='number'&&Number.isFinite(v)&&v>=min;
const idOk=v=>Number.isSafeInteger(v)&&v>=0;
const dateOk=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}(?:[T ][\d:.+-]+Z?)?$/.test(v)&&Number.isFinite(Date.parse(v));
const badKey=k=>['__proto__','prototype','constructor'].includes(k)||/(?:password|passwd|secret|token|credential|api.?key|authorization|access.?key|bearer|digest)/i.test(k);
const badText=s=>/<[A-Za-z!/?]/.test(s);
function checkedTree(o,depth=0){
  if(depth>20)throw Error('Kopia ma zbyt zagnieżdżone dane.');
  if(o===null||typeof o==='boolean'||safeNumber(o,-Number.MAX_VALUE))return;
  if(typeof o==='string'){
    // Existing app tables use HTML templates. Reject executable markup from
    // untrusted restore files; ordinary notes and Polish letters are preserved.
    if(badText(o))throw Error('Kopia zawiera niedozwolony kod HTML w polu tekstowym.');
    return;
  }
  if(Array.isArray(o)){if(o.length>30000)throw Error('Za dużo rekordów w kopii.');o.forEach(x=>checkedTree(x,depth+1));return;}
  if(!plain(o))throw Error('Nieprawidłowy format danych kopii.');
  for(const [k,v] of Object.entries(o)){
    if(badKey(k))throw Error('Kopia zawiera niedozwolone pole.');
    checkedTree(v,depth+1);
  }
}
function requireRecord(o){
  if(!plain(o)||!idOk(o.id))throw Error('Nieprawidłowy identyfikator wpisu.');
}
function uniqueRecords(rows,validate){
  if(!Array.isArray(rows))throw Error('Brak prawidłowej listy wpisów.');
  const ids=new Set();
  for(const row of rows){
    requireRecord(row);
    if(ids.has(row.id))throw Error('Powtórzony identyfikator wpisu.');
    ids.add(row.id);validate(row);
  }
}
// State schema keeps optional future non-sensitive fields within known records/settings,
// not arbitrary top-level storage keys. Legacy v3 may omit these two collections.
function validatedState(input){
  if(!plain(input)||!plain(input.settings))throw Error('Brak prawidłowych ustawień Kotłowni.');
  const state={};
  for(const field of STATE_FIELDS){
    if(has(input,field))state[field]=input[field];
    else if(field==='dailyWeather')state[field]={};
    else if(field==='cleanings'||field==='presets')state[field]=[];
    else throw Error('W kopii brakuje: '+field+'.');
  }
  checkedTree(state);
  for(const key of ['bagWeight','calorificMJ','efficiencyPct']){
    if(has(state.settings,key)&&!safeNumber(state.settings[key],0.000001))throw Error('Nieprawidłowe ustawienie: '+key+'.');
  }
  for(const key of ['pricePerTon','cleanThresholdKg','energyKgPerKwh']){
    if(has(state.settings,key)&&state.settings[key]!==null&&!safeNumber(state.settings[key]))throw Error('Nieprawidłowe ustawienie: '+key+'.');
  }
  if(has(state.settings,'city')&&typeof state.settings.city!=='string')throw Error('Nieprawidłowa miejscowość.');
  for(const key of ['lat','lon']){
    if(has(state.settings,key)&&!safeNumber(state.settings[key],key==='lat'?-90:-180))throw Error('Nieprawidłowe współrzędne.');
    if(state.settings[key]>(key==='lat'?90:180))throw Error('Nieprawidłowe współrzędne.');
  }
  uniqueRecords(state.deliveries,row=>{
    if(!dateOk(row.date)||!safeNumber(row.bags,0.000001))throw Error('Nieprawidłowa dostawa.');
    if(has(row,'note')&&typeof row.note!=='string')throw Error('Nieprawidłowy opis dostawy.');
  });
  uniqueRecords(state.feeds,row=>{
    if(!dateOk(row.date)||!safeNumber(row.bags,0.000001))throw Error('Nieprawidłowy zasyp.');
    if(has(row,'kind')&&!['full','topup'].includes(row.kind))throw Error('Nieprawidłowy rodzaj zasypu.');
    if(has(row,'note')&&typeof row.note!=='string')throw Error('Nieprawidłowa notatka zasypu.');
    if(has(row,'temp')&&row.temp!==null&&row.temp!==''&&!safeNumber(row.temp,-100))throw Error('Nieprawidłowa temperatura zasypu.');
  });
  uniqueRecords(state.cleanings,row=>{
    if(!dateOk(row.date)||!safeNumber(row.burnedKgAtClean,0))throw Error('Nieprawidłowy zapis czyszczenia.');
    if(has(row,'note')&&typeof row.note!=='string')throw Error('Nieprawidłowa notatka czyszczenia.');
  });
  uniqueRecords(state.presets,row=>{
    if(typeof row.name!=='string'||!row.name.trim()||!['feedTime','pauseTime','fan','temp'].every(k=>safeNumber(row[k])))throw Error('Nieprawidłowy profil nastaw.');
    if(has(row,'notes')&&typeof row.notes!=='string')throw Error('Nieprawidłowa notatka nastaw.');
    if(has(row,'active')&&typeof row.active!=='boolean')throw Error('Nieprawidłowy stan profilu nastaw.');
  });
  if(!plain(state.dailyWeather))throw Error('Nieprawidłowe dane pogodowe.');
  for(const [date,value] of Object.entries(state.dailyWeather)){
    if(!dateOk(date)||!plain(value)||!safeNumber(value.mean,-100)||
       !['min','max'].every(key=>value[key]===null||value[key]===undefined||safeNumber(value[key],-100)))throw Error('Nieprawidłowe dane pogodowe.');
  }
  return state;
}
function validatedCorrection(value){
  if(value===null)return null;
  if(!plain(value)||!safeNumber(value.kg)||!Number.isSafeInteger(value.at)||value.at<=0||
     !(value.cycle===null||typeof value.cycle==='string'&&/^\d+\/\d{4}-\d{2}-\d{2}(?:[T ][\d:.+-]+Z?)?$/.test(value.cycle)))
    throw Error('Nieprawidłowa korekta zasobnika.');
  return {kg:value.kg,at:value.at,cycle:value.cycle};
}
function validatedCalibration(value){
  if(value===null||value===undefined)return null;
  if(!plain(value))throw Error('Nieprawidłowy zapis kalibracji.');
  checkedTree(value);
  if(!Number.isSafeInteger(value.at)||value.at<=0||!safeNumber(value.kg)||
     typeof value.cycle!=='string'||value.cycle.length>200||!value.cycle.trim()||badText(value.cycle))
    throw Error('Nieprawidłowy punkt kalibracji.');
  const result={at:value.at,kg:value.kg,cycle:value.cycle};
  if(has(value,'topups')){
    if(!Array.isArray(value.topups)||value.topups.length>30000||value.topups.some(r=>!plain(r)||typeof r.id!=='string'||!r.id.trim()||r.id.length>200||!safeNumber(r.kg)))
      throw Error('Nieprawidłowa dosypka w zapisie kalibracji.');
    result.topups=value.topups.map(r=>({id:r.id,kg:r.kg}));
  }
  return result;
}
export function validateBackup(input){
  if(!plain(input)||input.format!==FORMAT||input.version!==VERSION||
     !Number.isSafeInteger(input.createdAt)||input.createdAt<=0||input.createdAt>8640000000000000)
    throw Error('Nieobsługiwany format kopii Kotłowni.');
  const state=validatedState(input.state);
  const hopperCorrection=validatedCorrection(input.hopperCorrection);
  const calibrationDraft=validatedCalibration(input.calibrationDraft);
  if(!plain(input.appearance)||
     !(input.appearance.theme===null||THEMES.has(input.appearance.theme))||
     !(input.appearance.view===null||VIEWS.has(input.appearance.view)))throw Error('Nieprawidłowy wygląd aplikacji.');
  return {format:FORMAT,version:VERSION,createdAt:input.createdAt,state,hopperCorrection,calibrationDraft,
    appearance:{theme:input.appearance.theme,view:input.appearance.view}};
}
export function parseBackup(text){
  if(typeof text!=='string'||text.length>MAX_FILE)throw Error('Plik kopii jest za duży.');
  let data;try{data=JSON.parse(text);}catch{throw Error('To nie jest prawidłowy plik JSON.');}
  return validateBackup(data);
}
export function makeBackup(storage,now=Date.now()){
  const raw=storage.getItem(BACKUP_KEYS.state)??storage.getItem(BACKUP_KEYS.legacyState);
  if(raw===null)throw Error('Nie ma jeszcze zapisanych danych Kotłowni.');
  const correction=storage.getItem(BACKUP_KEYS.correction);
  const calibration=storage.getItem(BACKUP_KEYS.calibration);
  return validateBackup({
    format:FORMAT,version:VERSION,createdAt:now,state:JSON.parse(raw),
    hopperCorrection:correction===null?null:JSON.parse(correction),
    calibrationDraft:calibration===null?null:JSON.parse(calibration),
    appearance:{theme:storage.getItem(BACKUP_KEYS.theme),view:storage.getItem(BACKUP_KEYS.view)}
  });
}
function stable(value){
  if(Array.isArray(value))return value.map(stable);
  if(plain(value))return Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])]));
  return value;
}
function fingerprint(copy){
  const settings={...copy.state.settings};delete settings.lastKnownTemp;
  const {dailyWeather,...state}=copy.state;
  // Weather polling must not churn our backup versions.
  return JSON.stringify(stable({...state,settings,hopperCorrection:copy.hopperCorrection,calibrationDraft:copy.calibrationDraft,appearance:copy.appearance}));
}
export function listBackups(storage){
  try{
    const raw=storage.getItem(BACKUP_KEYS.copies);
    const parsed=raw===null?[]:JSON.parse(raw);
    if(!Array.isArray(parsed))return [];
    return parsed.map(copy=>{try{return validateBackup(copy);}catch{return null;}})
      .filter(Boolean).slice(0,MAX_COPIES);
  }catch{return [];}
}
// Every substantive data/setting change creates a bounded local version. If quota
// is exhausted, try a smaller ring; never delete existing copies before success.
export function autoBackup(storage=localStorage,{now=Date.now()}={}){
  const copy=makeBackup(storage,now),old=listBackups(storage);
  if(old[0]&&fingerprint(old[0])===fingerprint(copy))return {created:false,copy:old[0],count:old.length};
  // Keep the most recent version uniquely identified even for same-ms saves.
  if(old[0]&&copy.createdAt<=old[0].createdAt)copy.createdAt=old[0].createdAt+1;
  const ring=[copy,...old].slice(0,MAX_COPIES);
  let lastError;
  while(ring.length>0){
    const raw=JSON.stringify(ring);
    if(raw.length<=MAX_RING){
      try{storage.setItem(BACKUP_KEYS.copies,raw);return {created:true,copy,count:ring.length};}
      catch(e){lastError=e;}
    }
    ring.pop();
  }
  throw Error('Brak miejsca na automatyczną kopię. Pobierz plik JSON na urządzenie.',{cause:lastError});
}
export function restoreBackup(storage,input,{now=Date.now()}={}){
  const copy=validateBackup(input);
  const keys=[BACKUP_KEYS.state,BACKUP_KEYS.correction,BACKUP_KEYS.calibration,BACKUP_KEYS.theme,BACKUP_KEYS.view];
  const before=keys.map(key=>[key,storage.getItem(key)]);
  // Ensure the current state can be recovered. The operation must not take place
  // if this protective save fails. Restoring to a fresh device needs no prior copy.
  if(before[0][1]!==null||storage.getItem(BACKUP_KEYS.legacyState)!==null)autoBackup(storage,{now});
  const changes=[
    [BACKUP_KEYS.state,JSON.stringify(copy.state)],
    [BACKUP_KEYS.correction,copy.hopperCorrection===null?null:JSON.stringify(copy.hopperCorrection)],
    [BACKUP_KEYS.calibration,copy.calibrationDraft===null?null:JSON.stringify(copy.calibrationDraft)],
    [BACKUP_KEYS.theme,copy.appearance.theme],
    [BACKUP_KEYS.view,copy.appearance.view]
  ];
  try{
    for(const [key,value] of changes)value===null?storage.removeItem(key):storage.setItem(key,value);
  }catch(error){
    let rollbackFailed=false;
    for(const [key,value] of before){
      try{value===null?storage.removeItem(key):storage.setItem(key,value);}catch{rollbackFailed=true;}
    }
    if(rollbackFailed)throw Error('Nie udało się dokończyć przywracania. Zachowano wcześniejszą kopię lokalną – nie zamykaj aplikacji.',{cause:error});
    throw Error('Nie udało się przywrócić kopii; pozostawiono bieżące dane.',{cause:error});
  }
  return copy;
}
function prettyDate(time){return new Intl.DateTimeFormat('pl-PL',{timeZone:'Europe/Warsaw',dateStyle:'short',timeStyle:'short'}).format(time);}
function describe(copy){
  return prettyDate(copy.createdAt)+' · '+copy.state.feeds.length+' zasypów / dosypek, '+copy.state.deliveries.length+' dostaw, '+copy.state.cleanings.length+' czyszczeń, '+copy.state.presets.length+' profili'+(copy.hopperCorrection?' · korekta: '+copy.hopperCorrection.kg+' kg':' · bez korekty');
}
function download(copy){
  const blob=new Blob([JSON.stringify(copy,null,2)],{type:'application/json'});
  const url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;
  a.download='Kotlownia_kopia_'+new Date(copy.createdAt).toISOString().replace(/[:.]/g,'-')+'.json';
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);
}
// A standalone Settings section (no editing app HTML or other UI required).
export function mountKotlowniaBackup(container,storage=localStorage){
  if(!container)return;
  const el=(tag,text,klass)=>{
    const node=document.createElement(tag);if(text)node.textContent=text;if(klass)node.className=klass;return node;
  };
  const details=el('details'),summary=el('summary','🛡️ Automatyczne kopie Kotłowni');
  const explanation=el('p','Po każdej zapisanej zmianie aplikacja zachowuje do 10 wersji zasypów, dostaw, czyszczeń, nastaw, ustawień, kalibracji i korekty zasobnika. Kopie lokalne nie przetrwają skasowania danych przeglądarki. Pobranie JSON pozwala przenieść kopię na inne urządzenie. Nie zapisujemy kodów dostępu ani pomiarów z Gniazdka.','kpi-sub');
  const status=el('p','','kpi-sub');status.setAttribute('role','status');
  const version=el('select');version.setAttribute('aria-label','Wybrana lokalna kopia');
  version.style.width='100%';
  const actions=el('div','','sync-actions');
  const button=text=>{const b=el('button',text,'btn btn-outline btn-sm');b.type='button';return b;};
  const exportNow=button('📥 Pobierz aktualną kopię JSON'),exportSelected=button('Pobierz wybraną kopię'),restoreSelected=button('Przywróć wybraną kopię');
  const fileLabel=el('label','Wybierz zapisany plik JSON (samo wczytanie nie zmienia danych)');
  const fileInput=el('input');fileInput.type='file';fileInput.accept='application/json,.json';fileInput.style.maxWidth='100%';
  fileLabel.append(document.createElement('br'),fileInput);
  const preview=el('p','','kpi-sub'),restoreFile=button('Przywróć kopię z pliku');
  restoreFile.disabled=true;
  const recent=el('p','','kpi-sub');
  actions.append(exportNow,exportSelected,restoreSelected);
  details.append(summary,explanation,recent,version,actions,fileLabel,preview,restoreFile,status);
  container.append(details);
  let selectedFile=null,copies=[],lastRing='';
  function refresh(){
    const next=listBackups(storage),ring=next.map(c=>c.createdAt).join(',');copies=next;
    if(ring!==lastRing||!version.options.length){
      const selected=version.value;
      version.replaceChildren();
      for(const copy of copies){
        const opt=el('option',describe(copy));
        opt.value=String(copy.createdAt);version.append(opt);
      }
      if(copies.some(c=>String(c.createdAt)===selected))version.value=selected;
      lastRing=ring;
    }
    exportSelected.disabled=restoreSelected.disabled=copies.length===0;
    recent.textContent=copies.length?('Kopie na tym urządzeniu: '+copies.length+'. Ostatnia: '+describe(copies[0])):'Nie ma jeszcze poprawnej kopii na tym urządzeniu.';
  }
  function capture(){
    try{
      const result=autoBackup(storage);
      refresh();
      if(result.created)status.textContent='Zapisano automatyczną kopię lokalną.';
      return result;
    }catch(error){status.textContent=error.message||'Kopia lokalna niedostępna.';return null;}
  }
  function currentSelection(){return copies.find(c=>String(c.createdAt)===version.value);}
  function guardedRestore(copy){
    if(!copy)return;
    const message='Przywrócić dane z kopii?\n'+describe(copy)+'\nBieżące dane zostaną wcześniej zapisane jako kopia lokalna. Po przywróceniu aplikacja uruchomi się ponownie.';
    if(!window.confirm(message))return;
    try{restoreBackup(storage,copy);status.textContent='Przywrócono kopię. Odświeżam aplikację…';location.reload();}
    catch(error){status.textContent=error.message||'Nie udało się przywrócić kopii.';}
  }
  exportNow.addEventListener('click',()=>{try{download(makeBackup(storage));status.textContent='Przygotowano aktualny plik JSON.';}catch(error){status.textContent=error.message;}});
  exportSelected.addEventListener('click',()=>{const copy=currentSelection();if(copy)download(copy);});
  restoreSelected.addEventListener('click',()=>guardedRestore(currentSelection()));
  fileInput.addEventListener('change',async()=>{
    selectedFile=null;restoreFile.disabled=true;preview.textContent='';
    const file=fileInput.files?.[0];if(!file)return;
    if(file.size>MAX_FILE){preview.textContent='Plik kopii jest za duży.';return;}
    try{const copy=parseBackup(await file.text());if(file!==fileInput.files?.[0])return;selectedFile=copy;preview.textContent='Poprawna kopia: '+describe(copy);restoreFile.disabled=false;}
    catch(error){if(file===fileInput.files?.[0])preview.textContent=error.message||'Nieprawidłowa kopia.';}
  });
  restoreFile.addEventListener('click',()=>guardedRestore(selectedFile));
  window.KotlowniaBackup={capture};
  // Hooks make this work even for older app builds; saveState can additionally
  // call capture directly before/after changes for immediate protection.
  window.addEventListener('storage',e=>{if([BACKUP_KEYS.state,BACKUP_KEYS.correction,BACKUP_KEYS.calibration,BACKUP_KEYS.theme,BACKUP_KEYS.view].includes(e.key))capture();});
  document.addEventListener('visibilitychange',capture);
  window.addEventListener('pagehide',capture);
  setInterval(()=>{if(!document.hidden)capture();},60_000);
  capture();refresh();
  return {capture,refresh};
}
