import {parseGniazdkoCsv,warsawDay} from './gniazdko-import.js?v=feeder-meter-4';

const URL_WORKER='https://moje-gniazdko.tarasiuk41.workers.dev';
const URL_APP='https://tarasiuk41-spec.github.io';
const LINK=URL_WORKER+'/kotlownia-connect';
const READ=URL_WORKER+'/api/kotlownia/sync.csv';
const KEY='kotlownia.gniazdko.sync.v1';
const PENDING=KEY+'.pending';
const WAITING=KEY+'.awaiting';
const EXCHANGE=URL_WORKER+'/api/kotlownia/exchange';
const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
export function recentWarsawDates(now=Date.now()){
  const today=warsawDay.format(now);
  const day=Date.parse(today+'T00:00:00Z');
  return [2,1,0].map(offset=>new Date(day-offset*86400000).toISOString().slice(0,10));
}
export function validGrant(grant,now=Date.now()){
  return /^[a-f0-9]{64}$/.test(grant?.token||'')&&Number.isSafeInteger(grant.expires)&&grant.expires>now;
}

async function checkDay(date,token,fetcher){
  const res=await fetcher(READ+'?'+new URLSearchParams({date,meter:'1'}),{
    credentials:'omit',cache:'no-store',headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(16000)
  });
  if(res.status===401)return {status:'revoked'};
  if(res.status===404)return {status:'empty'};
  if(!res.ok)return {status:'failed'};
  const rows=parseGniazdkoCsv(await res.text());
  if(rows.some(row=>warsawDay.format(row.time)!==date))return {status:'failed'};
  return {status:'ok',rows};
}
export async function fetchRecentGniazdko(token,now=Date.now(),fetcher=fetch){
  const replies=await Promise.all(recentWarsawDates(now).map(date=>checkDay(date,token,fetcher).catch(()=>({status:'failed'}))));
  return {revoked:replies.some(r=>r.status==='revoked'),
    failed:replies.filter(r=>r.status==='failed').length,rows:replies.flatMap(r=>r.rows??[])};
}

export function mountGniazdkoSync({connect,refresh,disconnect,status,manage,onRows}){
  let grant, active, lastAttempt=0, draft, checking=false, timer;
  try {grant=JSON.parse(localStorage.getItem(KEY)||'null');} catch{}
  const supported=location.origin===URL_APP;
  const show=()=>{
    const ready=validGrant(grant);
    connect.hidden=ready||!supported;
    refresh.hidden=!ready||!supported;
    disconnect.hidden=!ready||!supported;
    manage.hidden=!supported;
    refresh.disabled=Boolean(active);
  };
  const displayClock=()=>new Intl.DateTimeFormat('pl-PL',{timeZone:'Europe/Warsaw',hour:'2-digit',minute:'2-digit'}).format(Date.now());
  function save(next){
    grant=next;
    try{
      if(next)localStorage.setItem(KEY,JSON.stringify(next));else localStorage.removeItem(KEY);
      window.dispatchEvent(new Event('kotlownia:grant'));
      return true;
    }catch{return false;}
  }
  async function sync(){
    if(!supported||!validGrant(grant)||active)return;
    const token=grant.token;
    active={token};lastAttempt=Date.now();show();
    status.textContent='Pobieram najnowsze pomiary z Gniazdka…';
    try{
      const data=await fetchRecentGniazdko(token);
      if(grant?.token!==token)return;
      if(data.revoked){
        save(null);status.textContent='Połączenie wygasło lub zostało cofnięte. Zapisane wcześniej pomiary zostają.';
      }else if(data.rows.length){
        onRows(data.rows);
        status.textContent='Zsynchronizowano o '+displayClock()+'.'+(data.failed?' Część dni była niedostępna.':'');
      }else if(data.failed){
        status.textContent='Nie udało się połączyć z Gniazdkiem. Pokazuję pomiary zapisane wcześniej.';
      }else{
        status.textContent='Połączono z Gniazdkiem. Brak pomiarów do wczytania z ostatnich trzech dni.';
      }
    }catch(error){
      if(grant?.token===token)status.textContent=error.message||'Nie udało się zapisać pomiarów.';
    }finally{
      if(active?.token===token)active=null;
      show();
    }
  }
  function persistDraft(item){
    for(const getStorage of [()=>localStorage,()=>sessionStorage])try{
      const storage=getStorage();
      if(item)storage.setItem(WAITING,JSON.stringify(item));else storage.removeItem(WAITING);
    }catch{}
  }
  async function prepare(){
    connect.removeAttribute('href');
    if(!draft||draft.until<=Date.now()){
      const state=hex(crypto.getRandomValues(new Uint8Array(16)));
      const verifier=hex(crypto.getRandomValues(new Uint8Array(32)));
      draft={state,verifier,until:Date.now()+600000,opened:false};
    }
    const proof=hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(draft.verifier))));
    connect.href=LINK+'?'+new URLSearchParams({state:draft.state,proof,mode:'separate'});
  }
  function schedule(){
    clearTimeout(timer);
    if(draft?.opened&&!document.hidden)timer=setTimeout(checkApproval,2500);
  }
  async function checkApproval(){
    if(!draft?.opened||checking||validGrant(grant)||document.hidden)return;
    const pending=draft;
    if(pending.until<=Date.now()){
      draft=null;persistDraft(null);
      status.textContent='Czas na potwierdzenie minął. Otwórz połączenie ponownie.';
      await prepare().catch(()=>{});
      return;
    }
    checking=true;
    try{
      const response=await fetch(EXCHANGE,{method:'POST',credentials:'omit',cache:'no-store',
        headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(10000),
        body:JSON.stringify({mode:'poll',verifier:pending.verifier})});
      if(response.status===202||response.status>=500||pending!==draft)return;
      const result=await response.json();
      draft=null;persistDraft(null);clearTimeout(timer);
      if(!response.ok||!validGrant(result)){
        status.textContent=result.error||'Nie udało się dokończyć połączenia.';
        await prepare().catch(()=>{});
        return;
      }
      const stored=save({token:result.token,expires:result.expires});
      show();
      await sync();
      if(!stored)status.textContent+=' Przeglądarka nie zapisała połączenia na następne otwarcie.';
    }catch{
      if(pending===draft)status.textContent='Czekam na potwierdzenie dostępu w Gniazdku.';
    }finally{checking=false;schedule();}
  }
  connect.onclick=event=>{
    if(!draft||draft.until<=Date.now()||!connect.hasAttribute('href')){
      event.preventDefault();
      status.textContent='Przygotowuję połączenie. Naciśnij przycisk za chwilę.';
      prepare().catch(()=>{status.textContent='Nie można przygotować połączenia w tej przeglądarce.';});
      return;
    }
    draft.opened=true;persistDraft(draft);
    status.textContent='Po potwierdzeniu zgody wróć do tej karty Kotłowni. Pomiary pobiorą się same.';
    schedule();
  };
  async function finishPair(value){
    status.textContent='Zapisuję połączenie z Gniazdkiem…';
    connect.disabled=true;
    try{
      const state=value.get('state')||'';
      const code=value.get('pair')||'';
      let pending;
      if(/^[a-f0-9]{32}$/.test(state)&&/^[a-f0-9]{64}$/.test(code)){
        for(const [getStorage,key] of [[()=>sessionStorage,PENDING],[()=>localStorage,PENDING+'.'+state]]){
          try{
            const storage=getStorage();
            const candidate=JSON.parse(storage.getItem(key)||'null');
            if(candidate?.state===state&&candidate.until>Date.now()&&/^[a-f0-9]{64}$/.test(candidate.verifier||'')){
              pending=candidate;storage.removeItem(key);
            }
          }catch{}
        }
      }
      if(!pending)throw Error('Nie udało się dokończyć zgody w tej przeglądarce. Otwórz Kotłownię z adresu w Chrome, nie z ikony, i połącz z tej karty.');
      const res=await fetch(EXCHANGE,{method:'POST',credentials:'omit',cache:'no-store',
        headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(16000),
        body:JSON.stringify({code,verifier:pending.verifier})});
      const result=await res.json();
      if(!res.ok||!validGrant(result))throw Error(result.error||'Nie udało się zapisać połączenia.');
      const stored=save({token:result.token,expires:result.expires});
      show();
      await sync();
      if(!stored)status.textContent+=' Przeglądarka nie zapisała połączenia na następne otwarcie.';
    }catch(error){
      status.textContent=error instanceof TypeError?'Nie udało się dokończyć połączenia z Gniazdkiem. Spróbuj ponownie.':error.message;
    }finally{connect.disabled=false;show();}
  }
  refresh.onclick=sync;
  disconnect.onclick=async()=>{
    if(!validGrant(grant))return;
    const token=grant.token;
    disconnect.disabled=true;
    try{
      const response=await fetch(READ,{method:'DELETE',credentials:'omit',
        headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(10000)});
      if(!response.ok&&response.status!==401)throw Error();
      if(grant?.token!==token)return;
      save(null);status.textContent='Połączenie rozłączone. Zapisane pomiary i notatki zostają.';
    }catch{status.textContent='Nie udało się odwołać połączenia. Spróbuj ponownie lub cofnij dostęp w Gniazdku.';}
    finally{disconnect.disabled=false;show();}
  };
  window.addEventListener('storage',event=>{
    if(event.key!==KEY||!draft?.opened)return;
    try{
      const changed=JSON.parse(event.newValue||'null');
      if(!validGrant(changed))return;
      grant=changed;draft=null;persistDraft(null);clearTimeout(timer);show();sync();
    }catch{}
  });
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden){
      if(draft?.opened)checkApproval();
      if(Date.now()-lastAttempt>180000)sync();
    }
  });
  show();
  if(!supported){
    status.textContent='Automatyczne połączenie jest dostępne w Kotłowni uruchomionej na GitHub Pages.';
  }else if(new URLSearchParams(location.hash.slice(1)).has('pair')){
    const value=new URLSearchParams(location.hash.slice(1));
    history.replaceState(history.state,'',location.pathname+location.search);
    finishPair(value);
  }else if(validGrant(grant))sync();
  else{
    for(const getStorage of [()=>localStorage,()=>sessionStorage])try{
      const item=JSON.parse(getStorage().getItem(WAITING)||'null');
      if(item?.opened&&item.until>Date.now()&&/^[a-f0-9]{32}$/.test(item.state||'')&&/^[a-f0-9]{64}$/.test(item.verifier||'')){
        draft=item;break;
      }
    }catch{}
    status.textContent=draft?'Czekam na potwierdzenie dostępu w Gniazdku.':grant?'Połączenie wygasło. Połącz ponownie, aby pobierać pomiary.':'Połącz raz, aby Kotłownia pobierała dane przy otwarciu.';
    prepare().then(()=>{if(draft?.opened)checkApproval();}).catch(()=>{status.textContent='Nie można przygotować połączenia w tej przeglądarce.';});
  }
  return {sync};
}
