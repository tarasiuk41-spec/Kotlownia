import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
const js=await readFile(new URL('../kotlownia-account.js',import.meta.url),'utf8');
const {accountDecision,accountFingerprintData,mountAccount}=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
const SESSION='kotlownia.account.session.v1';
const fixture=(id=9901)=>({records:{settings:{bagWeight:25,lastKnownTemp:5},feeds:[{id,date:'2026-12-01T10:00',bags:4}],deliveries:[],cleanings:[],presets:[],dailyWeather:{}},calibration:null,correction:null});
const a=fixture(),b=fixture(9902),demo=fixture(201);
assert.equal(accountDecision(a,'a',null,{revision:0,data:null},null),'initial-upload');
assert.equal(accountDecision(demo,'d',null,{revision:0,data:null},null),'empty-no-upload');
assert.equal(accountDecision(demo,'d',null,{revision:1,data:a},'a'),'pull');
assert.equal(accountDecision(a,'a',null,{revision:1,data:b},'b'),'conflict');
assert.equal(accountDecision(a,'a',{revision:1,hash:'a'},{revision:2,data:b},'b'),'pull');
assert.equal(accountDecision(b,'b',{revision:1,hash:'a'},{revision:1,data:a},'a'),'push');
assert.equal(accountDecision(b,'b',{revision:1,hash:'a'},{revision:2,data:fixture(9903)},'c'),'conflict');
assert.equal(accountDecision(a,'a',null,{revision:1,data:a},'a'),'equal');
const copy=structuredClone(a);copy.records.dailyWeather={'2026-12-25':{mean:1}};copy.records.settings.lastKnownTemp=6;assert.equal(accountFingerprintData(a),accountFingerprintData(copy));
copy.records.feeds.push({id:9903,date:'2026-12-25T18:00',bags:1});assert.notEqual(accountFingerprintData(a),accountFingerprintData(copy));
const fakeStore=()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}};
globalThis.document=Object.assign(new EventTarget(),{hidden:false,querySelector:()=>null,activeElement:null});
globalThis.window=new EventTarget();
globalThis.location={origin:'https://tarasiuk41-spec.github.io',reload(){}};
globalThis.confirm=()=>true;
globalThis.setInterval=()=>0;
const session={token:'a'.repeat(64),readToken:'b'.repeat(64),expires:Date.now()+100000};
let server={revision:0,at:null,data:null};let puts=0;
globalThis.fetch=async (url,options)=>{
 if(options.method==='GET')return Response.json(server);
 if(options.method==='PUT'){const {base,data}=JSON.parse(options.body);puts++;if(base!==server.revision)return Response.json(server,{status:409});server={revision:base+1,at:Date.now(),data};return Response.json(server);}
 throw Error('unexpected '+options.method);
};
function browser(initial){
 const els=new Map();globalThis.localStorage=fakeStore();globalThis.sessionStorage=fakeStore();sessionStorage.setItem(SESSION,JSON.stringify(session));
 let value=structuredClone(initial);
 const root={querySelector(x){if(!els.has(x))els.set(x,{hidden:true,disabled:false,textContent:''});return els.get(x);}};
 mountAccount(root,{read:()=>structuredClone(value),apply:x=>{value=structuredClone(x);}});
 return {get value(){return value},set value(x){value=x},get:k=>root.querySelector('[data-account-'+k+']')};
}
const tick=()=>new Promise(r=>setTimeout(r,25));
let current=browser(a);await tick();assert.equal(puts,0);assert.equal(current.get('upload').hidden,false);await current.get('upload').onclick();assert.equal(server.revision,1);assert.equal(puts,1);
let fresh=browser(demo);await tick();assert.deepEqual(fresh.value,a);assert.equal(puts,1);
fresh.value=b;await fresh.get('refresh').onclick();assert.equal(server.revision,2);assert.deepEqual(server.data,b);
console.log('PASS: first migration explicit, new device restores account, automatic sync, conflicts, demo guard and stable fingerprints');