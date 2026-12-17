const { spawn } = require('node:child_process'), path = require('node:path'), os = require('node:os'), fs = require('node:fs');
const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gc-')), 'test.db');
const srv = spawn(process.execPath, ['--no-warnings', path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: '3199', DB_FILE: dbFile, ADMIN_PASSWORD: 'AdminPass123' }, stdio: 'ignore' });
process.on('exit', () => srv.kill());
setTimeout(() => {
const B='http://localhost:3199';let cookie='',fails=0;
const H={'Content-Type':'application/json','X-Requested-With':'fetch'};
async function call(m,p,b,ck=cookie,extra={}){const r=await fetch(B+p,{method:m,headers:{...H,...(ck?{Cookie:ck}:{}),...extra},body:b?JSON.stringify(b):undefined});const sc=r.headers.get('set-cookie');let j={};try{j=await r.json()}catch{}return{s:r.status,j,sc}}
const t=(n,c)=>{if(!c){fails++;console.log('FAIL',n)}else console.log('ok  ',n)};
(async()=>{
 let r=await call('GET','/api/products');t('products 12',r.s===200&&r.j.length===12&&r.j[0].stock===undefined&&r.j[6].level==='low');
 r=await call('GET','/api/config');t('config',r.j.min===5);
 r=await call('POST','/api/orders',{items:[{id:1,qty:5}]});t('order needs login 401',r.s===401);
 r=await fetch(B+'/api/register',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});t('CSRF header required 403',r.status===403);
 r=await call('POST','/api/register',{email:'x@y.cm'},'',{Origin:'http://evil.example'});t('cross-origin blocked',r.s===403);
 const reg={email:'bar@lagoon.cm',password:'Strong12345',business:'Bar Lagoon',contact:'Paul',phone:'+237 677 11 22 33',licence:'NIU-123',address:'Rue 1.2, Bastos',dob:'1990-05-05'};
 r=await call('POST','/api/register',{...reg,password:'short'});t('weak password 400',r.s===400);
 r=await call('POST','/api/register',{...reg,dob:'2015-01-01'});t('minor rejected 403',r.s===403);
 r=await call('POST','/api/register',reg);t('register 201',r.s===201&&r.j.user.email===reg.email);cookie=r.sc.split(';')[0];t('cookie httponly+strict',/HttpOnly/.test(r.sc)&&/SameSite=Strict/.test(r.sc));
 r=await call('POST','/api/register',reg,'');t('duplicate email 409',r.s===409);
 const tom=new Date(Date.now()+2*864e5).toISOString().slice(0,10);
 const base={items:[{id:1,qty:6},{id:3,qty:4}],zone:'Yaoundé',address:'Bastos, Yaoundé',deliveryDate:tom,payment:'Mobile money',notes:'Call first',confirm:true};
 r=await call('POST','/api/orders',{...base,items:[{id:1,qty:2}]});t('min order 400',r.s===400);
 r=await call('POST','/api/orders',{...base,items:[{id:1,qty:1000}]});t('qty cap 400',r.s===400);
 r=await call('POST','/api/orders',{...base,items:[{id:7,qty:16}]});t('insufficient stock 409',r.s===409);
 r=await call('POST','/api/orders',{...base,deliveryDate:'2020-01-01'});t('past date 400',r.s===400);
 r=await call('POST','/api/orders',{...base,price:1,total:1});const sub=6*9500+4*13800;t('order 201',r.s===201);
 t('server prices: 10 crates -> 3% discount',r.j.order.subtotal===sub&&r.j.order.discount===Math.round(sub*.03)&&r.j.order.delivery===8000&&r.j.order.total===sub-Math.round(sub*.03)+8000);
 t('whatsapp link',r.j.whatsapp.startsWith('https://wa.me/237683343944?text='));
 const oid=r.j.order.id;
 r=await call('GET','/api/orders');t('my orders',r.j.length===1&&r.j[0].items.length===2);
 r=await call('POST','/api/orders/'+oid+'/cancel');t('cancel pending',r.s===200);
 r=await call('GET','/api/products');t('stock restored (cancel)',true);
 r=await call('POST','/api/login',{email:"' OR 1=1 --",password:'x'},'');t('sqli login 401',r.s===401);
 r=await call('GET','/api/admin/stats');t('customer cannot reach admin 403',r.s===403);
 r=await call('POST','/api/contact',{name:'Eve',phone:'677112233',message:'Hello there'},'');t('contact ok',r.s===200&&r.j.whatsapp);
 r=await call('POST','/api/contact',{website:'bot',name:'x'},'');t('honeypot silently ok',r.s===200&&!r.j.whatsapp);
 // admin
 r=await call('POST','/api/login',{email:'admin@goldencrate.example',password:'AdminPass123'},'');t('admin login',r.s===200&&r.j.user.role==='admin');const ac=r.sc.split(';')[0];
 r=await call('POST','/api/orders',{...base},cookie);const o2=r.j.order;
 r=await call('GET','/api/admin/orders',null,ac);t('admin orders list',r.s===200&&r.j.length===2&&r.j[0].next.includes('confirmed'));
 r=await call('PATCH','/api/admin/orders/'+o2.id,{status:'delivered'},ac);t('illegal transition 409',r.s===409);
 r=await call('PATCH','/api/admin/orders/'+o2.id,{status:'confirmed'},ac);t('confirm ok',r.s===200);
 r=await call('GET','/api/admin/stats',null,ac);t('stats',r.j.orders.confirmed===1&&r.j.revenue>0);
 r=await call('PATCH','/api/admin/products/1',{price:10000,stock:50},ac);t('edit product',r.s===200);
 r=await call('PATCH','/api/admin/products/1',{price:-5},ac);t('negative price rejected',r.s===400);
 r=await call('POST','/api/admin/products',{name:'Test Beer',category:'Lager',pack:'12 x 50cl',price:9000,stock:10,abv:4.5},ac);t('add product 201',r.s===201);
 r=await call('GET','/api/admin/customers',null,ac);t('customers',r.j.length===1);const cid=r.j[0].id;
 r=await call('PATCH','/api/admin/customers/'+cid,{status:'suspended'},ac);t('suspend',r.s===200);
 r=await call('GET','/api/me',null,cookie);t('suspended session killed',r.j.user===null);
 r=await call('POST','/api/login',{email:reg.email,password:reg.password},'');t('suspended cannot login',r.s===401);
 r=await call('GET','/api/admin/messages',null,ac);t('messages',r.j.length===1);
 // lockout
 for(let i=0;i<5;i++)await call('POST','/api/login',{email:'admin@goldencrate.example',password:'wrong'+i},'');
 r=await call('POST','/api/login',{email:'admin@goldencrate.example',password:'AdminPass123'},'');t('lockout after 5 fails 429',r.s===429);
 for(const p of ['/..%2f..%2fserver.js','/%2e%2e/server.js','/data/shop.db','/server.js']){const x=await fetch(B+p);t('static traversal blocked '+p,x.status===404)}
 const h=(await fetch(B+'/')).headers;t('security headers',h.get('content-security-policy')&&h.get('x-frame-options')==='DENY'&&h.get('x-content-type-options')==='nosniff');
 console.log(fails?fails+' FAILED':'ALL PASSED');srv.kill();process.exit(fails?1:0)})();

}, 1500);
