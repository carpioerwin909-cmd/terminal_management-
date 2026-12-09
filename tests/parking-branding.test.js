import{test,before}from'node:test';
import assert from'node:assert/strict';
import{DatabaseSync}from'node:sqlite';
import{readFileSync,readdirSync}from'node:fs';
import worker from'../src/worker.js';
import{passwordHash}from'../src/auth.js';
import{parkingQuote}from'../src/parking.js';
import{now}from'../src/db.js';
const sql=new DatabaseSync(':memory:');
for(const file of readdirSync(new URL('../migrations/',import.meta.url)).filter(x=>x.endsWith('.sql')).sort())sql.exec(readFileSync(new URL('../migrations/'+file,import.meta.url),'utf8'));
class DB{
 prepare(query){let args=[];const execute=()=>{const p=sql.prepare(query),results=p.all(...args.map(a=>a instanceof ArrayBuffer?new Uint8Array(a):a));return{results,success:true,meta:{changes:Number(sql.prepare('SELECT changes() n').get().n),last_row_id:Number(sql.prepare('SELECT last_insert_rowid() n').get().n)}}};return{bind(...a){args=a;return this;},async first(){return execute().results[0]||null;},async all(){return execute();},async run(){return execute();},_execute:execute};}
 async batch(commands){sql.exec('BEGIN');try{const out=commands.map(c=>c._execute());sql.exec('COMMIT');return out;}catch(e){sql.exec('ROLLBACK');throw e;}}
}
const env={DB:new DB(),APP_ENV:'development',ASSETS:{fetch:()=>new Response('app')}},sessions={};
async function call(path,method='GET',data,session,key){const headers={};if(data!==undefined)headers['Content-Type']='application/json';if(session){headers.Cookie=session.cookie;headers['X-CSRF-Token']=session.csrf;}if(key)headers['Idempotency-Key']=key;const r=await worker.fetch(new Request('https://terminal.test/api/'+path,{method,headers,body:data===undefined?undefined:JSON.stringify(data)}),env);let dataOut;const raw=await r.text();try{dataOut=JSON.parse(raw);}catch{dataOut=raw;}return{status:r.status,data:dataOut,headers:r.headers};}
const fresh=()=>crypto.randomUUID();
function ok(r){assert.equal(r.status,200,JSON.stringify(r.data));return r.data;}
async function checkin(session,plate=fresh()){return ok(await call('parking/checkin','POST',{shift_id:session.shift.id,identifier_type:'Plate',identifier:plate,vehicle_type:'Car',base_fee:'20.00',checked_in_at:'2000-01-01 00:00:00',interval_fee:'0.00'},session,fresh())).stay;}
async function quote(session,id){return ok(await call('parking/'+id,'GET',undefined,session)).stay;}
async function checkout(session,stay,extra={},key=fresh()){return call('parking/checkout','POST',{stay_id:stay.id,shift_id:session.shift.id,payment:'50.00',lost_ticket:false,quote_fingerprint:stay.quote_fingerprint,...extra},session,key);}
before(async()=>{
 const hash=await passwordHash('Testing!23456789');
 for(const [id,name,module]of[[1,'admin',null],[2,'a','Parking A'],[3,'b','Parking B'],[4,'a2','Parking A']]){
  sql.prepare('INSERT INTO users(id,fullname,username,password,role,assigned_module,must_change_password) VALUES(?,?,?,?,?,?,0)').run(id,name,name,hash,id===1?'Admin':'Staff',module);
  const r=ok(await call('login','POST',{username:name,password:'Testing!23456789'}));const result=await call('login','POST',{username:name,password:'Testing!23456789'});sessions[name]={cookie:result.headers.get('Set-Cookie').split(';')[0],csrf:result.data.csrf,id};
 }
 sql.exec("INSERT INTO parking_areas(id,code,name,default_fee)VALUES(1,'A','Parking A',2000),(2,'B','Parking B',2000)");
 for(const name of['a','b','a2'])sessions[name].shift=ok(await call('shift','POST',{},sessions[name])).shift;
});
test('Exact three-hour boundaries, midnight and full-day fees',()=>{
 const stay={id:1,status:'Parked',checked_in_at:'2026-12-08 23:00:00',base_fee:2000,interval_seconds:10800,interval_fee:500};
 for(const [at,extra]of[['2026-12-08 23:00:00',0],['2026-12-09 01:59:59',0],['2026-12-09 02:00:00',500],['2026-12-09 04:59:59',500],['2026-12-09 05:00:00',1000],['2026-12-09 08:00:00',1500],['2026-12-09 23:00:00',4000]]){const q=parkingQuote(stay,at);assert.equal(q.surcharge,extra);assert.equal(q.total,2000+extra);}
});
test('Check-in snapshots server entry time and fee, duplicate plates and area isolation',async()=>{
 const a=sessions.a,b=sessions.b,stay=await checkin(a,'AB-C 123');
 assert.ok(stay.checked_in_at.startsWith(now().slice(0,10)));assert.equal(stay.interval_fee,500);assert.equal(stay.total,2000);
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM parking_collections').get().n,0);
 assert.equal((await call('parking/'+stay.id,'GET',undefined,b)).status,404);
 const dup=await call('parking/checkin','POST',{shift_id:b.shift.id,identifier_type:'Plate',identifier:'abc123',vehicle_type:'Car',base_fee:'20.00'},b,fresh());assert.equal(dup.status,409);
 const list=ok(await call('parking?q=ABC123&area_id=2','GET',undefined,a));assert.equal(list.count,1);assert.equal(list.records[0].area_id,1);assert.equal('checkin_request_key'in list.records[0],false);
 const denied=await call('parking/checkin','POST',{shift_id:a.shift.id,identifier_type:'Plate',identifier:'ADMIN-1',vehicle_type:'Car',base_fee:'20.00'},sessions.admin,fresh());assert.equal(denied.status,403);
});
test('Admin correction audit, stale quote, lost-ticket checkout and immutable paid amounts',async()=>{
 const a=sessions.a,admin=sessions.admin,stay=await checkin(a,'LOST-001'),original=stay.checked_in_at;
 const newTime=new Date(Date.now()+28800000-10805000).toISOString().slice(0,19).replace('T',' ');
 const body={stay_id:stay.id,original_entry:original,checked_in_at:newTime,reason:'Original log confirms earlier arrival'};
 assert.equal((await call('parking/correct','POST',body,a)).status,403);
 assert.equal((await call('parking/correct','POST',{...body,reason:''},admin)).status,400);
 assert.equal((await call('parking/correct','POST',{...body,checked_in_at:'2099-01-01 00:00:00'},admin)).status,400);
 ok(await call('parking/correct','POST',body,admin));
 const stale=await checkout(a,stay);assert.equal(stale.status,409);assert.equal(stale.data.code,'quote_changed');assert.equal(stale.data.stay.total,2500);
 let current=await quote(a,stay.id);assert.equal((await checkout(a,current,{payment:'24.99'})).status,400);
 const key=fresh(),paid=ok(await checkout(a,current,{lost_ticket:true},key));assert.equal(paid.stay.total,2500);assert.equal(paid.stay.change_amount,2500);assert.equal(paid.stay.lost_ticket,1);
 assert.equal(ok(await checkout(a,current,{lost_ticket:true},key)).duplicate,true);assert.equal((await checkout(a,current,{payment:'60.00',lost_ticket:true},key)).status,409);
 assert.equal((await call('parking/correct','POST',{...body,original_entry:newTime},admin)).status,409);
 const history=ok(await call('parking/'+stay.id+'/history','GET',undefined,admin)).history;assert.equal(history.length,3);assert.ok(history.some(x=>JSON.parse(x.details).reason===body.reason));
 assert.equal((await call('parking/'+stay.id+'/history','GET',undefined,a)).status,403);
 const ledger=sql.prepare('SELECT * FROM parking_collections WHERE id=?').get(paid.stay.collection_id);assert.equal(ledger.total,2500);assert.equal(ledger.quantity,1);
 assert.equal(parkingQuote(paid.stay,'2099-01-01 00:00:00').total,2500);
 ok(await call('parking/checkin','POST',{shift_id:sessions.b.shift.id,identifier_type:'Plate',identifier:'LOST001',vehicle_type:'Car',base_fee:'20.00'},sessions.b,fresh()));
});
test('Two cashiers, same-key replay and shift handover produce exactly one payment per vehicle',async()=>{
 const a=sessions.a,a2=sessions.a2;
 const stay=await checkin(a,'RACE-001'),count=sql.prepare('SELECT COUNT(*) n FROM parking_collections').get().n;
 const r=await Promise.all([checkout(a,stay),checkout(a2,stay)]);assert.deepEqual(r.map(x=>x.status).sort(),[200,409]);assert.equal(sql.prepare('SELECT COUNT(*) n FROM parking_collections').get().n,count+1);
 const same=await checkin(a,'SAME-001'),key=fresh(),replay=await Promise.all([checkout(a,same,{},key),checkout(a,same,{},key)]);assert.deepEqual(replay.map(x=>x.status),[200,200]);assert.equal(replay[0].data.stay.collection_id,replay[1].data.stay.collection_id);
 const hand=await checkin(a,'HAND-001');ok(await call('shift/end','POST',{shift_id:a.shift.id},a));
 assert.equal((await checkout(a,hand)).status,409);
 assert.equal(ok(await call('parking?q=HAND001','GET',undefined,a2)).records[0].id,hand.id);
 const paid=ok(await checkout(a2,await quote(a2,hand.id)));assert.equal(paid.stay.entry_staff_id,a.id);assert.equal(paid.stay.checkout_staff_id,a2.id);assert.equal(paid.stay.checkout_shift_id,a2.shift.id);
 assert.equal((await call('records/parking','POST',{shift_id:a2.shift.id},a2,fresh())).status,400);
});
test('Six independent logos, separate reset, public branding and invalid uploads',async()=>{
 const admin=sessions.admin,slots=['login_header_logo','login_footer_logo','credit_zppsu_logo','credit_cics_logo','sidebar_logo','report_logo'],png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS3cAAAAASUVORK5CYII=';
 let before=ok(await call('branding')).logos;
 for(const slot of slots){
  ok(await call('logo','POST',{slot,operation:'upload',mime:'image/png',data:png},admin));
  const after=ok(await call('branding')).logos;assert.notEqual(after[slot],before[slot]);for(const other of slots.filter(x=>x!==slot))assert.equal(after[other],before[other]);
  const file=await worker.fetch(new Request('https://terminal.test'+after[slot]),env);assert.equal(file.status,200);assert.equal((await file.arrayBuffer()).byteLength,68);before=after;
 }
 assert.equal((await call('logo','POST',{slot:'credit_cics_logo',operation:'upload',mime:'image/png',data:btoa('<svg>not a png</svg>')},admin)).status,400);
 assert.equal((await call('logo','POST',{slot:'not_a_slot',operation:'reset'},admin)).status,400);
 assert.equal((await call('logo','POST',{slot:'report_logo',operation:'reset'},sessions.b)).status,403);
 assert.deepEqual(ok(await call('branding')).logos,before);
 ok(await call('logo','POST',{slot:'credit_cics_logo',operation:'reset'},admin));const reset=ok(await call('branding')).logos;assert.equal(reset.credit_cics_logo,'/assets/credit-cics.png');for(const other of slots.filter(x=>x!=='credit_cics_logo'))assert.equal(reset[other],before[other]);
 const big=new Uint8Array(1000000);big.set(Uint8Array.from(atob(png),x=>x.charCodeAt(0)));let base64='';for(let at=0;at<big.length;at+=8192)base64+=String.fromCharCode(...big.slice(at,at+8192));
 ok(await call('logo','POST',{slot:'credit_cics_logo',operation:'upload',mime:'image/png',data:btoa(base64)},admin));const file=await worker.fetch(new Request('https://terminal.test/api/branding/logo?slot=credit_cics_logo'),env);assert.equal((await file.arrayBuffer()).byteLength,1000000);
});


