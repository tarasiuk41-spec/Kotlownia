// Private account database: local cache, explicit first migration and revision-safe sync.
const ORIGIN='https://tarasiuk41-spec.github.io', WORKER='https://moje-gniazdko.tarasiuk41.workers.dev', ACCOUNT=WORKER+'/api/kotlownia/account/state';
const SESSION='kotlownia.account.session.v1', WAIT='kotlownia.account.pending.v1', META='kotlownia.account.base.v1', READ='kotlownia.gniazdko.sync.v1';
export const isAccountSession=(v,now=Date.now())=>/^[a-f0-9]{64}$/.test(v?.token||'')&&/^[a-f0-9]{64}$/.test(v?.readToken||'')&&Number.isSafeInteger(v?.expires)&&v.expires>now;
export const hasDemo=p=>p?.records?.feeds?.some(x=>[201,202,203,204].includes(x.id))||p?.records?.deliveries?.some(x=>x.id===101);
export const pureDemo=p=>hasDemo(p)&&p.records.feeds.every(x=>[201,202,203,204].includes(x.id))&&p.records.deliveries.every(x=>x.id===101)&&p.records.cleanings.every(x=>x.id===301)&&p.records.presets.every(x=>x.id===1);
export const emptyRecords=p=>['feeds','deliveries','cleanings','presets'].every(k=>!p?.records?.[k]?.length);
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
const stable=value=>value===undefined?'null':value===null||typeof value!=='object'?JSON.stringify(value):Array.isArray(value)?'['+value.map(stable).join(',')+']':'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+stable(value[k])).join(',')+'}';
export function accountFingerprintData(p){
 const s={...p.records.settings};delete s.lastKnownTemp;
 return stable({settings:s,feeds:p.records.feeds,deliveries:p.records.deliveries,cleanings:p.records.cleanings,presets:p.records.presets,calibration:p.calibration??null,correction:p.correction??null});
}
async function fingerprint(p){return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(accountFingerprintData(p)))));}
export function accountDecision(local,hash,meta,remote,remoteHash){
 if(!remote?.data)return hasDemo(local)||emptyRecords(local)?'empty-no-upload':'initial-upload';
 if(hash===remoteHash)return 'equal';
 if(pureDemo(local)||emptyRecords(local)&&!meta)return 'pull';
 if(hasDemo(local))return 'conflict';
 if(!meta?.hash||!Number.isSafeInteger(meta.revision))return 'conflict';
 if(remote.revision<meta.revision)return 'conflict';
 if(hash===meta.hash)return 'pull';
 if(meta.revision===remote.revision)return 'push';
 return 'conflict';
}
function get(storage,key){try{return JSON.parse(storage.getItem(key)||'null');}catch{return null;}}
function validReply(v){return Number.isSafeInteger(v?.revision)&&v.revision>=0&&(v.revision===0?v.data===null:Number.isSafeInteger(v.at)&&v.data?.records&&Array.isArray(v.data.records.feeds)&&Array.isArray(v.data.records.deliveries));}
const counts=p=>p?['feeds','deliveries','cleanings','presets'].map((k,i)=>(p.records[k]?.length??0)+' '+['zasypów/dosypek','dostaw','czyszczeń','nastaw'][i]).join(', '):'brak bazy';
const fmt=at=>new Intl.DateTimeFormat('pl-PL',{timeZone:'Europe/Warsaw',dateStyle:'short',timeStyle:'short'}).format(at);
export function mountAccount(root,bridge){
 const login=root.querySelector('[data-account-login]'),out=root.querySelector('[data-account-logout]'),status=root.querySelector('[data-account-status]'),localInfo=root.querySelector('[data-account-local]'),remoteInfo=root.querySelector('[data-account-remote]'),upload=root.querySelector('[data-account-upload]'),pull=root.querySelector('[data-account-pull]'),refresh=root.querySelector('[data-account-refresh]');
 let session=get(sessionStorage,SESSION),pending=get(sessionStorage,WAIT),meta=get(localStorage,META),remote=null,active=false,timer,loginTimer,prepared=null,choice=null;
 const supported=location.origin===ORIGIN;
 function show(message){status.textContent=message;}
 function options(mode){
  choice=mode;upload.hidden=!['initial-upload','conflict'].includes(mode);pull.hidden=mode!=='conflict';
  upload.textContent=mode==='initial-upload'?'Zapisz bazę z tego urządzenia':'Zapisz lokalną jako nową wersję';
  localInfo.hidden=!mode;remoteInfo.hidden=!mode;
  if(mode){localInfo.textContent='Na tym urządzeniu: '+counts(bridge.read());remoteInfo.textContent='Na koncie: '+counts(remote?.data)+(remote?.at?' · '+fmt(remote.at):'');}
  const connected=isAccountSession(session);login.hidden=connected||!supported;out.hidden=!connected;refresh.hidden=!connected;
  upload.disabled=pull.disabled=refresh.disabled=out.disabled=active;
 }
 function saveMeta(revision,hash){meta={revision,hash};try{localStorage.setItem(META,JSON.stringify(meta));}catch{show('Nie udało się zapisać lokalnego znacznika synchronizacji.');}}
 async function api(method,body){
  const res=await fetch(ACCOUNT,{method,headers:{Authorization:'Bearer '+session.token,...(body?{'Content-Type':'application/json'}:{})},credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(20000),body:body?JSON.stringify(body):undefined});
  const data=await res.json().catch(()=>null);
  if(res.status===401){clearSession(false);show('Sesja wygasła. Zaloguj się ponownie; lokalne wpisy pozostają.');throw Error('Sesja nieaktywna.');}
  if(res.status===409&&validReply(data)){remote=data;options('conflict');show('Dwie wersje bazy. Żadnej nie nadpisano; wybierz, którą zachować.');return null;}
  if(!res.ok)throw Error(data?.error||'Nie można połączyć się z bazą. Lokalny zapis pozostaje.');
  return data;
 }
 async function push(snapshot,hash,revision){
  if(hasDemo(snapshot))throw Error('Danych demonstracyjnych nie można zapisać na koncie.');
  const result=await api('PUT',{base:revision,data:snapshot});
  if(!result)return;
  if(!validReply(result)||result.data===null||await fingerprint(result.data)!==hash)throw Error('Nie potwierdzono poprawnego zapisu.');
  remote=result;saveMeta(result.revision,hash);options(null);show('Zsynchronizowano bazę · '+fmt(result.at)+' · wersja '+result.revision+'.');
 }
 function formInUse(){return !!document.querySelector('#editModal.open')||!!document.activeElement?.matches?.('input,textarea,select');}
 async function apply(data,hash,revision){
  bridge.apply(data);
  saveMeta(revision,hash);options(null);show('Pobrano bazę konta · '+fmt(remote.at)+' · wersja '+revision+'.');
 }
 async function sync(){
  if(!supported||!isAccountSession(session)||active||document.hidden)return;
  active=true;options(choice);
  try{
   const next=await api('GET');if(!validReply(next))throw Error('Baza zwróciła niepoprawne dane.');
   remote=next;
   const snapshot=bridge.read(), hash=await fingerprint(snapshot),remoteHash=remote.data?await fingerprint(remote.data):null;
   const decision=accountDecision(snapshot,hash,meta,remote,remoteHash);
   switch(decision){
    case 'empty-no-upload':options(null);show('Konto jeszcze nie ma bazy. Zaloguj się na urządzeniu z prawdziwymi wpisami.');break;
    case 'initial-upload':options('initial-upload');show('Konto nie ma jeszcze bazy. Wybierz urządzenie z najnowszymi wpisami i zapisz je jednorazowo.');break;
    case 'equal':saveMeta(remote.revision,hash);options(null);show('Baza konta aktualna · '+fmt(remote.at)+' · wersja '+remote.revision+'.');break;
    case 'pull':if(formInUse()){show('Nowa wersja na koncie. Pobiorę ją po zakończeniu edycji.');break;}await apply(remote.data,remoteHash,remote.revision);break;
    case 'push':await push(snapshot,hash,remote.revision);break;
    default:options('conflict');show('Różne wersje bazy. Obie są zachowane; wybierz wersję do dalszej pracy.');break;
   }
  }catch(e){if(isAccountSession(session))show(e.message||'Nie udało się zsynchronizować. Zapis lokalny pozostaje.');}
  finally{active=false;options(choice);}
 }
 function queue(){clearTimeout(timer);timer=setTimeout(sync,1000);}
 upload.onclick=async()=>{
  if(active||!isAccountSession(session)||!['initial-upload','conflict'].includes(choice)||!remote)return;
  const snapshot=bridge.read();
  if(hasDemo(snapshot)){show('To baza demonstracyjna, nie zapisuję jej na koncie.');return;}
  if(!confirm((remote.revision?'Zachować lokalną bazę jako nową wersję na koncie? Poprzednia wersja pozostanie w archiwum.':'Zapisać aktualną bazę z tego urządzenia jako wspólną bazę konta?')))return;
  active=true;options(choice);
  try{await push(snapshot,await fingerprint(snapshot),remote.revision);}catch(e){show(e.message);}finally{active=false;options(choice);}
 };
 pull.onclick=async()=>{
  if(active||!remote?.data||choice!=='conflict')return;
  if(!confirm('Wczytać bazę konta? Przed zamianą lokalne wpisy zostaną zachowane w kopii.'))return;
  try{await apply(remote.data,await fingerprint(remote.data),remote.revision);}catch(e){show(e.message);}
 };
 refresh.onclick=sync;
 function clearSession(reload){
  const prior=session;session=null;pending=null;prepared=null;remote=null;choice=null;clearTimeout(loginTimer);
  try{sessionStorage.removeItem(SESSION);sessionStorage.removeItem(WAIT);
   const reading=get(localStorage,READ);if(reading?.token===prior?.readToken)localStorage.removeItem(READ);
  }catch{}options(null);
  if(reload)location.reload();else prepare().catch(()=>{});
 }
 out.onclick=async()=>{
  if(active||!isAccountSession(session))return;
  if(!confirm('Wylogować konto na tym urządzeniu? Zapisane lokalnie dane pozostaną dostępne offline.'))return;
  active=true;options(choice);
  try{await api('DELETE');clearSession(true);}catch(e){show('Nie potwierdzono wylogowania na serwerze. '+e.message);}finally{active=false;options(choice);}
 };
 async function prepare(){
  if(!supported||isAccountSession(session))return;
  if(!pending||pending.until<=Date.now()){
   const verifier=hex(crypto.getRandomValues(new Uint8Array(32)));pending={verifier,until:Date.now()+600000,opened:false};
  }
  prepared=hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(pending.verifier))));
  login.href=WORKER+'/kotlownia-account?'+new URLSearchParams({proof:prepared});
 }
 async function poll(){
  if(!pending?.opened||document.hidden||active||isAccountSession(session))return;
  if(pending.until<=Date.now()){pending=null;sessionStorage.removeItem(WAIT);show('Logowanie wygasło. Spróbuj ponownie.');await prepare();return;}
  active=true;
  try{
   const res=await fetch(WORKER+'/api/kotlownia/account/exchange',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(10000),body:JSON.stringify({verifier:pending.verifier})});
   if(res.status===202)return;
   const data=await res.json();
   if(!res.ok||!isAccountSession(data))throw Error(data.error||'Nie udało się zalogować.');
   sessionStorage.setItem(SESSION,JSON.stringify(data));localStorage.setItem(READ,JSON.stringify({token:data.readToken,expires:data.expires}));sessionStorage.removeItem(WAIT);
   session=data;pending=null;location.reload();
  }catch(e){show(e.message);pending=null;try{sessionStorage.removeItem(WAIT);}catch{}await prepare().catch(()=>{});}
  finally{active=false;if(pending?.opened)loginTimer=setTimeout(poll,2500);}
 }
 login.onclick=e=>{
  if(!prepared||!pending||pending.until<=Date.now()){e.preventDefault();prepare().catch(()=>{});show('Przygotowuję logowanie; kliknij ponownie.');return;}
  pending.opened=true;sessionStorage.setItem(WAIT,JSON.stringify(pending));show('Zaloguj się loginem i hasłem Mojego Gniazdka i potwierdź dostęp. Wróć do tej karty.');
  clearTimeout(loginTimer);loginTimer=setTimeout(poll,2500);
 };
 document.addEventListener('visibilitychange',()=>{if(!document.hidden){if(pending?.opened)poll();else sync();}});
 window.addEventListener('kotlownia:state-change',queue);
 window.addEventListener('online',sync);
 window.addEventListener('storage',e=>{if(e.key===META)meta=get(localStorage,META);if(e.key==='kotlownia_app_v4')queue();});
 setInterval(()=>{if(!document.hidden){if(pending?.opened)poll();else sync();}},30000);
 options(null);
 if(!supported){show('Logowanie dostępne w Kotłowni na GitHub Pages.');return;}
 if(isAccountSession(session)){show('Pobieram wspólną bazę…');sync();}
 else{session=null;show('Nie zalogowano. Pokazuję bazę z tego urządzenia.');prepare().then(()=>{if(pending?.opened)poll();}).catch(()=>show('Nie udało się przygotować logowania.'));}
}
