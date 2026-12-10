// Event tab: kitchen/bar count down, kitchen extras, pooled national beer counting up past the pre-paid 40.
const BASE = process.env.BASE || "http://localhost:8787";
const CODE = process.env.CODE || "test-admin-code-123456";
let fails = 0;
const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
async function call(method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { "Content-Type": "application/json", "X-Admin-Code": CODE }, body: body ? JSON.stringify(body) : undefined });
  return [r.status, await r.json().catch(() => ({}))];
}
let [s, j] = await call("POST", "/api/event", { action: "reset" });
ok(s === 200 && j.event.kitchen.length === 6 && j.event.bar.length === 8 && j.event.beer.prepaid === 40, "reset: 6 cocina, 8 barra, 40 cervezas");
[s] = await fetch(BASE + "/api/event").then((r) => [r.status]);
ok(s === 401 || s === 403, "requiere código de admin");
for (let i = 0; i < 7; i++) [s, j] = await call("POST", "/api/event", { action: "use", side: "kitchen", id: "guacamole" });
let g = j.event.kitchen.find((x) => x.id === "guacamole");
ok(g.used === 6, "guacamole no baja de 0 (6 de 6)");
[s, j] = await call("POST", "/api/event", { action: "extra", id: "guacamole" });
g = j.event.kitchen.find((x) => x.id === "guacamole");
ok(g.extra === 1 && g.total + g.extra - g.used === 1, "extra de guacamole suma 1 pendiente");
[s] = await call("POST", "/api/event", { action: "extra", id: "hamburguesa" });
ok(s === 400, "hamburguesa no admite extra");
[s, j] = await call("POST", "/api/event", { action: "unuse", side: "kitchen", id: "guacamole" });
ok(j.event.kitchen.find((x) => x.id === "guacamole").used === 5, "deshacer regresa 1");
[s, j] = await call("POST", "/api/event", { action: "use", side: "bar", id: "tempus" });
ok(j.event.bar.find((x) => x.id === "tempus").used === 1, "barra: tempus -1");
for (let i = 0; i < 43; i++) [s, j] = await call("POST", "/api/event", { action: "beer", id: ["corona", "pacifico", "modelo"][i % 3] });
const tot = j.event.beer.brands.reduce((n, b) => n + b.count, 0);
ok(tot === 43 && tot - j.event.beer.prepaid === 3, "cerveza nacional suma sin límite: 43 = 3 de más");
[s, j] = await call("POST", "/api/event", { action: "unbeer", id: "corona" });
ok(j.event.beer.brands.find((b) => b.id === "corona").count === 14, "deshacer cerveza");
[s, j] = await call("GET", "/api/event");
ok(j.event.beer.brands.reduce((n, b) => n + b.count, 0) === 42, "estado persiste");

// —— Posada giveaway ——
[s, j] = await call("POST", "/api/event", { action: "giveSetup", total: 3, onePerApt: true, resetClaims: true });
ok(s === 200 && j.event.mode === "giveaway" && j.event.give.total === 3 && j.event.give.claims.length === 0, "posada: 3 cervezas, una por depto");
[s, j] = await call("POST", "/api/event", { action: "claim", apt: "2504" });
ok(s === 200 && j.event.give.claims.length === 1, "2504 toma su cerveza");
[s, j] = await call("POST", "/api/event", { action: "claim", apt: "2504" });
ok(s === 409 && j.error === "already", "2504 no puede tomar otra");
[s, j] = await call("POST", "/api/event", { action: "claim", apt: "1504" });
ok(s === 400 && j.error === "bad_apt", "1504 no es de la torre");
await call("POST", "/api/event", { action: "claim", apt: "3001" });
[s, j] = await call("POST", "/api/event", { action: "claim", apt: "2201" });
ok(s === 200 && j.event.give.claims.length === 3, "tercera cerveza");
[s, j] = await call("POST", "/api/event", { action: "claim", apt: "2810" });
ok(s === 409 && j.error === "sold_out", "se acabaron");
const cid = j.event.give.claims[0].id;
[s, j] = await call("POST", "/api/event", { action: "unclaim", id: cid });
ok(j.event.give.claims.length === 2 && !j.event.give.claims.some((c) => c.apt === "2504"), "quitar una entrega la regresa");
[s, j] = await call("POST", "/api/event", { action: "modeNormal" });
ok(!j.event.mode && j.event.give.claims.length === 2, "volver a evento normal conserva la lista");

// —— Historial de quien toma cerveza ——
let r1 = await fetch(BASE + "/api/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ orderType: "apartment", apartment: "Depto 2611", name: "Test", items: [{ id: "f-guac", name: "Guacamole", qty: 1 }] }) });
ok(r1.status === 200, "pedido previo del 2611 (" + r1.status + ")");
[s, j] = await call("POST", "/api/event", { action: "giveSetup", total: 24, onePerApt: true, resetClaims: true });
await call("POST", "/api/event", { action: "claim", apt: "2611" });
[s, j] = await call("POST", "/api/event", { action: "claim", apt: "2812" });
const c1 = j.event.give.claims.find((c) => c.apt === "2611"), c2 = j.event.give.claims.find((c) => c.apt === "2812");
ok(c1.hist && c1.hist.known && c1.hist.orders === 1, "2611 sale como cliente (1 pedido)");
ok(c2.hist && !c2.hist.known, "2812 sale como nuevo");
ok(j.event.give.summary.known === 1 && j.event.give.summary.fresh === 1, "resumen 1 cliente / 1 nuevo");
[s, j] = await call("GET", "/api/event");
ok(j.event.give.claims.find((c) => c.apt === "2611").hist.known, "GET también trae el historial");
console.log(fails ? `${fails} FAILED` : "ALL PASS");
process.exit(fails ? 1 : 0);
