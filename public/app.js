"use strict";
const $ = s => document.querySelector(s);
const h = (t, a = {}, ...k) => { const e = document.createElement(t); for (const [x, v] of Object.entries(a)) { if (x === "class") e.className = v; else if (x.startsWith("on")) e.addEventListener(x.slice(2), v); else if (v !== false && v != null) e.setAttribute(x, v === true ? "" : v); } k.flat().forEach(c => e.append(c instanceof Node ? c : document.createTextNode(c ?? ""))); return e; };
async function api(path, method = "GET", body) {
  const r = await fetch(path, { method, headers: { "X-Requested-With": "fetch", ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch (e) { /* empty */ }
  if (!r.ok) throw new Error(j.error || "Something went wrong (" + r.status + ")"); return j;
}
const money = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, "\u202f") + " XAF";
const wa = t => "https://wa.me/" + cfg.wa + "?text=" + encodeURIComponent(t);
const clean = (s, m = 200) => String(s || "").replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, m);
const ST = { pending: "Pending confirmation", confirmed: "Confirmed", dispatched: "Dispatched", delivered: "Delivered", cancelled: "Cancelled" };
let cfg = { wa: "", zones: {}, tiers: [], payments: [], min: 5, freeFrom: 30 }, products = [], user = null, F = { cat: "All", q: "", sort: "feat" }, goCheckout = false;
let cart = {}; try { const s = JSON.parse(localStorage.getItem("gc_cart") || "{}"); for (const [k, v] of Object.entries(s)) { const q = parseInt(v, 10); if (q > 0) cart[k] = Math.min(q, 999); } } catch (e) { /* ignore */ }
const saveCart = () => { try { localStorage.setItem("gc_cart", JSON.stringify(cart)); } catch (e) { /* ignore */ } $("#cnt").textContent = Object.values(cart).reduce((a, b) => a + b, 0); };
const find = id => products.find(p => p.id === +id);
function toast(m) { const t = $("#toast"); t.textContent = m; t.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("on"), 2600); }
document.querySelectorAll("[data-close]").forEach(b => b.addEventListener("click", () => b.closest("dialog").close()));
document.querySelectorAll("dialog").forEach(d => d.addEventListener("click", e => { if (e.target === d) d.close(); }));

/* reveal on scroll */
const revealObs = ('IntersectionObserver' in window) ? new IntersectionObserver((entries) => {
  entries.forEach(e => { if (e.isIntersecting) { e.target.classList.add('visible'); revealObs.unobserve(e.target); } });
}, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' }) : null;
function watchReveals(root) {
  (root || document).querySelectorAll('.reveal:not(.visible)').forEach((el, i) => {
    if (!revealObs) { el.classList.add('visible'); return; }
    if (el.parentElement && el.parentElement.classList.contains('stats')) el.style.transitionDelay = (i % 4) * 0.08 + 's';
    revealObs.observe(el);
  });
}
watchReveals();

/* animated counters */
function animateCounters() {
  document.querySelectorAll('[data-count]').forEach(el => {
    if (el.dataset.done) return; el.dataset.done = '1';
    const target = +el.dataset.count, dur = 1600, start = performance.now();
    const step = (now) => { const p = Math.min((now - start) / dur, 1), ease = 1 - Math.pow(1 - p, 3); el.textContent = Math.round(target * ease); if (p < 1) requestAnimationFrame(step); else el.textContent = target; };
    requestAnimationFrame(step);
  });
}
const statsEl = document.querySelector('.stats');
if (statsEl && 'IntersectionObserver' in window) {
  const cObs = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { animateCounters(); cObs.disconnect(); } }, { threshold: 0.4 });
  cObs.observe(statsEl);
} else { animateCounters(); }

/* sticky header shadow */
const hdr = $('#hdr');
const onScroll = () => { if (hdr) hdr.classList.toggle('scrolled', window.scrollY > 10); };
window.addEventListener('scroll', onScroll, { passive: true }); onScroll();

/* totals (display only: the server recalculates everything) */
function calc(zone) {
  let crates = 0, sub = 0; for (const [id, q] of Object.entries(cart)) { const p = find(id); if (p) { crates += q; sub += p.price * q; } }
  const rate = (cfg.tiers.find(t => crates >= t[0]) || [0, 0])[1], disc = Math.round(sub * rate), quote = zone === "Other region (quote)";
  const del = !zone || quote || crates >= cfg.freeFrom ? 0 : cfg.zones[zone] || 0; return { crates, sub, rate, disc, del, quote, total: sub - disc + del };
}
function add(id, q = 1) { const p = find(id); if (!p || p.level === "out") return; cart[id] = Math.min(999, (cart[id] || 0) + q); saveCart(); toast(p.name + " added to cart"); }

/* account header */
function drawAcct() {
  const a = $("#acct"); a.replaceChildren();
  if (!user) { a.append(h("button", { class: "btn o s", onclick: () => openAuth("login") }, "Log in")); return; }
  a.append(h("button", { class: "btn o s", onclick: drawOrders }, "My orders"), " ", user.role === "admin" ? h("a", { class: "btn o s", href: "/admin" }, "Admin") : "", " ",
    h("button", { class: "btn o s", title: user.business, onclick: async () => { await api("/api/logout", "POST", {}); user = null; drawAcct(); toast("Logged out"); } }, "Log out"));
}
function openAuth(tab) { setTab(tab); $("#lErr").textContent = ""; $("#rErr").textContent = ""; $("#auth").showModal(); }
function setTab(t) { const login = t === "login"; $("#lf").hidden = !login; $("#rf").hidden = login; $("#tLogin").setAttribute("aria-pressed", login); $("#tReg").setAttribute("aria-pressed", !login); }
$("#tLogin").addEventListener("click", () => setTab("login")); $("#tReg").addEventListener("click", () => setTab("reg")); $("#heroReg").addEventListener("click", () => openAuth("reg"));
$("#r_dob").max = new Date().toISOString().slice(0, 10);
function authDone(u) { user = u; drawAcct(); $("#auth").close(); toast("Welcome, " + u.contact); if (goCheckout) { goCheckout = false; openCk(); } }
$("#lf").addEventListener("submit", async e => { e.preventDefault(); $("#lErr").textContent = ""; try { authDone((await api("/api/login", "POST", { email: $("#l_em").value, password: $("#l_pw").value })).user); $("#l_pw").value = ""; } catch (x) { $("#lErr").textContent = x.message; } });
$("#rf").addEventListener("submit", async e => { e.preventDefault(); const er = $("#rErr"); er.textContent = "";
  if (!$("#r_ok").checked) { er.textContent = "Please confirm the age and licence statement."; return; }
  try { const b = { business: $("#r_biz").value, contact: $("#r_con").value, email: $("#r_em").value, phone: $("#r_ph").value, licence: $("#r_lic").value, dob: $("#r_dob").value, address: $("#r_adr").value, password: $("#r_pw").value };
    authDone((await api("/api/register", "POST", b)).user); $("#r_pw").value = ""; } catch (x) { er.textContent = x.message; } });

/* catalogue */
function grid() {
  let l = products.filter(p => (F.cat === "All" || p.category === F.cat) && (p.name + " " + p.category).toLowerCase().includes(F.q));
  if (F.sort === "lo") l.sort((a, b) => a.price - b.price); if (F.sort === "hi") l.sort((a, b) => b.price - a.price); if (F.sort === "abv") l.sort((a, b) => b.abv - a.abv);
  $("#grid").replaceChildren(...l.map((p, i) => {
    const img = h("img", { src: p.img || "/images/beerimages.jpeg", alt: p.name + " beer", loading: "lazy" });
    img.onerror = () => { img.style.display = "none"; img.parentElement.style.background = "linear-gradient(135deg,#c98a12,#7a4308)"; img.parentElement.style.display = "flex"; img.parentElement.style.alignItems = "center"; img.parentElement.style.justifyContent = "center"; img.parentElement.textContent = "🍺"; img.parentElement.style.fontSize = "3rem"; };
    const card = h("article", { class: "card reveal" },
      h("div", { class: "pimg" }, img, h("span", { class: "pbadge" }, "🇨🇲 Made in Cameroon")),
      h("div", { class: "cb" }, h("h3", {}, p.name),
        h("div", { class: "meta-row" }, h("span", { class: "tag" }, p.category), h("span", { class: "tag" }, p.abv.toFixed(1) + "% ABV"), p.level === "low" ? h("span", { class: "tag low" }, "Low stock") : p.level === "out" ? h("span", { class: "tag low" }, "Out of stock") : h("span", { class: "tag ok" }, "In stock")),
        h("div", { class: "mu" }, p.pack),
        h("div", { class: "price" }, money(p.price), " ", h("span", { class: "per" }, "/ crate")),
        h("div", { class: "row" }, h("button", { class: "btn o s", onclick: () => detail(p) }, "Details"), h("button", { class: "btn s f", disabled: p.level === "out", onclick: () => add(p.id) }, p.level === "out" ? "Unavailable" : "Add to cart"))));
    card.style.transitionDelay = Math.min(i % 8, 6) * 0.05 + "s";
    return card;
  }));
  $("#none").hidden = l.length > 0;
  watchReveals($("#grid"));
}
function detail(p) {
  let q = Math.max(cfg.min, 5); const n = h("b", {}, q), step = d => { q = Math.max(1, Math.min(999, q + d)); n.textContent = q; }; $("#pmt").textContent = p.name;
  const im = h("img", { src: p.img || "", alt: p.name, loading: "lazy", style: "width:100%;height:260px;object-fit:cover;border-radius:14px;margin-bottom:14px;background:#dcc9a8" });
  im.onerror = () => im.remove();
  $("#pmb").replaceChildren(im, h("p", { style: "margin-top:0" }, p.description), h("table", {}, ...[["Type", p.category], ["Strength", p.abv.toFixed(1) + "% ABV"], ["Pack", p.pack], ["Price per crate", money(p.price)], ["Availability", p.level === "out" ? "Out of stock" : p.level === "low" ? "Low stock" : "In stock"]].map(r => h("tr", {}, h("th", {}, r[0]), h("td", {}, r[1])))),
    h("p", { class: "qty", style: "margin-top:16px" }, "Crates: ", h("button", { onclick: () => step(-1), "aria-label": "Fewer" }, "−"), n, h("button", { onclick: () => step(1), "aria-label": "More" }, "+")),
    h("p", { style: "display:flex;gap:10px;flex-wrap:wrap" }, h("button", { class: "btn", disabled: p.level === "out", onclick: () => { add(p.id, q); $("#pm").close(); } }, "Add to cart"), h("a", { class: "btn wa", href: wa("Hello, I would like to order " + p.name + " (" + p.pack + "). Please share availability and price."), target: "_blank", rel: "noopener" }, "Order on WhatsApp")));
  $("#pm").showModal();
}
$("#q").addEventListener("input", e => { F.q = clean(e.target.value, 40).toLowerCase(); grid(); }); $("#sort").addEventListener("change", e => { F.sort = e.target.value; grid(); });

/* cart */
function drawCart() {
  const b = $("#cb"), ids = Object.keys(cart).filter(find), c = calc();
  if (!ids.length) { b.replaceChildren(h("p", { class: "mu" }, "Your cart is empty."), h("button", { class: "btn", onclick: () => { $("#cart").close(); location.hash = "#catalogue"; } }, "Browse catalogue")); return; }
  const set = (id, q) => { if (q <= 0) delete cart[id]; else cart[id] = Math.min(999, q); saveCart(); drawCart(); };
  b.replaceChildren(...ids.map(i => { const p = find(i), q = cart[i]; return h("div", { class: "li" }, h("div", {}, h("b", {}, p.name), h("div", { class: "mu" }, p.pack)), h("b", {}, money(p.price * q)),
    h("div", { class: "qty" }, h("button", { onclick: () => set(i, q - 1), "aria-label": "Remove one" }, "−"), h("b", {}, q), h("button", { onclick: () => set(i, q + 1), "aria-label": "Add one" }, "+")), h("button", { class: "btn o s", onclick: () => set(i, 0) }, "Remove")); }),
    h("div", { class: "sum mt" }, h("div", {}, h("span", {}, "Crates"), h("span", {}, c.crates)), h("div", {}, h("span", {}, "Subtotal"), h("span", {}, money(c.sub))), c.rate ? h("div", {}, h("span", {}, "Volume discount (" + Math.round(c.rate * 100) + "%)"), h("span", {}, "−" + money(c.disc))) : "", h("div", { class: "t" }, h("span", {}, "Before delivery"), h("span", {}, money(c.sub - c.disc)))),
    c.crates < cfg.min ? h("p", { class: "err" }, "Minimum order is " + cfg.min + " crates. Add " + (cfg.min - c.crates) + " more.") : "",
    h("button", { class: "btn full", disabled: c.crates < cfg.min, onclick: () => { $("#cart").close(); if (!user) { goCheckout = true; openAuth("login"); } else openCk(); } }, user ? "Checkout" : "Log in to checkout"));
}
$("#cartBtn").addEventListener("click", () => { drawCart(); $("#cart").showModal(); });

/* checkout */
const dt = $("#f_dt"); dt.min = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
function sum() { const c = calc($("#f_zone").value); $("#ckSum").replaceChildren(h("div", {}, h("span", {}, "Subtotal (" + c.crates + " crates)"), h("span", {}, money(c.sub))), c.rate ? h("div", {}, h("span", {}, "Discount"), h("span", {}, "−" + money(c.disc))) : "",
  h("div", {}, h("span", {}, "Delivery"), h("span", {}, c.quote ? "To be quoted" : c.del ? money(c.del) : "Free")), h("div", { class: "t" }, h("span", {}, "Estimated total"), h("span", {}, money(c.total) + (c.quote ? " + delivery" : "")))); }
$("#f_zone").addEventListener("change", sum);
function openCk() { $("#ckt").textContent = "Checkout"; $("#ckErr").textContent = ""; $("#cof").hidden = false; $("#done").hidden = true; $("#who").textContent = user.business + " · " + user.contact + " · " + user.phone; if (!$("#f_adr").value) $("#f_adr").value = user.address || ""; sum(); $("#ck").showModal(); }
$("#cof").addEventListener("submit", async e => { e.preventDefault(); const er = $("#ckErr"); er.textContent = ""; const btn = e.submitter; btn.disabled = true;
  try {
    const r = await api("/api/orders", "POST", { items: Object.entries(cart).map(([id, qty]) => ({ id: +id, qty })), zone: $("#f_zone").value, address: $("#f_adr").value, deliveryDate: dt.value, payment: $("#f_pay").value, notes: $("#f_nt").value, confirm: $("#f_ok").checked });
    cart = {}; saveCart(); products = await api("/api/products"); grid(); $("#ckt").textContent = "Order placed"; $("#cof").hidden = true; $("#done").hidden = false;
    $("#done").replaceChildren(h("p", {}, "✅ Order ", h("b", {}, r.order.ref), " is saved. Total: ", h("b", {}, money(r.order.total)), r.order.zone === "Other region (quote)" ? " (delivery to be quoted)" : "", "."), h("p", { class: "mu" }, "Send the summary to our team on WhatsApp so they can confirm stock, price and delivery."),
      h("p", {}, h("a", { class: "btn wa", href: r.whatsapp, target: "_blank", rel: "noopener" }, "Send on WhatsApp"), " ", h("button", { class: "btn o", onclick: () => { $("#ck").close(); drawOrders(); } }, "View my orders")));
  } catch (x) { er.textContent = x.message; if (/log in/i.test(x.message)) { user = null; drawAcct(); } } finally { btn.disabled = false; }
});

/* orders */
async function drawOrders() {
  const b = $("#odb"); b.replaceChildren(h("p", { class: "mu" }, "Loading…")); $("#od").showModal();
  try { const os = await api("/api/orders"); if (!os.length) { b.replaceChildren(h("p", { class: "mu" }, "No orders yet.")); return; }
    b.replaceChildren(...os.map(o => h("div", { class: "oc" }, h("div", { class: "top" }, h("b", {}, o.ref), h("span", { class: "st " + o.status }, ST[o.status] || o.status)),
      h("div", { class: "mu" }, new Date(o.created_at).toLocaleDateString() + " · " + o.crates + " crates · deliver " + o.delivery_date + " · " + o.zone), h("div", {}, o.items.map(i => i.name + " × " + i.qty).join(", ")), h("div", { class: "b" }, money(o.total)),
      h("div", { class: "acts" }, h("button", { class: "btn o s", onclick: () => { cart = {}; o.items.forEach(i => { if (find(i.product_id)) cart[i.product_id] = i.qty; }); saveCart(); $("#od").close(); drawCart(); $("#cart").showModal(); } }, "Reorder"),
        o.status === "pending" ? h("button", { class: "btn d s", onclick: async () => { try { await api("/api/orders/" + o.id + "/cancel", "POST", {}); products = await api("/api/products"); grid(); drawOrders(); } catch (x) { toast(x.message); } } }, "Cancel") : "",
        h("a", { class: "btn wa s", href: wa("Hello, I would like an update on order " + o.ref + "."), target: "_blank", rel: "noopener" }, "Ask on WhatsApp")))));
  } catch (x) { b.replaceChildren(h("p", { class: "err" }, x.message)); }
}

/* contact */
$("#cf").addEventListener("submit", async e => { e.preventDefault(); const er = $("#cerr"); er.textContent = "";
  try { const r = await api("/api/contact", "POST", { name: $("#cn").value, phone: $("#cp").value, message: $("#cm").value, website: $("#cweb").value });
    $("#cf").replaceChildren(h("p", {}, "✅ Thank you, we received your message."), r.whatsapp ? h("a", { class: "btn wa", href: r.whatsapp, target: "_blank", rel: "noopener" }, "Continue on WhatsApp") : ""); } catch (x) { er.textContent = x.message; } });

/* start */
(async () => {
  try { [cfg, products, { user }] = await Promise.all([api("/api/config"), api("/api/products"), api("/api/me")]); } catch (x) { toast(x.message); }
  const name = cfg.name || "Golden Crate Wholesale";
  const waMsg = "Hello " + name + ", I would like to order Cameroon beer wholesale. Please share your prices and availability.";
  $("#brand").textContent = "🍺 " + name;
  const footBrand = $("#footBrand"); if (footBrand) footBrand.textContent = "🍺 " + name;
  const footName = $("#footName"); if (footName) footName.textContent = name;
  const yr = $("#yr"); if (yr) yr.textContent = new Date().getFullYear();
  const waHref = wa(waMsg);
  ["waLink","fab","heroWa","quoteWa","bannerWa","contactWa","footWa"].forEach(id => { const el = $("#" + id); if (el) el.href = waHref; });
  const mail = $("#mail"); if (mail) mail.textContent = cfg.email || "";
  const footEmail = $("#footEmail"); if (footEmail) footEmail.textContent = cfg.email || "";
  const phoneText = cfg.wa ? "+" + cfg.wa : "";
  const phoneLine = $("#phoneLine"); if (phoneLine) phoneLine.textContent = phoneText;
  const footPhone = $("#footPhone"); if (footPhone) footPhone.textContent = phoneText;
  $("#catNote").textContent = "Prices are per crate, in Central African francs. Minimum order: " + cfg.min + " crates. Free delivery from " + (cfg.freeFrom || 30) + " crates in Yaoundé & Douala.";
  Object.keys(cfg.zones).forEach(z => $("#f_zone").append(h("option", {}, z))); cfg.payments.forEach(p => $("#f_pay").append(h("option", {}, p)));
  ["All", ...new Set(products.map(p => p.category))].forEach(c => $("#cats").append(h("button", { class: "pill", "aria-pressed": c === "All", onclick: e => { F.cat = c; document.querySelectorAll("#cats .pill").forEach(b => b.setAttribute("aria-pressed", b === e.currentTarget)); grid(); } }, c)));
  drawAcct(); saveCart(); grid();
})();
