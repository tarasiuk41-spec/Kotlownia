// Wycena obrotu opałem według kolejności dostaw (FIFO).
// Kwoty są wartościami szacowanymi, jeśli dla dostawy brakuje jej ceny lub zapisów zapasu.
(() => {
  const EPS=1e-8;
  function normalizePrice(raw) {
    if(raw===null||raw===undefined||typeof raw==='boolean')return null;
    if(typeof raw==='string'){
      raw=raw.trim().replace(',','.');
      if(!raw||!/^\d+(?:\.\d+)?$/.test(raw))return null;
    }else if(typeof raw!=='number')return null;
    const value=Number(raw);
    return Number.isFinite(value)&&value>=0&&value<=1000000?value:null;
  }
  // Data dostawy jest datą kalendarzową lokalną. Dostawa z tego samego dnia
  // jest liczona przed zasypem, gdyż nie znamy jej godziny.
  function entryTime(entry,delivery=false){
    const value=entry?.date;
    if(typeof value!=='string'||!value.trim())return NaN;
    if(/^\d{4}-\d{2}-\d{2}$/.test(value)){
      const result=new Date(value+'T00:00:00');
      if(!Number.isFinite(result.getTime()))return NaN;
      const year=String(result.getFullYear()).padStart(4,'0'), month=String(result.getMonth()+1).padStart(2,'0'), day=String(result.getDate()).padStart(2,'0');
      if(value!==[year,month,day].join('-'))return NaN;
      return result.getTime();
    }
    const result=new Date(value);
    if(!Number.isFinite(result.getTime()))return NaN;
    if(delivery)result.setHours(0,0,0,0);
    return result.getTime();
  }
  function weight(row,bw){
    const bags=Number(row?.bags);
    const kg=bags*bw;
    return Number.isFinite(bags)&&bags>0&&Number.isFinite(kg)&&kg>0?kg:0;
  }
  function tally(parts) {
    const total=parts.reduce((sum,p)=>{
      sum.kg+=p.kg;
      sum.costPln+=p.kg*p.pricePerKg;
      if(p.estimated)sum.estimatedKg+=p.kg;
      if(p.shortage)sum.shortageKg+=p.kg;
      return sum;
    },{kg:0,costPln:0,estimatedKg:0,shortageKg:0});
    return {...total,parts,pricePerKg:total.kg>EPS?total.costPln/total.kg:null};
  }
  function withdraw(lots,kg,fallbackPricePerKg){
    const parts=[];
    let left=kg;
    for(const lot of lots) {
      if(left<=EPS)break;
      if(lot.kg<=EPS)continue;
      const taken=Math.min(left,lot.kg);
      lot.kg=Math.max(0,lot.kg-taken);
      left=Math.max(0,left-taken);
      parts.push({...lot,kg:taken});
    }
    // Never use future deliveries to price a historical feed. Missing fuel is
    // recorded as a separately marked estimate at the current fallback price.
    if(left>EPS)parts.push({deliveryId:null,kg:left,pricePerKg:fallbackPricePerKg,estimated:true,shortage:true});
    return tally(parts);
  }
  function calculate(deliveries=[],feeds=[],bagKg=25,fallbackPricePerTon=0,now=Date.now()){
    const bw=Number(bagKg),safeBw=Number.isFinite(bw)&&bw>0?bw:25;
    const fallback=(normalizePrice(fallbackPricePerTon)??0)/1000;
    const byDelivery=new Map(),byFeed=new Map(),lots=[],events=[];
    const cutoff=Number.isFinite(now)?now+60000:Date.now()+60000;
    let omittedRows=0;
    for(const [type,rows] of [['delivery',deliveries],['feed',feeds]]){
      if(!Array.isArray(rows))continue;
      rows.forEach((row,index)=>{
        const at=entryTime(row,type==='delivery'),kg=weight(row,safeBw);
        if(!Number.isFinite(at)||at>cutoff||!kg){omittedRows++;return;}
        events.push({row,type,at,kg,index});
      });
    }
    // Stable sort and identical full-then-topup order as hopper-ledger.js.
    events.sort((a,b)=>a.at-b.at||(a.type==='delivery'?0:1)-(b.type==='delivery'?0:1)||
      Number(a.row.kind==='topup')-Number(b.row.kind==='topup')||
      (Number(a.row.id)-Number(b.row.id)||a.index-b.index));
    let totalDeliveredKg=0,totalDeliveredPln=0,totalDeliveredEstimatedKg=0;
    let totalFedKg=0,totalFedPln=0,totalFedEstimatedKg=0,missingStockKg=0,uncoveredKg=0,reconciledKg=0;
    for(const {row,type,kg} of events){
      if(type==='delivery'){
        const pricePerTon=normalizePrice(row.pricePerTon);
        const lot={deliveryId:row.id,kg,pricePerKg:pricePerTon===null?fallback:pricePerTon/1000,estimated:pricePerTon===null,shortage:false};
        const value=tally([lot]);
        byDelivery.set(row.id,{...value,pricePerTon});
        totalDeliveredKg+=kg;totalDeliveredPln+=value.costPln;totalDeliveredEstimatedKg+=value.estimatedKg;
        // A missing historical inventory entry creates a balance deficit. Reconcile
        // physical inventory accounting with subsequent deliveries, but never silently
        // change the already estimated prices of earlier feeds.
        const settlement=Math.min(uncoveredKg,kg);
        uncoveredKg=Math.max(0,uncoveredKg-settlement);
        reconciledKg+=settlement;
        if(kg-settlement>EPS)lots.push({...lot,kg:kg-settlement});
      }else{
        const value=withdraw(lots,kg,fallback);
        byFeed.set(row.id,value);
        totalFedKg+=value.kg;totalFedPln+=value.costPln;totalFedEstimatedKg+=value.estimatedKg;
        missingStockKg+=value.shortageKg;uncoveredKg+=value.shortageKg;
      }
    }
    const remainingLots=lots.filter(l=>l.kg>EPS).map(l=>({...l}));
    const stock=tally(remainingLots);
    return {byDelivery,byFeed,remainingLots,fallbackPricePerKg:fallback,
      totalDeliveredKg,totalDeliveredPln,totalDeliveredEstimatedKg,
      totalFedKg,totalFedPln,totalFedEstimatedKg,missingStockKg,uncoveredKg,reconciledKg,
      stockKg:stock.kg,stockPln:stock.costPln,stockEstimatedKg:stock.estimatedKg,stockPricePerKg:stock.pricePerKg,
      omittedRows};
  }
  function cycleCost(cycle,ledger){
    if(!cycle||!ledger?.byFeed)return tally([]);
    const ids=new Set([cycle.id,...(Array.isArray(cycle.topups)?cycle.topups.map(t=>t.id):[])]);
    const parts=[];
    for(const id of ids){
      const entry=ledger.byFeed.get(id);
      if(entry)parts.push(...entry.parts);
    }
    return tally(parts);
  }
  function preview(ledger,kg){
    if(!ledger||!Number.isFinite(kg)||kg<=0)return tally([]);
    return withdraw((ledger.remainingLots||[]).map(l=>({...l})),kg,ledger.fallbackPricePerKg||0);
  }
  // Cost of the first quantity from an already valued cycle (eg. actual burn);
  // the remainder is still in the hopper. Missing amount is explicitly marked.
  function consumed(cycleValue,kg,fallbackPricePerKg=0,alreadyConsumedKg=0){
    if(!Number.isFinite(kg)||kg<=0)return tally([]);
    const lots=(cycleValue?.parts||[]).map(p=>({...p}));
    const fallback=Number.isFinite(fallbackPricePerKg)&&fallbackPricePerKg>=0?fallbackPricePerKg:0;
    if(Number.isFinite(alreadyConsumedKg)&&alreadyConsumedKg>0)withdraw(lots,alreadyConsumedKg,fallback);
    return withdraw(lots,kg,fallback);
  }
  globalThis.KotlowniaFuelCosts=Object.freeze({normalizePrice,calculate,cycleCost,preview,consumed});
})();
