export const stmt=(db,sql,args=[])=>db.prepare(sql).bind(...args);
export const one=(db,sql,args=[])=>stmt(db,sql,args).first();
export const rows=async(db,sql,args=[])=>{const r=await stmt(db,sql,args).all();return r.results||[];};
export const run=(db,sql,args=[])=>stmt(db,sql,args).run();
export const now=()=>new Date(Date.now()+28800000).toISOString().slice(0,19).replace('T',' ');
export const today=()=>now().slice(0,10);
export function fail(status,message){const e=new Error(message);e.status=status;throw e;}
export function text(value,label,max=150,required=true){if(typeof value!=='string'||value.length>max||required&&!value.trim())fail(400,'Enter a valid '+label+'.');return value.trim();}
export function integer(value,label,min=1,max=100000){const n=Number(value);if(!Number.isSafeInteger(n)||n<min||n>max)fail(400,'Enter a valid '+label+'.');return n;}
export function cents(value,label='amount',zero=false){if(typeof value!=='string'||!/^\d{1,7}(\.\d{1,2})?$/.test(value))fail(400,'Enter a valid '+label+'.');const [a,b='']=value.split('.');const n=Number(a)*100+Number(b.padEnd(2,'0'));if(!Number.isSafeInteger(n)||n>(1000000*100)||(!zero&&n<=0))fail(400,'Enter a valid '+label+'.');return n;}
export function date(value,fallback=today()){if(value===undefined||value==='')return fallback;if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value)fail(400,'Choose a valid date.');return value;}
export const money=n=>new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP'}).format(Number(n||0)/100);
export async function settings(db){return Object.fromEntries((await rows(db,'SELECT setting_key,setting_value FROM system_settings')).map(r=>[r.setting_key,r.setting_value]));}
export const auditStmt=(db,user,action,details)=>stmt(db,'INSERT INTO system_settings_audit(actor_id,action_name,details,created_at) VALUES(?,?,?,?)',[user.id,action,details,now()]);
export async function putSettings(db,user,values,action){const at=now();await db.batch([...Object.entries(values).map(([k,v])=>stmt(db,'INSERT INTO system_settings(setting_key,setting_value,updated_at) VALUES(?,?,?) ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_at=excluded.updated_at',[k,String(v),at])),auditStmt(db,user,action,Object.keys(values).join(', '))]);}
export const MODULES=['Parking A','Parking B','Passenger Fee','Night Market','Bus Monitoring','Bus & Van Fee'];
export const MODULE_LABEL=m=>m==='Passenger Fee'?'Terminal Fee Collection':m==='Night Market'?'Market Collection':m;
export function admin(user){if(user.role!=='Admin')fail(403,'Administrator access required.');}
export function staff(user,module){if(user.role!=='Staff'||module&&user.assigned_module!==module)fail(403,'This module is not assigned to your account.');}
export function paging(url){const page=integer(url.searchParams.get('page')||1,'page',1,1000000);return{page,limit:50,offset:(page-1)*50};}
