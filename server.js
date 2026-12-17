'use strict';
/* Golden Crate Wholesale: zero-dependency Node.js server (needs Node 22.13+ for node:sqlite). */
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const env = process.env;
const CFG = {
  port: +env.PORT || 3000, host: env.HOST || '0.0.0.0',
  name: env.BUSINESS_NAME || 'Golden Crate Wholesale',
  wa: (env.WHATSAPP_NUMBER || '237683343944').replace(/\D/g, ''),
  email: env.CONTACT_EMAIL || 'orders@goldencrate.example',
  min: +env.MIN_CRATES || 5, prod: env.NODE_ENV === 'production', proxy: env.TRUST_PROXY === '1',
  dbFile: env.DB_FILE || path.join(__dirname, 'data', 'shop.db'),
};
const ZONES = { 'Yaoundé': 8000, 'Douala': 8000, 'Buea / Limbe': 15000, 'Bafoussam': 15000, 'Other region (quote)': 0 };
const TIERS = [[50, .08], [25, .05], [10, .03]];
const PAYMENTS = ['Mobile money', 'Bank transfer', 'Cash on delivery', 'Credit terms (approved accounts)'];
const NEXT = { pending: ['confirmed', 'cancelled'], confirmed: ['dispatched', 'cancelled'], dispatched: ['delivered', 'cancelled'], delivered: [], cancelled: [] };
const LOW_STOCK = 20, FREE_DELIVERY_FROM = 30, SESS_MS = 7 * 864e5;

/* ---------- database ---------- */
fs.mkdirSync(path.dirname(CFG.dbFile), { recursive: true });
const db = new DatabaseSync(CFG.dbFile);
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, pass_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'customer',
  business TEXT, contact TEXT, phone TEXT, licence TEXT, address TEXT, dob TEXT, status TEXT NOT NULL DEFAULT 'active', failed INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL, abv REAL NOT NULL, pack TEXT NOT NULL, price INTEGER NOT NULL CHECK(price>=0), stock INTEGER NOT NULL CHECK(stock>=0), description TEXT, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS orders(id INTEGER PRIMARY KEY, ref TEXT UNIQUE NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id), status TEXT NOT NULL DEFAULT 'pending', zone TEXT, address TEXT, delivery_date TEXT, payment TEXT, notes TEXT,
  crates INTEGER, subtotal INTEGER, discount INTEGER, delivery INTEGER, total INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS order_items(id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE, product_id INTEGER NOT NULL, name TEXT, pack TEXT, unit_price INTEGER, qty INTEGER);
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, name TEXT, phone TEXT, message TEXT, handled INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, at INTEGER NOT NULL, user_id INTEGER, action TEXT, detail TEXT, ip TEXT);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id); CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);`);
const one = (s, ...a) => db.prepare(s).get(...a), all = (s, ...a) => db.prepare(s).all(...a), run = (s, ...a) => db.prepare(s).run(...a);
function tx(fn) { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } }
const audit = (u, action, detail, ip) => run('INSERT INTO audit(at,user_id,action,detail,ip) VALUES(?,?,?,?,?)', Date.now(), u ? u.id : null, action, String(detail || '').slice(0, 300), ip);

/* ---------- helpers ---------- */
class HttpError extends Error { constructor(s, m) { super(m); this.status = s; } }
const bad = (m, s = 400) => new HttpError(s, m);
const clean = (v, max = 200) => typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, max) : '';
const need = (v, min, max, label) => { const s = clean(v, max + 1); if (s.length < min || s.length > max) throw bad(label + ' is missing or too long/short'); return s; };
const PHONE = /^\+?[0-9 ]{8,20}$/, EMAIL = /^[^\s@]{1,64}@[^\s@]{1,120}\.[^\s@]{2,}$/;
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const hashPw = pw => { const s = crypto.randomBytes(16); return 's1$' + s.toString('hex') + '$' + crypto.scryptSync(pw, s, 64).toString('hex'); };
const checkPw = (pw, st) => { const [, s, h] = st.split('$'); return crypto.timingSafeEqual(crypto.scryptSync(pw, Buffer.from(s, 'hex'), 64), Buffer.from(h, 'hex')); };
const DUMMY = hashPw(crypto.randomBytes(8).toString('hex'));
const money = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' XAF';
const waLink = (text, num = CFG.wa) => 'https://wa.me/' + num + '?text=' + encodeURIComponent(text);
const digits = p => { let d = String(p || '').replace(/\D/g, ''); if (d.length === 9 && d[0] === '6') d = '237' + d; return d; };
const hits = new Map();
function limit(key, max, ms) { const now = Date.now(), a = (hits.get(key) || []).filter(t => now - t < ms); if (a.length >= max) { hits.set(key, a); return false; } a.push(now); hits.set(key, a); return true; }
setInterval(() => { const now = Date.now(); for (const [k, a] of hits) if (!a.length || now - a[a.length - 1] > 36e5) hits.delete(k); run('DELETE FROM sessions WHERE expires<?', now); }, 6e5).unref();
const publicUser = u => u && { id: u.id, email: u.email, role: u.role, business: u.business, contact: u.contact, phone: u.phone, licence: u.licence, address: u.address };
const stockLevel = s => s <= 0 ? 'out' : s <= LOW_STOCK ? 'low' : 'in';

function priceOrder(crates, subtotal, zone) {
  const rate = (TIERS.find(t => crates >= t[0]) || [0, 0])[1], discount = Math.round(subtotal * rate);
  const delivery = zone === 'Other region (quote)' || crates >= FREE_DELIVERY_FROM ? 0 : ZONES[zone];
  return { discount, delivery, total: subtotal - discount + delivery };
}
function itemsOf(id) { return all('SELECT product_id,name,pack,unit_price,qty FROM order_items WHERE order_id=?', id); }
function orderText(o, items, u) {
  return ['New wholesale order ' + o.ref, 'Business: ' + u.business, 'Contact: ' + u.contact + ' (' + u.phone + ')', 'Licence/NIU: ' + u.licence,
    'Deliver to: ' + o.address + ', ' + o.zone, 'Date: ' + o.delivery_date, 'Payment: ' + o.payment, '',
    ...items.map(i => i.name + ' x ' + i.qty + ' crates = ' + money(i.unit_price * i.qty)), '', 'Subtotal: ' + money(o.subtotal),
    o.discount ? 'Discount: -' + money(o.discount) : '', 'Delivery: ' + (o.zone === 'Other region (quote)' ? 'to be quoted' : o.delivery ? money(o.delivery) : 'free'),
    'Total: ' + money(o.total), o.notes ? 'Notes: ' + o.notes : ''].filter(l => l !== null).join('\n');
}

/* ---------- seed ---------- */
if (!one('SELECT 1 x FROM products')) {
  const P = [
    ['Wouri Gold Lager', 'Lager', 5.0, '12 × 65 cl bottles', 9500, 120, 'Crisp, easy-drinking golden lager. Our best seller for bars and restaurants.'],
    ['Mount Fako Premium', 'Premium', 5.2, '12 × 65 cl bottles', 11000, 90, 'Smooth premium lager with a clean, lightly hoppy finish.'],
    ['Sanaga Light', 'Lager', 4.2, '24 × 33 cl cans', 13800, 80, 'Light and refreshing, ideal for hot days and events.'],
    ['Bamenda Dark Stout', 'Stout', 6.5, '12 × 50 cl bottles', 12500, 60, 'Rich roasted malt with notes of coffee and caramel.'],
    ['Kribi Golden Ale', 'Ale', 4.8, '12 × 50 cl bottles', 12000, 70, 'Fruity, balanced ale with a soft bitterness.'],
    ['Savanna Export', 'Lager', 5.6, '12 × 65 cl bottles', 10500, 100, 'Full-bodied export-style lager with a firm malt backbone.'],
    ['Douala Wheat', 'Wheat', 5.0, '24 × 33 cl cans', 14500, 15, 'Cloudy wheat beer with citrus and spice notes.'],
    ['Lagoon Zero', 'Non-alcoholic', 0, '24 × 33 cl cans', 11800, 50, 'Malt drink with 0.0% alcohol. Popular for family venues.'],
    ['Yaoundé Amber', 'Ale', 5.4, '12 × 50 cl bottles', 12800, 55, 'Copper-coloured ale with toasted malt sweetness.'],
    ['Foumban Honey Lager', 'Lager', 4.5, '12 × 65 cl bottles', 11200, 45, 'Gently sweet lager brewed with a touch of local honey.'],
    ['Limbe Black Stout', 'Stout', 5.8, '24 × 33 cl cans', 15500, 12, 'Smooth canned stout with a creamy finish.'],
    ['Garoua Strong', 'Lager', 7.0, '12 × 65 cl bottles', 11800, 65, 'Strong lager for customers who like extra body.'],
  ];
  for (const p of P) run('INSERT INTO products(name,category,abv,pack,price,stock,description) VALUES(?,?,?,?,?,?,?)', ...p);
}
if (!one("SELECT 1 x FROM users WHERE role='admin'")) {
  const email = (env.ADMIN_EMAIL || 'admin@goldencrate.example').toLowerCase();
  const pw = env.ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
  run("INSERT INTO users(email,pass_hash,role,business,contact,phone,licence,address,created_at) VALUES(?,?,'admin',?,?,?,?,?,?)", email, hashPw(pw), CFG.name, 'Administrator', '+' + CFG.wa, 'N/A', 'Head office', Date.now());
  console.log('\n=== Admin account created ===\n  email:    ' + email + (env.ADMIN_PASSWORD ? '' : '\n  password: ' + pw + '   (shown once: change or note it now)') + '\n');
}

/* ---------- router ---------- */
const routes = [];
const route = (m, p, o, fn) => routes.push({ m, o, fn, re: new RegExp('^' + p.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$') });
const who = req => CFG.proxy && req.headers['x-forwarded-for'] ? String(req.headers['x-forwarded-for']).split(',')[0].trim() : req.socket.remoteAddress;

route('GET', '/api/config', {}, () => ({ name: CFG.name, wa: CFG.wa, email: CFG.email, min: CFG.min, zones: ZONES, tiers: TIERS, payments: PAYMENTS, freeFrom: FREE_DELIVERY_FROM }));
const PIMG = {
  'Wouri Gold Lager':'/images/beerimages.jpeg',
  'Mount Fako Premium':'/images/mutzigimages.jpeg',
  'Sanaga Light':'/images/beaufortimages.jpeg',
  'Bamenda Dark Stout':'/images/guinessimages.jpeg',
  'Kribi Golden Ale':'/images/gbeerimages.jpeg',
  'Savanna Export':'/images/cratesimages.jpeg',
  'Douala Wheat':'/images/Chill_boisson.png',
  'Lagoon Zero':'/images/kadjiimages.jpeg',
  'Yaoundé Amber':'/images/beersimages.jpeg',
  'Foumban Honey Lager':'/images/boosterimages.jpeg',
  'Limbe Black Stout':'/images/guinessimages.jpeg',
  'Garoua Strong':'/images/beerimages.jpeg'
};
route('GET', '/api/products', {}, () => all('SELECT id,name,category,abv,pack,price,stock,description FROM products WHERE active=1 ORDER BY id').map(p => ({ ...p, stock: undefined, level: stockLevel(p.stock), img: PIMG[p.name] || '/images/cratesimages.jpeg' })));
route('GET', '/api/me', {}, c => ({ user: publicUser(c.user) }));

route('POST', '/api/register', { rl: ['reg', 8, 36e5] }, c => {
  const b = c.body, email = need(b.email, 5, 120, 'Email').toLowerCase();
  if (!EMAIL.test(email)) throw bad('Email is invalid');
  const pw = typeof b.password === 'string' ? b.password : '';
  if (pw.length < 10 || pw.length > 100 || !/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) throw bad('Password must be 10+ characters with letters and numbers');
  const phone = need(b.phone, 8, 20, 'Phone'); if (!PHONE.test(phone)) throw bad('Phone number is invalid');
  const dob = clean(b.dob, 10), d = new Date(dob + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || isNaN(d)) throw bad('Date of birth is invalid');
  const now = new Date(); let age = now.getUTCFullYear() - d.getUTCFullYear(); if (now < new Date(Date.UTC(now.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))) age--;
  if (age < 18) throw bad('You must be 18 or older to register', 403);
  try {
    const r = run('INSERT INTO users(email,pass_hash,business,contact,phone,licence,address,dob,created_at) VALUES(?,?,?,?,?,?,?,?,?)', email, hashPw(pw),
      need(b.business, 2, 80, 'Business name'), need(b.contact, 2, 80, 'Contact person'), phone, need(b.licence, 3, 40, 'Trade licence or NIU'), need(b.address, 5, 150, 'Address'), dob, Date.now());
    const u = one('SELECT * FROM users WHERE id=?', r.lastInsertRowid); audit(u, 'register', email, c.ip); startSession(c.res, u.id); c.status = 201; return { user: publicUser(u) };
  } catch (e) { if (e instanceof HttpError) throw e; throw bad('Could not create the account. If you already registered, please log in.', 409); }
});
route('POST', '/api/login', { rl: ['login', 12, 9e5] }, c => {
  const email = clean(c.body.email, 120).toLowerCase(), pw = typeof c.body.password === 'string' ? c.body.password.slice(0, 100) : '';
  const u = one('SELECT * FROM users WHERE email=?', email);
  if (u && u.locked_until > Date.now()) throw bad('Too many failed attempts. Try again in a few minutes.', 429);
  const good = checkPw(pw, u ? u.pass_hash : DUMMY);
  if (!u || !good || u.status !== 'active') {
    if (u) run('UPDATE users SET failed=failed+1, locked_until=CASE WHEN failed+1>=5 THEN ? ELSE 0 END WHERE id=?', Date.now() + 9e5, u.id);
    audit(u, 'login_failed', email, c.ip); throw bad('Incorrect email or password', 401);
  }
  run('UPDATE users SET failed=0, locked_until=0 WHERE id=?', u.id); startSession(c.res, u.id); audit(u, 'login', '', c.ip); return { user: publicUser(u) };
});
route('POST', '/api/logout', {}, c => { const t = tokenOf(c.req); if (t) run('DELETE FROM sessions WHERE token_hash=?', sha(t)); setCookie(c.res, '', 0); return { ok: true }; });

route('POST', '/api/contact', { rl: ['contact', 6, 36e5] }, c => {
  if (c.body.website) return { ok: true }; // honeypot
  const name = need(c.body.name, 2, 80, 'Name'), phone = need(c.body.phone, 8, 20, 'Phone'), message = need(c.body.message, 5, 500, 'Message');
  if (!PHONE.test(phone)) throw bad('Phone number is invalid');
  run('INSERT INTO messages(name,phone,message,created_at) VALUES(?,?,?,?)', name, phone, message, Date.now());
  return { ok: true, whatsapp: waLink('Message from ' + name + ' (' + phone + '): ' + message) };
});

route('POST', '/api/orders', { auth: true, rl: ['order', 20, 36e5] }, c => {
  const b = c.body, u = c.user;
  if (b.confirm !== true) throw bad('Please confirm the licence and age statement');
  if (!Array.isArray(b.items) || !b.items.length || b.items.length > 40) throw bad('Your cart is empty');
  const want = new Map();
  for (const it of b.items) { const id = Number(it && it.id), q = Number(it && it.qty); if (!Number.isInteger(id) || !Number.isInteger(q) || q < 1 || q > 999) throw bad('Invalid item in cart'); want.set(id, (want.get(id) || 0) + q); }
  const zone = clean(b.zone, 40); if (!(zone in ZONES)) throw bad('Choose a delivery area');
  const payment = clean(b.payment, 60); if (!PAYMENTS.includes(payment)) throw bad('Choose a payment method');
  const date = clean(b.deliveryDate, 10), dd = new Date(date + 'T00:00:00Z'), t0 = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(dd) || dd <= t0 || dd > new Date(+t0 + 60 * 864e5)) throw bad('Choose a delivery date from tomorrow, within 60 days');
  const address = need(b.address, 5, 150, 'Delivery address'), notes = clean(b.notes, 300);
  return tx(() => {
    let crates = 0, subtotal = 0; const lines = [];
    for (const [id, q] of want) {
      const p = one('SELECT * FROM products WHERE id=? AND active=1', id); if (!p) throw bad('A product in your cart is no longer available');
      if (p.stock < q) throw bad(p.name + ': only ' + p.stock + ' crates available', 409);
      lines.push([p, q]); crates += q; subtotal += p.price * q;
    }
    if (crates < CFG.min) throw bad('Minimum order is ' + CFG.min + ' crates');
    const pr = priceOrder(crates, subtotal, zone), now = Date.now();
    let ref; do { ref = 'GC-' + new Date().toISOString().slice(2, 10).replace(/-/g, '') + '-' + crypto.randomBytes(3).toString('hex').toUpperCase(); } while (one('SELECT 1 x FROM orders WHERE ref=?', ref));
    const r = run('INSERT INTO orders(ref,user_id,zone,address,delivery_date,payment,notes,crates,subtotal,discount,delivery,total,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)', ref, u.id, zone, address, date, payment, notes, crates, subtotal, pr.discount, pr.delivery, pr.total, now, now);
    for (const [p, q] of lines) { run('INSERT INTO order_items(order_id,product_id,name,pack,unit_price,qty) VALUES(?,?,?,?,?,?)', r.lastInsertRowid, p.id, p.name, p.pack, p.price, q); run('UPDATE products SET stock=stock-? WHERE id=?', q, p.id); }
    audit(u, 'order', ref, c.ip); const o = one('SELECT * FROM orders WHERE id=?', r.lastInsertRowid), items = itemsOf(o.id);
    c.status = 201; return { order: { ...o, items }, whatsapp: waLink(orderText(o, items, u)) };
  });
});
route('GET', '/api/orders', { auth: true }, c => all('SELECT * FROM orders WHERE user_id=? ORDER BY id DESC LIMIT 50', c.user.id).map(o => ({ ...o, items: itemsOf(o.id) })));
route('POST', '/api/orders/:id/cancel', { auth: true }, c => {
  const o = one('SELECT * FROM orders WHERE id=? AND user_id=?', +c.p.id, c.user.id); if (!o) throw bad('Order not found', 404);
  if (o.status !== 'pending') throw bad('Only pending orders can be cancelled here. Please contact us on WhatsApp.', 409);
  setStatus(o, 'cancelled', c.user, c.ip); return { ok: true };
});
function setStatus(o, st, actor, ip) {
  tx(() => { if (st === 'cancelled') for (const i of itemsOf(o.id)) run('UPDATE products SET stock=stock+? WHERE id=?', i.qty, i.product_id); run('UPDATE orders SET status=?, updated_at=? WHERE id=?', st, Date.now(), o.id); });
  audit(actor, 'order_' + st, o.ref, ip);
}

/* admin */
const A = { auth: true, admin: true };
route('GET', '/api/admin/stats', A, () => ({
  orders: Object.fromEntries(all('SELECT status, COUNT(*) n FROM orders GROUP BY status').map(r => [r.status, r.n])),
  revenue: one("SELECT COALESCE(SUM(total),0) s FROM orders WHERE status IN ('confirmed','dispatched','delivered')").s,
  customers: one("SELECT COUNT(*) n FROM users WHERE role='customer'").n, lowStock: one('SELECT COUNT(*) n FROM products WHERE active=1 AND stock<=?', LOW_STOCK).n,
  newMessages: one('SELECT COUNT(*) n FROM messages WHERE handled=0').n }));
route('GET', '/api/admin/orders', A, c => {
  const st = c.url.searchParams.get('status'), rows = st ? all('SELECT o.*,u.business,u.contact,u.phone FROM orders o JOIN users u ON u.id=o.user_id WHERE o.status=? ORDER BY o.id DESC LIMIT 200', st)
    : all('SELECT o.*,u.business,u.contact,u.phone FROM orders o JOIN users u ON u.id=o.user_id ORDER BY o.id DESC LIMIT 200');
  return rows.map(o => ({ ...o, items: itemsOf(o.id), next: NEXT[o.status], wa: waLink('Hello ' + o.contact + ', this is ' + CFG.name + ' about your order ' + o.ref + '.', digits(o.phone)) }));
});
route('PATCH', '/api/admin/orders/:id', A, c => {
  const o = one('SELECT * FROM orders WHERE id=?', +c.p.id); if (!o) throw bad('Order not found', 404);
  const st = clean(c.body.status, 20); if (!NEXT[o.status].includes(st)) throw bad('That status change is not allowed', 409);
  setStatus(o, st, c.user, c.ip); return { ok: true };
});
const prodFields = b => {
  const o = {}; if ('name' in b) o.name = need(b.name, 2, 80, 'Name'); if ('category' in b) o.category = need(b.category, 2, 30, 'Category'); if ('pack' in b) o.pack = need(b.pack, 2, 60, 'Pack');
  if ('description' in b) o.description = clean(b.description, 300);
  for (const [k, max] of [['price', 1e7], ['stock', 1e6]]) if (k in b) { const n = Number(b[k]); if (!Number.isInteger(n) || n < 0 || n > max) throw bad(k + ' is invalid'); o[k] = n; }
  if ('abv' in b) { const n = Number(b.abv); if (!(n >= 0 && n <= 20)) throw bad('ABV is invalid'); o.abv = n; }
  if ('active' in b) o.active = b.active ? 1 : 0; return o;
};
route('GET', '/api/admin/products', A, () => all('SELECT * FROM products ORDER BY id'));
route('POST', '/api/admin/products', A, c => {
  const o = prodFields({ description: '', abv: 0, ...c.body }); for (const k of ['name', 'category', 'pack', 'price', 'stock']) if (!(k in o)) throw bad(k + ' is required');
  const r = run('INSERT INTO products(name,category,abv,pack,price,stock,description,active) VALUES(?,?,?,?,?,?,?,?)', o.name, o.category, o.abv, o.pack, o.price, o.stock, o.description, o.active ?? 1);
  audit(c.user, 'product_add', o.name, c.ip); c.status = 201; return { id: r.lastInsertRowid };
});
route('PATCH', '/api/admin/products/:id', A, c => {
  const o = prodFields(c.body), ks = Object.keys(o); if (!ks.length || !one('SELECT 1 x FROM products WHERE id=?', +c.p.id)) throw bad('Nothing to update', 404);
  run('UPDATE products SET ' + ks.map(k => k + '=?').join(',') + ' WHERE id=?', ...ks.map(k => o[k]), +c.p.id); audit(c.user, 'product_edit', c.p.id + ' ' + ks.join(','), c.ip); return { ok: true };
});
route('GET', '/api/admin/customers', A, () => all("SELECT u.id,u.email,u.business,u.contact,u.phone,u.licence,u.status,u.created_at,(SELECT COUNT(*) FROM orders o WHERE o.user_id=u.id) orders FROM users u WHERE role='customer' ORDER BY u.id DESC"));
route('PATCH', '/api/admin/customers/:id', A, c => {
  const st = clean(c.body.status, 10); if (!['active', 'suspended'].includes(st)) throw bad('Invalid status');
  const r = run("UPDATE users SET status=? WHERE id=? AND role='customer'", st, +c.p.id); if (!r.changes) throw bad('Customer not found', 404);
  if (st === 'suspended') run('DELETE FROM sessions WHERE user_id=?', +c.p.id); audit(c.user, 'customer_' + st, c.p.id, c.ip); return { ok: true };
});
route('GET', '/api/admin/messages', A, () => all('SELECT * FROM messages ORDER BY id DESC LIMIT 200').map(m => ({ ...m, wa: waLink('Hello ' + m.name + ', this is ' + CFG.name + ' replying to your message.', digits(m.phone)) })));
route('PATCH', '/api/admin/messages/:id', A, c => { run('UPDATE messages SET handled=? WHERE id=?', c.body.handled ? 1 : 0, +c.p.id); return { ok: true }; });

/* ---------- sessions & http ---------- */
const tokenOf = req => { const m = /(?:^|;\s*)gc_sid=([\w-]+)/.exec(req.headers.cookie || ''); return m && m[1]; };
const setCookie = (res, v, age) => res.setHeader('Set-Cookie', `gc_sid=${v}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${CFG.prod ? '; Secure' : ''}`);
function startSession(res, uid) { const t = crypto.randomBytes(32).toString('base64url'); run('INSERT INTO sessions(token_hash,user_id,expires) VALUES(?,?,?)', sha(t), uid, Date.now() + SESS_MS); setCookie(res, t, SESS_MS / 1000); }
function currentUser(req) { const t = tokenOf(req); return t ? one("SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires>? AND u.status='active'", sha(t), Date.now()) || null : null; }
const send = (res, code, obj) => { const s = JSON.stringify(obj); res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(s); };
function readBody(req) {
  return new Promise((ok, no) => { let n = 0; const ch = []; req.on('data', d => { n += d.length; if (n > 20000) { no(new HttpError(413, 'Request too large')); req.destroy(); } else ch.push(d); });
    req.on('end', () => { if (!ch.length) return ok({}); try { const j = JSON.parse(Buffer.concat(ch).toString()); if (!j || typeof j !== 'object' || Array.isArray(j)) throw 0; ok(j); } catch { no(bad('Invalid JSON')); } }); req.on('error', no); });
}
async function api(req, res, url) {
  const ip = who(req);
  if (!limit('g:' + ip, 300, 6e4)) throw bad('Too many requests', 429);
  if (req.method !== 'GET') {
    const o = req.headers.origin; if (o) { let h; try { h = new URL(o).host; } catch { h = ''; } if (h !== req.headers.host) throw bad('Cross-site request blocked', 403); }
    if (req.headers['x-requested-with'] !== 'fetch') throw bad('Missing request header', 403);
  }
  let matched = null, p = null, pathOk = false;
  for (const r of routes) { const m = r.re.exec(url.pathname); if (m) { pathOk = true; if (r.m === req.method) { matched = r; p = m.groups || {}; break; } } }
  if (!matched) throw bad(pathOk ? 'Method not allowed' : 'Not found', pathOk ? 405 : 404);
  const o = matched.o; if (o.rl && !limit(o.rl[0] + ':' + ip, o.rl[1], o.rl[2])) throw bad('Too many attempts. Please try again later.', 429);
  const user = currentUser(req); if (o.auth && !user) throw bad('Please log in', 401); if (o.admin && user.role !== 'admin') throw bad('Not allowed', 403);
  const body = req.method === 'GET' ? {} : await readBody(req), c = { req, res, url, p, body, user, ip, status: 200 };
  const out = matched.fn(c); send(res, c.status, out);
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
const PUB = path.join(__dirname, 'public');
function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw bad('Method not allowed', 405);
  let p = decodeURIComponent(url.pathname); if (p === '/') p = '/index.html'; if (p === '/admin') p = '/admin.html';
  const f = path.resolve(PUB, '.' + p); if (!f.startsWith(PUB + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) throw bad('Not found', 404);
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); fs.createReadStream(f).pipe(res);
}
http.createServer(async (req, res) => {
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()'); res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (CFG.prod) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  try { const url = new URL(req.url, 'http://x'); if (url.pathname.startsWith('/api/')) await api(req, res, url); else serveStatic(req, res, url); }
  catch (e) { if (res.headersSent) return res.end(); if (e instanceof HttpError) return send(res, e.status, { error: e.message }); console.error(e); send(res, 500, { error: 'Server error' }); }
}).listen(CFG.port, CFG.host, () => console.log(`${CFG.name} running on http://localhost:${CFG.port}  (admin: /admin)`));
