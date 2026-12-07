/* Conecta la PWA con el backend. Si CONFIG.apiUrl está vacío, la app sigue en modo local. */
(()=>{if(!CONFIG.apiUrl)return;
const A=CONFIG.apiUrl.replace(/\/$/,'')+'/api',tk=()=>ld('token',null);
const api=async(p,o={})=>{let r;try{r=await fetch(A+p,{...o,headers:{'Content-Type':'application/json',...(tk()?{Authorization:'Bearer '+tk()}:{})}})}catch{throw new Error('Sin conexión con el servidor')}
const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||'Error del servidor');return j};

const ST={pendiente:['⏳','Pendiente','Recibimos tu pedido, pronto lo confirmamos.'],pagado:['💳','Pagado','Pago confirmado. Pronto lo preparamos.'],preparando:['👩‍🍳','Preparando','Estamos preparando tu pedido.'],listo:['🎉','Listo','¡Tu pedido está listo!'],entregado:['✅','Entregado','¡Buen provecho!'],cancelado:['❌','Cancelado','Este pedido fue cancelado.']};
let prev={};
async function loadOrd(){if(!tk())return;try{const o=await api('/orders');
o.forEach(x=>{if(prev[x.id]&&prev[x.id]!==x.status&&ST[x.status])toast(`Pedido #${x.id}: ${ST[x.status][1]}`);prev[x.id]=x.status});
$('#ordL').innerHTML=o.map(x=>{const s=ST[x.status]||ST.pendiente,can=x.left>0&&['pendiente','pagado'].includes(x.status);
return `<div class="oc"><b>#${x.id}</b> · ${new Date(x.created.replace(' ','T')+'Z').toLocaleString('es-MX',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})} · <b>${$$m(x.total)}</b><br>
<span class="st ${x.status}">${s[0]} ${s[1]}</span> <small>${s[2]}</small><br><small>${x.items.map(i=>`${i.qty}× ${i.name}${i.opts?' ('+i.opts+')':''}`).join(', ')}</small>
${can?`<br><button class="btn ghost" data-c="${x.id}" data-end="${Date.now()+x.left*1000}">Cancelar pedido</button>`:''}${x.status==='cancelado'&&x.paid_online?'<br><small>Te contactaremos para tu reembolso.</small>':''}</div>`}).join('')||'<p>Aún no tienes pedidos.</p>';
$$('[data-c]').forEach(b=>b.onclick=async()=>{if(!confirm('¿Cancelar este pedido?'))return;try{await api('/orders/'+b.dataset.c+'/cancel',{method:'POST'});toast('Pedido cancelado')}catch(e){toast(e.message)}loadOrd()})}catch{}}
setInterval(()=>$$('[data-end]').forEach(b=>{const s=Math.ceil((b.dataset.end-Date.now())/1000);if(s<=0)b.remove();else b.textContent=`Cancelar pedido (${Math.floor(s/60)}:${String(s%60).padStart(2,'0')})`}),1000);
setInterval(()=>{if(tk()&&!document.hidden)loadOrd()},20000);
$('#bOrd').onclick=()=>{open('#oOrd');loadOrd()};

api('/menu').then(m=>{MENU.splice(0,MENU.length,...m.map(x=>({id:x.id,n:x.name,c:x.cat,p:x.price,e:x.emoji,bg:x.color,d:x.descr,img:x.img,o:x.opts,so:x.sold_out||(x.opts||[]).some(g=>g.req&&g.ch.every(c=>c.so))})));drawGrid();drawCart()}).catch(()=>{});

$('#fAcc').onsubmit=async e=>{e.preventDefault();const M=$('#aM');
try{const j=await api(mode==='sign'?'/auth/signup':'/auth/login',{method:'POST',body:JSON.stringify({name:$('#an').value.trim(),email:$('#ae').value.trim(),password:$('#ap').value})});
sv('token',j.token);sv('me',j.user);M.classList.remove('on');e.target.reset();drawAcc();toast('Sesión iniciada')}
catch(x){M.textContent=x.message;M.classList.add('on')}};
$('#bOut').onclick=()=>{localStorage.removeItem('token');localStorage.removeItem('me');drawAcc()};
const panel=()=>{const u=me(),a=$('#bPanel');if(u&&['staff','admin'].includes(u.role)){if(!a){const l=document.createElement('a');l.id='bPanel';l.className='btn or';l.href='admin.html';l.textContent='Abrir panel de pedidos';l.style.cssText='display:inline-block;margin:.8rem .5rem 0 0;text-decoration:none';$('#accOut').insertBefore(l,$('#bOut'))}}else if(a)a.remove()};
const d0=drawAcc;drawAcc=function(){d0();panel();$('#bOrd').hidden=!(tk()&&me());if(tk()&&me())loadOrd();if(tk()&&me())api('/orders').then(o=>{$('#ords').innerHTML=o.length?o.slice(0,5).map(x=>`<div class="row"><span class="n">${new Date(x.created).toLocaleDateString('es-MX')} · ${x.status}</span><b>${$$m(x.total)}</b></div>`).join(''):'<p>Aún no tienes pedidos.</p>'}).catch(()=>{})};
drawAcc();

$('#fPay').onsubmit=async e=>{e.preventDefault();const B=$('#bPay'),M=$('#pMsg'),pm=document.querySelector('[name=pm]:checked').value;
B.disabled=true;M.textContent='Enviando tu pedido…';M.classList.add('on');
try{const j=await api('/orders',{method:'POST',body:JSON.stringify({name:$('#pn').value,phone:$('#pt').value,delivery:$('#pe').value,address:$('#pd').value,pay:pm,items:cart.map(l=>({id:l.id,qty:l.q,sel:l.sel}))})});
cart=[];sv('cart2',cart);drawCart();
if(j.url){location.href=j.url;return}
M.textContent=`¡Pedido #${j.id} recibido! Total ${$$m(j.total)}. Te contactaremos por WhatsApp.${tk()?'':' Crea una cuenta para seguir tu pedido y poder cancelarlo.'}`;setTimeout(()=>{close();if(tk()){open('#oOrd');loadOrd()}},tk()?2000:4000)}
catch(x){M.textContent=x.message}B.disabled=false};

const p=new URLSearchParams(location.search).get('pago');
if(p){history.replaceState(null,'',location.pathname);toast(p==='ok'?'¡Pago aprobado! Gracias por tu pedido':p==='pendiente'?'Tu pago está pendiente de confirmación':'El pago no se completó')}
})();
