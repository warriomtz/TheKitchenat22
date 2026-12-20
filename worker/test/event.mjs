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
ok(s === 200 && j.event.kitchen.length === 6 && j.event.bar.length === 5 && j.event.bar.every((x) => x.charge) && j.event.beer.brands.length === 0, "evento 11 dic: 5 platillos, 5 cervezas a la carta");
ok(j.event.bar.find((x) => x.id === "corona").total === 32 && j.event.kitchen.find((x) => x.id === "bagel-pizza").total === 8, "Corona 32, Bagel pizza 8");
[s, j] = await call("POST", "/api/event", { action: "use", side: "bar", id: "corona" });
[s, j] = await call("POST", "/api/event", { action: "reset" });
ok(j.event.bar.find((x) => x.id === "corona").used === 0 && j.event.bar.length === 5, "reiniciar deja los mismos productos en cero");
[s] = await fetch(BASE + "/api/event").then((r) => [r.status]);
ok(s === 401 || s === 403, "requiere código de admin");
for (let i = 0; i < 4; i++) [s, j] = await call("POST", "/api/event", { action: "use", side: "kitchen", id: "boneless-bbq" });
ok(j.event.kitchen.find((x) => x.id === "boneless-bbq").used === 3, "boneless BBQ no baja de 0 (3 de 3)");
[s, j] = await call("POST", "/api/event", { action: "extra", id: "boneless-buffalo" });
ok(j.event.kitchen.find((x) => x.id === "boneless-buffalo").extra === 1, "extra de boneless buffalo");
[s, j] = await call("POST", "/api/event", { action: "extra", id: "club" });
ok(s === 200 && j.event.kitchen.every((x) => x.extraOk) && j.event.kitchen.find((x) => x.id === "club").extra === 1, "extras en todos los platillos del evento");
for (let i = 0; i < 3; i++) [s, j] = await call("POST", "/api/event", { action: "use", side: "bar", id: "victoria" });
ok(j.event.bar.find((x) => x.id === "victoria").used === 3 && j.event.bar.reduce((a, x) => a + x.used, 0) === 3, "3 Victorias vendidas = 3 por cobrar");
[s, j] = await call("POST", "/api/event", { action: "unuse", side: "bar", id: "victoria" });
ok(j.event.bar.find((x) => x.id === "victoria").used === 2, "deshacer en barra");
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

// —— Barra ligada al inventario real ——
await call("POST", "/api/bar-inventory", { action: "set", id: "b-beer-corona", qty: 10 });
[s, j] = await call("GET", "/api/event");
let cor = j.event.bar.find((x) => x.id === "corona");
ok(cor.sku === "b-beer-corona" && cor.stock === 10, "Corona muestra el inventario real (10)");
ok(j.event.bar.find((x) => x.id === "heineken-0").sku === "b-beer-heineken", "Heineken 0.0 ligada a Heineken del Bar");
const usedBefore = cor.used;
[s, j] = await call("POST", "/api/event", { action: "use", side: "bar", id: "corona" });
cor = j.event.bar.find((x) => x.id === "corona");
ok(cor.stock === 9 && cor.used === usedBefore + 1, "vender 1 Corona baja el inventario real a 9");
let [s2, bj] = await call("GET", "/api/bar-inventory");
const row = bj.bar.groups.flatMap((g) => g.rows).find((r) => r.id === "b-beer-corona");
ok(row.qty === 9 && row.sold >= 1, "pestaña Bar también muestra 9 y la venta");
[s, j] = await call("POST", "/api/event", { action: "unuse", side: "bar", id: "corona" });
ok(j.event.bar.find((x) => x.id === "corona").stock === 10, "deshacer regresa la Corona al inventario");

// —— Cocina ligada al inventario real ——
await call("POST", "/api/kitchen-inventory", { action: "set", id: "bagel", qty: 10 });
await call("POST", "/api/kitchen-inventory", { action: "set", id: "chips", qty: 500 });
await call("POST", "/api/kitchen-inventory", { action: "set", id: "pan-hamburguesa", qty: 5 });
await call("POST", "/api/kitchen-inventory", { action: "set", id: "papas-francesa", qty: 1000 });
await call("POST", "/api/kitchen-inventory", { action: "set", id: "pollo-empanizado", qty: 4 });
await call("POST", "/api/kitchen-inventory", { action: "set", id: "carne-hamburguesa", qty: 4 });
await call("POST", "/api/event", { action: "reset" });
await call("POST", "/api/event", { action: "use", side: "kitchen", id: "bagel-pizza" });
await call("POST", "/api/event", { action: "use", side: "kitchen", id: "hamburguesa-pollo" });
let [ks, kj] = await call("GET", "/api/kitchen-inventory");
let ki = kj.inventory.items;
ok(ki.bagel.qty === 9 && ki.chips.qty === 455, "bagel pizza descuenta 1 bagel y 45 g de chips");
ok(ki["pan-hamburguesa"].qty === 4 && ki["pollo-empanizado"].qty === 3 && ki["carne-hamburguesa"].qty === 4 && ki["papas-francesa"].qty === 880, "hamburguesa de pollo: pan, pollo y 120 g de papas a la francesa");
await call("POST", "/api/event", { action: "unuse", side: "kitchen", id: "bagel-pizza" });
[ks, kj] = await call("GET", "/api/kitchen-inventory");
ok(kj.inventory.items.bagel.qty === 10 && kj.inventory.items.chips.qty === 500, "deshacer regresa bagel y chips");

await call("POST", "/api/kitchen-inventory", { action: "set", id: "salsa-buffalo", qty: 500 });
await call("POST", "/api/kitchen-inventory", { action: "set", id: "salsa-bbq", qty: 500 });
await call("POST", "/api/event", { action: "use", side: "kitchen", id: "boneless-buffalo" });
await call("POST", "/api/event", { action: "use", side: "kitchen", id: "boneless-bbq" });
[ks, kj] = await call("GET", "/api/kitchen-inventory");
ok(kj.inventory.items["salsa-buffalo"].qty === 455 && kj.inventory.items["salsa-bbq"].qty === 455, "cada boneless descuenta 45 g de su salsa");

// —— Cuentas por persona ——
for (const id of ["b-beer-corona", "b-beer-victoria", "b-beer-heineken"]) await call("POST", "/api/bar-inventory", { action: "set", id, qty: 10 });
[s, j] = await call("POST", "/api/event", { action: "reset" });
ok(j.event.tabsOn === true && j.event.tabs.length === 0 && j.event.beerPrice > 0, "cuentas activas, precio de cerveza " + j.event.beerPrice);
[s, j] = await call("POST", "/api/event", { action: "tabOpen", name: "Ana" });
const ana = j.event.tabs.find((t) => t.name === "Ana");
[s, j] = await call("POST", "/api/event", { action: "tabOpen", name: "Luis" });
const luis = j.event.tabs.find((t) => t.name === "Luis");
await call("POST", "/api/event", { action: "use", side: "bar", id: "corona", tabId: ana.id });
await call("POST", "/api/event", { action: "use", side: "bar", id: "victoria", tabId: ana.id });
[s, j] = await call("POST", "/api/event", { action: "use", side: "bar", id: "corona", tabId: luis.id });
let A = j.event.tabs.find((t) => t.id === ana.id), L = j.event.tabs.find((t) => t.id === luis.id);
ok(A.lines.length === 2 && L.lines.length === 1 && A.lines[0].price === j.event.beerPrice, "Ana 2 cervezas, Luis 1, a precio de menú");
[s, j] = await call("POST", "/api/event", { action: "use", side: "bar", id: "heineken-0", tabId: luis.id });
ok(j.event.tabs.find((t) => t.id === luis.id).lines.slice(-1)[0].price === 65, "Heineken 0.0% a $65 (sin alcohol)");
await call("POST", "/api/event", { action: "unuse", side: "bar", id: "heineken-0", tabId: luis.id });
[s, j] = await call("POST", "/api/event", { action: "unuse", side: "bar", id: "victoria", tabId: ana.id });
A = j.event.tabs.find((t) => t.id === ana.id);
ok(A.lines.length === 1 && A.lines[0].item === "corona", "quitar la última de Ana");
[s, j] = await call("POST", "/api/event", { action: "unuse", side: "bar", id: "corona" });
ok(j.event.tabs.find((t) => t.id === luis.id).lines.length === 0, "↺ de la tarjeta quita la Corona más reciente (Luis)");
[s, j] = await call("POST", "/api/event", { action: "tabPaid", id: ana.id });
ok(j.event.tabs.find((t) => t.id === ana.id).paid === true, "Ana pagada");
[s] = await call("POST", "/api/event", { action: "tabDelete", id: ana.id });
ok(s === 409, "no se borra una cuenta con consumo");
[s, j] = await call("POST", "/api/event", { action: "tabDelete", id: luis.id });
ok(!j.event.tabs.some((t) => t.id === luis.id), "se borra una cuenta vacía");
console.log(fails ? `${fails} FAILED` : "ALL PASS");
process.exit(fails ? 1 : 0);
