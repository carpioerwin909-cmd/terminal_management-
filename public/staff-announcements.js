export function mountStaffAnnouncements(root,load){
 let stopped=false,busy=false;
 async function refresh(){if(stopped||busy)return;if(!root.isConnected){stopped=true;clearInterval(timer);return;}busy=true;try{
 const records=await load();if(stopped||!root.isConnected)return;root.replaceChildren();const heading=document.createElement('h2');heading.textContent='Announcements from Admin';root.appendChild(heading);
 if(!records.length){const p=document.createElement('p');p.textContent='No active announcements.';root.appendChild(p);}
 records.forEach(a=>{const article=document.createElement('article'),title=document.createElement('h3'),message=document.createElement('p'),date=document.createElement('small');title.textContent=a.title;message.textContent=a.message;date.textContent=a.created_at;article.append(title,message,date);root.appendChild(article);});
 }catch{if(!root.querySelector('h2'))root.textContent='Announcements are temporarily unavailable. Retrying automatically…';}finally{busy=false;}}
 const timer=setInterval(()=>{if(!document.hidden)refresh();},30000);refresh();return()=>{stopped=true;clearInterval(timer);};
}
document.querySelectorAll('[data-staff-announcements-url]').forEach(root=>mountStaffAnnouncements(root,async()=>{const r=await fetch(root.dataset.staffAnnouncementsUrl,{credentials:'same-origin',cache:'no-store'});if(!r.ok)throw Error('Unavailable');return(await r.json()).announcements;}));

