
import{test,before}from'node:test';
import assert from'node:assert/strict';
import{DatabaseSync}from'node:sqlite';
import{readFileSync}from'node:fs';
import worker from'../src/worker.js';
import{passwordHash}from'../src/auth.js';
import{today,now}from'../src/db.js';
const sql=new DatabaseSync(':memory:');
sql.exec(readFileSync(new URL('../migrations/0001_initial.sql',import.meta.url),'utf8'));
sql.exec(readFileSync(new URL('../migrations/0002_lookup_indexes.sql',import.meta.url),'utf8'));
sql.exec(readFileSync(new URL('../migrations/0003_parking_stays.sql',import.meta.url),'utf8'));
class DB{
 prepare(query){let args=[];const execute=()=>{try{const p=sql.prepare(query);const results=p.all(...args.map(a=>a instanceof ArrayBuffer?new Uint8Array(a):a));return{results,success:true,meta:{changes:Number(sql.prepare('SELECT changes() n').get().n),last_row_id:Number(sql.prepare('SELECT last_insert_rowid() n').get().n)}};}catch(e){throw new Error(e.message+' [SQL: '+query+']');}};
 return{bind(...a){args=a;return this;},async first(){return execute().results[0]||null;},async all(){return execute();},async run(){return execute();},_execute:execute};}
 async batch(statements){sql.exec('BEGIN');try{const r=statements.map(s=>s._execute());sql.exec('COMMIT');return r;}catch(e){sql.exec('ROLLBACK');throw e;}}
}
const env={DB:new DB(),APP_ENV:'development',ASSETS:{fetch:()=>new Response('app')}};
const password='Testing!23456789';
const users={};
async function call(path,method='GET',data,session,extra={}){
 const headers={...extra};if(data!==undefined)headers['Content-Type']='application/json';if(session){headers.Cookie=session.cookie;headers['X-CSRF-Token']=session.csrf;}
 const result=await worker.fetch(new Request('https://terminal.test/api/'+path,{method,headers,body:data===undefined?undefined:JSON.stringify(data)}),env);
 const raw=await result.text();let json;try{json=JSON.parse(raw);}catch{json=raw;}return{status:result.status,data:json,headers:result.headers};
}
async function sign(username){const r=await call('login','POST',{username,password});assert.equal(r.status,200,JSON.stringify(r.data));return{cookie:r.headers.get('Set-Cookie').split(';')[0],csrf:r.data.csrf,user:r.data.user};}
before(async()=>{
 const hash=await passwordHash(password);
 const modules=['Admin','Parking A','Parking B','Passenger Fee','Night Market','Bus Monitoring','Bus & Van Fee'];
 for(let i=0;i<modules.length;i++){const m=modules[i];sql.prepare("INSERT INTO users(id,fullname,username,password,role,assigned_module,must_change_password) VALUES(?,?,?,?,?,?,0)").run(i+1,m,'test'+i,hash,i===0?'Admin':'Staff',i===0?null:m);}
 sql.exec("INSERT INTO market_projects(id,market_code,name) VALUES(1,'MKT-1','Main Market');INSERT INTO parking_areas(id,code,name,default_fee) VALUES(1,'A','Parking A',2000),(2,'B','Parking B',2000);INSERT INTO passenger_fees(passenger_type,fee) VALUES('Regular',1500);INSERT INTO night_market_stalls(id,market_id,stall_number,registered_owner,amount_due) VALUES(1,1,'001','Renter One',5000);");
 for(let i=0;i<modules.length;i++)users[modules[i]]=await sign('test'+i);
});
test('Authentication, permissions, CSRF and temporary password gate',async()=>{
 assert.equal((await call('dashboard')).status,401);
 assert.equal((await call('dashboard','GET',undefined,users['Parking A'])).status,403);
 assert.equal((await call('settings','POST',{section:'appearance',admin_appearance:'glass'},{...users.Admin,csrf:'bad'})).status,403);
 const created=await call('manage/staff','POST',{fullname:'Temporary Staff',username:'temporary',assigned_module:'Parking A',status:'Active'},users.Admin);assert.equal(created.status,200,JSON.stringify(created.data));
 const first=await call('login','POST',{username:'temporary',password:created.data.temporary_password});assert.equal(first.status,200);const session={cookie:first.headers.get('Set-Cookie').split(';')[0],csrf:first.data.csrf};
 assert.equal((await call('shift','POST',{},session)).status,200);
 assert.equal((await call('password','POST',{current_password:created.data.temporary_password,new_password:password,confirm_password:password},session)).status,403);
 assert.equal((await call('shift','POST',{},session)).status,200);
 assert.equal((await call('login','POST',{username:'test0',password:'wrong'})).status,401);
});
test('Every staff module can collect, with server money and payment checks',async()=>{
 for(const [module,kind,data]of[
 ['Parking A','parking',{vehicle_type:'Motorcycle',plate_number:'AAA-123',fee:'20.00',quantity:2,payment:'50.00'}],
 ['Parking B','parking',{vehicle_type:'Car',plate_number:'BBB-123',fee:'30.00',quantity:1,payment:'30.00'}],
 ['Passenger Fee','terminal',{passenger_type:'Regular',quantity:3,tickets_returned:1,payment:'50.00'}],
 ['Bus & Van Fee','busvan',{vehicle_type:'Bus',vehicle_number:'10',plate_number:'BUS-123',fee:'100.00',payment:'100.00'}],
 ['Bus Monitoring','monitoring',{bus_number:'1',plate_number:'MON-123',route:'City route',passenger_count:20}]]){
  const session=users[module],a=await call('shift','POST',{},session);assert.equal(a.status,200,JSON.stringify(a.data));
  session.shift=a.data.shift;
  const payload={...data,shift_id:a.data.shift.id},key=crypto.randomUUID(),extra={'Idempotency-Key':key};
  let saved,dup;
  if(kind==='parking'){
   const entry=await call('parking/checkin','POST',{shift_id:session.shift.id,identifier_type:'Plate',identifier:data.plate_number,vehicle_type:data.vehicle_type,base_fee:(Number(data.fee)*data.quantity).toFixed(2)},session,{'Idempotency-Key':crypto.randomUUID()});
   assert.equal(entry.status,200,JSON.stringify(entry.data));
   const checkout={shift_id:session.shift.id,stay_id:entry.data.stay.id,quote_fingerprint:entry.data.stay.quote_fingerprint,payment:data.payment,lost_ticket:false};
   const first=await call('parking/checkout','POST',checkout,session,extra),second=await call('parking/checkout','POST',checkout,session,extra);
   assert.equal(first.status,200,JSON.stringify(first.data));assert.equal(second.status,200,JSON.stringify(second.data));
   saved={status:first.status,data:{record:sql.prepare('SELECT * FROM parking_collections WHERE id=?').get(first.data.stay.collection_id)}};dup={status:second.status,data:{duplicate:second.data.duplicate,record:saved.data.record}};
   assert.equal((await call('parking/checkout','POST',{...checkout,payment:'0.00'},session,extra)).status,409);
  }else{saved=await call('records/'+kind,'POST',payload,session,extra);dup=await call('records/'+kind,'POST',payload,session,extra);}
assert.equal(saved.status,200,module+': '+JSON.stringify(saved.data));
  assert.equal(dup.status,200);assert.equal(dup.data.duplicate,true);assert.equal(dup.data.record.id,saved.data.record.id);
  if(kind!=='parking')assert.equal((await call('records/'+kind,'POST',{...payload,payment:'0.00',passenger_count:21},session,extra)).status,409);
  assert.equal((await call('records/'+kind,'GET',undefined,session)).data.records.length,1);
  if(kind==='parking')assert.equal(saved.data.record.area_id,module==='Parking A'?1:2);
  if(kind==='terminal'){assert.equal(saved.data.record.total,4500);assert.equal(saved.data.record.ticket_start,'000001');assert.equal(saved.data.record.ticket_end,'000003');assert.equal(saved.data.record.change_amount,500);}
 }
 assert.equal((await call('records/terminal','GET',undefined,users['Parking A'])).status,403);
 const underpaid=await call('records/parking','POST',{shift_id:users['Parking A'].shift.id,vehicle_type:'Car',fee:'20.00',quantity:1,payment:'1.00'},users['Parking A'],{'Idempotency-Key':crypto.randomUUID()});assert.equal(underpaid.status,400);
});
test('Market invoices, repeat generation and stale payments',async()=>{
 const s=users['Night Market'];const generated=await call('invoices','POST',{market_id:1},s);assert.equal(generated.status,200,JSON.stringify(generated.data));s.shift=generated.data.shift;
 await call('invoices','POST',{market_id:1},s);
 let list=await call('records/market','GET',undefined,s);assert.equal(list.data.count,1);
 const payload={shift_id:s.shift.id,payment_id:list.data.records[0].id,official_receipt:'OR-001',amount_paid:'50.00'};
 const saved=await call('records/market','POST',payload,s,{'Idempotency-Key':crypto.randomUUID()});assert.equal(saved.status,200,JSON.stringify(saved.data));assert.equal(saved.data.record.amount_paid,5000);
 assert.equal((await call('records/market','POST',payload,s,{'Idempotency-Key':crypto.randomUUID()})).status,409);
});
test('Concurrent terminal submissions allocate distinct tickets and replay safely',async()=>{
 const s=users['Passenger Fee'];const results=await Promise.all(Array.from({length:12},(_,i)=>call('records/terminal','POST',{shift_id:s.shift.id,passenger_type:'Regular',quantity:1,tickets_returned:0,payment:'15.00'},s,{'Idempotency-Key':'concurrent-terminal-'+i})));
 for(const r of results)assert.equal(r.status,200,JSON.stringify(r.data));
 assert.equal(new Set(results.map(r=>r.data.record.ticket_start)).size,12);
 const payload={shift_id:s.shift.id,passenger_type:'Regular',quantity:1,tickets_returned:0,payment:'15.00'};
 const dup=await Promise.all([call('records/terminal','POST',payload,s,{'Idempotency-Key':'concurrent-identical-key'}),call('records/terminal','POST',payload,s,{'Idempotency-Key':'concurrent-identical-key'})]);
 assert.equal(dup[0].data.record.id,dup[1].data.record.id);
});
test('Dashboard, reports, admin CRUD, invalid dates, escaping and integer cents',async()=>{
 const a=users.Admin;
 for(const path of['dashboard','reports','manage/staff','manage/markets','manage/areas','manage/stalls','manage/fees','manage/rates','manage/announcements','settings','catalog','activity','backup','backup/users']){
  const r=await call(path,'GET',undefined,a);assert.equal(r.status,200,path+JSON.stringify(r.data));
 }
 const dash=(await call('dashboard','GET',undefined,a)).data;assert.equal(dash.summary.parking.total,7000);assert.equal(dash.summary.market.total,5000);assert.equal(dash.summary.monitoring.passengers,20);
 for(const d of['2026-13-01','bad','2026-02-31'])assert.equal((await call('reports?date='+d,'GET',undefined,a)).status,400,d);
 assert.equal((await call('manage/markets','POST',{market_code:'MKT-1',name:'Duplicate',status:'Active'},a)).status,409);
 const market=await call('manage/markets','POST',{market_code:'MKT-2',name:'Other Market',location:'New location',description:'<script>x</script>',status:'Active'},a);assert.equal(market.status,200);
 assert.equal((await call('manage/markets/'+market.data.id,'PUT',{market_code:'MKT-2',name:'Updated Market',status:'Inactive'},a)).status,200);
 assert.equal((await call('manage/markets/'+market.data.id,'DELETE',{},a)).status,200);
 assert.equal((await call('manage/stalls/1','DELETE',{},a)).status,409);
 const rate=await call('manage/rates','POST',{area_id:1,vehicle_type:'Car',fee:'20.35'},a);assert.equal(rate.status,200,JSON.stringify(rate.data));assert.equal(sql.prepare('SELECT fee FROM parking_rates WHERE id=?').get(rate.data.id).fee,2035);
});
test('Every module exposes saved dates and archived records including today',async()=>{
 for(const kind of ['parking','terminal','market','monitoring','busvan']){
  const folders=await call('archives/'+kind,'GET',undefined,users.Admin);assert.equal(folders.status,200);assert.ok(folders.data.records.length>0,kind);
  const date=folders.data.records[0].record_date;
  const records=await call('records/'+kind+'?date='+date+'&archived=1','GET',undefined,users.Admin);assert.equal(records.status,200);assert.equal(records.data.count,folders.data.records[0].count,kind);
 }
});
test('End shifts, reject late payments and notify admin once',async()=>{
 const s=users['Parking A'];let r=await call('shift/end','POST',{shift_id:s.shift.id},s);assert.equal(r.status,200,JSON.stringify(r.data));
 const shift=sql.prepare('SELECT * FROM shifts WHERE id=?').get(s.shift.id);assert.equal(shift.total_transactions,1);assert.equal(shift.total_collection,4000);assert.equal(shift.status,'Ended');
 assert.equal((await call('shift/end','POST',{shift_id:s.shift.id},s)).status,200);
 assert.equal(sql.prepare("SELECT COUNT(*) n FROM staff_login_notifications WHERE event_type='shift_end'").get().n,1);
 assert.equal((await call('parking/checkin','POST',{shift_id:s.shift.id,identifier_type:'Plate',identifier:'ENDED-001',vehicle_type:'Car',base_fee:'20.00'},s,{'Idempotency-Key':crypto.randomUUID()})).status,409);
 const a=users.Admin;const n=await call('notifications','GET',undefined,a);assert.ok(n.data.unread_count>0);
 const cleared=await call('notifications','POST',{action:'clear',through_id:n.data.latest_id},a);assert.equal(cleared.data.unread_count,0);assert.equal(cleared.data.notifications.length,0);
});
test('Archive preserves reports, void requires reason and preserves audit record',async()=>{
 const a=users.Admin;assert.equal((await call('archive/parking','POST',{date:today()},a)).status,200);
 assert.equal((await call('records/parking','GET',undefined,a)).data.count,0);
 assert.equal((await call('reports','GET',undefined,a)).data.summary.parking.total,7000);
 const id=sql.prepare('SELECT id FROM parking_collections ORDER BY id LIMIT 1').get().id;
 assert.equal((await call('records/parking/'+id+'/void','POST',{reason:''},a)).status,400);
 assert.equal((await call('records/parking/'+id+'/void','POST',{reason:'Duplicate manual receipt'},a)).status,200);
 assert.equal((await call('reports','GET',undefined,a)).data.summary.parking.total,3000);
 assert.equal((await call('records/parking?archived=1&voided=1','GET',undefined,a)).data.count,2);
});

test('Original overview cards, search filters and archive folder permissions',async()=>{
 const a=users.Admin;
 const markets=await call('manage/markets?search=MKT-1','GET',undefined,a);assert.equal(markets.status,200);assert.equal(markets.data.count,1);assert.ok(markets.data.overview.total>=1);
 const staff=await call('manage/staff?assigned_module=Parking%20A&status=Active','GET',undefined,a);assert.equal(staff.status,200);assert.ok(staff.data.records.every(r=>r.assigned_module==='Parking A'&&r.status==='Active'));assert.ok(staff.data.overview.total>=staff.data.count);
 const archives=await call('archives/parking','GET',undefined,a);assert.equal(archives.status,200,JSON.stringify(archives.data));assert.equal(archives.data.count,1);assert.equal(archives.data.records[0].total,3000);
 const area=await call('archives/parking?area_id=2','GET',undefined,a);assert.equal(area.data.records[0].count,1);
 assert.equal((await call('archives/parking','GET',undefined,users['Parking B'])).status,403);
 assert.equal((await call('archives/unknown','GET',undefined,a)).status,404);
 const paid=await call('records/market?payment_status=Paid','GET',undefined,a);assert.equal(paid.data.count,1);
});

test('Admin announcements reach every staff module; inactive posts stay hidden',async()=>{
 const post=await call('manage/announcements','POST',{title:'Staff notice <test>',message:'Please verify your shift.\nThank you.',status:'Active'},users.Admin);assert.equal(post.status,200);
 const hidden=await call('manage/announcements','POST',{title:'Unpublished notice',message:'Hidden',status:'Inactive'},users.Admin);assert.equal(hidden.status,200);
 assert.equal((await call('announcements')).status,401);
 for(const module of ['Parking A','Parking B','Passenger Fee','Night Market','Bus Monitoring','Bus & Van Fee']){
  const result=await call('announcements','GET',undefined,users[module]);assert.equal(result.status,200);assert.ok(result.data.announcements.some(a=>a.id===post.data.id));assert.ok(!result.data.announcements.some(a=>a.id===hidden.data.id));
 }
 await call('manage/announcements/'+post.data.id,'PUT',{title:'Staff notice <test>',message:'Updated notice',status:'Inactive'},users.Admin);
 assert.ok(!(await call('announcements','GET',undefined,users['Parking A'])).data.announcements.some(a=>a.id===post.data.id));
});
test('Settings, logo, logout and inactivity',async()=>{
 const a=users.Admin;
 for(const data of[{section:'appearance',admin_appearance:'glass'},{section:'security',session_timeout:15},{section:'notifications',notify_staff_login:true,notify_staff_shift_end:true},{section:'terminal',terminal_name:'Terminal Management',terminal_address:'City',terminal_email:'admin@example.test'}])assert.equal((await call('settings','POST',data,a)).status,200);
 const logo=await call('logo','POST',{slot:'sidebar_logo',operation:'upload',mime:'image/png',data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aS3cAAAAASUVORK5CYII='},a);assert.equal(logo.status,200,JSON.stringify(logo.data));
 const image=await worker.fetch(new Request('https://terminal.test/api/branding/logo?slot=sidebar_logo'),env);assert.equal(image.status,200);assert.equal((await image.arrayBuffer()).byteLength,68);
 const s=users['Parking B'];assert.equal((await call('logout','POST',{},s)).status,200);assert.equal((await call('me','GET',undefined,s)).status,401);
 const t=await sign('test2');sql.exec('UPDATE sessions SET last_activity=1');assert.equal((await call('me','GET',undefined,t)).status,401);
});

