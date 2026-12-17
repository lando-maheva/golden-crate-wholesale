"use strict";
const $ = s => document.querySelector(s);
const h = (t, a = {}, ...k) => { const e = document.createElement(t); for (const [x, v] of Object.entries(a)) { if (x === "class") e.className = v; else if (x.startsWith("on")) e.addEventListener(x.slice(2), v); else if (v !== false && v != null) e.setAttribute(x, v === true ? "" : v); } k.flat().forEach(c => e.append(c instanceof Node ? c : document.createTextNode(c ?? ""))); return e; };
async function api(path, method = "GET", body) {
  const r = await fetch(path, { method, headers: { "X-Requested-With": "fetch", ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch (e) { /* empty */ } if (!r.ok) throw new Error(j.error || "Error " + r.status); return j;
}
const money = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, "\u202f") + " XAF";
const ST = { pending: "Pending", confirmed: "Confirmed", dispatched: "Dispatched", delivered: "Delivered", cancelled: "Cancelled" };
function toast(m) { const t = $("#toast"); t.textContent = m; t.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("on"), 2600); }
const TABS = ["Orders", "Products", "Customers", "Messages"]; let tab = "Orders", filter = "";

async function show() {
  $("#loginBox").hidden = true; $("#app").hidden = false; $("#out").hidden = false;
  const s = await api("/api/admin/stats"), o = s.orders;
  $("#kpis").replaceChildren(...[["Pending orders", o.pending || 0], ["Confirmed", o.confirmed || 0], ["Dispatched", o.dispatched || 0], ["Revenue (confirmed+)", money(s.revenue)], ["Customers", s.customers], ["Low stock items", s.lowStock], ["New messages", s.newMessages]].map(k => h("div", { class: "kpi" }, h("b", {}, k[1]), k[0])));
  $("#tabs").replaceChildren(...TABS.map(t => h("button", { class: "pill", "aria-pressed": t === tab, onclick: () => { tab = t; show(); } }, t)));
  const v = $("#view"); v.replaceChildren(h("p", { class: "mu" }, "Loading…"));
  try { await ({ Orders: orders, Products: productsView, Customers: customers, Messages: messages })[tab](v); } catch (e) { v.replaceChildren(h("p", { class: "err" }, e.message)); }
}
async function orders(v) {
  const list = await api("/api/admin/orders" + (filter ? "?status=" + filter : ""));
  const sel = h("select", { "aria-label": "Filter by status", onchange: e => { filter = e.target.value; show(); } }, h("option", { value: "" }, "All statuses"), ...Object.keys(ST).map(k => h("option", { value: k, selected: k === filter }, ST[k])));
  v.replaceChildren(h("div", { class: "bar" }, sel), ...(list.length ? list.map(o => h("div", { class: "oc" },
    h("div", { class: "top" }, h("b", {}, o.ref + " · " + o.business), h("span", { class: "st " + o.status }, ST[o.status])),
    h("div", { class: "mu" }, o.contact + " · " + o.phone + " · " + new Date(o.created_at).toLocaleString()), h("div", {}, o.address + ", " + o.zone + " · deliver " + o.delivery_date + " · " + o.payment),
    h("div", {}, o.items.map(i => i.name + " × " + i.qty).join(", ")), o.notes ? h("div", { class: "mu" }, "Notes: " + o.notes) : "",
    h("div", { class: "b" }, money(o.total) + " (" + o.crates + " crates)"),
    h("div", { class: "acts" }, ...o.next.map(n => h("button", { class: n === "cancelled" ? "btn d s" : "btn s", onclick: async () => { try { await api("/api/admin/orders/" + o.id, "PATCH", { status: n }); toast("Order " + ST[n].toLowerCase()); show(); } catch (e) { toast(e.message); } } }, "Mark " + ST[n].toLowerCase())),
      h("a", { class: "btn wa s", href: o.wa, target: "_blank", rel: "noopener" }, "WhatsApp customer")))) : [h("p", { class: "mu" }, "No orders.")]));
}
async function productsView(v) {
  const list = await api("/api/admin/products");
  const row = p => { const pr = h("input", { class: "n", type: "number", min: "0", value: p.price, "aria-label": "Price" }), st = h("input", { class: "n", type: "number", min: "0", value: p.stock, "aria-label": "Stock" }), ac = h("input", { type: "checkbox", checked: !!p.active, "aria-label": "Active" });
    return h("tr", {}, h("td", {}, p.name, h("div", { class: "mu" }, p.pack)), h("td", {}, pr), h("td", {}, st), h("td", {}, ac), h("td", {}, h("button", { class: "btn s", onclick: async () => { try { await api("/api/admin/products/" + p.id, "PATCH", { price: +pr.value, stock: +st.value, active: ac.checked }); toast("Saved"); } catch (e) { toast(e.message); } } }, "Save"))); };
  const f = { name: h("input", { placeholder: "Name", maxlength: "80" }), category: h("input", { placeholder: "Category", maxlength: "30" }), pack: h("input", { placeholder: "Pack, e.g. 12 × 65 cl", maxlength: "60" }), price: h("input", { type: "number", placeholder: "Price" }), stock: h("input", { type: "number", placeholder: "Stock" }), abv: h("input", { type: "number", step: "0.1", placeholder: "ABV %" }) };
  v.replaceChildren(h("div", { class: "scroll" }, h("table", {}, h("tr", {}, ...["Product", "Price (XAF)", "Stock (crates)", "Active", ""].map(t => h("th", {}, t))), ...list.map(row))),
    h("form", { class: "box mt", onsubmit: async e => { e.preventDefault(); try { await api("/api/admin/products", "POST", { name: f.name.value, category: f.category.value, pack: f.pack.value, price: +f.price.value, stock: +f.stock.value, abv: +f.abv.value || 0 }); toast("Product added"); show(); } catch (x) { toast(x.message); } } },
      h("h3", {}, "Add product"), h("div", { class: "two" }, ...Object.values(f).map(i => h("div", {}, i))), h("button", { class: "btn mt", type: "submit" }, "Add product")));
}
async function customers(v) {
  const list = await api("/api/admin/customers");
  v.replaceChildren(h("div", { class: "scroll" }, h("table", {}, h("tr", {}, ...["Business", "Contact", "Licence", "Orders", "Status", ""].map(t => h("th", {}, t))),
    ...list.map(c => h("tr", {}, h("td", {}, c.business, h("div", { class: "mu" }, c.email)), h("td", {}, c.contact, h("div", { class: "mu" }, c.phone)), h("td", {}, c.licence), h("td", {}, c.orders), h("td", {}, c.status),
      h("td", {}, h("button", { class: c.status === "active" ? "btn d s" : "btn s", onclick: async () => { try { await api("/api/admin/customers/" + c.id, "PATCH", { status: c.status === "active" ? "suspended" : "active" }); show(); } catch (e) { toast(e.message); } } }, c.status === "active" ? "Suspend" : "Reactivate"))))), list.length ? "" : h("p", { class: "mu" }, "No customers yet.")));
}
async function messages(v) {
  const list = await api("/api/admin/messages");
  v.replaceChildren(...(list.length ? list.map(m => h("div", { class: "oc" }, h("div", { class: "top" }, h("b", {}, m.name + " · " + m.phone), h("span", { class: m.handled ? "st delivered" : "st pending" }, m.handled ? "Handled" : "New")), h("div", {}, m.message), h("div", { class: "mu" }, new Date(m.created_at).toLocaleString()),
    h("div", { class: "acts" }, h("button", { class: "btn o s", onclick: async () => { await api("/api/admin/messages/" + m.id, "PATCH", { handled: !m.handled }); show(); } }, m.handled ? "Mark new" : "Mark handled"), h("a", { class: "btn wa s", href: m.wa, target: "_blank", rel: "noopener" }, "Reply on WhatsApp")))) : [h("p", { class: "mu" }, "No messages.")]));
}
$("#lf").addEventListener("submit", async e => { e.preventDefault(); $("#err").textContent = ""; try { const { user } = await api("/api/login", "POST", { email: $("#em").value, password: $("#pw").value }); if (user.role !== "admin") { await api("/api/logout", "POST", {}); throw new Error("This account is not an administrator."); } $("#pw").value = ""; show(); } catch (x) { $("#err").textContent = x.message; } });
$("#out").addEventListener("click", async () => { await api("/api/logout", "POST", {}); location.reload(); });
api("/api/me").then(r => { if (r.user && r.user.role === "admin") show(); }).catch(() => {});
