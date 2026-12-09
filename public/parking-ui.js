export function installParkingUI(h){
 const{S,$,$$,E,money,decimal,api,bind,dialog,fieldsForm,field,toast,table,pager}=h;
 let timer,refreshActivity=async()=>{};
 const duration=seconds=>Math.floor(seconds/3600)+'h '+Math.floor(seconds%3600/60)+'m';
 const panel=()=>'<section class="parking-panel card-panel"><div class="card-title"><h2>Parking Activity</h2><strong id="parking-active"></strong></div><div class="card-body"><p class="parking-note">The first additional ₱5 applies at exactly 3 hours, then another ₱5 at 6 hours, 9 hours, and every 3 hours after that. Payment is collected at checkout.</p><form id="parking-filter" class="parking-tools"><label>Find vehicle<input name="q" maxlength="80" placeholder="Plate, vehicle ID or ticket reference"></label><label>Status<select name="status"><option>Parked</option><option>Paid</option><option>All</option></select></label>'+(S.user.role==='Admin'?'<label>Area<select name="area_id"><option value="">All parking areas</option>'+S.catalog.areas.map(a=>'<option value="'+a.id+'">'+E(a.name)+'</option>').join('')+'</select></label>':'')+'<button type="submit">Search</button><button type="button" id="parking-refresh">Refresh</button></form><div id="parking-list"></div><p class="parking-note">Parked vehicles stay available across shifts. Earlier collection records without entry times remain unchanged.</p></div></section>';
 async function checkin(done){
  const area=S.user.assigned_module==='Parking A'?1:2,rates=S.catalog.parking_rates.filter(r=>r.area_id===area),types=[...new Set([...rates.map(r=>r.vehicle_type),'Motorcycle','Tricycle','Car','Van','Bus','Other'])];
  const defaultFee=rates[0]?.fee||S.catalog.areas.find(a=>a.id===area)?.default_fee||2000;
  const d=dialog('Vehicle Check-in','<form id="parking-checkin">'+fieldsForm(field('vehicle_type','Vehicle Type','select',types[0],types)+field('identifier_type','Vehicle Identification','select','Plate',[['Plate','Plate number'],['OtherID','Conduction sticker / temporary ID']])+field('identifier','Plate / Vehicle ID','text','',[],true,'maxlength="80"')+field('base_fee','Base Fee (₱)','number',decimal(defaultFee))+field('vehicle_notes','Vehicle Details','textarea','',[],false),'Save check-in')+'<p class="parking-note">Entry time is saved automatically. Base fee and additional time are paid at checkout.</p></form>');
  const form=$('#parking-checkin',d),key=crypto.randomUUID();form.elements.vehicle_notes.maxLength=1000;form.elements.vehicle_type.onchange=()=>{const rate=rates.find(r=>r.vehicle_type===form.elements.vehicle_type.value);if(rate)form.elements.base_fee.value=decimal(rate.fee);};
  bind(form,async b=>{const r=await api('parking/checkin','POST',{...b,shift_id:S.shift.id},key);d.close();toast('Checked in: '+r.stay.reference_no);await done();await refreshActivity();receipt(r.stay);});
 }
 async function receipt(stay){
  const paid=stay.status==='Paid',d=dialog(paid?'Parking Receipt':'Parking Entry Slip','<article class="parking-receipt"><h3>'+E(S.prefs.terminal_name||'Terminal Management System')+'</h3><p>'+E(stay.reference_no)+'</p>'+[['Vehicle',stay.identifier],['Vehicle Type',stay.vehicle_type],['Entry Time',stay.checked_in_at],...(paid?[['Exit Time',stay.checked_out_at],['Duration',duration(stay.duration_seconds)]]:[]),['Base Fee',money(stay.base_fee)],...(paid?[['Additional Fee',money(stay.surcharge)],['Total',money(stay.total)],['Payment',money(stay.payment)],['Change',money(stay.change_amount)],['Ticket',stay.lost_ticket?'Lost ticket':'Presented']]:[['Payment','Pay at checkout'],['Additional Fee','₱5 at 3 hours, ₱10 at 6 hours, ₱15 at 9 hours…']])].map(([k,v])=>'<div><span>'+E(k)+'</span><strong>'+E(v)+'</strong></div>').join('')+'</article><button type="button" id="parking-print">Print '+(paid?'receipt':'entry slip')+'</button>');
  $('#parking-print',d).onclick=()=>{document.body.classList.add('parking-printing');try{window.print();}finally{document.body.classList.remove('parking-printing');}};
 }
 async function checkout(id,done){
  let stay=(await api('parking/'+id)).stay,key=crypto.randomUUID();
  const d=dialog('Parking Checkout','<form id="parking-checkout"><div id="parking-quote"></div>'+fieldsForm(field('payment','Payment (₱)','number','')+field('lost_ticket','Customer lost the ticket','checkbox',false,[],false),'Confirm payment')+'</form>'),form=$('#parking-checkout',d);
  const paint=()=>{$('#parking-quote',d).innerHTML='<p><strong>'+E(stay.identifier)+'</strong> · '+E(stay.reference_no)+'</p>'+[['Entry Time',stay.checked_in_at],['Duration',duration(stay.duration_seconds)],['Base Fee',money(stay.base_fee)],['Additional Fee',money(stay.surcharge)],['Total Due',money(stay.total)]].map(([k,v])=>'<div class="detail-row"><span>'+E(k)+'</span><strong>'+E(v)+'</strong></div>').join('');};paint();
  bind(form,async b=>{try{const r=await api('parking/checkout','POST',{stay_id:stay.id,shift_id:S.shift.id,quote_fingerprint:stay.quote_fingerprint,payment:b.payment,lost_ticket:form.elements.lost_ticket.checked},key);d.close();toast('Paid '+money(r.stay.total)+' · Change '+money(r.stay.change_amount));await done();await refreshActivity();receipt(r.stay);}catch(e){if(e.data?.code==='quote_changed'){stay=e.data.stay;key=crypto.randomUUID();paint();}throw e;}});
 }
 async function correct(id,done){
  const stay=(await api('parking/'+id)).stay,d=dialog('Correct Parking Entry Time','<form id="parking-correction">'+fieldsForm(field('checked_in_at','Entry time (Philippine time)','datetime-local',stay.checked_in_at.replace(' ','T'),[],true,'step="1"')+field('reason','Reason for Correction','textarea'),'Save correction')+'</form>');
  $('#parking-correction [name=reason]',d).maxLength=1000;
  bind($('#parking-correction',d),async b=>{await api('parking/correct','POST',{...b,stay_id:stay.id,original_entry:stay.checked_in_at});d.close();toast('Entry time corrected; change recorded in history.');await done();});
 }
 async function history(id){
  const result=await api('parking/'+id+'/history');dialog('Parking Record History',result.history.map(a=>'<article class="parking-audit"><h3>'+E(a.action_name)+'</h3><p>'+E(a.actor_name)+' · '+E(a.created_at)+'</p>'+Object.entries(JSON.parse(a.details)).map(([k,v])=>'<div><span>'+E(k.replaceAll('_',' '))+'</span><strong>'+E(typeof v==='boolean'?(v?'Yes':'No'):v)+'</strong></div>').join('')+'</article>').join('')||'<p>No history.</p>');
 }
 async function mount(root,changed=async()=>{}){
  clearInterval(timer);let filters={},page=1;root.innerHTML=panel();
  if(S.user.role==='Admin'){
   root.querySelector('.parking-panel').classList.add('parking-time-panel');
   const title=root.querySelector('.card-title');
   title.innerHTML='<div><h2><i class="bi bi-clock-history me-2"></i>Parking Activity <span class="pt-count" id="parking-active"></span></h2><p class="pt-subtitle">Entry times stay saved even if a customer loses the ticket. Base fee + ₱5 at 3 hours, ₱10 at 6 hours, ₱15 at 9 hours.</p></div>';
   root.querySelector('.card-body>.parking-note').remove();
   const tools=root.querySelector('.parking-tools');tools.classList.add('pt-tools');
   const labels=tools.querySelectorAll('label');labels[0].classList.add('pt-grow');labels[0].firstChild.textContent='Lost ticket? Search plate, parking reference or vehicle notes';labels[0].querySelector('input').placeholder='e.g. ABC-123 or parking reference';
   labels[1].firstChild.textContent='Show';labels[2].firstChild.textContent='Parking area';tools.insertBefore(labels[2],labels[1]);
   const options=labels[1].querySelectorAll('option');['Currently Parked','Checked Out / Paid','All Parking Records'].forEach((text,i)=>{options[i].value=['Parked','Paid','All'][i];options[i].textContent=text;});
   tools.querySelectorAll('input').forEach(e=>e.classList.add('form-control'));tools.querySelectorAll('select').forEach(e=>e.classList.add('form-select'));tools.querySelectorAll('button').forEach(e=>e.classList.add('btn-clear'));
  }
  async function load(next=page){
   page=next;const r=await api('parking?'+new URLSearchParams({...filters,page}));if(!root.isConnected)return;
   $('#parking-active',root).textContent=r.active_count+' parked';
   const records=r.records.map(row=>({...row,elapsed:duration(row.duration_seconds),status_label:row.status+(row.lost_ticket?' · Lost ticket':'')}));
   $('#parking-list',root).innerHTML=table([['reference_no','Reference'],['identifier','Plate / ID'],['vehicle_type','Vehicle'],['area_name','Area'],['checked_in_at','Entry Time'],['elapsed','Duration'],['base_fee','Base Fee','money'],['surcharge','Additional Fee','money'],['total','Total','money'],['status_label','Status']],records,row=>'<button type="button" data-parking-print="'+row.id+'">'+(row.status==='Paid'?'Receipt':'Entry slip')+'</button>'+(S.user.role==='Staff'&&row.status==='Parked'?'<button type="button" data-parking-checkout="'+row.id+'">Checkout</button>':'')+(S.user.role==='Admin'?'<button type="button" data-parking-history="'+row.id+'">History</button>'+(row.status==='Parked'?'<button type="button" data-parking-correct="'+row.id+'">Correct time</button>':''):'') )+pager(r);if(S.user.role==='Admin'){const t=$('#parking-list table',root);t.classList.add('pt-table');const heads=t.querySelectorAll('th');heads[0].textContent='Parking Reference';heads[1].textContent='Plate / Vehicle ID';const pg=$('#parking-list .pagination',root);pg.classList.add('pt-pagination');$$('button',pg).forEach(e=>e.classList.add('btn-clear'));$$('.actions button',root).forEach(e=>e.classList.add('pt-action'));}
   $$('[data-page]',root).forEach(b=>b.onclick=()=>load(Number(b.dataset.page)).catch(e=>toast(e.message)));
   $$('[data-parking-print]',root).forEach(b=>b.onclick=()=>api('parking/'+b.dataset.parkingPrint).then(r=>receipt(r.stay)).catch(e=>toast(e.message)));
   $$('[data-parking-checkout]',root).forEach(b=>b.onclick=()=>checkout(b.dataset.parkingCheckout,async()=>{await load();await changed();}).catch(e=>toast(e.message)));
   $$('[data-parking-correct]',root).forEach(b=>b.onclick=()=>correct(b.dataset.parkingCorrect,()=>load()).catch(e=>toast(e.message)));
   $$('[data-parking-history]',root).forEach(b=>b.onclick=()=>history(b.dataset.parkingHistory).catch(e=>toast(e.message)));
  }
  refreshActivity=()=>root.isConnected?load():Promise.resolve();
  bind($('#parking-filter',root),async b=>{filters=b;await load(1);});$('#parking-refresh',root).onclick=()=>load().catch(e=>toast(e.message));
  await load();timer=setInterval(()=>{if(!root.isConnected){clearInterval(timer);return;}if(!document.hidden&&!$('#dialog').open)load().catch(()=>{});},30000);
  return{refresh:()=>load()};
 }
 return{mount,checkin,receipt};
}

