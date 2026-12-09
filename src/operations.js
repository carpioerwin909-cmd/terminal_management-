import{stmt,one,rows,run,fail,now,today,text,integer,cents,date,admin,staff,auditStmt,MODULES}from'./db.js';
import{sha}from'./auth.js';
export const specs={
 terminal:{table:'passenger_collections',date:'date_created',amount:'total',module:'Passenger Fee'},
 parking:{table:'parking_collections',date:'date_created',amount:'total',module:null},
 busvan:{table:'bus_van_fee_collections',date:'date_created',amount:'fee',module:'Bus & Van Fee'},
 monitoring:{table:'bus_monitoring',date:'arrival_time',amount:null,module:'Bus Monitoring'},
 market:{table:'night_market_payments',date:'rental_date',amount:'amount_paid',module:'Night Market'}
};
export function spec(kind){const s=specs[kind];if(!s)fail(404,'Unknown record type.');return s;}
export function checkModule(user,kind){const s=spec(kind);if(kind==='parking'){staff(user);if(!['Parking A','Parking B'].includes(user.assigned_module))fail(403,'Parking is not assigned to your account.');}else staff(user,s.module);return s;}
export async function ensureShift(env,user){
 staff(user);const db=env.DB,module=user.assigned_module,at=now(),day=today();if(!MODULES.includes(module))fail(403,'No supported module assigned.');
 if(module==='Bus & Van Fee'){
  await run(db,"INSERT INTO bus_van_fee_shifts(staff_id,shift_no,shift_date,status,started_at) SELECT ?,((COALESCE((SELECT shift_no FROM bus_van_fee_shifts WHERE shift_date=? ORDER BY id DESC LIMIT 1),0)%4)+1),?,'Open',? WHERE NOT EXISTS(SELECT 1 FROM bus_van_fee_shifts WHERE staff_id=? AND status='Open')",[user.id,day,day,at,user.id]);
  return one(db,"SELECT * FROM bus_van_fee_shifts WHERE staff_id=? AND status='Open' ORDER BY id DESC LIMIT 1",[user.id]);
 }
 await run(db,"INSERT INTO shifts(staff_id,module,shift_date,start_time,status,created_at) SELECT ?,?,?,?,'Open',? WHERE NOT EXISTS(SELECT 1 FROM shifts WHERE staff_id=? AND module=? AND status='Open')",[user.id,module,day,at,at,user.id,module]);
 return one(db,"SELECT s.*,((SELECT COUNT(*)-1 FROM shifts x WHERE x.module=s.module AND x.shift_date=s.shift_date AND x.id<=s.id)%4)+1 AS shift_number FROM shifts s WHERE staff_id=? AND module=? AND status='Open' ORDER BY id DESC LIMIT 1",[user.id,module]);
}
export async function endShift(env,ctx,body){
 staff(ctx.user);const user=ctx.user,isBus=user.assigned_module==='Bus & Van Fee',table=isBus?'bus_van_fee_shifts':'shifts',id=integer(body.shift_id,'shift');
 const shift=await one(env.DB,'SELECT * FROM '+table+' WHERE id=? AND staff_id=?',[id,user.id]);if(!shift)fail(404,'Shift not found.');if(shift.status!=='Open')return{ok:true,already_ended:true};
 const at=now(),kind=Object.keys(specs).find(k=>specs[k].module===user.assigned_module)||'parking',s=spec(kind);
 const conditions="shift_id=? AND voided_at IS NULL"+(kind==='market'?" AND payment_status='Paid'":'');
 const update=isBus?stmt(env.DB,"UPDATE bus_van_fee_shifts SET status='Closed',ended_at=? WHERE id=? AND staff_id=? AND status='Open'",[at,id,user.id]):stmt(env.DB,"UPDATE shifts SET status='Ended',end_time=?,total_transactions=(SELECT COUNT(*) FROM "+s.table+" WHERE "+conditions+"),total_collection=(SELECT COALESCE(SUM("+(s.amount||'passenger_count')+"),0) FROM "+s.table+" WHERE "+conditions+") WHERE id=? AND staff_id=? AND status='Open'",[at,id,id,id,user.id]);
 const commands=[update,auditStmt(env.DB,user,'Staff shift ended',user.assigned_module+' shift '+id)];
 if(ctx.prefs.notify_staff_shift_end!=='0')commands.push(stmt(env.DB,"INSERT INTO staff_login_notifications(staff_id,staff_name,assigned_module,logged_in_at,event_type,shift_source,shift_id) VALUES(?,?,?,?,'shift_end',?,?) ON CONFLICT(shift_source,shift_id,event_type) DO NOTHING",[user.id,user.fullname,user.assigned_module,at,table,id]));
 await env.DB.batch(commands);return{ok:true};
}
function assertInsert(db,table,key){return stmt(db,'UPDATE request_keys SET actor_id=CASE WHEN EXISTS(SELECT 1 FROM '+table+' WHERE request_key=?) THEN actor_id ELSE 0 END WHERE key=?',[key,key]);}
export async function collect(request,env,ctx,kind,b){
 if(kind==='parking')fail(400,'Use vehicle check-in and checkout to record parking payments.');
 const s=checkModule(ctx.user,kind),user=ctx.user,key=request.headers.get('Idempotency-Key');if(!key||!/^[a-zA-Z0-9_-]{16,100}$/.test(key))fail(400,'A valid submission key is required.');
 const payloadHash=await sha(JSON.stringify(b));const existing=await one(env.DB,'SELECT * FROM request_keys WHERE key=?',[key]);
 const duplicate=async row=>{if(row.actor_id!==user.id||row.kind!==kind||row.payload_hash!==payloadHash)fail(409,'This submission key was used for different data.');return{record:await one(env.DB,'SELECT * FROM '+s.table+' WHERE request_key=?',[key]),duplicate:true};};
 if(existing)return duplicate(existing);
 const shiftId=integer(b.shift_id,'shift'),isBus=kind==='busvan',shiftTable=isBus?'bus_van_fee_shifts':'shifts';
 const shift=await one(env.DB,'SELECT * FROM '+shiftTable+" WHERE id=? AND staff_id=? AND status='Open'",[shiftId,user.id]);
 if(!shift||!isBus&&shift.module!==user.assigned_module)fail(409,'Your shift ended or changed. Refresh the page.');
 const at=now(),commands=[stmt(env.DB,'INSERT INTO request_keys(key,actor_id,kind,payload_hash,created_at) VALUES(?,?,?,?,?)',[key,user.id,kind,payloadHash,at])];
 if(kind==='terminal'){
  const category=text(b.passenger_type,'passenger type',50),rate=await one(env.DB,'SELECT * FROM passenger_fees WHERE passenger_type=?',[category]);if(!rate)fail(400,'Choose a valid passenger type.');
  const qty=integer(b.quantity,'quantity',1,100000),returned=integer(b.tickets_returned??0,'returned tickets',0,qty),total=rate.fee*qty,payment=cents(b.payment,'payment',true);
  if(total>100000000||payment<total)fail(400,'Payment must cover the amount due.');
  commands.push(stmt(env.DB,"INSERT INTO passenger_collections(staff_id,shift_id,collected_by,passenger_type,ticket_start,ticket_end,tickets_issued,tickets_returned,fee,quantity,total,payment,change_amount,date_created,request_key) SELECT ?,?,?,?,printf('%06d',next_value),printf('%06d',next_value+?-1),?,?,?,?,?,?,?,?,? FROM ticket_counters WHERE name='terminal' AND next_value+?-1<=999999999999999 AND EXISTS(SELECT 1 FROM shifts WHERE id=? AND staff_id=? AND status='Open')",[user.id,shiftId,user.id,category,qty,qty,returned,rate.fee,qty,total,payment,payment-total,at,key,qty,shiftId,user.id]));
  commands.push(stmt(env.DB,"UPDATE ticket_counters SET next_value=next_value+? WHERE name='terminal'",[qty]));
 }else if(kind==='parking'){
  const areaId=user.assigned_module==='Parking A'?1:2,area=await one(env.DB,"SELECT * FROM parking_areas WHERE id=? AND status='Active'",[areaId]);if(!area)fail(400,'Your parking area is inactive.');
  const fee=cents(b.fee,'fee'),qty=integer(b.quantity,'quantity',1,10000),payment=cents(b.payment,'payment',true),total=fee*qty;if(total>100000000||payment<total)fail(400,'Payment must cover the amount due.');
  const vehicle=text(b.vehicle_type,'vehicle type',50),plate=text(b.plate_number||'N/A','plate number',50);
  commands.push(stmt(env.DB,"INSERT INTO parking_collections(area_id,staff_id,shift_id,collected_by,vehicle_type,plate_number,ticket_start,ticket_end,tickets_issued,tickets_returned,fee,quantity,total,payment,change_amount,date_created,request_key) SELECT ?,?,?,?,?,?,'','',0,0,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM shifts WHERE id=? AND staff_id=? AND status='Open')",[areaId,user.id,shiftId,user.id,vehicle,plate,fee,qty,total,payment,payment-total,at,key,shiftId,user.id]));
 }else if(kind==='busvan'){
  if(!['Bus','Van'].includes(b.vehicle_type))fail(400,'Select Bus or Van.');
  const fee=cents(b.fee,'fee'),payment=cents(b.payment,'payment',true);if(payment<fee)fail(400,'Payment must cover the fee.');
  commands.push(stmt(env.DB,"INSERT INTO bus_van_fee_collections(shift_id,staff_id,collected_by,vehicle_type,vehicle_number,plate_number,fee,payment,change_amount,date_created,request_key) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM bus_van_fee_shifts WHERE id=? AND staff_id=? AND status='Open')",[shiftId,user.id,user.id,b.vehicle_type,text(b.vehicle_number,'vehicle number',100),text(b.plate_number,'plate number',100),fee,payment,payment-fee,at,key,shiftId,user.id]));
 }else if(kind==='monitoring'){
  commands.push(stmt(env.DB,"INSERT INTO bus_monitoring(shift_id,staff_id,bus_number,plate_number,route,passenger_count,arrival_time,created_at,request_key) SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM shifts WHERE id=? AND staff_id=? AND status='Open')",[shiftId,user.id,text(b.bus_number,'bus number',100),text(b.plate_number,'plate number',100),text(b.route,'route',150),integer(b.passenger_count,'passenger count',0,1000),at,at,key,shiftId,user.id]));
 }else{
  const invoiceId=integer(b.payment_id,'rental invoice'),invoice=await one(env.DB,"SELECT p.*,m.status market_status FROM night_market_payments p JOIN market_projects m ON m.id=p.market_id WHERE p.id=? AND p.rental_date=? AND p.voided_at IS NULL",[invoiceId,today()]);
  if(!invoice||invoice.market_status!=='Active'||invoice.payment_status!=='Unpaid')fail(409,'This invoice is already settled or unavailable. Reload the records.');
  if(b.status&&['Absent','Vacant'].includes(b.status)){
   commands.push(stmt(env.DB,"UPDATE night_market_payments SET shift_id=?,staff_id=?,payment_status=?,request_key=? WHERE id=? AND payment_status='Unpaid' AND rental_date=? AND EXISTS(SELECT 1 FROM shifts WHERE id=? AND staff_id=? AND status='Open')",[shiftId,user.id,b.status,key,invoiceId,today(),shiftId,user.id]));
  }else{
   const amount=cents(b.amount_paid,'payment',true);if(amount<invoice.amount_due)fail(400,'Full payment is required.');
   const receipt=text(b.official_receipt,'official receipt',100);
   commands.push(stmt(env.DB,"UPDATE night_market_payments SET shift_id=?,staff_id=?,date_paid=?,amount_paid=?,official_receipt=?,collector=?,payment_status='Paid',request_key=? WHERE id=? AND payment_status='Unpaid' AND rental_date=? AND EXISTS(SELECT 1 FROM shifts WHERE id=? AND staff_id=? AND status='Open')",[shiftId,user.id,at,amount,receipt,user.fullname,key,invoiceId,today(),shiftId,user.id]));
  }
 }
 commands.push(assertInsert(env.DB,s.table,key),auditStmt(env.DB,user,'Staff record saved',kind+' submission '+key));
 try{await env.DB.batch(commands);}catch(e){const saved=await one(env.DB,'SELECT * FROM request_keys WHERE key=?',[key]);if(saved)return duplicate(saved);fail(409,'The record changed or your shift ended. Reload before trying again.');}
 return{record:await one(env.DB,'SELECT * FROM '+s.table+' WHERE request_key=?',[key]),duplicate:false};
}
export async function invoices(env,user,marketId){
 staff(user,'Night Market');const market=await one(env.DB,"SELECT * FROM market_projects WHERE id=? AND status='Active'",[marketId]);if(!market)fail(400,'Choose an active market.');
 const day=today(),shift=await ensureShift(env,user);
 await run(env.DB,"INSERT INTO night_market_payments(shift_id,stall_id,staff_id,rental_date,amount_due,amount_paid,payment_status,admin_cleared,created_at,market_id) SELECT ?,s.id,?,?,s.amount_due,0,'Unpaid',0,?,s.market_id FROM night_market_stalls s WHERE s.market_id=? AND s.status='Active' AND NOT EXISTS(SELECT 1 FROM night_market_payments p WHERE p.stall_id=s.id AND p.rental_date=?)",[shift.id,user.id,day,now(),marketId,day]);
 return{shift,market};
}
export function recordFilter(user,kind,url){
 const s=spec(kind),parts=[],args=[],requestedDate=date(url.searchParams.get('date')||undefined);
 if(user.role==='Staff'){checkModule(user,kind);if(kind==='market'){parts.push('r.rental_date=?');args.push(today());}else{parts.push('r.staff_id=?');args.push(user.id);const sid=url.searchParams.get('shift_id');if(sid){parts.push('r.shift_id=?');args.push(integer(sid,'shift'));}else{parts.push('substr(r.'+s.date+',1,10)=?');args.push(today());}}
 if(kind==='parking'){parts.push('r.area_id=?');args.push(user.assigned_module==='Parking A'?1:2);}
 }else{parts.push('substr(r.'+s.date+',1,10)=?');args.push(requestedDate);}
 for(const [param,col]of[['area_id','area_id'],['market_id','market_id']]){
  if(url.searchParams.get(param)&&url.searchParams.get(param)!=='0'&&((kind==='parking'&&col==='area_id')||(kind==='market'&&col==='market_id'))){parts.push('r.'+col+'=?');args.push(integer(url.searchParams.get(param),param));}
 }
 if(user.role==='Admin'&&url.searchParams.get('archived')!=='1')parts.push('COALESCE(r.admin_cleared,0)=0');
 if(url.searchParams.get('voided')!=='1')parts.push('r.voided_at IS NULL');
 if(kind==='market'&&url.searchParams.get('payment_status')){const status=url.searchParams.get('payment_status');if(!['Paid','Unpaid','Absent','Vacant'].includes(status))fail(400,'Choose a valid payment status.');parts.push('r.payment_status=?');args.push(status);}
 const search=url.searchParams.get('search')||'';
 if(search){if(new TextEncoder().encode(search).length>40)fail(400,'Search must be 40 bytes or fewer.');const columns=kind==='market'?['s.stall_number','s.registered_owner','s.category','r.official_receipt']:kind==='terminal'?['r.passenger_type','r.ticket_start','r.ticket_end']:kind==='monitoring'?['r.bus_number','r.plate_number','r.route']:['r.vehicle_type','r.plate_number'];parts.push('('+columns.map(c=>c+" LIKE ?").join(' OR ')+')');args.push(...columns.map(()=>'%'+search+'%'));}
 return{s,where:parts.join(' AND '),args};
}
export async function recordList(env,user,kind,url){
 const {s,where,args}=recordFilter(user,kind,url),page=integer(url.searchParams.get('page')||1,'page',1,1000000),limit=50,join=kind==='market'?' LEFT JOIN night_market_stalls s ON s.id=r.stall_id':'',columns=kind==='market'?'r.*,s.stall_number,s.registered_owner,s.category':'r.*';
 const records=await rows(env.DB,'SELECT '+columns+',u.fullname staff_name FROM '+s.table+' r'+join+' LEFT JOIN users u ON u.id=r.staff_id WHERE '+where+' ORDER BY r.id DESC LIMIT ? OFFSET ?',[...args,limit,(page-1)*limit]);
 const sum=s.amount?",COALESCE(SUM(CASE WHEN "+(kind==='market'?"r.payment_status='Paid'":"1=1")+' THEN r.'+s.amount+' ELSE 0 END),0) total':'';
 const extra=kind==='parking'||kind==='terminal'?',COALESCE(SUM(r.quantity),0) quantity':kind==='monitoring'?',COALESCE(SUM(r.passenger_count),0) passengers':kind==='busvan'?",COALESCE(SUM(r.vehicle_type='Bus'),0) buses,COALESCE(SUM(r.vehicle_type='Van'),0) vans":",COALESCE(SUM(r.payment_status='Paid'),0) paid,COALESCE(SUM(r.payment_status='Unpaid'),0) unpaid,COALESCE(SUM(r.payment_status='Absent'),0) absent,COALESCE(SUM(r.payment_status='Vacant'),0) vacant";
 const total=await one(env.DB,'SELECT COUNT(*) count'+sum+extra+' FROM '+s.table+' r'+join+' WHERE '+where,args);
 const breakdown=kind==='terminal'&&user.role==='Admin'?await rows(env.DB,'SELECT r.passenger_type label,COALESCE(SUM(r.quantity),0) quantity,COALESCE(SUM(r.total),0) total FROM '+s.table+' r WHERE '+where+' GROUP BY r.passenger_type',args):[];
 return{...total,breakdown,records,page,limit,count:total.count,total:total.total||0};
}
export async function archive(env,user,kind,b){admin(user);const s=spec(kind),day=date(b.date),where=['substr('+s.date+',1,10)=?'],args=[day];
 if(kind==='parking'&&b.area_id){where.push('area_id=?');args.push(integer(b.area_id,'area'));}
 if(kind==='market'&&b.market_id){where.push('market_id=?');args.push(integer(b.market_id,'market'));}
 await env.DB.batch([stmt(env.DB,'UPDATE '+s.table+' SET admin_cleared=1 WHERE '+where.join(' AND '),args),auditStmt(env.DB,user,'Records archived',kind+' '+day)]);return{ok:true};
}
export async function voidRecord(env,user,kind,id,b){admin(user);const s=spec(kind),reason=text(b.reason,'void reason',250),record=await one(env.DB,'SELECT * FROM '+s.table+' WHERE id=?',[id]);if(!record)fail(404,'Record not found.');
 await env.DB.batch([stmt(env.DB,'UPDATE '+s.table+' SET voided_at=?,voided_by=?,void_reason=? WHERE id=? AND voided_at IS NULL',[now(),user.id,reason,id]),auditStmt(env.DB,user,'Record voided',kind+' #'+id+': '+reason)]);return{ok:true};
}
export async function notifications(env,user){
 admin(user);const read=await one(env.DB,'SELECT * FROM staff_login_notification_reads WHERE admin_id=?',[user.id])||{},cleared=read.last_cleared_id||0,seen=Math.max(cleared,read.last_seen_id||0);
 const summary=await one(env.DB,'SELECT COALESCE(MAX(id),0) latest_id,SUM(CASE WHEN id>? THEN 1 ELSE 0 END) unread_count FROM staff_login_notifications',[seen]);
 const list=await rows(env.DB,'SELECT * FROM staff_login_notifications WHERE id>? AND id<=? ORDER BY id DESC LIMIT 50',[cleared,summary.latest_id]);
 return{notifications:list.map(x=>({...x,unread:x.id>seen})),unread_count:summary.unread_count||0,latest_id:summary.latest_id};
}
export async function readNotifications(env,user,b){admin(user);const latest=await one(env.DB,'SELECT COALESCE(MAX(id),0) id FROM staff_login_notifications');const through=Math.min(integer(b.through_id,'notification',0,Number.MAX_SAFE_INTEGER),latest.id),clear=b.action==='clear';if(!['read','clear'].includes(b.action||'read'))fail(400,'Invalid notification action.');
 const commands=[stmt(env.DB,'INSERT INTO staff_login_notification_reads(admin_id,last_seen_id,last_cleared_id) VALUES(?,?,?) ON CONFLICT(admin_id) DO UPDATE SET last_seen_id=MAX(last_seen_id,excluded.last_seen_id),last_cleared_id=MAX(last_cleared_id,excluded.last_cleared_id)',[user.id,through,clear?through:0])];if(clear)commands.push(auditStmt(env.DB,user,'Notifications cleared','Through '+through));await env.DB.batch(commands);return notifications(env,user);
}

export async function archiveList(env,user,kind,url){
 admin(user);const s=spec(kind),parts=["(substr("+s.date+",1,10)<? OR admin_cleared=1)","voided_at IS NULL"],args=[today()];
 for(const [k,enabled]of[['area_id',kind==='parking'],['market_id',kind==='market']])if(enabled&&url.searchParams.get(k)){parts.push(k+'=?');args.push(integer(url.searchParams.get(k),k));}
 const where=parts.join(' AND '),day='substr('+s.date+',1,10)',page=integer(url.searchParams.get('page')||1,'page',1,1000000);
 const amount=s.amount?",COALESCE(SUM("+ (kind==='market'?"CASE WHEN payment_status='Paid' THEN amount_paid ELSE 0 END":s.amount)+"),0) total":",COALESCE(SUM(passenger_count),0) passengers";
 const records=await rows(env.DB,'SELECT '+day+' record_date,COUNT(*) count'+amount+' FROM '+s.table+' WHERE '+where+' GROUP BY '+day+' ORDER BY record_date DESC LIMIT 60 OFFSET ?',[...args,(page-1)*60]);
 const count=(await one(env.DB,'SELECT COUNT(DISTINCT '+day+') count FROM '+s.table+' WHERE '+where,args)).count;
 let open;
 if(kind==='busvan')open=await one(env.DB,"SELECT COUNT(*) count FROM bus_van_fee_shifts WHERE status='Open'");
 else if(kind==='parking')open=await one(env.DB,"SELECT COUNT(*) count FROM shifts WHERE status='Open' AND module IN ('Parking A','Parking B')");
 else open=await one(env.DB,"SELECT COUNT(*) count FROM shifts WHERE status='Open' AND module=?",[s.module]);
 return{records,count,open_shifts:open.count,page,limit:60};
}
