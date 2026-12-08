import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchRecentGniazdko,recentWarsawDates,validGrant} from '../gniazdko-sync.js';
const at=Date.parse('2026-12-08T00:12:00+01:00');
const token='a'.repeat(64);
test('sync requests today and two previous Warsaw days without cookies',async()=>{
 assert.deepEqual(recentWarsawDates(at),['2026-12-06','2026-12-07','2026-12-08']);
 assert.equal(validGrant({token,expires:at+86400000},at),true);
 assert.equal(validGrant({token,expires:at-1},at),false);
 const got=await fetchRecentGniazdko(token,at,async(url,init)=>{
  assert.equal(init.credentials,'omit');
  assert.equal(init.headers.Authorization,'Bearer '+token);
  const date=new URL(url).searchParams.get('date');
  if(date==='2026-12-06')return new Response(null,{status:404});
  if(date==='2026-12-07')return new Response(null,{status:503});
  return new Response('kind;time;end;value;known_ms;source\nsupply;2026-12-08T00:10:00+01:00;;37;;LAN');
 });
 assert.equal(got.revoked,false);
 assert.equal(got.failed,1);
 assert.equal(got.rows[0].value,37);
});
test('401 means a revoked or expired authorization, not zero measurements',async()=>{
 const result=await fetchRecentGniazdko(token,at,async()=>new Response(null,{status:401}));
 assert.deepEqual(result,{revoked:true,failed:0,rows:[]});
});
