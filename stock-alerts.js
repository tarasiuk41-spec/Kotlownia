const workerUrl='https://moje-gniazdko.tarasiuk41.workers.dev/api/kotlownia/stock-alerts';
const appOrigin='https://tarasiuk41-spec.github.io';
const linkKey='kotlownia.gniazdko.sync.v1';
const demoIds=new Set([201,202,203,204]);
const dayMs=86400000;
export function kotlowniaAlertPlan(metrics,now=Date.now()){
  const current=metrics?.ongoingCycle,rate=metrics?.avgDailyKg;
  const past=metrics?.closedCycles?.slice(-5);
  const estimate=metrics?.stockEstimate;
  const cycle=String(estimate?.anchorId??current?.id??'');
  const filled=estimate?.anchorAt??new Date(current?.date??'').getTime();
  const anchorKg=estimate?.anchorKg??current?.weightKg;
  if(!/^\d{1,17}$/.test(cycle)||demoIds.has(Number(cycle))||demoIds.has(Number(current?.id))||
      !Number.isSafeInteger(filled)||filled>now+60000||filled<now-366*dayMs||
      !past?.length||past.some(entry=>demoIds.has(Number(entry.id)))||
      !Number.isFinite(rate)||rate<=0||!Number.isFinite(anchorKg)||anchorKg<=0)return null;
  const measured=metrics?.energyReserve;
  const usable=Number.isFinite(measured?.kg)&&Number.isSafeInteger(measured?.asOf)&&measured.asOf>=filled&&measured.asOf<=now+60000;
  const due=threshold=>(usable?measured.asOf:filled)+Math.ceil(Math.max(0,(usable?measured.kg:anchorKg)-threshold)/rate*dayMs);
  const due10=due(10),due5=due(5);
  return Number.isSafeInteger(due5)&&due5<=filled+366*dayMs?{cycle,filled,due10,due5}:null;
}
const finiteGrant=()=>{
  try{
    const grant=JSON.parse(localStorage.getItem(linkKey)||'null');
    return /^[a-f0-9]{64}$/.test(grant?.token||'')&&Number.isSafeInteger(grant.expires)&&grant.expires>Date.now()?grant.token:null;
  }catch{return null;}
};
async function request(action,fields){
  const token=finiteGrant();
  if(!token) throw new Error('Najpierw połącz Kotłownię z Gniazdkiem w sekcji „Pomiary z Gniazdka”.');
  const headers={Authorization:'Bearer '+token};
  if(action)headers['Content-Type']='application/json';
  const response=await fetch(workerUrl,{method:action?'POST':'GET',headers,credentials:'omit',cache:'no-store',
    body:action?JSON.stringify({action,...fields}):undefined,signal:AbortSignal.timeout(19000)});
  const json=await response.json().catch(()=>null);
  if(!response.ok||!json){
    const error=new Error(json?.error||'Nie udało się połączyć z serwerem alertów.');
    error.code=json?.code;throw error;
  }
  return json;
}
async function registration(){
  const script=new URL('./kotlownia-push-sw.js',import.meta.url);
  const sw=await navigator.serviceWorker.register(script,{scope:new URL('./',script).pathname});
  if(sw.active)return sw;
  return navigator.serviceWorker.ready;
}
function decodeKey(value){
  const raw=value.replace(/-/g,'+').replace(/_/g,'/');
  return Uint8Array.from(atob(raw+'='.repeat((4-raw.length%4)%4)),c=>c.charCodeAt(0));
}
export function mountStockAlerts(section,getMetrics){
  if(!section)return;
  const toggle=section.querySelector('#stockAlertToggle');
  const test=section.querySelector('#stockAlertTest');
  const status=section.querySelector('#stockAlertStatus');
  if(location.origin!==appOrigin||!('serviceWorker' in navigator)||!('PushManager' in window)||!('Notification' in window)){
    toggle.hidden=true;status.textContent='Alerty systemowe są dostępne w obsługiwanej przeglądarce w opublikowanej Kotłowni.';
    return;
  }
  let enabled=false,ready=false,working=false,knownToken,lastSaved,refreshTimer;
  const render=()=>{
    toggle.textContent=enabled?'Wyłącz alerty o ekogroszku':'Włącz alerty o ekogroszku';
    toggle.disabled=test.disabled=working;
    test.hidden=!enabled||!ready;
  };
  const existing=async()=>(await navigator.serviceWorker.getRegistration(new URL('./',import.meta.url).pathname))?.pushManager.getSubscription();
  async function savePlan(){
    if(!enabled)return;
    const plan=kotlowniaAlertPlan(getMetrics()),stamp=JSON.stringify(plan);
    if(stamp===lastSaved)return;
    if(!plan){
      await request('pause');
      status.textContent='Alerty wstrzymane: potrzebny rzeczywisty zasyp i zakończony cykl do obliczenia średniej.';
    }else{
      const subscription=await existing();
      if(!subscription)throw new Error('Zezwól na powiadomienia i włącz alerty ponownie.');
      await request('save',{plan,subscription});
      status.textContent='Alerty prognozowane według ostatniego zapasu. Działają także po zamknięciu Kotłowni.';
    }
    lastSaved=stamp;
  }
  async function inspect(){
    if(working)return;
    const credential=finiteGrant();
    if(credential!==knownToken){enabled=false;ready=false;lastSaved=undefined;knownToken=credential;}
    if(!credential){status.textContent='Żeby odbierać alerty, połącz Kotłownię z Gniazdkiem.';render();return;}
    working=true;render();
    try{
      const config=await request();
      if(!config.ready)throw new Error('Serwer nie ma włączonych powiadomień.');
      ready=true;enabled=config.enabled;
      if(enabled)await savePlan();
      else status.textContent='Progi: 10 kg i 5 kg, według szacunku widocznego na pulpicie.';
    }catch(error){status.textContent=error.message;}
    finally{working=false;render();}
  }
  toggle.onclick=async()=>{
    if(working)return;
    working=true;render();
    try{
      if(enabled){
        await request('stop');enabled=false;lastSaved=undefined;
        await (await existing())?.unsubscribe().catch(()=>{});
        status.textContent='Wyłączono alerty na tym urządzeniu.';
        return;
      }
      if(!finiteGrant())throw new Error('Najpierw użyj „Połącz z Gniazdkiem” w sekcji „Pomiary z Gniazdka”.');
      const plan=kotlowniaAlertPlan(getMetrics());
      if(!plan)throw new Error('Do alertów potrzebny jest rzeczywisty zasyp i historia zakończonego cyklu, bez używania danych przykładowych.');
      if(await Notification.requestPermission()!=='granted')throw new Error('Zezwól na powiadomienia dla Kotłowni w ustawieniach przeglądarki.');
      const config=await request();
      if(!config.ready||!config.publicKey)throw new Error('Powiadomienia są chwilowo niedostępne.');
      const sw=await registration(),key=decodeKey(config.publicKey);
      let subscription=await sw.pushManager.getSubscription();
      const old=subscription?.options.applicationServerKey;
      if(old&&(old.byteLength!==key.length||new Uint8Array(old).some((item,i)=>item!==key[i]))){await subscription.unsubscribe();subscription=null;}
      subscription??=await sw.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
      await request('save',{plan,subscription});
      enabled=ready=true;lastSaved=JSON.stringify(plan);
      status.textContent='Alerty włączone na tym urządzeniu. Zapisuj każdy nowy zasyp w tej Kotłowni.';
    }catch(error){status.textContent=error.message;}
    finally{working=false;render();}
  };
  test.onclick=async()=>{
    if(working)return;
    working=true;render();
    try{
      try{await request('test');}
      catch(error){
        if(error.code!=='stock-expired')throw error;
        const plan=kotlowniaAlertPlan(getMetrics()),config=await request(),sw=await registration();
        if(!plan||!config.ready||!config.publicKey)throw error;
        await (await sw.pushManager.getSubscription())?.unsubscribe();
        const subscription=await sw.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:decodeKey(config.publicKey)});
        await request('save',{plan,subscription});
        await request('test');
      }
      status.textContent='Usługa przyjęła test. Sprawdź pasek powiadomień.';
    }catch(error){status.textContent=error.message;}
    finally{working=false;render();}
  };
  function queue(){
    clearTimeout(refreshTimer);
    refreshTimer=setTimeout(()=>{
      if(working){queue();return;}
      if(!enabled){if(finiteGrant()!==knownToken)inspect();return;}
      working=true;render();
      savePlan().catch(error=>{status.textContent='Nie zapisano nowego terminu: '+error.message+' Otwórz ponownie Kotłownię po odzyskaniu połączenia.';})
        .finally(()=>{working=false;render();});
    },500);
  }
  window.addEventListener('kotlownia:metrics',queue);
  window.addEventListener('kotlownia:energy',queue);
  window.addEventListener('kotlownia:grant',inspect);
  window.addEventListener('storage',event=>{if(event.key===linkKey)inspect();else if(event.key?.startsWith('kotlownia_app_'))queue();});
  window.addEventListener('online',inspect);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)queue();});
  inspect();
}
