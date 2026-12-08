const MIN = 60000;
const dayFormat = new Intl.DateTimeFormat('sv-SE', { timeZone:'Europe/Warsaw', year:'numeric', month:'2-digit', day:'2-digit' });
const clockFormat = new Intl.DateTimeFormat('pl-PL', { timeZone:'Europe/Warsaw', hour:'2-digit', minute:'2-digit', hourCycle:'h23' });
const numberFormat = new Intl.NumberFormat('pl-PL', { maximumFractionDigits:1 });
const HT = 'Zarejestrowane żądanie grzania WT-20, nie pomiar pracy silnika pompy.';
const DEP = 'Źródło: import z Mojego gniazdka. Nie uzupełniamy luk ani nie przypisujemy różnic samej zmianie ustawień.';
const MISSING = 'brak danych';
const fmt = x => numberFormat.format(x);
const degrees = x => x == null ? MISSING : fmt(x)+'°C';
export const warsawDay = ms => dayFormat.format(ms);
export function warsawLocal(date, time='00:00') {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const utc = Date.parse(date+'T'+time+':00Z');
  if (!Number.isFinite(utc)) return null;
  const checks = [1,2].map(n => utc-n*60*MIN).filter(ms => warsawDay(ms)===date && clockFormat.format(ms)===time);
  // A skipped or repeated local clock hour is not a unique point on the timeline.
  return checks.length===1 ? checks[0] : null;
}
function followingDay(day) {
  return new Date(Date.parse(day+'T00:00:00Z')+86400000).toISOString().slice(0,10);
}
const temp = (row) => row && Number.isFinite(row.value) ? row.value : null;
const latestAt = (rows, time, maxAge) => rows.findLast(row => row.time <= time && time-row.time <= maxAge);
function covered(points, a, b, maxGap=10*MIN){
  let prior=a;
  for(const p of points) {
    if(p.time<a || p.time>b) continue;
    if(p.time-prior>maxGap) return false;
    prior=p.time;
  }
  return b-prior<=maxGap;
}
export function supplyMetrics(cycle, points){
  const start = cycle.time, stop = cycle.end, until=Math.min(start+45*MIN, stop);
  const initial = latestAt(points,start,5*MIN);
  const earlyEnd=Math.min(start+10*MIN,stop);
  const after = points.filter(p => p.time>=start && p.time<=until);
  const earliest = after.filter(p=>p.time<=earlyEnd);
  const minimum=earliest.reduce((m,p)=>!m || p.value<m.value?p:m,null);
  const completeEarly=Boolean(minimum && covered(earliest,start,earlyEnd,5*MIN));
  const drop=initial&&minimum&&completeEarly?Math.max(0,initial.value-minimum.value):null;
  const back=drop>0 ? after.find(p=>p.time>minimum.time&&p.value>=initial.value) : null;
  const threshold=after.find(p=>p.value>=33);
  const thresholdAtStart=Boolean(initial&&initial.time===start&&initial.value>=33);
  const baselineAbove=Boolean(initial&&initial.time<start&&initial.value>=33);
  const c33=thresholdAtStart ? 0 : threshold && covered(after,start,threshold.time)
    ? (threshold.time-start)/MIN : null;
  return {initial:temp(initial),initialAge:initial?(start-initial.time)/MIN:null,
    min:completeEarly?temp(minimum):null,drop,
    rebound:back&&covered(after,minimum.time,back.time)?(back.time-start)/MIN:null,
    c33,baselineAbove,completeEarly, thresholdObserved:Boolean(threshold)};
}
function daily(rows,day,kgPerMinute){
  const sample=rows.find(row=>row.kind==='feeder_day' && warsawDay(row.time)===day &&
    row.time===warsawLocal(day) && row.end===warsawLocal(followingDay(day)) &&
    Number.isFinite(row.knownMs)&&row.knownMs>0&&row.knownMs<=row.end-row.time&&
    Number.isFinite(row.value)&&row.value>=0&&row.value<=row.knownMs);
  return sample ? {coverage:sample.knownMs/(sample.end-sample.time),activeMs:sample.value,
    kg:sample.value/MIN*kgPerMinute} : null;
}
export function compareDays(rows,{dayA,dayB,changeTime,kgPerMinute=.24,tolerance=2}){
  const startA=warsawLocal(dayA),startB=warsawLocal(dayB),change=warsawLocal(dayB,changeTime);
  if(startA===null||startB===null||change===null||startA>=startB)
    return {error:'Wybierz dzień A wcześniejszy niż dzień B i jednoznaczną godzinę zmiany (czas polski).'};
  const endA=warsawLocal(followingDay(dayA)),endB=warsawLocal(followingDay(dayB));
  const safeRows=rows.filter(r=>r&&Number.isSafeInteger(r.time)&&Math.abs(r.time)<=8e15);
  const order=(x,y)=>x.time-y.time;
  const supplies=safeRows.filter(r=>r.kind==='supply'&&Number.isFinite(r.value)).sort(order);
  const outside=safeRows.filter(r=>r.kind==='outdoor'&&Number.isFinite(r.value)).sort(order);
  const cycles=safeRows.filter(r=>r.kind==='pump'&&Number.isSafeInteger(r.end)&&r.end>r.time).sort(order);
  const materialize = cycle=>({...cycle,outside:temp(latestAt(outside,cycle.time,60*MIN)),supply:supplyMetrics(cycle,supplies)});
  const a=cycles.filter(r=>r.time>=startA&&r.end<=endA).map(materialize);
  const b=cycles.filter(r=>r.time>=change&&r.end<=endB).map(materialize);
  const candidates=[];
  a.forEach((left,i)=>b.forEach((right,j)=>{
    if(left.outside===null||right.outside===null) return;
    if(!left.supply.completeEarly||!right.supply.completeEarly||left.supply.initial===null||right.supply.initial===null)return;
    const diff=Math.abs(left.outside-right.outside);
    if(diff<=tolerance) candidates.push({i,j,diff});
  }));
  candidates.sort((x,y)=>x.diff-y.diff||x.i-y.i||x.j-y.j);
  const ai=new Set(),bi=new Set(),pairs=[];
  for(const c of candidates) {
    if(ai.has(c.i)||bi.has(c.j))continue;
    ai.add(c.i);bi.add(c.j);pairs.push({a:a[c.i],b:b[c.j],diff:c.diff});
  }
  pairs.sort((x,y)=>x.a.time-y.a.time);
  return {a,b,pairs,unmatchedA:a.filter((_,i)=>!ai.has(i)),unmatchedB:b.filter((_,i)=>!bi.has(i)),
    dailyA:daily(safeRows,dayA,kgPerMinute),dailyB:daily(safeRows,dayB,kgPerMinute)};
}
function elem(doc, tag, content, attr={}){
  const node=doc.createElement(tag);
  if(content!=null) node.textContent=content;
  for(const [key,value] of Object.entries(attr))node.setAttribute(key,value);
  return node;
}
function appendList(doc,container,title,cycles) {
  if(!cycles.length)return;
  const details=elem(doc,'details');details.append(elem(doc,'summary',title+' ('+cycles.length+')'));
  const list=elem(doc,'ul');
  for(const c of cycles) {
    const missing=c.outside==null?'brak temperatury zewnętrznej':!c.supply.completeEarly||c.supply.initial===null
      ? 'brak wystarczających odczytów za 4D' : 'brak pasującego cyklu';
    list.append(elem(doc,'li',clockFormat.format(c.time)+'–'+clockFormat.format(c.end)+' · '+missing));
  }
  details.append(list);container.append(details);
}
function supplyDescription(m){
  const minutes = value => value==null ? MISSING : fmt(value)+' min od startu';
  const base=m.initial==null?MISSING:degrees(m.initial)+(m.initialAge>0?' ('+fmt(m.initialAge)+' min przed startem)':'');
  const target=m.c33===0?'już przy starcie':m.c33!=null
    ? minutes(m.c33)+(m.baselineAbove?' (wcześniej też odnotowano ≥33°C)':'')
    : m.thresholdObserved?'odczyt ≥33°C po luce':MISSING+' lub progu nie odnotowano';
  return 'Start: '+base+'; minimum w pierwszych 10 min: '+degrees(m.min)+'; spadek: '+degrees(m.drop)+
    '; powrót do wartości startowej: '+(m.drop===0?'brak spadku':minutes(m.rebound))+'; 33°C: '+target+'.';
}
function describeDay(value,label) {
 if(!value)return label+': brak danych o spalaniu.';
 const coverage=Math.floor(value.coverage*100);
 return label+': ok. '+fmt(value.kg)+' kg z czasu pracy podajnika; pokrycie '+coverage+'%'+
   (value.coverage<1?' (bez uzupełniania braków).':'.');
}
export function mountAB(container,{getRows}){
 const doc=container.ownerDocument;
 const local=doc.defaultView;
 const el=(tag,content,attr)=>elem(doc,tag,content,attr);
 const style=el('style',`
 [data-ab] .ab-fields{display:flex;gap:.8rem;flex-wrap:wrap;align-items:end}
 [data-ab] label{display:grid;gap:.2rem;min-width:0}
 [data-ab] .ab-columns{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:.8rem}
 [data-ab] .ab-box{border:1px solid var(--border,#7777);border-radius:.7rem;padding:.65rem;margin:.5rem 0}
 [data-ab] .ab-photo{max-width:min(100%,250px);max-height:160px;object-fit:contain}
 [data-ab] textarea{width:100%;font:inherit}
 [data-ab] p{margin-block:.45rem}
 `);
 container.setAttribute('data-ab','');
 const form=el('form',null,{class:'ab-fields'});
 const output=el('div',null,{'aria-live':'polite'});
 const notes=el('div',null,{class:'ab-columns'});
 const field=(title,type)=>{const label=el('label',title);const input=el('input',null,{type,required:''});label.append(input);form.append(label);return input;};
 const A=field('Dzień A · przed zmianą','date'),B=field('Dzień B · po zmianie','date'),when=field('Godzina zmiany (Polska)','time');
 const changeLabel=el('label','Co się zmieniło?');
 const description=el('input',null,{type:'text',maxlength:'120',placeholder:'np. powrót 40 → 45°C'});
 changeLabel.append(description);form.append(changeLabel);
 const calibration=field('Kalibracja (kg/min)','number');calibration.step='0.001';calibration.min='0.001';calibration.max='100';
 calibration.value='0.24'; when.step='60';
 const submit=el('button','Porównaj i zapisz próbę',{type:'submit',class:'btn btn-sm'});form.append(submit);
 const trialKey='kotlownia:proby-ab:v1';
 const trials=el('select',null,{'aria-label':'Zapisane próby A/B'});
 const emptyTrial='Wybierz zapisaną próbę';
 function readTrials(){
   try{
     const list=JSON.parse(local.localStorage.getItem(trialKey)||'[]');
     return Array.isArray(list)?list.filter(t=>t&&typeof t.key==='string'&&typeof t.label==='string'&&warsawLocal(t.dayB,t.changeTime)!==null&&warsawLocal(t.dayA)!==null&&Number.isFinite(t.kgPerMinute)):[];
   }catch{return [];}
 }
 function renderTrials(saved=''){
   const cached=readTrials();
   trials.replaceChildren(el('option',emptyTrial,{value:''}),...cached.map(t=>el('option',t.dayB+' '+t.changeTime+(t.label?' · '+t.label:''),{value:t.key})));
   trials.value=saved;
   trials.hidden=cached.length===0;
 }
 const trialsStatus=el('p',null,{'aria-live':'polite'});
 container.replaceChildren(style,el('h2','Porównanie nastaw A/B'),el('p',HT+' '+DEP),trials,form,trialsStatus,output,notes);
 renderTrials();
 let photoUrls=[];
 const changedPhoto=()=>{photoUrls.forEach(url=>local.URL.revokeObjectURL(url));photoUrls=[];};
 const recordKey=date=>'kotlownia:popiol:'+date;
 function ash(title,date){
   const box=el('div',null,{class:'ab-box'});box.append(el('strong',title+' · '+date));
   const label=el('label','Notatka o popiele (np. sypkość, spieki, niedopałki)');
   const note=el('textarea',null,{rows:'3',maxlength:'1200'});
   try{note.value=local.localStorage.getItem(recordKey(date))??'';}catch{}
   const save=el('button','Zapisz notatkę',{type:'button'});
   const info=el('p',null,{'aria-live':'polite'});
   save.addEventListener('click',()=>{try{local.localStorage.setItem(recordKey(date),note.value);info.textContent='Zapisano w tej przeglądarce.';}catch{info.textContent='Przeglądarka nie zapisała notatki.';}});
   label.append(note);box.append(label,save,info);
   const previewLabel=el('label','Podgląd zdjęcia popiołu (lokalny, bez zapisu)');
   const file=el('input',null,{type:'file',accept:'image/jpeg,image/png,image/webp'});
   const preview=el('img',null,{class:'ab-photo',alt:'Zdjęcie popiołu',hidden:''});
   let url;
   file.addEventListener('change',()=>{
     if(url){local.URL.revokeObjectURL(url);photoUrls=photoUrls.filter(x=>x!==url);url=undefined;}
     preview.hidden=true;preview.removeAttribute('src');
     const image=file.files[0];
     if(!image)return;
     if(!['image/jpeg','image/png','image/webp'].includes(image.type)||image.size>8*1024*1024){
       info.textContent='Wybierz JPG, PNG lub WebP do 8 MB.';return;
     }
     url=local.URL.createObjectURL(image);photoUrls.push(url);preview.src=url;preview.hidden=false;
   });
   previewLabel.append(file);box.append(previewLabel,preview);return box;
 }
 let configured=false, notesDates='';
 let lastDates=null;
 function setInitial(rows){
   const days=[...new Set(rows.filter(r=>r&&Number.isFinite(r.time)).map(r=>warsawDay(r.time)))].sort();
   if(!days.length)return;
   if(!A.value&&days.length>=2)A.value=days.at(-2);
   if(!B.value)B.value=days.at(-1);
 }
 function show() {
   const rows=getRows()??[];
   setInitial(rows);
   output.replaceChildren();
   const selected=[A.value,B.value].filter(Boolean).join('|');
   if(selected!==notesDates){
     changedPhoto(); notes.replaceChildren();
     if(A.value)notes.append(ash('Popiół A',A.value));
     if(B.value&&B.value!==A.value)notes.append(ash('Popiół B',B.value));
     notesDates=selected;
   }
   if(!configured||!lastDates) {
     output.append(el('p',rows.length?'Wybierz daty oraz godzinę zmiany i kliknij „Porównaj i zapisz próbę”.':'Najpierw wczytaj CSV z Mojego gniazdka.'));
     return;
   }
   const result=compareDays(rows,lastDates);
   if(result.error){output.append(el('p',result.error));return;}
   output.append(el('p','Pełne cykle do porównania: A '+result.a.length+', B od zmiany '+result.b.length+'. Pary przy różnicy temperatury na zewnątrz do 2°C: '+result.pairs.length+'.'));
   if(!result.pairs.length)output.append(el('p','Brak porównywalnych par. Potrzebne są pełne cykle, odczyty 4D z obu dni i odczyty zewnętrzne blisko startów.'));
   const metrics=['drop','rebound','c33'];
   const labels=['spadek po starcie','czas odbicia','czas do 33°C'];
   metrics.forEach((metric,i)=>{
     const matched=result.pairs.filter(p=>p.a.supply[metric]!=null&&p.b.supply[metric]!=null);
     if(!matched.length)return;
     const delta=matched.reduce((s,p)=>s+p.b.supply[metric]-p.a.supply[metric],0)/matched.length;
     output.append(el('p','Średnia różnica B−A, '+labels[i]+': '+(delta>0?'+':'')+fmt(delta)+(i===0?'°C':' min')+' ('+matched.length+' par).'));
   });
   const group=el('div');
   for(const [idx,pair] of result.pairs.entries()){
     const row=el('details',null,{class:'ab-box'});
     row.append(el('summary','Para '+(idx+1)+' · A '+clockFormat.format(pair.a.time)+' / B '+clockFormat.format(pair.b.time)+' · różnica na zewnątrz '+degrees(pair.diff)));
     for(const [label,c] of [['A',pair.a],['B',pair.b]]){
       row.append(el('p',label+' '+clockFormat.format(c.time)+'–'+clockFormat.format(c.end)+' · na zewnątrz '+degrees(c.outside)+'. '+supplyDescription(c.supply)));
     }
     group.append(row);
   }
   output.append(group);
   appendList(doc,output,'Cykle A bez pary',result.unmatchedA);
   appendList(doc,output,'Cykle B bez pary',result.unmatchedB);
   output.append(el('p',describeDay(result.dailyA,'Dzień A')+' '+describeDay(result.dailyB,'Dzień B')));
   if(result.dailyB)output.append(el('small','Spalanie dnia B obejmuje całą obserwowaną dobę, również przed zmianą; nie jest wynikiem wyłącznie po zmianie.'));
 }
 form.addEventListener('submit',e=>{
   e.preventDefault();
   const rate=calibration.valueAsNumber;
   if(!Number.isFinite(rate)||rate<=0)return;
   configured=true;
   lastDates={dayA:A.value,dayB:B.value,changeTime:when.value,kgPerMinute:rate};
   const a=warsawLocal(A.value),b=warsawLocal(B.value,when.value);
   if(a!==null&&b!==null&&A.value<B.value){
     const key=B.value+'T'+when.value;
     const item={key,label:description.value.trim(),...lastDates};
     try {
       local.localStorage.setItem(trialKey,JSON.stringify([item,...readTrials().filter(t=>t.key!==key)].slice(0,50)));
       renderTrials(key);trialsStatus.textContent='Próba zapisana w tej przeglądarce.';
     }catch{trialsStatus.textContent='Porównanie działa, ale przeglądarka nie zapisała próby.';}
   }
   show();
 });
 trials.addEventListener('change',()=>{
   const saved=readTrials().find(row=>row.key===trials.value);
   if(!saved)return;
   A.value=saved.dayA; B.value=saved.dayB; when.value=saved.changeTime; calibration.value=saved.kgPerMinute;
   description.value=saved.label;
   configured=true;lastDates=saved;trialsStatus.textContent='Wczytano zapisaną próbę.';
   show();
 });
 for(const input of [A,B,when,calibration,description])input.addEventListener('change',()=>{
   configured=false;lastDates=null;trialsStatus.textContent='';show();
 });
 show();
 return {render:show};
}
