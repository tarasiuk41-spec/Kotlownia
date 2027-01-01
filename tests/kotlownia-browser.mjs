// Real Chromium smoke: local synthetic garage only, all outbound requests intercepted.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=fileURLToPath(new URL('../',import.meta.url));
const base='http://localhost:65521/Kotlownia/';
const modules=process.env.FIXTURE_MODULES;
assert.ok(modules,'Set FIXTURE_MODULES to the isolated npm dependency directory.');
const files=new Set(['index.html','manifest.json','hopper-ledger.js','fuel-cost-ledger.js','kotlownia-insights.js','gniazdko-dashboard.js','gniazdko-import.js','gniazdko-panel.js','gniazdko-sync.js','feeder-energy.js','kotlownia-ab.js','kotlownia-account.js','kotlownia-backup.js','stock-alerts.js','kotlownia-push-sw.js','lew-192.png','lew-512.png']);
const type={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json','.png':'image/png'};
const cdn=new Map([
 ['https://cdn.jsdelivr.net/npm/chart.js@4.4.3/dist/chart.umd.min.js','../chart.umd.min.js'],
 ['https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js','xlsx/dist/xlsx.full.min.js']
]);
const dateAt=days=>new Date(Date.now()+days*86400000).toISOString().slice(0,10);
const today=dateAt(-1);
const key='kotlownia_app_v4';
const state={settings:{bagWeight:25,pricePerTon:1500,calorificMJ:26,efficiencyPct:85,cleanThresholdKg:300,city:'Test',lat:0,lon:0},deliveries:[],feeds:[],cleanings:[],presets:[],dailyWeather:{}};
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
try{
 for(const width of [320,390,1280]){
  const context=await browser.newContext({viewport:{width,height:820},isMobile:width<600,hasTouch:width<600,timezoneId:'Europe/Warsaw',serviceWorkers:'block'});
  await context.addInitScript(({key,state})=>{if(!localStorage.getItem(key))localStorage.setItem(key,JSON.stringify(state));},{key,state});
  await context.route('**/*',async route=>{
   const request=route.request(),u=new URL(request.url());
   if(cdn.has(u.href))return route.fulfill({contentType:'text/javascript; charset=utf-8',headers:{'access-control-allow-origin':'*'},body:await readFile(path.join(modules,cdn.get(u.href)))});
   if(u.hostname==='api.open-meteo.com'){
    const days=Array.from({length:34},(_,i)=>dateAt(i-30));
    return route.fulfill({json:{current:{temperature_2m:3},daily:{time:days,temperature_2m_mean:days.map(()=>3),temperature_2m_min:days.map(()=>0),temperature_2m_max:days.map(()=>6)}},headers:{'access-control-allow-origin':'*'}});
   }
   if(u.origin!==new URL(base).origin||request.method()!=='GET')return route.abort();
   const rel=u.pathname===new URL(base).pathname?'index.html':u.pathname.slice(new URL(base).pathname.length);
   if(!u.pathname.startsWith(new URL(base).pathname)||!files.has(rel))return route.fulfill({status:404,body:''});
   return route.fulfill({contentType:type[path.extname(rel)]||'application/octet-stream',body:await readFile(path.join(root,rel))});
  });
  const page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base);
  await page.locator('#tab-dashboard.active').waitFor();
  assert.ok(await page.evaluate(()=>typeof Chart==='function'),'Real Chart.js loaded, not a stub');
  const current=()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
  const checkWidth=async label=>{const [w,scroll]=await page.evaluate(()=>[document.documentElement.clientWidth,document.documentElement.scrollWidth]);assert.ok(scroll<=w+1,label+' horizontal overflow '+scroll+'/'+w)};
  await checkWidth('dashboard');
  await page.locator('#openDeliveryPanel').click();
  await page.locator('#delBags').fill('10');
  await page.locator('#delDate').fill(today);
  await page.locator('#delPrice').fill('1600');
  await page.locator('#delNote').fill('synthetic delivery');
  await page.locator('#deliveryForm button[type=submit]').click();
  assert.equal((await current()).deliveries[0].bags,10);
  assert.equal((await current()).deliveries[0].pricePerTon,1600);
  await page.locator('#openFeedPanel').click();
  const fill=async(kind,bags,hour)=>{
   await page.locator('#feedKind').selectOption(kind);
   await page.locator('#feedBags').fill(String(bags));
   await page.locator('#feedDate').fill(today+'T'+hour+':00');
   await page.locator('#feedTemp').fill('3');
   await page.locator('#feedSubmit').click();
  };
  await fill('full',2,'08');
  await fill('topup',1,'09');
  const stored=await current();
  assert.equal(stored.feeds.length,2);
  assert.equal(stored.feeds[0].kind,'full');
  assert.equal(stored.feeds[0].bags,2);
  assert.equal(stored.feeds[1].kind,'topup');
  assert.equal(stored.feeds[1].bags,1);
  assert.equal(stored.deliveries.length,1);
  for(const tab of ['charts','history','boiler','settings','dashboard']){
   await page.locator('.tab-btn[data-tab='+tab+']').click();
   await page.locator('#tab-'+tab+'.active').waitFor();
   await checkWidth(tab);
  }
  await page.reload();
  await page.locator('#tab-dashboard.active').waitFor();
  assert.deepEqual((await current()).feeds,stored.feeds);
  assert.deepEqual((await current()).deliveries,stored.deliveries);
  assert.deepEqual(errors,[]);
  console.log('PASS',width,'px: delivery, full fill, top-up, five tabs, persistence');
  await context.close();
 }
}finally{await browser.close()}