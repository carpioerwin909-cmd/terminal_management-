import{stmt,one,rows,fail,now,admin,settings,auditStmt}from'./db.js';
import{random}from'./auth.js';
export const logoSlots=['login_header_logo','login_footer_logo','credit_zppsu_logo','credit_cics_logo','sidebar_logo','report_logo'];
const check=slot=>{if(!logoSlots.includes(slot))fail(400,'Choose a valid logo placement.');return slot;};
export async function branding(env){
 const p=await settings(env.DB),logos={};
 for(const slot of logoSlots)logos[slot]=p[slot]||(['sidebar_logo','report_logo'].includes(slot)&&p.terminal_logo?'/api/branding/logo':['login_header_logo','login_footer_logo'].includes(slot)?'/assets/official.png':slot==='credit_zppsu_logo'?'/assets/credit-zppsu.png':slot==='credit_cics_logo'?'/assets/credit-cics.png':'');
 return{name:p.terminal_name||'Terminal MS',address:p.terminal_address||'',contact:p.terminal_contact||'',email:p.terminal_email||'',logo:logos.sidebar_logo,logos};
}
function validateImage(b){
 if(!['image/png','image/jpeg','image/webp'].includes(b.mime)||typeof b.data!=='string'||b.data.length>2796204)fail(400,'Choose a PNG, JPG or WebP image up to 2 MB.');
 let bytes;try{bytes=Uint8Array.from(atob(b.data),c=>c.charCodeAt(0));}catch{fail(400,'Invalid image.');}
 if(bytes.length>2097152||bytes.length<24)fail(400,'Choose an image up to 2 MB.');
 const view=new DataView(bytes.buffer);
 let width=0,height=0,valid=false;
 if(b.mime==='image/png'){
  valid=[137,80,78,71,13,10,26,10].every((n,i)=>bytes[i]===n)&&String.fromCharCode(...bytes.slice(12,16))==='IHDR';
  if(valid){width=view.getUint32(16);height=view.getUint32(20);}
 }else if(b.mime==='image/jpeg'){
  valid=bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
  let at=2;
  while(valid&&at+8<bytes.length){if(bytes[at++]!==255)break;while(bytes[at]===255)at++;const marker=bytes[at++];if(marker===0xd9||marker===0xda)break;const size=view.getUint16(at);if(size<2||at+size>bytes.length)break;if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)){height=view.getUint16(at+3);width=view.getUint16(at+5);break;}at+=size;}
 }else{
  valid=String.fromCharCode(...bytes.slice(0,4))==='RIFF'&&String.fromCharCode(...bytes.slice(8,12))==='WEBP';
  const kind=String.fromCharCode(...bytes.slice(12,16));
  if(valid&&kind==='VP8X'&&bytes.length>=30){width=1+bytes[24]+(bytes[25]<<8)+(bytes[26]<<16);height=1+bytes[27]+(bytes[28]<<8)+(bytes[29]<<16);}
  if(valid&&kind==='VP8 '&&bytes.length>=30&&bytes[23]===157&&bytes[24]===1&&bytes[25]===42){width=view.getUint16(26,true)&0x3fff;height=view.getUint16(28,true)&0x3fff;}
  if(valid&&kind==='VP8L'&&bytes.length>=25&&bytes[20]===47){width=1+bytes[21]+((bytes[22]&63)<<8);height=1+(bytes[22]>>6)+(bytes[23]<<2)+((bytes[24]&15)<<10);}
 }
 if(!valid||width<1||height<1||width>6000||height>6000||width*height>20000000)fail(400,'Use a valid PNG, JPG or WebP image up to 6000 pixels per side and 20 megapixels.');
 return bytes;
}
export async function uploadLogo(env,user,b){
 admin(user);const slot=check(b.slot),id='logo-'+slot,at=now();
 const commands=[stmt(env.DB,'DELETE FROM file_chunks WHERE file_id=?',[id])];
 if(b.operation==='reset'){
  commands.push(stmt(env.DB,'DELETE FROM files WHERE id=?',[id]),stmt(env.DB,'DELETE FROM system_settings WHERE setting_key=?',[slot]),auditStmt(env.DB,user,'Logo reset',slot));
 }else{
  if(b.operation!=='upload')fail(400,'Choose upload or restore default.');
  const bytes=validateImage(b);
  commands.push(stmt(env.DB,'INSERT INTO files(id,mime,size,created_at) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET mime=excluded.mime,size=excluded.size,created_at=excluded.created_at',[id,b.mime,bytes.length,at]));
  for(let i=0;i<bytes.length;i+=64000)commands.push(stmt(env.DB,'INSERT INTO file_chunks(file_id,part,data) VALUES(?,?,?)',[id,i/64000,bytes.slice(i,i+64000).buffer]));
  const value='/api/branding/logo?slot='+slot+'&v='+random(8);
  commands.push(stmt(env.DB,'INSERT INTO system_settings(setting_key,setting_value,updated_at) VALUES(?,?,?) ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_at=excluded.updated_at',[slot,value,at]),auditStmt(env.DB,user,'Logo updated',slot));
 }
 await env.DB.batch(commands);return{ok:true};
}
export async function logo(env,url){
 const slot=url.searchParams.get('slot'),id=slot?'logo-'+check(slot):'terminal-logo';
 let file=await one(env.DB,'SELECT * FROM files WHERE id=?',[id]),fileId=id;
 if(!file&&['sidebar_logo','report_logo'].includes(slot)){fileId='terminal-logo';file=await one(env.DB,'SELECT * FROM files WHERE id=?',[fileId]);}
 if(!file)return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
 const chunks=await rows(env.DB,'SELECT data FROM file_chunks WHERE file_id=? ORDER BY part',[fileId]),bytes=new Uint8Array(file.size);let at=0;
 for(const chunk of chunks){const part=new Uint8Array(chunk.data);bytes.set(part,at);at+=part.length;}
 if(at!==file.size)fail(500,'Logo image is incomplete.');
 return new Response(bytes,{headers:{'Content-Type':file.mime,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}

