import{stmt,one,rows,fail,now,text,integer,cents,admin,staff}from'./db.js';
import{sha,random}from'./auth.js';
import{checkModule}from'./operations.js';
const epoch=value=>Date.parse(value.replace(' ','T')+'+08:00');
export function parkingQuote(stay,at=now()){
 const seconds=stay.status==='Paid'?stay.duration_seconds:Math.max(0,Math.floor((epoch(at)-epoch(stay.checked_in_at))/1000));
 const blocks=stay.status==='Paid'?stay.charged_intervals:Math.floor(seconds/stay.interval_seconds);
 const surcharge=stay.status==='Paid'?stay.surcharge:blocks*stay.interval_fee,total=stay.status==='Paid'?stay.total:stay.base_fee+surcharge;
 if(!Number.isSafeInteger(total)||total>100000000)fail(400,'Parking amount exceeds the supported limit. Contact the administrator.');
 return{duration_seconds:seconds,charged_intervals:blocks,surcharge,total,server_time:at};
}
async function publicStay(row){const {checkin_request_key,checkout_request_key,last_action_key,...safe}=row;const quote=parkingQuote(row);return{...safe,...quote,quote_fingerprint:await sha(JSON.stringify([row.id,row.checked_in_at,row.base_fee,row.interval_seconds,row.interval_fee,row.status,quote.charged_intervals]))};}
function scope(user){if(user.role==='Admin')return null;checkModule(user,'parking');return user.assigned_module==='Parking A'?1:2;}
export async function parkingFind(env,user,id){const area=scope(user),row=await one(env.DB,'SELECT p.*,a.name area_name FROM parking_stays p JOIN parking_areas a ON a.id=p.area_id WHERE p.id=?'+(area?' AND p.area_id=?':''),area?[integer(id,'vehicle'),area]:[integer(id,'vehicle')]);if(!row)fail(404,'Parking record not found.');return row;}
export async function parkingGet(env,user,id){return{stay:await publicStay(await parkingFind(env,user,id))};}
export async function parkingList(env,user,url){
 let area=scope(user);if(!area&&url.searchParams.get('area_id'))area=integer(url.searchParams.get('area_id'),'parking area');
 const status=url.searchParams.get('status')||'Parked';if(!['Parked','Paid','All'].includes(status))fail(400,'Choose a valid parking status.');
 const page=integer(url.searchParams.get('page')||1,'page',1,1000000),q=text(url.searchParams.get('q')||'','search',80,false);
 const parts=[],args=[];if(area){parts.push('p.area_id=?');args.push(area);}if(status!=='All'){parts.push('p.status=?');args.push(status);}
 if(q){const normalized=q.toUpperCase().replace(/[^A-Z0-9]/g,'');parts.push('(p.identifier LIKE ? OR p.reference_no LIKE ? OR p.vehicle_notes LIKE ?'+(normalized?' OR p.identifier_key LIKE ?':'')+')');args.push(...Array(3).fill('%'+q+'%'));if(normalized)args.push('%'+normalized+'%');}
 const where=parts.length?' WHERE '+parts.join(' AND '):'';
 const found=await rows(env.DB,'SELECT p.*,a.name area_name FROM parking_stays p JOIN parking_areas a ON a.id=p.area_id'+where+' ORDER BY p.id DESC LIMIT 25 OFFSET ?',[...args,(page-1)*25]);
 const count=(await one(env.DB,'SELECT COUNT(*) count FROM parking_stays p'+where,args)).count;
 const active=(await one(env.DB,"SELECT COUNT(*) count FROM parking_stays WHERE status='Parked'"+(area?' AND area_id=?':''),area?[area]:[])).count;
 return{records:await Promise.all(found.map(publicStay)),count,active_count:active,page,limit:25};
}
function requestKey(request){const key=request.headers.get('Idempotency-Key');if(!key||!/^[A-Za-z0-9_-]{16,100}$/.test(key))fail(400,'A valid submission key is required.');return key;}
async function duplicate(env,user,key,kind,hash){
 const found=await one(env.DB,'SELECT * FROM request_keys WHERE key=?',[key]);if(!found)return null;
 if(found.actor_id!==user.id||found.kind!==kind||found.payload_hash!==hash)fail(409,'This submission key was used for different data.');
 const column=kind==='parking_checkin'?'checkin_request_key':'checkout_request_key',row=await one(env.DB,'SELECT * FROM parking_stays WHERE '+column+'=?',[key]);
 if(!row)fail(409,'Please refresh the parking list before trying again.');return{stay:await publicStay(row),duplicate:true};
}
function keyStatement(env,user,key,kind,hash,at){return stmt(env.DB,'INSERT INTO request_keys(key,actor_id,kind,payload_hash,created_at) VALUES(?,?,?,?,?)',[key,user.id,kind,hash,at]);}
function assertMutation(env,key){return stmt(env.DB,'UPDATE request_keys SET actor_id=CASE WHEN EXISTS(SELECT 1 FROM parking_stays WHERE last_action_key=?) THEN actor_id ELSE 0 END WHERE key=?',[key,key]);}
function audit(env,user,key,action,details,at){return stmt(env.DB,'INSERT INTO parking_stay_audit(stay_id,actor_id,actor_name,action_name,details,created_at) SELECT id,?,?,?,?,? FROM parking_stays WHERE last_action_key=?',[user.id,user.fullname,action,JSON.stringify(details),at,key]);}
async function activeShift(env,user,id){checkModule(user,'parking');const row=await one(env.DB,"SELECT id FROM shifts WHERE id=? AND staff_id=? AND module=? AND status='Open'",[id,user.id,user.assigned_module]);if(!row)fail(409,'Your shift ended or changed. Refresh the page.');}
export async function parkingCheckin(request,env,user,b){
 checkModule(user,'parking');const key=requestKey(request),hash=await sha(JSON.stringify(b)),replay=await duplicate(env,user,key,'parking_checkin',hash);if(replay)return replay;
 const shift=integer(b.shift_id,'shift');await activeShift(env,user,shift);const area=scope(user);
 if(!await one(env.DB,"SELECT id FROM parking_areas WHERE id=? AND status='Active'",[area]))fail(400,'Your parking area is inactive.');
 const type=b.identifier_type;if(!['Plate','OtherID'].includes(type))fail(400,'Choose plate number or another vehicle ID.');
 const identifier=text(b.identifier,'plate or vehicle ID',80).toUpperCase(),normalized=identifier.replace(/[^A-Z0-9]/g,'');
 if(normalized.length<3||['NA','NONE','UNKNOWN','NOPLATE','000','0000'].includes(normalized))fail(400,'Enter a specific plate, conduction sticker or temporary vehicle ID.');
 const identifierKey=type+':'+normalized,vehicle=text(b.vehicle_type,'vehicle type',50),notes=text(b.vehicle_notes||'','vehicle details',1000,false),base=cents(b.base_fee,'base fee'),at=now(),reference=(area===1?'PA':'PB')+'-'+at.slice(2,10).replaceAll('-','')+'-'+random(6).toUpperCase();
 const commands=[keyStatement(env,user,key,'parking_checkin',hash,at),stmt(env.DB,"INSERT INTO parking_stays(reference_no,area_id,vehicle_type,identifier_type,identifier,identifier_key,vehicle_notes,checked_in_at,entry_staff_id,entry_shift_id,base_fee,checkin_request_key,last_action_key,created_at,updated_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM shifts WHERE id=? AND staff_id=? AND module=? AND status='Open')",[reference,area,vehicle,type,identifier,identifierKey,notes,at,user.id,shift,base,key,key,at,at,shift,user.id,user.assigned_module]),assertMutation(env,key),audit(env,user,key,'Checked in',{identifier,entry_time:at,base_fee:base},at)];
 try{await env.DB.batch(commands);}catch(e){const saved=await duplicate(env,user,key,'parking_checkin',hash);if(saved)return saved;if(await one(env.DB,"SELECT id FROM parking_stays WHERE identifier_key=? AND status='Parked'",[identifierKey]))fail(409,'This vehicle is already parked in Parking A or Parking B. Find its existing record.');fail(409,'Your shift or vehicle record changed. Refresh and try again.');}
 return{stay:await publicStay(await one(env.DB,'SELECT * FROM parking_stays WHERE checkin_request_key=?',[key])),duplicate:false};
}
export async function parkingCheckout(request,env,user,b){
 checkModule(user,'parking');const key=requestKey(request),hash=await sha(JSON.stringify(b)),replay=await duplicate(env,user,key,'parking_checkout',hash);if(replay)return replay;
 const row=await parkingFind(env,user,b.stay_id);if(row.status!=='Parked')fail(409,'This vehicle was already checked out. Refresh the list.');
 const shift=integer(b.shift_id,'shift');await activeShift(env,user,shift);
 const at=now(),quote=parkingQuote(row,at),fingerprint=await sha(JSON.stringify([row.id,row.checked_in_at,row.base_fee,row.interval_seconds,row.interval_fee,row.status,quote.charged_intervals]));
 if(b.quote_fingerprint!==fingerprint){const e=Error('The parking amount changed. Review the updated quote, then confirm again.');e.status=409;e.details={code:'quote_changed',stay:await publicStay(row)};throw e;}
 const payment=cents(b.payment,'payment',true);if(payment<quote.total)fail(400,'Payment must cover the total amount due.');if(typeof b.lost_ticket!=='boolean')fail(400,'Choose a valid lost-ticket status.');
 const commands=[keyStatement(env,user,key,'parking_checkout',hash,at),
 stmt(env.DB,"UPDATE parking_stays SET status='Paid',checked_out_at=?,checkout_staff_id=?,checkout_shift_id=?,duration_seconds=?,charged_intervals=?,surcharge=?,total=?,payment=?,change_amount=?,lost_ticket=?,checkout_request_key=?,last_action_key=?,updated_at=? WHERE id=? AND status='Parked' AND checked_in_at=? AND last_action_key=? AND EXISTS(SELECT 1 FROM shifts WHERE id=? AND staff_id=? AND module=? AND status='Open')",[at,user.id,shift,quote.duration_seconds,quote.charged_intervals,quote.surcharge,quote.total,payment,payment-quote.total,b.lost_ticket?1:0,key,key,at,row.id,row.checked_in_at,row.last_action_key,shift,user.id,user.assigned_module]),
 assertMutation(env,key),
 stmt(env.DB,"INSERT INTO parking_collections(area_id,staff_id,shift_id,collected_by,vehicle_type,plate_number,ticket_start,ticket_end,tickets_issued,tickets_returned,fee,quantity,total,payment,change_amount,date_created,request_key) SELECT area_id,checkout_staff_id,checkout_shift_id,checkout_staff_id,vehicle_type,identifier,'','',0,0,total,1,total,payment,change_amount,checked_out_at,checkout_request_key FROM parking_stays WHERE last_action_key=? AND status='Paid'",[key]),
 stmt(env.DB,'UPDATE parking_stays SET collection_id=(SELECT id FROM parking_collections WHERE request_key=?) WHERE last_action_key=?',[key,key]),
 audit(env,user,key,'Checked out',{entry_time:row.checked_in_at,exit_time:at,...quote,payment,change:payment-quote.total,lost_ticket:b.lost_ticket},at)];
 try{await env.DB.batch(commands);}catch(e){const saved=await duplicate(env,user,key,'parking_checkout',hash);if(saved)return saved;fail(409,'This vehicle or shift changed. Refresh the parking list before paying.');}
 return{stay:await publicStay(await one(env.DB,'SELECT * FROM parking_stays WHERE checkout_request_key=?',[key])),duplicate:false};
}
export async function parkingCorrect(env,user,b){
 admin(user);const row=await parkingFind(env,user,b.stay_id);if(row.status!=='Parked')fail(409,'Paid records cannot have their entry time changed.');
 const value=text(b.checked_in_at,'entry time',19).replace('T',' '),entered=value.length===16?value+':00':value;
 if(!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(entered)||!Number.isFinite(epoch(entered))||new Date(epoch(entered)+28800000).toISOString().slice(0,19).replace('T',' ')!==entered||entered>now()||entered<'2000-01-01 00:00:00')fail(400,'Enter a valid entry time that is not in the future.');
 const reason=text(b.reason,'reason',1000);if(b.original_entry!==row.checked_in_at)fail(409,'The entry time changed. Refresh and try again.');
 const key=random(),at=now(),hash=await sha(JSON.stringify(b));
 try{await env.DB.batch([keyStatement(env,user,key,'parking_correction',hash,at),stmt(env.DB,"UPDATE parking_stays SET checked_in_at=?,last_action_key=?,updated_at=? WHERE id=? AND status='Parked' AND checked_in_at=? AND last_action_key=?",[entered,key,at,row.id,row.checked_in_at,row.last_action_key]),assertMutation(env,key),audit(env,user,key,'Entry time corrected',{old_entry_time:row.checked_in_at,new_entry_time:entered,reason},at)]);}catch{fail(409,'The parking record changed. Refresh and try again.');}
 return parkingGet(env,user,row.id);
}
export async function parkingHistory(env,user,id){admin(user);const row=await parkingFind(env,user,id);return{history:await rows(env.DB,'SELECT actor_name,action_name,details,created_at FROM parking_stay_audit WHERE stay_id=? ORDER BY id DESC',[row.id])};}

