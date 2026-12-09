import{branding,uploadLogo,logo}from'./branding.js';
import{parkingList,parkingGet,parkingCheckin,parkingCheckout,parkingCorrect,parkingHistory}from'./parking.js';
import{one,rows,run,stmt,fail,settings,admin,integer,today,now,auditStmt}from'./db.js';
import{login,authenticate,csrf,publicUser,changePassword,cookie}from'./auth.js';
import{archiveList,ensureShift,endShift,collect,invoices,recordList,archive,voidRecord,notifications,readNotifications,specs,recordFilter}from'./operations.js';
import{catalog,listResource,saveResource,deleteResource,dashboard,reports,saveSettings}from'./admin.js';
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','X-Frame-Options':'DENY'};
export function json(data,status=200,extra={}){return new Response(JSON.stringify(data===undefined?{ok:true}:data,(_k,v)=>v instanceof Uint8Array?Array.from(v):v),{status,headers:{...headers,...extra}});}
async function body(request,max=750000){if(Number(request.headers.get('Content-Length')||0)>max)fail(413,'Request is too large.');if(!(request.headers.get('Content-Type')||'').includes('application/json'))fail(415,'JSON input required.');const raw=await request.text();if(raw.length>max)fail(413,'Request is too large.');try{const value=JSON.parse(raw);if(!value||Array.isArray(value)||typeof value!=='object')throw 0;return value;}catch{fail(400,'Invalid JSON.');}}
const backupTables=['users','shifts','bus_van_fee_shifts','passenger_collections','parking_collections','parking_a_collections','parking_b_collections','parking_a_fees','passenger_fees','bus_monitoring','bus_van_fee_collections','market_projects','night_market_stalls','night_market_payments','parking_areas','parking_rates','system_settings','system_settings_audit','announcements','staff_login_notifications','staff_login_notification_reads','files','file_chunks','ticket_counters','parking_stays','parking_stay_audit'];
export default{async fetch(request,env){
 const url=new URL(request.url),path=url.pathname;
 try{
  if(!path.startsWith('/api/'))return env.ASSETS.fetch(request);
  if(!env.DB)return json({error:'Database binding is not configured.'},503);
  if(path==='/api/health')return json({ok:true,service:'terminal-management'});
  if(path==='/api/branding/logo'&&request.method==='GET')return logo(env,url);
  if(path==='/api/branding'&&request.method==='GET')return json(await branding(env));
  if(path==='/api/login'&&request.method==='POST'){const origin=request.headers.get('Origin');if(origin&&origin!==url.origin)fail(403,'Invalid request origin.');const result=await login(request,env,await body(request));return json({user:result.user,csrf:result.csrf},200,{'Set-Cookie':result.cookie});}
  const ctx=await authenticate(request,env);
  if(!['GET','HEAD'].includes(request.method))csrf(request,ctx.session);
  if(path==='/api/logout'&&request.method==='POST'){await run(env.DB,'DELETE FROM sessions WHERE id=?',[ctx.session.id]);return json({ok:true},200,{'Set-Cookie':cookie('',env,0)});}
  if(path==='/api/me'&&request.method==='GET')return json({user:publicUser(ctx.user),csrf:ctx.session.csrf,settings:ctx.user.role==='Admin'?ctx.prefs:{},today:today()});
  if(path==='/api/password'&&request.method==='POST')return json(await changePassword(env,ctx,await body(request)));
  if(ctx.user.role==='Admin'&&ctx.user.must_change_password)fail(428,'Change your temporary password before using the system.');
  if(path==='/api/announcements'&&request.method==='GET')return json({announcements:await rows(env.DB,"SELECT id,title,message,created_at FROM announcements WHERE status='Active' ORDER BY id DESC LIMIT 50")});
  if(path==='/api/catalog'&&request.method==='GET')return json(await catalog(env,ctx.user));
  if(path==='/api/shift'&&request.method==='POST')return json({shift:await ensureShift(env,ctx.user)});
  if(path==='/api/shift/end'&&request.method==='POST')return json(await endShift(env,ctx,await body(request)));
  if(path==='/api/invoices'&&request.method==='POST'){const b=await body(request);return json(await invoices(env,ctx.user,integer(b.market_id,'market')));}
  if(path==='/api/dashboard'&&request.method==='GET')return json(await dashboard(env,ctx.user,url));
  if(path==='/api/reports'&&request.method==='GET')return json(await reports(env,ctx.user,url));
  if(path==='/api/notifications'&&request.method==='GET')return json(await notifications(env,ctx.user));
  if(path==='/api/notifications'&&request.method==='POST')return json(await readNotifications(env,ctx.user,await body(request)));
  if(path==='/api/settings'&&request.method==='GET'){admin(ctx.user);return json({settings:ctx.prefs});}
  if(path==='/api/settings'&&request.method==='POST'){await saveSettings(env,ctx,await body(request));return json({ok:true});}
  if(path==='/api/logo'&&request.method==='POST')return json(await uploadLogo(env,ctx.user,await body(request,2900000)));
  if(path==='/api/activity'&&request.method==='GET'){admin(ctx.user);return json({records:await rows(env.DB,'SELECT a.*,u.fullname actor FROM system_settings_audit a LEFT JOIN users u ON u.id=a.actor_id ORDER BY a.id DESC LIMIT 100')});}
  if(path==='/api/backup'&&request.method==='GET'){admin(ctx.user);return json({tables:backupTables,money_unit:'PHP cents',format:'terminal-d1-export-v1',consistency:'Paged export; use Cloudflare D1 Time Travel for a point-in-time backup.'});}
  if(path==='/api/backup'&&request.method==='POST'){admin(ctx.user);await run(env.DB,'INSERT INTO system_settings_audit(actor_id,action_name,details,created_at) VALUES(?,?,?,?)',[ctx.user.id,'Data export requested','Paged operational JSON export',now()]);return json({ok:true});}
  const backup=path.match(/^\/api\/backup\/([a-z_]+)$/);
  if(backup&&request.method==='GET'){admin(ctx.user);const table=backup[1];if(!backupTables.includes(table))fail(404,'Unknown table.');const offset=integer(url.searchParams.get('offset')||0,'offset',0,10000000);return json({records:await rows(env.DB,'SELECT * FROM '+table+' LIMIT 500 OFFSET ?',[offset])});}
  if(path==='/api/parking'&&request.method==='GET')return json(await parkingList(env,ctx.user,url));
  if(path==='/api/parking/checkin'&&request.method==='POST')return json(await parkingCheckin(request,env,ctx.user,await body(request)));
  if(path==='/api/parking/checkout'&&request.method==='POST')return json(await parkingCheckout(request,env,ctx.user,await body(request)));
  if(path==='/api/parking/correct'&&request.method==='POST')return json(await parkingCorrect(env,ctx.user,await body(request)));
  const parkingRecord=path.match(/^\/api\/parking\/(\d+)(?:\/(history))?$/);
  if(parkingRecord&&request.method==='GET')return json(await (parkingRecord[2]?parkingHistory(env,ctx.user,parkingRecord[1]):parkingGet(env,ctx.user,parkingRecord[1])));
  const record=path.match(/^\/api\/records\/([a-z]+)(?:\/(\d+)\/(void))?$/);
  if(record){if(record[2]&&request.method==='POST')return json(await voidRecord(env,ctx.user,record[1],integer(record[2],'record'),await body(request)));if(request.method==='GET')return json(await recordList(env,ctx.user,record[1],url));if(request.method==='POST')return json(await collect(request,env,ctx,record[1],await body(request)));}
  const folder=path.match(/^\/api\/archives\/([a-z]+)$/);
  if(folder&&request.method==='GET')return json(await archiveList(env,ctx.user,folder[1],url));
  const arch=path.match(/^\/api\/archive\/([a-z]+)$/);
  if(arch&&request.method==='POST')return json(await archive(env,ctx.user,arch[1],await body(request)));
  const resource=path.match(/^\/api\/manage\/([a-z]+)(?:\/(\d+))?$/);
  if(resource){const id=resource[2]?integer(resource[2],'record'):null;if(request.method==='GET')return json(await listResource(env,ctx.user,resource[1],url));if(['POST','PUT'].includes(request.method))return json(await saveResource(env,ctx.user,resource[1],id,await body(request)));if(request.method==='DELETE'&&id)return json(await deleteResource(env,ctx.user,resource[1],id));}
  fail(404,'Endpoint not found.');
 }catch(e){if(!e.status)console.error('Request failed',path,e.message);return json({error:e.status?e.message:'Unable to complete this request. Please try again.',...(e.status?e.details||{}:{})},e.status||500);}
}};
