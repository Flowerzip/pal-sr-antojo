require('dotenv').config();
const express=require('express'),cors=require('cors'),helmet=require('helmet'),rateLimit=require('express-rate-limit');
const Database=require('better-sqlite3'),bcrypt=require('bcryptjs'),jwt=require('jsonwebtoken');
const {PORT=3000,JWT_SECRET,STAFF_CODE,OWNER_CODE,FRONTEND_ORIGIN='',PUBLIC_API_URL='',MP_ACCESS_TOKEN,DB_PATH='./data.db'}=process.env;
if(!JWT_SECRET||JWT_SECRET.length<16)throw new Error('Define JWT_SECRET (16+ caracteres) en .env');
const FRONT=FRONTEND_ORIGIN.split(',')[0].replace(/\/$/,'');

const OFFN=isNaN(parseFloat(process.env.TZ_OFFSET))?-6:parseFloat(process.env.TZ_OFFSET),OFF=OFFN+' hours'; // zona horaria del negocio (Veracruz = -6)
const db=new Database(DB_PATH);db.pragma('journal_mode=WAL');db.pragma('foreign_keys=ON');
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,name TEXT NOT NULL,email TEXT UNIQUE NOT NULL,hash TEXT NOT NULL,created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS menu(id INTEGER PRIMARY KEY,name TEXT,cat TEXT,price INTEGER,emoji TEXT,color TEXT,descr TEXT,active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY,user_id INTEGER REFERENCES users(id),name TEXT,phone TEXT,delivery TEXT,address TEXT,pay TEXT,total INTEGER,status TEXT DEFAULT 'pendiente',mp_payment_id TEXT,created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS order_items(order_id INTEGER REFERENCES orders(id),menu_id INTEGER,name TEXT,price INTEGER,qty INTEGER);
CREATE TABLE IF NOT EXISTS opt_soldout(menu_id INTEGER,g TEXT,n TEXT,PRIMARY KEY(menu_id,g,n));`);
if(!db.prepare('PRAGMA table_info(users)').all().some(c=>c.name==='role'))db.exec("ALTER TABLE users ADD COLUMN role TEXT DEFAULT 'cliente'");
for(const [t,c,d] of [['menu','opts','TEXT'],['menu','img','TEXT'],['order_items','opts','TEXT'],['menu','sold_out','INTEGER DEFAULT 0'],['menu','cost','INTEGER DEFAULT 0'],['order_items','cost','INTEGER DEFAULT 0']])if(!db.prepare(`PRAGMA table_info(${t})`).all().some(x=>x.name===c))db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${d}`);
{const M=require('./menu.json'),ins=db.prepare('INSERT OR IGNORE INTO menu(id,name,cat,price,emoji,color,descr) VALUES(@id,@name,@cat,@price,@emoji,@color,@descr)'),
 upd=db.prepare('UPDATE menu SET name=@name,cat=@cat,emoji=@emoji,color=@color,descr=@descr,img=@img,opts=@opts WHERE id=@id');
 db.transaction(()=>{M.forEach(x=>{ins.run(x);upd.run({...x,img:x.img||null,opts:JSON.stringify(x.opts||[])})});
  db.prepare(`UPDATE menu SET active=0 WHERE id NOT IN (${M.map(x=>x.id).join(',')})`).run()})()} // los precios que edites en el panel se conservan

const app=express();
app.set('trust proxy',1);
app.use(helmet());
app.use(cors({origin:FRONTEND_ORIGIN.split(',').map(s=>s.trim()).filter(Boolean)}));
app.use(express.json({limit:'50kb'}));
app.use('/api',rateLimit({windowMs:60_000,limit:120}));
const strict=rateLimit({windowMs:15*60_000,limit:20,message:{error:'Demasiados intentos. Espera unos minutos.'}});

const sign=u=>jwt.sign({id:u.id},JWT_SECRET,{expiresIn:'30d'});
const optAuth=(req,_r,next)=>{try{req.uid=jwt.verify((req.headers.authorization||'').slice(7),JWT_SECRET).id}catch{}next()};
const needAuth=(req,res,next)=>optAuth(req,res,()=>req.uid?next():res.status(401).json({error:'Inicia sesión'}));
const role=(...rs)=>(req,res,next)=>optAuth(req,res,()=>{const u=req.uid&&db.prepare('SELECT role FROM users WHERE id=?').get(req.uid);u&&rs.includes(u.role)?(req.role=u.role,next()):res.status(403).json({error:'No autorizado'})});
const str=(v,max)=>String(v??'').trim().slice(0,max);

// Opciones agotadas (sabores, aderezos, etc.) de cada producto
const optOut=id=>new Set(db.prepare('SELECT g,n FROM opt_soldout WHERE menu_id=?').all(id).map(r=>r.g+'|'+r.n));
const withOpts=x=>{const s=optOut(x.id);return JSON.parse(x.opts||'[]').map(g=>({...g,ch:g.ch.map(c=>({...c,so:s.has(g.g+'|'+c.n)?1:0}))}))};
app.get('/api/health',(_q,r)=>r.json({ok:true}));
app.get('/api/menu',(_q,r)=>r.json(db.prepare('SELECT id,name,cat,price,emoji,color,descr,img,opts,sold_out FROM menu WHERE active=1').all().map(x=>({...x,opts:withOpts(x)}))));

app.post('/api/auth/signup',strict,async(req,res)=>{
  const name=str(req.body.name,60),email=str(req.body.email,120).toLowerCase(),pw=String(req.body.password||'');
  if(!name||!/^\S+@\S+\.\S+$/.test(email)||pw.length<6)return res.status(400).json({error:'Revisa nombre, correo y contraseña (mínimo 6 caracteres)'});
  if(db.prepare('SELECT 1 FROM users WHERE email=?').get(email))return res.status(409).json({error:'Ese correo ya tiene cuenta. Inicia sesión.'});
  const code=str(req.body.code,60);let rol='cliente';
  if(code){if(OWNER_CODE&&code===OWNER_CODE)rol='admin';else if(STAFF_CODE&&code===STAFF_CODE)rol='staff';else return res.status(400).json({error:'Código de registro inválido'})}
  const id=db.prepare('INSERT INTO users(name,email,hash,role) VALUES(?,?,?,?)').run(name,email,await bcrypt.hash(pw,10),rol).lastInsertRowid;
  res.json({token:sign({id}),user:{name,email,role:rol}});
});
app.post('/api/auth/login',strict,async(req,res)=>{
  const email=str(req.body.email,120).toLowerCase(),u=db.prepare('SELECT * FROM users WHERE email=?').get(email);
  if(!u||!(await bcrypt.compare(String(req.body.password||''),u.hash)))return res.status(401).json({error:'Correo o contraseña incorrectos'});
  res.json({token:sign(u),user:{name:u.name,email:u.email,role:u.role}});
});

app.get('/api/orders',needAuth,(req,res)=>{
  const it=db.prepare('SELECT name,qty,opts FROM order_items WHERE order_id=?');
  res.json(db.prepare(`SELECT id,total,pay,status,created,delivery,mp_payment_id IS NOT NULL AS paid_online,MAX(0,300-CAST((julianday('now')-julianday(created))*86400 AS INTEGER)) AS left FROM orders WHERE user_id=? ORDER BY id DESC LIMIT 15`).all(req.uid).map(o=>({...o,items:it.all(o.id)})));
});
// El cliente puede cancelar su pedido durante 5 minutos, mientras siga pendiente o pagado
app.post('/api/orders/:id/cancel',needAuth,(req,res)=>{
  const o=db.prepare("SELECT status,(julianday('now')-julianday(created))*86400 AS age FROM orders WHERE id=? AND user_id=?").get(+req.params.id,req.uid);
  if(!o)return res.status(404).json({error:'Pedido no encontrado'});
  if(!['pendiente','pagado'].includes(o.status))return res.status(409).json({error:'Este pedido ya no se puede cancelar'});
  if(o.age>300)return res.status(409).json({error:'Pasaron más de 5 minutos. Escríbenos por WhatsApp.'});
  db.prepare("UPDATE orders SET status='cancelado' WHERE id=?").run(+req.params.id);res.json({ok:true});
});

app.post('/api/orders',optAuth,async(req,res)=>{
  const b=req.body||{},pay=['tarjeta','efectivo','transferencia'].includes(b.pay)?b.pay:null;
  const name=str(b.name,60),phone=str(b.phone,20),delivery=b.delivery==='domicilio'?'domicilio':'recoger',address=str(b.address,200);
  if(!name||phone.replace(/\D/g,'').length<10||!pay||(delivery==='domicilio'&&!address)||!Array.isArray(b.items)||!b.items.length||b.items.length>30)
    return res.status(400).json({error:'Revisa tus datos de contacto, entrega y pago'});
  if(pay==='tarjeta'&&!MP_ACCESS_TOKEN)return res.status(503).json({error:'El pago con tarjeta no está disponible por ahora. Elige otra forma de pago.'});
  const get=db.prepare('SELECT * FROM menu WHERE id=? AND active=1'),lines=[];
  for(const it of b.items){const m=get.get(+it.id),q=Math.floor(+it.qty);
    if(!m||!(q>=1&&q<=50))return res.status(400).json({error:'Un producto de tu carrito ya no está disponible'});
    if(m.sold_out)return res.status(409).json({error:m.name+' está agotado por hoy'});
    const out=optOut(m.id),sel=it.sel&&typeof it.sel==='object'?it.sel:{},txt=[];let extra=0;
    for(const [gi,g] of JSON.parse(m.opts||'[]').entries()){
      const a=Array.isArray(sel[gi])?[...new Set(sel[gi].map(Number))]:[];
      if((g.req&&!a.length)||a.length>(g.max||1)||a.some(c=>!g.ch[c]))return res.status(400).json({error:'Revisa las opciones de '+m.name});
      const bad=a.find(c=>out.has(g.g+'|'+g.ch[c].n));if(bad!==undefined)return res.status(409).json({error:g.ch[bad].n+' está agotado por hoy'});
      extra+=a.reduce((s,c)=>s+(g.ch[c].p||0),0);if(a.length)txt.push(g.g+': '+a.map(c=>g.ch[c].n).join(', '))}
    lines.push({m,q,price:m.price+extra,opts:txt.join(' · ')})}
  const total=lines.reduce((s,l)=>s+l.price*l.q,0); // el precio siempre se calcula en el servidor
  const id=db.transaction(()=>{
    const oid=db.prepare('INSERT INTO orders(user_id,name,phone,delivery,address,pay,total) VALUES(?,?,?,?,?,?,?)').run(req.uid||null,name,phone,delivery,address,pay,total).lastInsertRowid;
    const li=db.prepare('INSERT INTO order_items(order_id,menu_id,name,price,qty,opts,cost) VALUES(?,?,?,?,?,?,?)');
    lines.forEach(l=>li.run(oid,l.m.id,l.m.name,l.price,l.q,l.opts,l.m.cost||0));return oid})();
  if(pay!=='tarjeta')return res.json({id,total,status:'pendiente'});
  try{
    const r=await fetch('https://api.mercadopago.com/checkout/preferences',{method:'POST',
      headers:{Authorization:'Bearer '+MP_ACCESS_TOKEN,'Content-Type':'application/json'},
      body:JSON.stringify({items:lines.map(l=>({title:l.m.name+(l.opts?' ('+l.opts+')':''),quantity:l.q,unit_price:l.price,currency_id:'MXN'})),
        external_reference:String(id),notification_url:PUBLIC_API_URL+'/api/webhook/mp',auto_return:'approved',
        back_urls:{success:FRONT+'/?pago=ok',pending:FRONT+'/?pago=pendiente',failure:FRONT+'/?pago=error'}})});
    const j=await r.json();if(!j.init_point)throw new Error(JSON.stringify(j));
    res.json({id,total,url:j.init_point});
  }catch(e){console.error('MP',e.message);db.prepare("UPDATE orders SET status='error_pago' WHERE id=?").run(id);
    res.status(502).json({error:'No pudimos iniciar el pago. Intenta de nuevo.'})}
});

// Mercado Pago avisa aquí; confirmamos consultando su API (no confiamos en el cuerpo)
app.post('/api/webhook/mp',async(req,res)=>{
  res.sendStatus(200);
  try{
    const pid=req.body?.data?.id||req.query['data.id'];
    if(!pid||(req.body?.type||req.query.type)!=='payment')return;
    const p=await(await fetch('https://api.mercadopago.com/v1/payments/'+encodeURIComponent(pid),{headers:{Authorization:'Bearer '+MP_ACCESS_TOKEN}})).json();
    if(p.status==='approved'&&p.external_reference)
      db.prepare("UPDATE orders SET status='pagado',mp_payment_id=? WHERE id=? AND pay='tarjeta'").run(String(pid),+p.external_reference);
  }catch(e){console.error('webhook',e.message)}
});

// Panel del dueño
app.get('/api/admin/orders',role('staff','admin'),(_q,res)=>{
  const o=db.prepare(`SELECT *,date(created,'${OFF}')=date('now','${OFF}') AS today FROM orders ORDER BY id DESC LIMIT 100`).all(),it=db.prepare('SELECT name,qty,opts FROM order_items WHERE order_id=?');
  res.json(o.map(x=>({...x,items:it.all(x.id)})));
});
app.patch('/api/admin/orders/:id',role('staff','admin'),(req,res)=>{
  const s=req.body.status;if(!['pendiente','pagado','preparando','listo','entregado','cancelado'].includes(s))return res.status(400).json({error:'Estado inválido'});
  db.prepare('UPDATE orders SET status=? WHERE id=?').run(s,+req.params.id);res.json({ok:true});
});

app.get('/api/me',needAuth,(req,res)=>{const u=db.prepare('SELECT name,email,role FROM users WHERE id=?').get(req.uid);u?res.json(u):res.status(401).json({error:'Sesión inválida'})});
app.get('/api/admin/menu',role('staff','admin'),(req,res)=>res.json(db.prepare('SELECT id,name,price,cost,emoji,active,sold_out,opts FROM menu WHERE opts IS NOT NULL').all()
  .map(x=>{const opts=withOpts(x);return req.role==='admin'?{...x,opts}:{id:x.id,name:x.name,emoji:x.emoji,active:x.active,sold_out:x.sold_out,opts}})));
app.patch('/api/admin/menu/:id/soldout',role('staff','admin'),(req,res)=>{db.prepare('UPDATE menu SET sold_out=? WHERE id=?').run(req.body.sold_out?1:0,+req.params.id);res.json({ok:true})});
app.patch('/api/admin/menu/:id/option',role('staff','admin'),(req,res)=>{
  const m=db.prepare('SELECT opts FROM menu WHERE id=?').get(+req.params.id),g=str(req.body.g,60),n=str(req.body.n,80);
  if(!m||!JSON.parse(m.opts||'[]').some(x=>x.g===g&&x.ch.some(c=>c.n===n)))return res.status(400).json({error:'Opción no encontrada'});
  req.body.sold_out?db.prepare('INSERT OR IGNORE INTO opt_soldout VALUES(?,?,?)').run(+req.params.id,g,n):db.prepare('DELETE FROM opt_soldout WHERE menu_id=? AND g=? AND n=?').run(+req.params.id,g,n);
  res.json({ok:true})});
app.patch('/api/admin/menu/:id',role('admin'),(req,res)=>{const p=Math.round(+req.body.price),c=Math.round(+req.body.cost)||0;
  if(!(p>=1&&p<=5000)||c<0||c>5000)return res.status(400).json({error:'Precio o costo inválido'});
  db.prepare('UPDATE menu SET price=?,cost=?,active=? WHERE id=?').run(p,c,req.body.active?1:0,+req.params.id);res.json({ok:true})});

// Resumen del negocio (solo dueño). Ventas = pedidos no cancelados.
app.get('/api/admin/stats',role('admin'),(_q,res)=>{
  const ok="o.status NOT IN ('cancelado','error_pago')",td=`date(o.created,'${OFF}')=date('now','${OFF}')`,wk=`date(o.created,'${OFF}')>=date('now','${OFF}','-6 days')`,g=sql=>db.prepare(sql).all();
  const T=g(`SELECT COUNT(*) n,COALESCE(SUM(o.total),0) rev FROM orders o WHERE ${ok} AND ${td}`)[0];
  const C=g(`SELECT COALESCE(SUM(i.cost*i.qty),0) c FROM order_items i JOIN orders o ON o.id=i.order_id WHERE ${ok} AND ${td}`)[0].c;
  const hours=g(`SELECT CAST(strftime('%H',datetime(o.created,'${OFF}')) AS INTEGER) h,COUNT(*) n FROM orders o WHERE ${ok} AND ${td} GROUP BY h`);
  const dm=Object.fromEntries(g(`SELECT date(o.created,'${OFF}') d,COUNT(*) n,SUM(o.total) rev FROM orders o WHERE ${ok} AND ${wk} GROUP BY d`).map(x=>[x.d,x]));
  const base=Date.now()+OFFN*36e5,days=[...Array(7)].map((_,k)=>{const d=new Date(base-(6-k)*864e5).toISOString().slice(0,10);return{d,n:dm[d]?.n||0,rev:dm[d]?.rev||0}});
  res.json({orders:T.n,revenue:T.rev,profit:T.rev-C,costsSet:g('SELECT COUNT(*) n FROM menu WHERE cost>0')[0].n>0,hours,days,
    top:g(`SELECT i.name,SUM(i.qty) v FROM order_items i JOIN orders o ON o.id=i.order_id WHERE ${ok} AND ${wk} GROUP BY i.name ORDER BY v DESC LIMIT 5`),
    pay:g(`SELECT o.pay name,COUNT(*) v FROM orders o WHERE ${ok} AND ${wk} GROUP BY o.pay`)});
});

app.use((e,_q,res,_n)=>{console.error(e);res.status(500).json({error:'Error del servidor'})});
app.listen(PORT,()=>console.log('API lista en :'+PORT));
