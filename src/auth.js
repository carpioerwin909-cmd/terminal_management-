import{one,rows,run,stmt,fail,now,settings,auditStmt,text}from'./db.js';
const encode=new TextEncoder();
export function random(bytes=32){return [...crypto.getRandomValues(new Uint8Array(bytes))].map(n=>n.toString(16).padStart(2,'0')).join('');}
export const sha=async text=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',encode.encode(text)))].map(n=>n.toString(16).padStart(2,'0')).join('');
const b64=b=>btoa(String.fromCharCode(...new Uint8Array(b)));
const from64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
export function same(a,b){if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;}
export async function passwordHash(password){if(typeof password!=='string'||password.length<12||password.length>128)fail(400,'Use a password with 12–128 characters.');const salt=crypto.getRandomValues(new Uint8Array(16));const key=await crypto.subtle.importKey('raw',encode.encode(password),'PBKDF2',false,['deriveBits']);const bits=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt,iterations:100000},key,256);return'pbkdf2_sha256$100000$'+b64(salt)+'$'+b64(bits);}
export async function verify(password,stored){try{const [type,iterations,salt,hash]=stored.split('$');if(type!=='pbkdf2_sha256'||Number(iterations)!==100000||password.length>128)return false;const key=await crypto.subtle.importKey('raw',encode.encode(password),'PBKDF2',false,['deriveBits']);const bits=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:from64(salt),iterations:100000},key,256);return same(b64(bits),hash);}catch{return false;}}
export function cookie(value,env,max=43200){return'terminal_session='+value+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+max+(env.APP_ENV==='development'?'':'; Secure');}
export async function login(request,env,body){
 const username=text(body.username,'username',50).toLowerCase();const password=typeof body.password==='string'?body.password:'';
 const key=await sha(username+'|'+(request.headers.get('CF-Connecting-IP')||'local'));const epoch=Math.floor(Date.now()/1000);
 const attempt=await one(env.DB,'SELECT * FROM login_attempts WHERE key=?',[key]);if(attempt&&attempt.reset_at>epoch&&attempt.attempts>=10)fail(429,'Too many attempts. Try again in 15 minutes.');
 await run(env.DB,'INSERT INTO login_attempts(key,attempts,reset_at) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN reset_at<=? THEN 1 ELSE attempts+1 END,reset_at=CASE WHEN reset_at<=? THEN ? ELSE reset_at END',[key,epoch+900,epoch,epoch,epoch+900]);
 const user=await one(env.DB,'SELECT * FROM users WHERE username=? COLLATE NOCASE',[username]);
 if(!user||user.status!=='Active'||!await verify(password,user.password))fail(401,'Incorrect username or password, or inactive account.');
 const token=random(),id=await sha(token),csrf=random();const prefs=await settings(env.DB);
 const commands=[stmt(env.DB,'DELETE FROM sessions WHERE expires_at<=?',[epoch]),stmt(env.DB,'DELETE FROM login_attempts WHERE reset_at<=?',[epoch]),stmt(env.DB,'DELETE FROM login_attempts WHERE key=?',[key]),stmt(env.DB,'INSERT INTO sessions(id,user_id,csrf,created_at,last_activity,expires_at,auth_version) VALUES(?,?,?,?,?,?,?)',[id,user.id,csrf,epoch,epoch,epoch+43200,user.auth_version||0])];
 if(user.role==='Staff'&&prefs.notify_staff_login!=='0')commands.push(stmt(env.DB,'INSERT INTO staff_login_notifications(staff_id,staff_name,assigned_module,logged_in_at,event_type) VALUES(?,?,?,?,?)',[user.id,user.fullname,user.assigned_module,now(),'login']));
 await env.DB.batch(commands);return{user:publicUser(user),csrf,cookie:cookie(token,env)};
}
export function publicUser(u){return{id:u.id,fullname:u.fullname,username:u.username,role:u.role,assigned_module:u.assigned_module,status:u.status,must_change_password:u.role==='Admin'&&!!u.must_change_password};}
export async function authenticate(request,env){
 const match=(request.headers.get('Cookie')||'').match(/(?:^|;\s*)terminal_session=([a-f0-9]{64})(?:;|$)/);if(!match)fail(401,'Please sign in.');
 const id=await sha(match[1]);const s=await one(env.DB,'SELECT s.*,u.fullname,u.username,u.role,u.assigned_module,u.status,u.password,u.must_change_password,u.auth_version AS current_auth_version FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=?',[id]);
 if(!s)fail(401,'Please sign in.');const prefs=await settings(env.DB),epoch=Math.floor(Date.now()/1000);let minutes=Number(prefs.session_timeout||30);if(![15,30,60,120].includes(minutes))minutes=30;
 if(s.status!=='Active'||s.auth_version!==s.current_auth_version||s.expires_at<=epoch||epoch-s.last_activity>=minutes*60){await run(env.DB,'DELETE FROM sessions WHERE id=?',[id]);fail(401,'Your session expired. Sign in again.');}
 const url=new URL(request.url);if(!url.pathname.startsWith('/api/notifications')&&url.pathname!=='/api/announcements'&&!(request.method==='GET'&&url.pathname.startsWith('/api/parking')))await run(env.DB,'UPDATE sessions SET last_activity=? WHERE id=?',[epoch,id]);
 return{user:{...publicUser({...s,id:s.user_id}),password:s.password},session:s,prefs};
}
export function csrf(request,session){const origin=request.headers.get('Origin');if(origin&&origin!==new URL(request.url).origin)fail(403,'Invalid request origin.');if(!same(request.headers.get('X-CSRF-Token'),session.csrf))fail(403,'Your form expired. Reload the page.');}
export async function changePassword(env,ctx,body){
 if(ctx.user.role!=='Admin')fail(403,'Only an administrator can change passwords. Contact your administrator.');
 if(!await verify(body.current_password||'',ctx.user.password))fail(400,'Current password is incorrect.');
 if(body.new_password!==body.confirm_password)fail(400,'The new passwords do not match.');
 const hash=await passwordHash(body.new_password);
 await env.DB.batch([stmt(env.DB,'UPDATE users SET password=?,must_change_password=0,auth_version=auth_version+1 WHERE id=?',[hash,ctx.user.id]),stmt(env.DB,'DELETE FROM sessions WHERE user_id=? AND id<>?',[ctx.user.id,ctx.session.id]),stmt(env.DB,'UPDATE sessions SET auth_version=auth_version+1 WHERE id=?',[ctx.session.id]),auditStmt(env.DB,ctx.user,'Password changed','Account password changed; other sessions revoked')]);
 return{ok:true};
}
