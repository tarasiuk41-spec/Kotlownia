import {CSV_LIMIT,FEEDER_KG_PER_MIN,hopperEstimate,loadGniazdkoRows,mergeRows,parseGniazdkoCsv,todayReading,warsawDay} from './gniazdko-import.js?v=feeder-meter-4';
import {mountAB} from './kotlownia-ab.js';
import {mountGniazdkoSync} from './gniazdko-sync.js?v=stock-alerts-1';
import {mountStockAlerts} from './stock-alerts.js?v=stock-alerts-1';

const byId=id=>document.getElementById(id);
const fmt=new Intl.NumberFormat('pl-PL',{maximumFractionDigits:1});
const meterFmt=new Intl.NumberFormat('pl-PL',{maximumFractionDigits:3});
let rows=loadGniazdkoRows(localStorage);
const dataKey='kotlownia.gniazdko.v1';
const ab=mountAB(byId('kotlowniaAB'),{getRows:()=>rows});
const defaultText=byId('kpiFeederDetails').textContent;
const legacyValue=byId('kpiFeederBurn').textContent;
function renderToday(metrics){
  const now=Date.now();
  byId('todayDate').textContent=new Intl.DateTimeFormat('pl-PL',{timeZone:'Europe/Warsaw',day:'numeric',month:'long'}).format(now);
  const reading=todayReading(rows,now);
  const stock=hopperEstimate(metrics);
  byId('todayHopper').textContent=stock?fmt.format(stock.kg)+' kg':'—';
  byId('todayHopperDays').textContent=stock?fmt.format(stock.days)+' dni':'—';
  byId('todayHopperDays').title=stock?'Obliczone z ostatniego zasypu oraz średniej z zamkniętych cykli.':'Do prognozy potrzebny jest rzeczywisty zasyp i wcześniejszy zamknięty cykl.';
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
mountStockAlerts(byId('stockAlerts'),()=>window.getCalculatedMetrics());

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
window.addEventListener('kotlownia:metrics',event=>renderToday(event.detail));
window.addEventListener('storage',event=>{
  if(event.key!==dataKey)return;
  rows=loadGniazdkoRows(localStorage);
  redraw();
  ab.render();
});
redraw();
