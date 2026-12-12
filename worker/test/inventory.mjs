// Inventory test against a running `wrangler dev` (default http://127.0.0.1:8787)
const BASE = process.env.API || "http://127.0.0.1:8787";
const CODE = process.env.ADMIN_CODE || "test-admin-code-123456";
let fails = 0;
const ok = (c, m) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fails++; };
const call = async (method, path, body, code) => {
  const r = await fetch(BASE + path, {
    method,
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.7", ...(code ? { "X-Admin-Code": code } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let j = null; try { j = await r.json(); } catch {}
  return [r.status, j];
};
await call("POST", "/api/admin/import", { data: { menu: { mealprep: { subcategories: { Plan: { items: [{ id: "m-salmon", name: "Salmón", price: 259 }] } } } } } }, CODE);
let [s, j] = await call("GET", "/api/kitchen-inventory", null, CODE);
ok(s === 200 && j.inventory.items.salmon.qty === 3, "seeded salmon 3");
ok(j.autoOut.includes("mp-side-sopaTomate"), "sopa de tomate auto agotada");
ok(j.inventory.items["rollos-primavera"] && !j.inventory.items["rollos-primavera"].noShop && j.inventory.items["carne-molida"].noShop === true, "rollos primavera de vuelta en la lista de compras; carne molida sigue fuera");
ok(j.inventory.items["palitos-mozzarella"] && j.inventory.items["palitos-mozzarella"].packQty === 90 && j.inventory.items["palitos-mozzarella"].packCost === 299 && j.inventory.recipes["side:mozzarellaSticks"][0].qty === 5 && !j.autoOut.includes("mp-side-mozzarellaSticks"), "palitos de mozzarella: item, caja 90 / $299, 5 pzas por complemento");
[s, j] = await call("POST", "/api/orders", { orderType: "dinein", items: [
  { id: "m-salmon", name: "Salmón", qty: 2, opts: { mpSides: { arroz: 2, quinoa: 1 } } },
  { id: "m-pollo-100", name: "Pollo", qty: 1, opts: { chickenSize: "100", mpSides: { arroz: 1, frijol: 1 } } } ] });
ok(s === 200 && j.order.inv && j.order.inv.salmon === 2, "order deducts salmon x2");
const oid = j.order.id;
[s, j] = await call("GET", "/api/kitchen-inventory", null, CODE);
const it = j.inventory.items;
ok(it.salmon.qty === 1 && it["pollo-100"].qty === 1 && it["pollo-200"].qty === 7 && it.arroz.qty === 12 - 2 * 2 - 1 && it.quinoa.qty === 0 && it.frijol.qty === 2, "quantities after order");
ok(j.autoOut.includes("m-sirloin") === false && j.autoOut.includes("mp-side-quinoa") && j.autoOut.includes("side-salad") && j.autoOut.includes("f-ensalada") && !j.autoOut.includes("mp-side-arroz"), "quinoa agotada, salad agotada, rice available");
[s, j] = await call("POST", "/api/orders", { action: "update", orderId: oid, status: "dismissed" }, CODE);
[s, j] = await call("GET", "/api/kitchen-inventory", null, CODE);
ok(j.inventory.items.salmon.qty === 3 && j.inventory.items.quinoa.qty === 2, "dismiss gives back");
[s, j] = await call("POST", "/api/orders", { action: "update", orderId: oid, status: "open" }, CODE);
[s, j] = await call("GET", "/api/kitchen-inventory", null, CODE);
ok(j.inventory.items.salmon.qty === 1, "reopen deducts again");
[s, j] = await call("POST", "/api/kitchen-inventory", { action: "add", id: "salmon", delta: 5 }, CODE);
ok(s === 200 && j.inventory.items.salmon.qty === 6, "restock +5");
[s, j] = await call("POST", "/api/orders", { action: "delete", orderId: oid }, CODE);
[s, j] = await call("GET", "/api/kitchen-inventory", null, CODE);
ok(j.inventory.items["queso-suave"] && j.inventory.items["queso-suave"].group === "Lácteos" && j.inventory.recipes["f-papas-queso"].some((r) => r.ing === "queso-suave" && r.qty === 50) && !j.autoOut.includes("f-papas-queso"), "queso suave en inventario y en receta de papas con queso, sin bloquear mientras no tenga existencia");
await call("POST", "/api/kitchen-inventory", { action: "set", id: "tzatziki", qty: 500 }, CODE);
[s, j] = await call("GET", "/api/kitchen-inventory", null, CODE);
const outRich = [...j.autoOut].sort().join(",");
await call("POST", "/api/kitchen-inventory", { action: "set", id: "tzatziki", qty: 0 }, CODE);
[s, j] = await call("GET", "/api/kitchen-inventory", null, CODE);
ok([...j.autoOut].sort().join(",") === outRich, "tzatziki en 0 no cambia que platillos se bloquean (solo avisa)");
[s, j] = await call("GET", "/api/kitchen-inventory", null, CODE);
ok(j.inventory.items["carne-molida"].offMenu === true && j.inventory.items.quinoa.offMenu === true, "carne molida y quinoa marcadas fuera de menú");
ok(j.inventory.items["sopa-cebolla"] && j.inventory.recipes["side:sopaCebolla"][0].ing === "sopa-cebolla" && !j.autoOut.includes("mp-side-sopaCebolla") && j.inventory.items["sopa-tomate"].offMenu === true && j.inventory.items["tomate-racimo"].offMenu === true, "sopa de cebolla en inventario; sopa de tomate y sus ingredientes fuera de menú");
[s, j] = await call("POST", "/api/kitchen-inventory", { action: "meta", id: "arroz", offMenu: true }, CODE);
ok(s === 200 && j.inventory.items.arroz.offMenu === true, "se puede mover un item a fuera de menú");
[s, j] = await call("POST", "/api/kitchen-inventory", { action: "meta", id: "arroz", offMenu: false }, CODE);
ok(s === 200 && !j.inventory.items.arroz.offMenu, "y regresarlo al menú");
[s, j] = await call("GET", "/api/kitchen-inventory", null, CODE);
ok(j.inventory.items["pulled-pork"].name === "Cochinita pibil" && j.inventory.items["pulled-pork"].group === "Proteínas" && j.inventory.items["cebolla-curtida"].group === "Verdura" && j.inventory.recipes["f-pulled-pork"].some((r) => r.ing === "papas-gajo" && r.if.side === "wedges") && j.inventory.recipes["f-pulled-pork"].filter((r) => r.ing === "papas-francesa" && r.if.side === "french").length === 1 && j.inventory.recipes["f-pulled-pork"].find((r) => r.ing === "cebolla-curtida").qty === 1 && j.inventory.items["cebolla-curtida"].unit === "porciones" && j.inventory.recipes["f-pulled-pork"].filter((r) => r.ing === "pan-rebanada").length === 1 && j.inventory.recipes["f-pulled-pork"].find((r) => r.ing === "pan-rebanada").qty === 2 && !j.autoOut.includes("f-pulled-pork"), "pulled pork: proteína + cebolla curtida + ensalada o papas gajo");
await call("POST", "/api/kitchen-inventory", { action: "set", id: "palitos-mozzarella", qty: 12 }, CODE);
[s, j] = await call("POST", "/api/orders", { orderType: "dinein", items: [ { id: "f-papas-t", name: "Papas trufadas", qty: 2, opts: { mozzaExtra: "1" } }, { id: "f-guac", name: "Guacamole", qty: 1 } ] });
ok(s === 200 && j.order.items[0].opts && j.order.items[0].opts.mozzaExtra === "1", "extra dedos de queso llega en opts");
[s, j] = await call("GET", "/api/kitchen-inventory", null, CODE);
ok(j.inventory.items["palitos-mozzarella"].qty === 2 && j.autoOut.includes("mp-side-mozzarellaSticks"), "extra dedos de queso descuenta 5 pzas por orden y se agota con <5");

[s, j] = await call("GET", "/api/kitchen-inventory", null, CODE);
ok(j.inventory.items.salmon.qty === 8, "delete open order gives back");
[s, j] = await call("POST", "/api/stock", { outOfStock: ["f-x", "mp-side-sopaTomate"] }, CODE);
[s, j] = await call("GET", "/api/stock");
ok(j.outOfStock.includes("f-x") && j.outOfStock.includes("mp-side-sopaTomate") && j.auto.includes("mp-side-sopaTomate"), "stock = manual + auto");
// club chicken + burger patty
[s, j] = await call("POST", "/api/orders", { orderType: "dinein", items: [
  { id: "f-club", name: "Club", qty: 2 },
  { id: "f-burger", name: "Hamburguesa", qty: 1, opts: { burger: "chicken" } },
  { id: "f-burger", name: "Hamburguesa", qty: 1, opts: { burger: "beef" } } ] });
[s, j] = await call("GET", "/api/kitchen-inventory", null, CODE);
ok(j.inventory.items["pollo-100"].qty === 0 && j.inventory.items["pollo-club"].qty === 5 && j.inventory.items["carne-hamburguesa"].qty === 8, "club uses 100 g portions (not club portions) + beef burger deduct; chicken burger doesn't");
ok(j.inventory.items["pollo-200"].offMenu === true && j.inventory.items["pollo-club"].offMenu === true, "porciones de 200 g y club: fuera de menú");
await call("POST", "/api/kitchen-inventory", { action: "set", id: "pan-hamburguesa", qty: 5 }, CODE);
[s, j] = await call("POST", "/api/kitchen-inventory", { action: "set", id: "carne-hamburguesa", qty: 0 }, CODE);
ok(j.autoOut.includes("f-burger-beef") && !j.autoOut.includes("f-burger"), "beef option blocked, burger still available");
[s, j] = await call("POST", "/api/kitchen-inventory", { action: "set", id: "pollo-100", qty: 0 }, CODE);
ok(j.autoOut.includes("mp-chicken-100") && j.autoOut.includes("mp-chicken-200") && j.autoOut.includes("f-club") && !j.autoOut.includes("m-pollo-100"), "100 g out: 100 g, 200 g and club blocked; breaded keeps the dish");
[s, j] = await call("POST", "/api/kitchen-inventory", { action: "set", id: "pollo-100", qty: 1 }, CODE);
ok(j.autoOut.includes("mp-chicken-200") && !j.autoOut.includes("mp-chicken-100") && !j.autoOut.includes("f-club"), "1 portion: 200 g blocked (needs 2), 100 g and club available");
[s, j] = await call("POST", "/api/kitchen-inventory", { action: "set", id: "pollo-100", qty: 4 }, CODE);
[s, j] = await call("POST", "/api/orders", { orderType: "dinein", items: [{ id: "m-pollo-100", name: "Pollo", qty: 1, opts: { chickenSize: "200" } }] });
[s, j] = await call("GET", "/api/kitchen-inventory", null, CODE);
ok(j.inventory.items["pollo-100"].qty === 2 && j.inventory.items["pollo-200"].qty === 7, "200 g order deducts 2 portions of 100 g");
[s, j] = await call("POST", "/api/kitchen-inventory", { action: "set", id: "pollo-100", qty: 0 }, CODE);
[s, j] = await call("POST", "/api/kitchen-inventory", { action: "set", id: "pollo-empanizado", qty: 0 }, CODE);
ok(j.autoOut.includes("m-pollo-100"), "all three chicken options out -> dish out");
await call("POST", "/api/kitchen-inventory", { action: "set", id: "pollo-empanizado", qty: 11 }, CODE);
// pollo 100 g also used by pasta/ensalada (+1 with extra chicken)
[s, j] = await call("POST", "/api/kitchen-inventory", { action: "set", id: "pollo-100", qty: 10 }, CODE);
[s, j] = await call("POST", "/api/orders", { orderType: "dinein", items: [
  { id: "f-alfredo", name: "Alfredo", qty: 1 },
  { id: "f-pesto", name: "Pesto", qty: 1, opts: { extraChicken: "1" } },
  { id: "f-ensalada", name: "Ensalada", qty: 2 },
  { id: "m-pollo-100", name: "Pollo", qty: 1, opts: { chickenSize: "100" } } ] });
[s, j] = await call("GET", "/api/kitchen-inventory", null, CODE);
ok(j.inventory.items["pollo-100"].qty === 10 - 1 - 2 - 2 - 1, "pollo 100 g shared by pasta, ensalada, meal prep (+extra)");
[s, j] = await call("POST", "/api/kitchen-inventory", { action: "set", id: "pollo-100", qty: 0 }, CODE);
ok(j.autoOut.includes("f-alfredo") && j.autoOut.includes("f-pesto") && j.autoOut.includes("f-ensalada"), "pollo 100 g out blocks pasta and ensalada");
// breaded chicken, buns, bagels
[s, j] = await call("POST", "/api/orders", { orderType: "dinein", items: [
  { id: "f-burger", name: "Hamburguesa", qty: 1, opts: { burger: "chicken" } },
  { id: "f-pechuga-pomodoro", name: "Pomodoro", qty: 2 },
  { id: "f-bagel-pizza", name: "Bagel pizza", qty: 1 },
  { id: "f-bagel-h", name: "Bagel huevo", qty: 2 } ] });
[s, j] = await call("GET", "/api/kitchen-inventory", null, CODE);
const q = j.inventory.items;
ok(q["pollo-empanizado"].qty === 12 - 1 - 1 - 2 && q.bagel.qty === 9 - 3 && q["pan-hamburguesa"].qty === 4, "breaded chicken / bagels / bun deduct");
[s, j] = await call("POST", "/api/kitchen-inventory", { action: "set", id: "pan-hamburguesa", qty: 0 }, CODE);
ok(j.autoOut.includes("f-burger"), "burger blocked when buns reach 0");
// receipt: item # + packs -> stock
[s, j] = await call("POST", "/api/kitchen-inventory", { action: "set", id: "pan-hamburguesa", qty: 4 }, CODE);
[s, j] = await call("POST", "/api/kitchen-inventory", { action: "meta", id: "pan-hamburguesa", itemNo: "TEST-77", packText: "8 pza" }, CODE);
[s, j] = await call("POST", "/api/kitchen-inventory", { action: "receive", text: "TEST-77 2 150\nNOPE 1\nbasura", dry: true }, CODE);
ok(j.report[0].status === "ok" && j.report[0].after === 20 && j.report[1].status === "no_match" && j.report[2].status === "unreadable", "receipt dry run");
[s, j] = await call("GET", "/api/kitchen-inventory", null, CODE);
ok(j.inventory.items["pan-hamburguesa"].qty === 4, "dry run does not change stock");
[s, j] = await call("POST", "/api/kitchen-inventory", { action: "receive", text: "test-77 2 150" }, CODE);
ok(j.applied && j.inventory.items["pan-hamburguesa"].qty === 20 && j.inventory.items["pan-hamburguesa"].packCost === 150, "receipt applied");
// takeout containers: 82 seeded; every dish of an order that is NOT "dine in" uses one (drinks and packaged items don't)
[s, j] = await call("GET", "/api/kitchen-inventory", null, CODE);
const box0 = j.inventory.items["recipiente-llevar"];
ok(box0 && box0.qty === 82 && box0.min === 10 && box0.unit === "piezas", "takeout containers seeded at 82, alert at 10");
[s, j] = await call("POST", "/api/orders", { orderType: "dinein", items: [{ id: "f-club", name: "Club", qty: 1 }] });
ok(s === 200 && !(j.order.inv && j.order.inv["recipiente-llevar"]), "dine-in order does not use containers");
[s, j] = await call("POST", "/api/orders", { orderType: "apartment", apartment: "1204", items: [
  { id: "f-club", name: "Club", qty: 1 }, { id: "f-burger", name: "Burger", qty: 2 }, { id: "d-latte", name: "Latte", qty: 3 }, { id: "f-bolsa", name: "Bolsa", qty: 1 }] });
ok(s === 200 && j.order.inv && j.order.inv["recipiente-llevar"] === 3, "apartment order: 3 dishes = 3 containers (drink and chips bag excluded)");
const toid = j.order.id;
[s, j] = await call("GET", "/api/kitchen-inventory", null, CODE);
ok(j.inventory.items["recipiente-llevar"].qty === 79, "containers 82 -> 79");
[s, j] = await call("POST", "/api/orders", { orderType: "amenity", amenity: "Terraza", items: [{ id: "d-latte", name: "Latte", qty: 1 }] });
ok(s === 200 && !(j.order.inv && j.order.inv["recipiente-llevar"]), "drinks-only takeout order uses no container");
[s, j] = await call("POST", "/api/orders", { action: "update", orderId: toid, status: "dismissed" }, CODE);
[s, j] = await call("GET", "/api/kitchen-inventory", null, CODE);
ok(j.inventory.items["recipiente-llevar"].qty === 82, "dismissed takeout order gives its containers back");
// ---- bar inventory on the server
[s, j] = await call("POST", "/api/bar-inventory", { action: "set", id: "b-ing-prosecco", bottles: 3, openPct: 50 }, CODE);
ok(j.ok && Math.abs(j.bar.groups[0].rows[0].qty - 2.5 * (750 / (2 * 29.5735))) < 0.05, "bar: bottles+open% set the servings on hand");
[s, j] = await call("POST", "/api/bar-inventory", { action: "set", id: "b-ing-aperol", bottles: 1 }, CODE);
[s, j] = await call("POST", "/api/bar-inventory", { action: "set", id: "b-beer-corona", qty: 6 }, CODE);
[s, j] = await call("POST", "/api/bar-inventory", { action: "set", id: "d-soda-ginger-ale", qty: 2 }, CODE);
const barRows = (jj) => Object.fromEntries(jj.bar.groups.flatMap((g) => g.rows).map((r) => [r.id, r]));
[s, j] = await call("GET", "/api/bar-inventory", null, CODE);
const b0 = barRows(j);
[s, j] = await call("POST", "/api/orders", { orderType: "dinein", items: [
  { id: "b-aperol", name: "Aperol Spritz", qty: 2 },
  { id: "b-st-germain", name: "St Germain", qty: 1 },
  { id: "b-cerveza", name: "Cerveza", qty: 2, customizations: "Corona" } ] });
const barOrder = j.order.id;
[s, j] = await call("GET", "/api/bar-inventory", null, CODE);
let b1 = barRows(j);
ok(Math.abs(b0["b-ing-prosecco"].qty - b1["b-ing-prosecco"].qty - 3) < 0.01 && Math.abs(b0["b-ing-aperol"].qty - b1["b-ing-aperol"].qty - 2) < 0.01, "bar: spritz drinks deduct prosecco/aperol");
ok(b1["b-beer-corona"].qty === 4 && b1["d-soda-ginger-ale"].qty === 1, "bar: beer by name and ginger ale deduct");
ok(b1["b-ing-cointreau"].qty === null && b1["b-ing-cointreau"].sold === 1 && !j.autoOut.includes("b-ing-cointreau"), "bar: not-counted item is not controlled (no agotado)");
[s, j] = await call("POST", "/api/orders", { action: "update", orderId: barOrder, status: "dismissed" }, CODE);
[s, j] = await call("GET", "/api/bar-inventory", null, CODE);
b1 = barRows(j);
ok(b1["b-beer-corona"].qty === 6 && Math.abs(b0["b-ing-prosecco"].qty - b1["b-ing-prosecco"].qty) < 0.01 && b1["b-beer-corona"].sold === 0, "bar: dismissing gives the drinks back");
[s, j] = await call("POST", "/api/orders", { action: "update", orderId: barOrder, status: "open" }, CODE);
[s, j] = await call("GET", "/api/bar-inventory", null, CODE);
ok(barRows(j)["b-beer-corona"].qty === 4, "bar: reopening deducts again");
// Cerveza sin alcohol: Heineken 0.0% vs Modelo 0.0% (Mario 2026-12-11)
await call("POST", "/api/bar-inventory", { action: "set", id: "b-beer-heineken", qty: 5 }, CODE);
await call("POST", "/api/bar-inventory", { action: "set", id: "b-cerveza-na", qty: 5 }, CODE);
await call("POST", "/api/orders", { orderType: "dinein", items: [
  { id: "b-cerveza-na", name: "Cerveza sin alcohol", qty: 2, customizations: "Heineken 0.0%" },
  { id: "b-cerveza-na", name: "Cerveza sin alcohol", qty: 1, customizations: "Modelo 0.0%" } ] });
[s, j] = await call("GET", "/api/bar-inventory", null, CODE);
ok(barRows(j)["b-beer-heineken"].qty === 3 && barRows(j)["b-cerveza-na"].qty === 4, "bar: sin alcohol descuenta Heineken 0.0% o Modelo 0.0%");
[s, j] = await call("POST", "/api/bar-inventory", { action: "set", id: "d-soda-ginger-ale", qty: 0 }, CODE);
ok(j.autoOut.includes("d-soda-ginger-ale"), "bar: count 0 -> agotado");
[s, j] = await call("GET", "/api/stock", null);
ok(j.outOfStock.includes("d-soda-ginger-ale"), "bar: agotado reaches the public stock list");
[s, j] = await call("POST", "/api/bar-inventory", { action: "set", id: "b-ing-aperol", bottles: 0 }, CODE);
[s, j] = await call("POST", "/api/bar-inventory", { action: "set", id: "b-spirit-mezcal", bottles: 0 }, CODE);
ok(!j.autoOut.includes("b-ing-aperol") && !j.autoOut.includes("b-spirit-mezcal"), "bar: mixology/bottle drinks are counted but never auto-agotado");
{
  let [s0, g0] = await call("GET", "/api/kitchen-inventory", null, CODE);
  const before = g0.inventory.items.salmon.qty;
  const [s1, o1] = await call("POST", "/api/kitchen-inventory", { action: "own", kind: "consumo", who: "Mario", dishes: [{ id: "m-salmon", qty: 1 }] }, CODE);
  ok(s1 === 200 && o1.inventory.items.salmon.qty === before - 1 && o1.ownLog.length >= 1, "own: staff meal deducts by recipe");
  const [s2, o2] = await call("POST", "/api/kitchen-inventory", { action: "own_undo", id: o1.entry.id }, CODE);
  ok(s2 === 200 && o2.inventory.items.salmon.qty === before, "own: undo gives it back");
  await call("POST", "/api/bar-inventory", { action: "set", id: "b-beer-corona", qty: 10 }, CODE);
  const [s4, b1] = await call("POST", "/api/bar-inventory", { action: "own", id: "b-beer-corona", qty: 2, who: "Diego" }, CODE);
  const row = (v) => v.bar.groups.flatMap((g) => g.rows).find((r) => r.id === "b-beer-corona");
  ok(s4 === 200 && row(b1).qty === 8 && row(b1).sold === 0, "bar own: deducts count, not a sale");
  const [, u2] = await call("POST", "/api/kitchen-inventory", { action: "own_undo", id: b1.entry.id }, CODE);
  const [, g2] = await call("GET", "/api/bar-inventory", null, CODE);
  ok(row(g2).qty === 10, "bar own: undo restores");
  await call("POST", "/api/kitchen-inventory", { action: "set", id: "tomate-racimo", qty: 1814 }, CODE);
  await call("POST", "/api/kitchen-inventory", { action: "set", id: "cebolla", qty: 4 }, CODE);
  const [, g5] = await call("GET", "/api/kitchen-inventory", null, CODE);
  const sb = g5.inventory.items["sopa-tomate"].qty;
  const [s6, k6] = await call("POST", "/api/kitchen-inventory", { action: "cook", id: "sopa-tomate", n: 1 }, CODE);
  ok(s6 === 200 && k6.inventory.items["sopa-tomate"].qty === sb + 8 && k6.inventory.items["tomate-racimo"].qty === 907 && k6.inventory.items.cebolla.qty === 2 && k6.inventory.items["sopa-tomate"].cookRecipe.some((r) => r.ing === "queso-rayado" && r.qty === 60), "sopa de tomate: una tanda = +8 porciones, -907 g tomate, -2 cebollas");
  const [, g7] = await call("GET", "/api/kitchen-inventory", null, CODE);
  ok(g7.inventory.items["ajo-cabeza"].qty === 0 && g7.inventory.items["ajo-cabeza"].buyWith === "sopa-tomate" && !g7.autoOut.includes("ajo-cabeza"), "sopa: ajo starts at 0, tied to the soup, not agotado");
  ok(!g7.inventory.recipes["side:sopaTomate"].some((r) => r.ing === "queso-rayado"), "sopa: no queso per portion (it is in the batch)");
  const [, g8] = await call("GET", "/api/kitchen-inventory", null, CODE);
  ok(!g8.inventory.items.aguacate && g8.inventory.items.guacamole.recipeNote === "2 aguacates" && !g8.inventory.items.guacamole.cookRecipe, "guacamole: single item, recipe note says 2 aguacates");
  const [s3] = await call("POST", "/api/kitchen-inventory", { action: "own", dishes: [] }, CODE);
  ok(s3 === 400, "own: empty rejected");
}
console.log(fails ? "FAILED " + fails : "ALL PASS");
process.exit(fails ? 1 : 0);
