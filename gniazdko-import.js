export const FEEDER_KG_PER_MIN=0.24;
export const CSV_LIMIT=512*1024;
const MAX_ROWS=12000;
const dayMs=86400000;
export const warsawDay=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Warsaw',year:'numeric',month:'2-digit',day:'2-digit'});
const localClock=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Warsaw',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const fields=['kind','time','end','value','known_ms','source'];

function splitCsv(text){
  const out=[];
  let row=[], cell='', quoted=false, closed=false;
  const finishCell=()=>{row.push(cell.trim()); cell=''; closed=false; if(row.length>fields.length)throw Error('Nieprawidłowa liczba kolumn.');};
  const finishRow=()=>{
    finishCell();
    if(row.some(Boolean))out.push(row);
    if(out.length>MAX_ROWS+1)throw Error('Za dużo wierszy w pliku.');
    row=[];
  };
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(quoted){
      if(c==='"'&&text[i+1]==='"'){cell+='"';i++;}
      else if(c==='"'){quoted=false;closed=true;}
      else cell+=c;
    }else if(c===';')finishCell();
    else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;finishRow();}
    else if(c==='"'&&!cell&&!closed)quoted=true;
    else if(closed||c==='"')throw Error('Nieprawidłowe cudzysłowy w CSV.');
    else cell+=c;
    if(cell.length>160)throw Error('Za długie pole w pliku.');
  }
  if(quoted)throw Error('Niedomknięte pole CSV.');
  if(row.length||cell||closed)finishRow();
  return out;
}

function readTime(s){
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(s))return NaN;
  const day=s.slice(0,10), check=Date.parse(day+'T00:00:00Z');
  if(!Number.isFinite(check)||new Date(check).toISOString().slice(0,10)!==day||s.slice(11,13)==='24')return NaN;
  return Date.parse(s);
}

function decimal(text){
  return /^-?\d+(?:[.,]\d+)?$/.test(text)?Number(text.replace(',','.')):NaN;
}

function isDayStart(ms){return localClock.format(ms)==='00:00:00'&&ms%1000===0;}
function validate(row){
  const {kind,time,end,value,knownMs,source}=row;
  const dateOK=at=>Number.isSafeInteger(at)&&at>=Date.UTC(2000,0,1)&&at<Date.UTC(2101,0,1);
  if(!dateOK(time)||typeof source!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._ -]{0,31}$/.test(source))return false;
  if(kind==='feeder_estimate')return end===null&&knownMs===null&&Number.isFinite(value)&&value>=0&&value<=1000&&['LAN','TUYA','LAN-default'].includes(source);
  if(kind==='pump')return dateOK(end)&&end>time&&end-time<=26*3600000&&value===null&&knownMs===null;
  if(kind==='supply'||kind==='outdoor')return end===null&&knownMs===null&&Number.isFinite(value)&&value>=-60&&value<=150;
  if(kind!=='feeder_day'||!dateOK(end)||!Number.isSafeInteger(value)||!Number.isSafeInteger(knownMs))return false;
  const next=new Date(Date.parse(warsawDay.format(time)+'T00:00:00Z')+dayMs).toISOString().slice(0,10);
  return isDayStart(time)&&isDayStart(end)&&warsawDay.format(end)===next&&value>=0&&knownMs>0&&value<=knownMs&&knownMs<=end-time;
}

export function parseGniazdkoCsv(text){
  if(typeof text!=='string'||new TextEncoder().encode(text).length>CSV_LIMIT)throw Error('Wybierz plik CSV do 512 kB.');
  const rows=splitCsv(text.replace(/^\ufeff/,''));
  if(!rows.length||rows.shift().join(';')!==fields.join(';'))throw Error('To nie jest CSV pomiarów do Kotłowni. Pobierz go w Moim gniazdku.');
  if(!rows.length)throw Error('W pliku nie ma pomiarów do wczytania.');
  return rows.map((r,i)=>{
    const [kind,t,e,v,k,source]=r;
    const row={kind,time:readTime(t??''),end:e===''?null:readTime(e??''),value:v===''?null:decimal(v??''),knownMs:k===''?null:decimal(k??''),source};
    if(r.length!==fields.length||!validate(row))throw Error('Nieprawidłowy pomiar w wierszu '+(i+2)+'. Nic nie zaimportowano.');
    return row;
  });
}

export function mergeRows(existing,incoming){
  const key=r=>r.kind+':'+(r.kind==='feeder_estimate'?warsawDay.format(r.time):r.time);
  const result=new Map(existing.filter(r=>r&&validate(r)).map(r=>[key(r),r]));
  let added=0, updated=0, unchanged=0;
  for(const row of incoming){
    const id=key(row),old=result.get(id);
    if(old&&((row.kind==='feeder_estimate'&&row.time<old.time)||(row.kind==='feeder_day'&&row.knownMs<old.knownMs)||
      (old.time===row.time&&old.end===row.end&&old.value===row.value&&old.knownMs===row.knownMs&&old.source===row.source))){
      unchanged++;continue;
    }
    result.set(id,row);
    if(old)updated++;else added++;
  }
  const rows=[...result.values()].sort((a,b)=>a.time-b.time||a.kind.localeCompare(b.kind));
  if(rows.length>MAX_ROWS)throw Error('Limit zapisanych pomiarów to 12 000 wierszy. Istniejące dane pozostają bez zmian.');
  let lastEnd=0;
  for(const row of rows.filter(r=>r.kind==='pump')){
    if(row.time<lastEnd)throw Error('W pliku lub zapisanej historii są nakładające się cykle WT‑20. Nic nie zaimportowano.');
    lastEnd=row.end;
  }
  return {rows,added,updated,unchanged};
}

export function todayReading(rows,now=Date.now()){
  const today=warsawDay.format(now);
  const meter=rows.find(r=>r.kind==='feeder_estimate'&&r.time<=now&&warsawDay.format(r.time)===today);
  if(meter)return {kg:meter.value,source:meter.source,at:meter.time};
  const row=rows.find(r=>r.kind==='feeder_day'&&warsawDay.format(r.time)===today);
  if(!row)return null;
  const elapsed=Math.max(1,Math.min(row.end,now)-row.time);
  return {kg:row.value/60000*FEEDER_KG_PER_MIN,knownMs:row.knownMs,coverage:Math.min(1,row.knownMs/elapsed)};
}

export function hopperEstimate(metrics){
  const active=metrics?.ongoingCycle;
  if (active && active.id!==204 && Object.hasOwn(metrics,'stockEstimate')) return metrics.stockEstimate;
  // Compatibility with previously exported metrics.
  if(!active||active.id===204||!Number.isFinite(metrics.avgDailyKg)||metrics.avgDailyKg<=0||
     !Number.isFinite(active.weightKg)||!Number.isFinite(active.durationDays))return null;
  const kg=Math.max(0,active.weightKg-active.durationDays*metrics.avgDailyKg);
  return {kg,days:kg/metrics.avgDailyKg};
}

export function loadGniazdkoRows(storage){
  try{
    const rows=JSON.parse(storage.getItem('kotlownia.gniazdko.v1')||'[]');
    return Array.isArray(rows)?rows.filter(r=>r&&validate(r)):[];
  }catch{return [];}
}
