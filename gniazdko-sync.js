import {parseGniazdkoCsv,warsawDay} from './gniazdko-import.js';

const URL_WORKER='https://moje-gniazdko.tarasiuk41.workers.dev';
const URL_APP='https://tarasiuk41-spec.github.io';
const LINK=URL_WORKER+'/kotlownia-connect';
const READ=URL_WORKER+'/api/kotlownia/sync.csv';
const KEY='kotlownia.gniazdko.sync.v1';
export function recentWarsawDates(now=Date.now()){
  const today=warsawDay.format(now);
  const day=Date.parse(today+'T00:00:00Z');
  return [2,1,0].map(offset=>new Date(day-offset*86400000).toISOString().slice(0,10));
}
export function validGrant(grant,now=Date.now()){
  return /^[a-f0-9]{64}$/.test(grant?.token||'')&&Number.isSafeInteger(grant.expires)&&grant.expires>now;
}

async function checkDay(date,token,fetcher){
  const res=await fetcher(READ+'?'+new URLSearchParams({date}),{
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
  let grant, pairing, active, lastAttempt=0;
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
        status.textContent='W Gniazdku nie ma nowych pomiarów do wczytania z ostatnich trzech dni.';
      }
    }catch(error){
      if(grant?.token===token)status.textContent=error.message||'Nie udało się zapisać pomiarów.';
    }finally{
      if(active?.token===token)active=null;
      show();
    }
  }
  connect.onclick=()=>{
    const bytes=crypto.getRandomValues(new Uint8Array(16));
    const state=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
    const popup=window.open(LINK+'#state='+state,'_blank','popup,width=560,height=610');
    if(!popup){status.textContent='Zezwól na wyskakujące okno, by połączyć aplikacje.';return;}
    pairing={popup,state};
    status.textContent='Potwierdź dostęp do odczytów w otwartym Gniazdku.';
  };
  let savedInMemoryOnly=false;
  window.addEventListener('message',async event=>{
    if(!pairing||event.source!==pairing.popup||event.origin!==URL_WORKER)return;
    const value=event.data;
    if(value?.type!=='kotlownia-measurements'||value.state!==pairing.state||!validGrant(value))return;
    pairing=null;
    savedInMemoryOnly=!save({token:value.token,expires:value.expires});
    show();
    await sync();
    if(savedInMemoryOnly)status.textContent+=' Przeglądarka nie zapisała połączenia na następne otwarcie.';
  });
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
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden&&Date.now()-lastAttempt>180000)sync();
  });
  show();
  if(!supported){
    status.textContent='Automatyczne połączenie jest dostępne w Kotłowni uruchomionej na GitHub Pages.';
  }else if(validGrant(grant))sync();
  else status.textContent=grant?'Połączenie wygasło. Połącz ponownie, aby pobierać pomiary.':'Połącz raz, aby Kotłownia pobierała dane przy otwarciu.';
  return {sync};
}
