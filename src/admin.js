import{stmt,one,rows,run,fail,now,today,text,integer,cents,date,admin,auditStmt,putSettings,MODULES}from'./db.js';
import{passwordHash,random}from'./auth.js';
import{specs,recordFilter}from'./operations.js';
export const resources={
 staff:{table:'users',fields:['fullname','username','assigned_module','status']},
 markets:{table:'market_projects',fields:['market_code','name','location','description','status']},
 areas:{table:'parking_areas',fields:['code','name','location','default_fee','status']},
 stalls:{table:'night_market_stalls',fields:['market_id','stall_number','registered_owner','category','amount_due','status']},
 rates:{table:'parking_rates',fields:['area_id','vehicle_type','fee']},
 fees:{table:'passenger_fees',fields:['passenger_type','fee']},
 announcements:{table:'announcements',fields:['title','message','status']}
};
export async function catalog(env,user){
 const db=env.DB;
 return{markets:await rows(db,'SELECT * FROM market_projects ORDER BY name'),areas:await rows(db,'SELECT * FROM parking_areas ORDER BY id'),fees:await rows(db,'SELECT * FROM passenger_fees ORDER BY id'),parking_rates:await rows(db,'SELECT * FROM parking_rates ORDER BY area_id,vehicle_type'),announcements:await rows(db,"SELECT id,title,message,created_at FROM announcements WHERE status='Active' ORDER BY id DESC LIMIT 10")};
}
export async function listResource(env,user,resource,url){
 admin(user);const def=resources[resource];if(!def)fail(404,'Unknown resource.');
 const page=integer(url.searchParams.get('page')||1,'page',1,1000000),args=[],where=[];
 if(resource==='staff')where.push("role='Staff'");
 for(const k of['market_id','area_id'])if(def.fields.includes(k)&&url.searchParams.get(k)){where.push(k+'=?');args.push(integer(url.searchParams.get(k),k));}
 const overviewWhere=where.length?' WHERE '+where.join(' AND '):'',overviewArgs=[...args];
 const overview=def.fields.includes('status')?await one(env.DB,"SELECT COUNT(*) total,COALESCE(SUM(status='Active'),0) active,COALESCE(SUM(status='Inactive'),0) inactive"+(resource==='staff'?",COUNT(DISTINCT assigned_module) modules,COALESCE(SUM(substr(created_at,1,10)=?),0) registered_today":"")+" FROM "+def.table+overviewWhere,resource==='staff'?[today(),...overviewArgs]:overviewArgs):null;
 if(def.fields.includes('status')&&url.searchParams.get('status')){const status=url.searchParams.get('status');if(!['Active','Inactive'].includes(status))fail(400,'Choose a valid status.');where.push('status=?');args.push(status);}
 if(resource==='staff'&&url.searchParams.get('assigned_module')){const module=url.searchParams.get('assigned_module');if(!MODULES.includes(module))fail(400,'Choose a valid module.');where.push('assigned_module=?');args.push(module);}
 const search=url.searchParams.get('search')||'';
 if(search){if(new TextEncoder().encode(search).length>40)fail(400,'Search is too long.');const cols=resource==='staff'?['fullname','username','staff_id']:resource==='stalls'?['stall_number','registered_owner','category']:resource==='fees'?['passenger_type']:resource==='rates'?['vehicle_type']:resource==='announcements'?['title','message']:resource==='markets'?['market_code','name','location']:['code','name','location'];where.push('('+cols.map(col=>col+' LIKE ?').join(' OR ')+')');args.push(...cols.map(()=>'%'+search+'%'));}
 const filter=where.length?' WHERE '+where.join(' AND '):'';
 const fields=resource==='staff'?'id,staff_id,fullname,username,role,assigned_module,status,created_at,must_change_password':'*';
 return{overview,records:await rows(env.DB,'SELECT '+fields+' FROM '+def.table+filter+' ORDER BY id DESC LIMIT 50 OFFSET ?',[...args,(page-1)*50]),count:(await one(env.DB,'SELECT COUNT(*) count FROM '+def.table+filter,args)).count,page,limit:50};
}
export async function saveResource(env,user,resource,id,b){
 admin(user);const def=resources[resource];if(!def)fail(404,'Unknown resource.');const existing=id?await one(env.DB,'SELECT * FROM '+def.table+' WHERE id=?',[id]):null;if(id&&!existing)fail(404,'Record not found.');
 const v={};
 if(resource==='staff'){
  if(existing?.role!=='Staff')if(id)fail(403,'Only staff accounts can be managed here.');
  v.fullname=text(b.fullname,'full name',100);v.username=text(b.username,'username',50).toLowerCase();
  if(!MODULES.includes(b.assigned_module))fail(400,'Choose a staff module.');v.assigned_module=b.assigned_module;
  if(existing&&existing.assigned_module!==v.assigned_module){
   const open=await one(env.DB,"SELECT id FROM shifts WHERE staff_id=? AND status='Open' UNION ALL SELECT id FROM bus_van_fee_shifts WHERE staff_id=? AND status='Open' LIMIT 1",[id,id]);if(open)fail(409,'End this staff member’s active shift before changing assignment.');
  }
 }else if(resource==='markets'){
  v.market_code=text(b.market_code,'market code',30);v.name=text(b.name,'market name',100);v.location=text(b.location||'','location',200,false);v.description=text(b.description||'','description',2000,false);
 }else if(resource==='areas'){
  v.code=text(b.code,'area code',30);v.name=text(b.name,'area name',100);v.location=text(b.location||'','location',200,false);v.default_fee=cents(b.default_fee,'default fee');
 }else if(resource==='stalls'){
  v.market_id=integer(b.market_id,'market');const m=await one(env.DB,"SELECT id FROM market_projects WHERE id=? AND status='Active'",[v.market_id]);if(!m)fail(400,'Choose an active market.');
  v.stall_number=text(b.stall_number,'stall number',20);v.registered_owner=text(b.registered_owner,'registered owner',150);v.category=text(b.category||'','category',50,false);v.amount_due=cents(b.amount_due,'rental amount',true);
 }else if(resource==='rates'){
  v.area_id=integer(b.area_id,'parking area');if(!await one(env.DB,'SELECT id FROM parking_areas WHERE id=?',[v.area_id]))fail(400,'Choose a parking area.');
  v.vehicle_type=text(b.vehicle_type,'vehicle type',50);v.fee=cents(b.fee,'fee');
 }else if(resource==='fees'){
  v.passenger_type=text(b.passenger_type,'passenger category',50);v.fee=cents(b.fee,'fee');
 }else if(resource==='announcements'){v.title=text(b.title,'title',255);v.message=text(b.message,'message',10000);}
 if(def.fields.includes('status')){if(!['Active','Inactive'].includes(b.status))fail(400,'Choose Active or Inactive.');v.status=b.status;}
 let temporaryPassword;
 if(resource==='staff'&&(!id||b.password)){
  temporaryPassword=b.password||('Cloud!'+random(12));v.password=await passwordHash(temporaryPassword);v.must_change_password=1;if(existing)v.auth_version=(existing.auth_version||0)+1;
 }
 let command;
 if(id){command=stmt(env.DB,'UPDATE '+def.table+' SET '+Object.keys(v).map(k=>k+'=?').join(',')+' WHERE id=?',[...Object.values(v),id]);}
 else{
  if(resource==='staff'){v.role='Staff';v.staff_id='STF-'+random(4);v.created_at=now();}
  if(resource==='announcements')v.created_by=user.id;
  if(['markets','areas','stalls','announcements'].includes(resource))v.created_at=now();
  command=stmt(env.DB,'INSERT INTO '+def.table+'('+Object.keys(v).join(',')+') VALUES('+Object.keys(v).map(()=>'?').join(',')+')',Object.values(v));
 }
 try{const result=await env.DB.batch([command,auditStmt(env.DB,user,(id?'Updated ':'Created ')+resource,id?'Record '+id:'New record')]);return{id:id||result[0].meta.last_row_id,temporary_password:temporaryPassword};}catch(e){if(/UNIQUE/i.test(e.message))fail(409,'This username, code, name, or stall number is already registered.');throw e;}
}
export async function deleteResource(env,user,resource,id){
 admin(user);const def=resources[resource];if(!def)fail(404,'Unknown resource.');const record=await one(env.DB,'SELECT * FROM '+def.table+' WHERE id=?',[id]);if(!record)fail(404,'Record not found.');
 const checks=[];
 if(resource==='staff'){
  if(record.role!=='Staff')fail(403,'Admin accounts cannot be deleted here.');
  for(const table of['shifts','bus_van_fee_shifts',...Object.values(specs).map(s=>s.table)])checks.push(one(env.DB,'SELECT id FROM '+table+' WHERE staff_id=? LIMIT 1',[id]));
 }else if(resource==='markets'){checks.push(one(env.DB,'SELECT id FROM night_market_stalls WHERE market_id=? LIMIT 1',[id]),one(env.DB,'SELECT id FROM night_market_payments WHERE market_id=? LIMIT 1',[id]));}
 else if(resource==='areas'){if([1,2].includes(id))fail(409,'Parking A and B must remain available for assigned staff. Set the area inactive instead.');checks.push(one(env.DB,'SELECT id FROM parking_collections WHERE area_id=? LIMIT 1',[id]),one(env.DB,'SELECT id FROM parking_rates WHERE area_id=? LIMIT 1',[id]));}
 else if(resource==='stalls')checks.push(one(env.DB,'SELECT id FROM night_market_payments WHERE stall_id=? LIMIT 1',[id]));
 else if(resource==='fees')checks.push(one(env.DB,'SELECT id FROM passenger_collections WHERE passenger_type=? LIMIT 1',[record.passenger_type]));
 if((await Promise.all(checks)).some(Boolean))fail(409,'This record has history. Set it inactive instead of deleting it.');
 await env.DB.batch([stmt(env.DB,'DELETE FROM '+def.table+' WHERE id=?',[id]),auditStmt(env.DB,user,'Deleted '+resource,'Record '+id)]);return{ok:true};
}
export async function dashboard(env,user,url){
 admin(user);const day=date(url.searchParams.get('date')||undefined),db=env.DB,summary={};
 const queries=Object.entries(specs).map(([k,s])=>stmt(db,'SELECT COUNT(*) count,'+(s.amount?'COALESCE(SUM('+s.amount+'),0) total':'COALESCE(SUM(passenger_count),0) passengers')+(k==='terminal'?',COALESCE(SUM(quantity),0) passengers':'')+' FROM '+s.table+" WHERE substr("+s.date+",1,10)=? AND COALESCE(admin_cleared,0)=0 AND voided_at IS NULL"+(k==='market'?" AND payment_status='Paid'":''),[day]));
 const results=await db.batch(queries);Object.keys(specs).forEach((k,i)=>summary[k]=results[i].results[0]);
 summary.staff=(await one(db,"SELECT COUNT(*) count FROM users WHERE role='Staff' AND status='Active'")).count;
 const recent=await rows(db,"SELECT 'Terminal Fee Collection' module,passenger_type detail,total amount,date_created record_date FROM passenger_collections WHERE substr(date_created,1,10)=? AND admin_cleared=0 AND voided_at IS NULL UNION ALL SELECT 'Parking',plate_number,total,date_created FROM parking_collections WHERE substr(date_created,1,10)=? AND admin_cleared=0 AND voided_at IS NULL UNION ALL SELECT 'Bus & Van Fee',vehicle_type,fee,date_created FROM bus_van_fee_collections WHERE substr(date_created,1,10)=? AND admin_cleared=0 AND voided_at IS NULL UNION ALL SELECT 'Market Collection',official_receipt,amount_paid,date_paid FROM night_market_payments WHERE rental_date=? AND payment_status='Paid' AND admin_cleared=0 AND voided_at IS NULL ORDER BY record_date DESC LIMIT 8",[day,day,day,day]);
 const hourly=await rows(db,"SELECT substr(date_created,12,2) hour,SUM(total) amount FROM passenger_collections WHERE substr(date_created,1,10)=? AND admin_cleared=0 AND voided_at IS NULL GROUP BY hour UNION ALL SELECT substr(date_created,12,2),SUM(total) FROM parking_collections WHERE substr(date_created,1,10)=? AND admin_cleared=0 AND voided_at IS NULL GROUP BY substr(date_created,12,2) UNION ALL SELECT substr(date_created,12,2),SUM(fee) FROM bus_van_fee_collections WHERE substr(date_created,1,10)=? AND admin_cleared=0 AND voided_at IS NULL GROUP BY substr(date_created,12,2) UNION ALL SELECT substr(date_paid,12,2),SUM(amount_paid) FROM night_market_payments WHERE rental_date=? AND payment_status='Paid' AND admin_cleared=0 AND voided_at IS NULL GROUP BY substr(date_paid,12,2)",[day,day,day,day]);
 return{date:day,summary,recent,hourly};
}
export async function reports(env,user,url){
 admin(user);const day=date(url.searchParams.get('date')||undefined),summary={};
 for(const[k,s]of Object.entries(specs)){
  const parts=['substr('+s.date+',1,10)=?','voided_at IS NULL'],args=[day];
  if(k==='market'&&url.searchParams.get('market_id')){parts.push('market_id=?');args.push(integer(url.searchParams.get('market_id'),'market'));}
  if(k==='parking'&&url.searchParams.get('area_id')){parts.push('area_id=?');args.push(integer(url.searchParams.get('area_id'),'area'));}
  summary[k]=await one(env.DB,'SELECT COUNT(*) count,'+(s.amount?'COALESCE(SUM('+ (k==='market'?"CASE WHEN payment_status='Paid' THEN amount_paid ELSE 0 END":s.amount)+'),0) total':'COALESCE(SUM(passenger_count),0) passengers')+' FROM '+s.table+' WHERE '+parts.join(' AND '),args);
 }
 return{date:day,summary,includes_archived:true};
}
export async function saveSettings(env,ctx,b){
 admin(ctx.user);const section=b.section;
 if(section==='notifications')return putSettings(env.DB,ctx.user,{notify_staff_login:b.notify_staff_login?'1':'0',notify_staff_shift_end:b.notify_staff_shift_end?'1':'0'},'Notification preferences updated');
 if(section==='appearance'){if(!['glass','original'].includes(b.admin_appearance))fail(400,'Choose a valid design.');return putSettings(env.DB,ctx.user,{admin_appearance:b.admin_appearance},'Admin appearance updated');}
 if(section==='security'){if(![15,30,60,120].includes(Number(b.session_timeout)))fail(400,'Choose a valid timeout.');return putSettings(env.DB,ctx.user,{session_timeout:String(b.session_timeout)},'Security settings updated');}
 if(section==='terminal'){
  const name=text(b.terminal_name,'terminal name',100),address=text(b.terminal_address||'','address',255,false),contact=text(b.terminal_contact||'','contact',80,false),email=text(b.terminal_email||'','email',150,false);
  if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))fail(400,'Enter a valid email address.');
  return putSettings(env.DB,ctx.user,{terminal_name:name,terminal_address:address,terminal_contact:contact,terminal_email:email},'Terminal information updated');
 }
 if(section==='profile'){
  const name=text(b.fullname,'full name',100),username=text(b.username,'username',50).toLowerCase();
  try{await env.DB.batch([stmt(env.DB,'UPDATE users SET fullname=?,username=? WHERE id=?',[name,username,ctx.user.id]),auditStmt(env.DB,ctx.user,'Profile updated','Administrator profile')]);}catch(e){if(/UNIQUE/i.test(e.message))fail(409,'Username already used.');throw e;}
  return;
 }
 fail(400,'Unknown settings section.');
}
export async function uploadLogo(env,user,b){
 admin(user);if(!['image/png','image/jpeg','image/webp'].includes(b.mime)||typeof b.data!=='string'||b.data.length>700000)fail(400,'Choose a PNG, JPG or WebP image under 512 KB.');
 let bytes;try{bytes=Uint8Array.from(atob(b.data),c=>c.charCodeAt(0));}catch{fail(400,'Invalid image.');}
 if(bytes.length>524288||bytes.length<12)fail(400,'Choose an image under 512 KB.');
 const valid=b.mime==='image/png'&&bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71||b.mime==='image/jpeg'&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255||b.mime==='image/webp'&&String.fromCharCode(...bytes.slice(0,4))==='RIFF'&&String.fromCharCode(...bytes.slice(8,12))==='WEBP';
 if(!valid)fail(400,'The image content does not match its type.');
 const commands=[stmt(env.DB,"DELETE FROM file_chunks WHERE file_id='terminal-logo'"),stmt(env.DB,"INSERT INTO files(id,mime,size,created_at) VALUES('terminal-logo',?,?,?) ON CONFLICT(id) DO UPDATE SET mime=excluded.mime,size=excluded.size,created_at=excluded.created_at",[b.mime,bytes.length,now()])];
 for(let i=0;i<bytes.length;i+=16000)commands.push(stmt(env.DB,'INSERT INTO file_chunks(file_id,part,data) VALUES(?,?,?)',['terminal-logo',i/16000,bytes.slice(i,i+16000).buffer]));
 commands.push(stmt(env.DB,"INSERT INTO system_settings(setting_key,setting_value,updated_at) VALUES('terminal_logo','/api/branding/logo',?) ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_at=excluded.updated_at",[now()]),auditStmt(env.DB,user,'Logo updated','Terminal logo uploaded'));
 await env.DB.batch(commands);return{ok:true};
}
export async function logo(env){
 const file=await one(env.DB,"SELECT * FROM files WHERE id='terminal-logo'");if(!file)return new Response(null,{status:404});
 const chunks=await rows(env.DB,"SELECT data FROM file_chunks WHERE file_id='terminal-logo' ORDER BY part");const bytes=new Uint8Array(file.size);let at=0;
 for(const c of chunks){const part=new Uint8Array(c.data);bytes.set(part,at);at+=part.length;}
 return new Response(bytes,{headers:{'Content-Type':file.mime,'Cache-Control':'private, max-age=60','X-Content-Type-Options':'nosniff'}});
}
