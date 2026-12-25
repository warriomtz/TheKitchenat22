/**
 * The Kitchen at 22 — API (Cloudflare Worker + Durable Object)
 *
 * Replaces JSONBin. Same routes as the old local server.py so the site's
 * existing "server mode" in js/store.js works unchanged:
 *
 *   GET  /api/stock | /api/hours | /api/menu | /api/announcement      (public)
 *   GET  /api/orders | /api/analytics | /api/bar-inventory            (admin)
 *   POST /api/orders {action:"create"}                                (public)
 *   POST /api/analytics {action:"track"}                              (public)
 *   POST /api/stock | /api/hours | /api/menu/item | /api/announcement
 *        /api/bar-inventory | /api/orders (status/items/delete)
 *        /api/analytics {action:"purge"}                              (admin)
 *   POST /api/admin/login {code}      check the admin code
 *   POST /api/admin/import {data}     one-time import from the JSONBin doc
 *
 * Admin auth: the admin code is a Worker SECRET (env.ADMIN_CODE). It is
 * never shipped to the browser. Clients send it in `X-Admin-Code` (or the
 * legacy `code` query/body field). Wrong codes are rate limited per IP.
 */
import { DurableObject } from "cloudflare:workers";

const MAX_ORDERS = 800;
const MAX_ANALYTICS = 2500;
const DEFAULT_HOURS = {
  closedDays: [2],
  open: "14:00",
  close: "21:00",
  deliveryClose: "20:30",
  forceClosed: false,
  forceOpen: false,
};
const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;

// ---- Bar inventory (bottled drinks), kept on the server like the kitchen one: every order deducts on arrival.
const ML_PER_OZ = 29.5735;
const servPerBot = (oz) => 750 / (oz * ML_PER_OZ);
const r2 = (n) => Math.round(n * 100) / 100;
const BAR_GROUPS = [
  {
    id: "spritz", label: "Spritz · botellas 750 ml", unit: "serv",
    note: "Aperol Spritz: 2 oz prosecco + 1 oz Aperol. St Germain Spritz: 2 oz prosecco + 1 oz Cointreau + Ginger Ale 350 ml.",
    skus: [
      { id: "b-ing-prosecco", name: "Prosecco", aliases: ["prosecco"], pourOz: 2, perBot: servPerBot(2) },
      { id: "b-ing-aperol", name: "Aperol", aliases: ["aperol"], pourOz: 1, perBot: servPerBot(1) },
      { id: "b-ing-cointreau", name: "Cointreau", aliases: ["cointreau", "controy"], pourOz: 1, perBot: servPerBot(1) },
    ],
  },
  {
    id: "beer", label: "Cerveza", unit: "pzas",
    skus: [
      { id: "b-beer-corona", name: "Corona", aliases: ["corona"] },
      { id: "b-beer-pacifico", name: "Pacífico", aliases: ["pacifico", "pacífico"] },
      { id: "b-beer-negra-modelo", name: "Negra Modelo", aliases: ["negra modelo", "negra_modelo"] },
      { id: "b-beer-modelo", name: "Modelo", aliases: ["modelo especial", "modelo"] },
      { id: "b-beer-victoria", name: "Victoria", aliases: ["victoria"] },
      { id: "b-beer-amstel", name: "Amstel Ultra", aliases: ["amstel"] },
      { id: "b-beer-heineken", name: "Heineken 0.0%", aliases: ["heineken 0.0", "heineken 0", "heineken zero", "heineken"] },
      { id: "b-beer-stella", name: "Stella Gold", aliases: ["stella gold", "stella"] },
      { id: "b-cerveza-na", name: "Modelo 0% (sin alcohol)", aliases: [] },
    ],
  },
  {
    id: "soda", label: "Refresco", unit: "pzas",
    skus: [
      { id: "d-soda-coke", name: "Coke Regular", aliases: ["coke regular", "coca", "coke"] },
      { id: "d-soda-coke-zero", name: "Coke Zero", aliases: ["coke zero", "coca zero"] },
      { id: "d-soda-coke-light", name: "Coke Light", aliases: ["coke light", "coca light"] },
      { id: "d-soda-sprite", name: "Sprite", aliases: ["sprite regular", "sprite"] },
      { id: "d-soda-sprite-zero", name: "Sprite Zero", aliases: ["sprite zero"] },
      { id: "d-soda-ginger-ale", name: "Ginger Ale (350 ml)", aliases: ["ginger ale", "ginger"] },
    ],
  },
  {
    id: "boing", label: "Boing", unit: "pzas",
    skus: [
      { id: "d-boing-grape", name: "Boing Uva", aliases: ["uva", "grape"] },
      { id: "d-boing-mango", name: "Boing Mango", aliases: ["mango"] },
      { id: "d-boing-strawberry", name: "Boing Fresa", aliases: ["fresa", "strawberry"] },
      { id: "d-boing-guava", name: "Boing Guayaba", aliases: ["guayaba", "guava"] },
    ],
  },
  {
    id: "wine", label: "Vino (copas)", unit: "copas",
    skus: [
      { id: "b-tinto-v", name: "Tinto", aliases: [] },
      { id: "b-blanco", name: "Blanco", aliases: [] },
      { id: "b-rosado", name: "Rosado", aliases: ["rosé", "rose"] },
    ],
  },
  {
    id: "spirits", label: "Spirits (botellas 750 ml)", unit: "serv",
    skus: [
      { id: "b-spirit-cognac", name: "Cognac (Martell)", aliases: ["cognac", "martell"], pourOz: 1.5, perBot: servPerBot(1.5) },
      { id: "b-spirit-gin-bombay", name: "Gin (Bombay)", aliases: ["bombay", "gin (bombay)"], pourOz: 1.5, perBot: servPerBot(1.5) },
      { id: "b-spirit-mezcal", name: "Mezcal (400 Conejos)", aliases: ["mezcal", "conejos"], pourOz: 1.5, perBot: servPerBot(1.5) },
      { id: "b-spirit-rum", name: "Ron (Matusalem)", aliases: ["matusalem", "ron"], pourOz: 1.5, perBot: servPerBot(1.5) },
    ],
  },
  {
    id: "fine", label: "Fine spirits (botellas 750 ml)", unit: "serv",
    skus: [
      { id: "b-fine-tequila", name: "Tequila (Don Julio 70)", aliases: ["don julio", "tequila"], pourOz: 1.5, perBot: servPerBot(1.5) },
      { id: "b-fine-vodka", name: "Vodka (Haku)", aliases: ["haku", "vodka"], pourOz: 1.5, perBot: servPerBot(1.5) },
      { id: "b-fine-whiskey", name: "Whiskey (Woodford)", aliases: ["woodford", "whiskey"], pourOz: 1.5, perBot: servPerBot(1.5) },
      { id: "b-fine-gin-monkey", name: "Gin (Monkey 47)", aliases: ["monkey 47", "monkey"], pourOz: 1.5, perBot: servPerBot(1.5) },
    ],
  },
  {
    id: "other", label: "Otras botellas", unit: "pzas",
    skus: [
      { id: "d-agua", name: "Agua mineral", aliases: [] },
      { id: "d-jugo", name: "Jugo verde", aliases: [] },
    ],
  },
];
const BAR_RECIPES = {
  "b-aperol": [{ id: "b-ing-prosecco", qty: 1 }, { id: "b-ing-aperol", qty: 1 }],
  "b-st-germain": [{ id: "b-ing-prosecco", qty: 1 }, { id: "b-ing-cointreau", qty: 1 }, { id: "d-soda-ginger-ale", qty: 1 }],
};
const BAR_PRODUCT_TO_GROUP = { "b-cerveza": "beer", "d-refresco": "soda", "d-boing": "boing", "b-spirits": "spirits", "b-fine-spirits": "fine" };
// Mixology / bottle-based groups are still counted but never switch a drink to "agotado" (their count is approximate for now).
/** Reorder level per SKU: at or below this count the item shows up in the 10 pm shopping list. */
const BAR_ALERT_AT = {
  "b-tinto-v": 2, "b-blanco": 2, "b-rosado": 2,
  "b-beer-corona": 6, "b-cerveza-na": 2, "b-beer-modelo": 3, "b-beer-victoria": 4, "b-beer-pacifico": 4, "b-beer-stella": 2,
  "d-soda-coke": 2, "d-soda-coke-light": 2, "d-soda-coke-zero": 2, "d-soda-sprite": 2, "d-soda-sprite-zero": 2, "d-soda-ginger-ale": 2,
  "d-agua": 4,
};
const BAR_SUPPLIER = {
  "b-beer-stella": "City Market", "d-soda-sprite": "City Market", "d-soda-sprite-zero": "City Market",
  "b-beer-pacifico": "Modelorama", "b-beer-victoria": "Modelorama", "b-cerveza-na": "Modelorama", "b-beer-modelo": "Modelorama", "b-beer-corona": "Modelorama",
  "d-soda-coke": "Costco", "d-soda-coke-light": "Costco", "d-soda-coke-zero": "Costco", "d-agua": "Costco",
  "b-tinto-v": "La Europea", "b-blanco": "La Europea", "b-rosado": "La Europea",
};
const BAR_NO_AUTO_OUT = new Set(["spritz", "spirits", "fine"]);
const BAR_SKUS = BAR_GROUPS.flatMap((g) => g.skus.map((s) => ({ ...s, group: g.id, unit: g.unit })));
const BAR_BY_ID = Object.fromEntries(BAR_SKUS.map((s) => [s.id, s]));
const normTxt = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
/** Bar day in Mexico City time (UTC-6, no DST). */
const barDay = () => new Date(Date.now() - 6 * 3600 * 1000).toISOString().slice(0, 10);

/** Starting kitchen inventory (Meal Prep). qty:null = not tracked. */
const INV_VERSION = 65;
const TAKEOUT_BOXES_PER_DISH = 1; // containers per dish in a takeout order (seed value; editable in Recetas)
// Already packaged / not served in a box: drinks (d-, b-), bag of chips, cookies, popsicles
const TAKEOUT_NO_BOX = (id) => /^(d-|b-)/.test(String(id)) || ["f-bolsa", "f-galletas", "f-stroopwafel", "f-paletas"].includes(String(id));
const INV_DEFAULT = {
  v: INV_VERSION,
  items: {
    "pollo-crudo": { name: "Pollo crudo (compra a granel)", unit: "g", group: "Proteínas", qty: null, min: null },
    "pollo-200": { name: "Pollo 200 g", unit: "unidades", group: "Proteínas", qty: 7, min: 1, costFrom: "pollo-crudo" },
    "pollo-100": { name: "Pollo 100 g", unit: "unidades", group: "Proteínas", qty: 2, min: 1, costFrom: "pollo-crudo" },
    "pollo-club": { name: "Pollo para Club sandwich", unit: "unidades", group: "Proteínas", qty: 5, min: 1, costFrom: "pollo-crudo" },
    "carne-hamburguesa": { name: "Carne de hamburguesa", unit: "unidades", group: "Proteínas", qty: 9, min: 2 },
    "pollo-empanizado": { name: "Pollo empanizado", unit: "unidades", group: "Proteínas", qty: 12, min: 2 },
    "pan-hamburguesa": { name: "Pan de hamburguesa", unit: "unidades", group: "Panes y harinas", qty: 2, min: 4 },
    bagel: { name: "Bagel", unit: "unidades", group: "Panes y harinas", qty: 9, min: 1 },
    pasta: { name: "Pasta cocida (lista)", unit: "porciones", group: "Pastas", qty: 6, min: 2, target: 6, cookRatio: 1 / 6, cookFrom: "pasta-cruda", cookLabel: "🍝 Ya cociné pasta", lowMsg: "🍝 HAY QUE HACER PASTA: quedan {n} porciones listas (meta {t})." },
    "pasta-cruda": { name: "Pasta sin hacer (empaque original)", unit: "paquetes", group: "Pastas", qty: 2, min: null },
    guacamole: { name: "Guacamole", unit: "porciones", group: "Verdura", qty: 2, min: 1, target: 2 },
    "queso-rayado": { name: "Queso rayado", unit: "g", group: "Lácteos", qty: 1300, min: 200 },
    "queso-suave": { name: "Queso amarillo suave", unit: "g", group: "Lácteos", qty: null, min: null }, // Mario enters stock/cost (qty null = not controlled)
    "queso-suizo": { name: "Queso suizo", unit: "rebanadas", group: "Lácteos", qty: 37, min: 10 },
    salami: { name: "Salami", unit: "g", group: "Carnes frías", qty: 220, min: 36 },
    "papas-francesa": { name: "Papas a la francesa", unit: "g", group: "Papas", qty: 9900, min: 1300 },
    "papas-gajo": { name: "Papas gajo", unit: "g", group: "Papas", qty: 1900, min: 500 },
    waffle: { name: "Waffle", unit: "unidades", group: "Panes y harinas", qty: 1, min: null },
    "verduras-salteadas": { name: "Verduras salteadas", unit: "g", group: "Complementos", qty: 510, min: 600 },
    boneless: { name: "Boneless", unit: "g", group: "Proteínas", qty: 1900, min: 600 },
    "bolsa-papa": { name: "Bolsas de papa", unit: "piezas", group: "Snacks", qty: 3, min: 5 },
    huevo: { name: "Huevo", unit: "piezas", group: "Huevo", qty: 0, min: 2 },
    tocino: { name: "Tocino", unit: "g", group: "Carnes frías", qty: 680, min: 165 },
    galletas: { name: "Galletas", unit: "piezas", group: "Dulces", qty: 6, min: 2 },
    "pulled-pork": { name: "Cochinita pibil", unit: "porciones", group: "Proteínas", qty: null, min: 2 }, // stock entered by Mario
    "cebolla-curtida": { name: "Cebolla morada curtida", unit: "porciones", group: "Verdura", qty: null, min: null },
    "mix-burrito": { name: "Mix burrito (carne, arroz y frijol)", unit: "porciones", group: "Proteínas", qty: null, min: 2, packText: "1 cubo (100 g carne + 100 g arroz + 100 g frijol)", packQty: 1, cookAlert: true, lowMsg: "🌯 HAY QUE COCINAR MIX DE BURRITO (quedan {n})" },
    "tortilla-harina": { name: "Tortilla de harina", unit: "piezas", group: "Panes y harinas", qty: null, min: null, packText: "paquete de 10", packQty: 10, packCost: 52 },
    stroopwafel: { name: "Stroopwafel", unit: "piezas", group: "Dulces", qty: null, min: null },
    "paleta-choc": { name: "Paletas de chocolate", unit: "piezas", group: "Dulces", qty: 4, min: 1 },
    "paleta-fruta": { name: "Paletas de frutas", unit: "piezas", group: "Dulces", qty: 7, min: 1 },
    ensalada: { name: "Ensalada (mezcla)", unit: "g", group: "Verdura", qty: 400, min: 160 },
    chips: { name: "Papas fritas (chips)", unit: "g", group: "Papas", qty: 600, min: 200 },
    totopos: { name: "Totopos", unit: "g", group: "Snacks", qty: 820, min: 140 },
    "zanahoria-baby": { name: "Zanahoria baby", unit: "g", group: "Verdura", qty: 1870, min: 200 },
    "tomate-cherry": { name: "Tomate cherry", unit: "g", group: "Verdura", qty: 200, min: 230 },
    parmesano: { name: "Queso parmesano", unit: "g", group: "Lácteos", qty: 650, min: 150 },
    "salsa-alfredo": { name: "Salsa Alfredo", unit: "porciones", group: "Salsas", qty: 6, min: 3 },
    "salsa-pesto": { name: "Salsa Pesto", unit: "porciones", group: "Salsas", qty: 7, min: 3 },
    "salsa-pomodoro": { name: "Salsa pomodoro", unit: "g", group: "Salsas", qty: 540, min: 150 },
    ranch: { name: "Aderezo ranch", unit: "g", group: "Salsas", qty: 640, min: 150 },
    "carne-bolognesa": { name: "Carne boloñesa 100 g", unit: "unidades", group: "Proteínas", qty: null, min: 2, packText: "1 porción", packQty: 1, packCost: 35, cookAlert: true, lowMsg: "🍖 HAY QUE COCINAR CARNE BOLOÑESA (quedan {n})" }, // ~$35 per 100 g (Mario 2026-11-15); qty null = he sets the stock
    tzatziki: { name: "Dip Tzatziki", unit: "g", group: "Salsas", qty: null, min: null }, // Mario sets stock/cost (qty null = not controlled, never marks dishes out)
    cesar: { name: "Aderezo César", unit: "g", group: "Salsas", qty: 380, min: 100 },
    "salsa-buffalo": { name: "Salsa Buffalo (total: abierta + cerrada)", unit: "g", group: "Salsas", qty: 480, min: 480 },
    "salsa-bbq": { name: "Salsa BBQ (total: abierta + cerrada)", unit: "g", group: "Salsas", qty: 620, min: 620 },
    "salsa-cfa-original": { name: "Salsa CFA original", unit: "g", group: "Salsas", qty: 60, min: 100 },
    "salsa-cfa-bbq": { name: "Salsa CFA BBQ", unit: "g", group: "Salsas", qty: 420, min: null },
    "pan-rebanada": { name: "Pan de caja (rebanadas)", unit: "rebanadas", group: "Panes y harinas", qty: 17, min: 6 },
    atun: { name: "Atún", unit: "unidades", group: "Proteínas", qty: 1, min: 1 },
    "carne-molida": { name: "Carne molida", unit: "unidades", group: "Proteínas", qty: 4, min: 1 },
    lasagna: { name: "Lasagna 320 g", unit: "unidades", group: "Proteínas", qty: 8, min: 1, packText: "1 porción (~320 g)", packQty: 1, packCost: 51 }, // 8 porciones por $408 (Mario 2026-11-18)
    res: { name: "Res", unit: "unidades", group: "Proteínas", qty: 4, min: 1 },
    salmon: { name: "Salmón", unit: "unidades", group: "Proteínas", qty: 3, min: 1 },
    arroz: { name: "Arroz cocido (porciones)", unit: "porciones", group: "Complementos", qty: 12, min: 3, cookFrom: "arroz-crudo", cookLabel: "🍚 Ya cociné arroz", cookRatio: 250 / 6, cookBatch: 6 },
    "arroz-crudo": { name: "Arroz sin hacer (crudo)", unit: "g", group: "Complementos", qty: 2000, min: 250 },
    frijol: { name: "Frijol", unit: "unidades", group: "Complementos", qty: 3, min: 1 },
    quinoa: { name: "Quinoa", unit: "unidades", group: "Complementos", qty: 2, min: 1 },
    edamames: { name: "Edamames preparados", unit: "g", group: "Verdura", qty: 1900, min: 440 },
    "rollos-primavera": { name: "Rollos primavera de vegetales", unit: "piezas", group: "Complementos", qty: 46, min: 10, supplier: "Costco", presentation: "paquete", packText: "50 piezas", packQty: 50 },
    "palitos-mozzarella": { name: "Palitos de mozzarella", unit: "piezas", group: "Complementos", qty: null, min: 15, presentation: "caja", packText: "caja de 90 piezas", packQty: 90, packCost: 299 },
    "sopa-tomate": { name: "Sopa de tomate", unit: "unidades", group: "Complementos", qty: 0, min: 1 },
    "sopa-cebolla": { name: "Sopa de cebolla", unit: "unidades", group: "Complementos", qty: null, min: 1 },
    "crema-espinaca": { name: "Sopa de espinaca", unit: "unidades", group: "Complementos", qty: 7, min: 2 },
  },
  recipes: {
    // Meal Prep chicken: each size has its own portions. outId = per-option "agotado" id used by the menu.
    "m-pollo-100": [
      { ing: "pollo-100", qty: 2, if: { chickenSize: "200" }, default: true, outId: "mp-chicken-200" }, // 200 g = 2 portions of 100 g; no separate 200 g portions anymore (Mario 2026-12-12)
      { ing: "pollo-100", qty: 1, if: { chickenSize: "100" }, outId: "mp-chicken-100" },
      { ing: "pollo-empanizado", qty: 1, if: { chickenSize: "empanizado" }, outId: "mp-chicken-empanizado" }, // $129 option (Mario 2026-11-18)
    ],
    "m-atun": [{ ing: "atun", qty: 1 }],
    "m-carne-molida": [{ ing: "carne-molida", qty: 1 }],
    "m-lasagna": [{ ing: "lasagna", qty: 1 }],
    "m-sirloin": [{ ing: "res", qty: 1 }],
    "m-salmon": [{ ing: "salmon", qty: 1 }],
    "f-burrito": [{ ing: "mix-burrito", qty: 1 }, { ing: "tortilla-harina", qty: 1 }, { ing: "queso-rayado", qty: 30 }, { ing: "tzatziki", qty: 30, optional: true }, { ing: "ensalada", qty: 20 }, { ing: "papas-francesa", qty: 120, if: { side: "french" }, variant: true, outId: "side-french" }, { ing: "ensalada", qty: 40, if: { side: "salad" }, variant: true, outId: "side-salad" }, { ing: "tomate-cherry", qty: 30, if: { side: "salad" }, variant: true, outId: "side-salad" }, { ing: "chips", qty: 45, if: { side: "fries" }, variant: true, outId: "side-fries" }], // mix = carne + arroz + frijol (100 g each); stock/cost entered by Mario
    "f-club": [{ ing: "pollo-100", qty: 1 }, { ing: "pan-rebanada", qty: 3 }, { ing: "queso-suizo", qty: 1 }, { ing: "tocino", qty: 55 }, { ing: "tzatziki", qty: 40, optional: true }, { ing: "papas-francesa", qty: 120, if: { side: "french" }, variant: true, outId: "side-french" }, { ing: "ensalada", qty: 40, if: { side: "salad" }, variant: true, outId: "side-salad" }, { ing: "tomate-cherry", qty: 30, if: { side: "salad" }, variant: true, outId: "side-salad" }, { ing: "chips", qty: 45, if: { side: "fries" }, variant: true, outId: "side-fries" }],
    "f-empanadas": [{ ing: "papas-francesa", qty: 120, if: { side: "french" }, variant: true, outId: "side-french" }, { ing: "chips", qty: 45, if: { side: "fries" }, variant: true, outId: "side-fries" }],
    "f-salmon-plate": [{ ing: "salmon", qty: 1 }, { ing: "papas-gajo", qty: 140 }, { ing: "ensalada", qty: 30 }, { ing: "tomate-cherry", qty: 30 }, { ing: "zanahoria-baby", qty: 40 }],
    "f-waffle-m": [{ ing: "waffle", qty: 1 }, { ing: "boneless", qty: 210 }],
    "f-waffle-d": [{ ing: "waffle", qty: 1 }],
    "side:vegetales": [{ ing: "verduras-salteadas", qty: 180 }],
    "f-boneless": [{ ing: "boneless", qty: 210 }, { ing: "zanahoria-baby", qty: 80 }, { ing: "ranch", qty: 35 }, { ing: "salsa-buffalo", qty: 45, if: { flavor: "buffalo" }, variant: true, outId: "boneless-buffalo" }, { ing: "salsa-bbq", qty: 45, if: { flavor: "bbq" }, variant: true, outId: "boneless-bbq" }, { ing: "salsa-buffalo", qty: 45, if: { xsBuffalo: "1" }, optional: true }, { ing: "salsa-bbq", qty: 45, if: { xsBbq: "1" }, optional: true }, { ing: "salsa-cfa-original", qty: 45, if: { flavor: "cfa_original" }, variant: true, outId: "boneless-cfa-original" }, { ing: "salsa-cfa-bbq", qty: 45, if: { flavor: "cfa_bbq" }, variant: true, outId: "boneless-cfa-bbq" }, { ing: "salsa-cfa-original", qty: 45, if: { xsCfaOriginal: "1" }, optional: true }, { ing: "salsa-cfa-bbq", qty: 45, if: { xsCfaBbq: "1" }, optional: true },],
    "f-bolsa": [{ ing: "bolsa-papa", qty: 1 }],
    "f-galletas": [{ ing: "galletas", qty: 1 }],
    "f-stroopwafel": [{ ing: "stroopwafel", qty: 1 }],
    "f-paletas": [
      { ing: "paleta-choc", qty: 1, if: { paleta: "choc" }, outId: "paletas-choc" },
      { ing: "paleta-fruta", qty: 1, if: { paleta: "fruta" }, outId: "paletas-fruta" },
    ],
    "f-ensalada-sin": [{ ing: "ensalada", qty: 80 }, { ing: "tomate-cherry", qty: 40 }, { ing: "parmesano", qty: 13 }, { ing: "ranch", qty: 35, if: { dressing: "ranch" }, variant: true, outId: "dressing-ranch" }, { ing: "cesar", qty: 35, if: { dressing: "cesar" }, variant: true, outId: "dressing-cesar" }],
    "side:ensalada": [{ ing: "ensalada", qty: 40 }, { ing: "tomate-cherry", qty: 30 }],
    "f-papas-g": [{ ing: "papas-gajo", qty: 230 }],
    "f-papas-t": [{ ing: "papas-francesa", qty: 220 }, { ing: "parmesano", qty: 13 }],
    "f-papas-queso": [{ ing: "papas-francesa", qty: 220 }, { ing: "queso-suave", qty: 50 }], // 50 g per order (Mario 2026-11-22)
    "f-pulled-pork": [{ ing: "pulled-pork", qty: 1 }, { ing: "pan-rebanada", qty: 2 }, { ing: "cebolla-curtida", qty: 1, optional: true }, { ing: "ensalada", qty: 40, if: { side: "salad" }, variant: true, outId: "side-salad" }, { ing: "tomate-cherry", qty: 30, if: { side: "salad" }, variant: true, outId: "side-salad" }, { ing: "papas-francesa", qty: 120, if: { side: "french" }, variant: true, outId: "side-french" }, { ing: "papas-gajo", qty: 130, if: { side: "wedges" }, variant: true, outId: "side-wedges" }],
    "f-grilled": [{ ing: "pan-rebanada", qty: 2 }, { ing: "queso-rayado", qty: 60 }, { ing: "tzatziki", qty: 40, optional: true }, { ing: "ensalada", qty: 40, if: { side: "salad" }, variant: true, outId: "side-salad" }, { ing: "tomate-cherry", qty: 30, if: { side: "salad" }, variant: true, outId: "side-salad" }, { ing: "chips", qty: 45, if: { side: "fries" }, variant: true, outId: "side-fries" }],
    // Burger patty is only used by the beef option; "variant" = blocks that option, never the whole dish
    "f-burger": [
      { ing: "pan-hamburguesa", qty: 1 },
      { ing: "queso-suizo", qty: 1 },
      { ing: "tzatziki", qty: 30, optional: true },
      { ing: "tocino", qty: 55, if: { bacon: "1" }, variant: true, outId: "burger-bacon" },
      { ing: "salsa-buffalo", qty: 45, if: { burgerSauce: "buffalo" }, variant: true, outId: "boneless-buffalo" },
      { ing: "salsa-cfa-original", qty: 45, if: { burgerSauce: "cfa_original" }, variant: true, outId: "boneless-cfa-original" },
     
      { ing: "papas-francesa", qty: 120, if: { side: "french" }, variant: true, outId: "side-french" },
      { ing: "papas-gajo", qty: 130, if: { side: "wedges" }, variant: true, outId: "side-wedges" },
      { ing: "ensalada", qty: 40, if: { side: "salad" }, variant: true, outId: "side-salad" }, { ing: "tomate-cherry", qty: 30, if: { side: "salad" }, variant: true, outId: "side-salad" },
      { ing: "carne-hamburguesa", qty: 1, if: { burger: "beef" }, variant: true, outId: "f-burger-beef" },
      { ing: "pollo-empanizado", qty: 1, if: { burger: "chicken" }, variant: true, outId: "f-burger-chicken" },
    ],
    "f-guac": [{ ing: "guacamole", qty: 1 }, { ing: "totopos", qty: 70 }],
    "f-pechuga-pomodoro": [{ ing: "pollo-empanizado", qty: 1 }, { ing: "pasta", qty: 1 }, { ing: "parmesano", qty: 30 }, { ing: "salsa-pomodoro", qty: 30 }, { ing: "salsa-alfredo", qty: 1, if: { pastaSauce: "alfredo" }, variant: true, outId: "pasta-sauce-alfredo" }, { ing: "salsa-pesto", qty: 1, if: { pastaSauce: "pesto" }, variant: true, outId: "pasta-sauce-pesto" }],
    "f-bagel-pizza": [{ ing: "bagel", qty: 1 }, { ing: "queso-rayado", qty: 80 }, { ing: "salami", qty: 18 }, { ing: "ensalada", qty: 40, if: { side: "salad" }, variant: true, outId: "side-salad" }, { ing: "tomate-cherry", qty: 30, if: { side: "salad" }, variant: true, outId: "side-salad" }, { ing: "chips", qty: 45, if: { side: "fries" }, variant: true, outId: "side-fries" }, { ing: "salsa-pomodoro", qty: 60 }],
    "f-bagel-h": [{ ing: "bagel", qty: 1 }, { ing: "huevo", qty: 2 }, { ing: "tocino", qty: 55 }, { ing: "tzatziki", qty: 30, optional: true }, { ing: "ensalada", qty: 40, if: { side: "salad" }, variant: true, outId: "side-salad" }, { ing: "tomate-cherry", qty: 30, if: { side: "salad" }, variant: true, outId: "side-salad" }, { ing: "chips", qty: 45, if: { side: "fries" }, variant: true, outId: "side-fries" }],
    // 100 g chicken portions also feed these dishes; "optional" = the extra-chicken add-on (+1 portion, never blocks)
    "f-alfredo": [{ ing: "pollo-100", qty: 1 }, { ing: "pasta", qty: 1 }, { ing: "pollo-100", qty: 1, if: { extraChicken: "1" }, optional: true }, { ing: "parmesano", qty: 13 }, { ing: "salsa-alfredo", qty: 1 }],
    "f-bolognesa": [{ ing: "pasta", qty: 1 }, { ing: "carne-bolognesa", qty: 1 }, { ing: "parmesano", qty: 30 }], // 30 g parmesano like Pomodoro; salsa to be added once costed
    "f-pesto": [{ ing: "pollo-100", qty: 1 }, { ing: "pasta", qty: 1 }, { ing: "pollo-100", qty: 1, if: { extraChicken: "1" }, optional: true }, { ing: "parmesano", qty: 30 }, { ing: "salsa-pesto", qty: 1 }],
    "f-ensalada": [{ ing: "pollo-100", qty: 1 }, { ing: "pollo-100", qty: 1, if: { extraChicken: "1" }, optional: true }, { ing: "ensalada", qty: 80 }, { ing: "tomate-cherry", qty: 40 }, { ing: "parmesano", qty: 13 }, { ing: "ranch", qty: 35, if: { dressing: "ranch" }, variant: true, outId: "dressing-ranch" }, { ing: "cesar", qty: 35, if: { dressing: "cesar" }, variant: true, outId: "dressing-cesar" }],
    "side:arroz": [{ ing: "arroz", qty: 1 }],
    "side:frijol": [{ ing: "frijol", qty: 1 }],
    "side:quinoa": [{ ing: "quinoa", qty: 1 }],
    "side:edamames": [{ ing: "edamames", qty: 100 }],
    "f-edamames": [{ ing: "edamames", qty: 220 }],
    "side:rollosPrimavera": [{ ing: "rollos-primavera", qty: 5 }],
    "side:mozzarellaSticks": [{ ing: "palitos-mozzarella", qty: 5 }],
    "side:sopaTomate": [{ ing: "sopa-tomate", qty: 1 }, { ing: "parmesano", qty: 50 }],
    "side:sopaCebolla": [{ ing: "sopa-cebolla", qty: 1 }],
    "side:cremaEspinacas": [{ ing: "crema-espinaca", qty: 1 }, { ing: "parmesano", qty: 50 }],
  },
};

// ---------------------------------------------------------------- helpers

const enc = new TextEncoder();

async function safeEqual(a, b) {
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(String(a))),
    crypto.subtle.digest("SHA-256", enc.encode(String(b))),
  ]);
  return crypto.subtle.timingSafeEqual(ha, hb);
}

function hex(n) {
  const bytes = crypto.getRandomValues(new Uint8Array(Math.ceil(n / 2)));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, n);
}

const nowIso = () => new Date().toISOString();
const str = (v, max) => String(v == null ? "" : v).slice(0, max);

function allowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin");
  const h = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Admin-Code",
    "Access-Control-Max-Age": "86400",
    "Cache-Control": "no-store",
    Vary: "Origin",
  };
  if (origin && allowedOrigins(env).includes(origin)) {
    h["Access-Control-Allow-Origin"] = origin;
  }
  return h;
}

function reply(request, env, status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...corsHeaders(request, env),
    },
  });
}

function clientIp(request) {
  return str(request.headers.get("CF-Connecting-IP") || "", 80);
}

// ------------------------------------------------------- notifications

function ntfyWhere(o) {
  if (o.orderType === "dinein") return o.apartment ? `Comer aquí · Depto ${o.apartment}` : "Comer aquí";
  if (o.orderType === "apartment") return `Para llevar · Depto ${o.apartment || "—"}`;
  if (o.orderType === "amenity") return `Para llevar · ${o.amenity || o.amenityId || "Amenidad"}`;
  return "Pedido";
}

function ntfyWhen(o) {
  if (!o || !o.mealPrep) return "";
  if (o.scheduledFor) return `🥗 MEAL PREP PROGRAMADO: ${String(o.scheduledFor).replace("T", " ")}`;
  return "🥗 MEAL PREP · para ahora";
}

function ntfyBody(o) {
  const items = o.items || [];
  const lines = items.slice(0, 10).map((it) => {
    let line = `×${it.qty || 1} ${it.name || it.id || "item"}`;
    const extra = [it.customizations, it.notes]
      .map((s) => String(s || "").trim())
      .filter(Boolean)
      .join(" · ");
    if (extra) line += ` (${extra.slice(0, 80)})`;
    return line;
  });
  if (items.length > 10) lines.push(`+${items.length - 10} más`);
  return [ntfyWhen(o), ntfyWhere(o), ...lines].filter(Boolean).join("\n").slice(0, 1200);
}

/** Optional ntfy access token (NTFY_TOKEN secret): avoids ntfy.sh's shared-IP rate limit (429). */
function ntfyHeaders(env) {
  const t = envVar(env, "NTFY_TOKEN");
  return t ? { Authorization: "Bearer " + t } : {};
}

/** Phone ping for the kitchen. No prices. Never throws. */
async function notifyKitchen(env, order) {
  const topic = envVar(env, "NTFY_TOPIC");
  if (!topic) {
    console.log("ntfy_not_configured");
    return;
  }
  const url =
    `https://ntfy.sh/${encodeURIComponent(topic)}` +
    `?title=${encodeURIComponent(
      order.mealPrep && order.scheduledFor ? "The Kitchen · Meal Prep programado" : "The Kitchen · nuevo pedido"
    )}` +
    `&priority=5&tags=${encodeURIComponent("rotating_light,fork_and_knife")}` +
    (env.ADMIN_URL ? `&click=${encodeURIComponent(env.ADMIN_URL)}` : "");
  try {
    const r = await fetch(url, { method: "POST", headers: ntfyHeaders(env), body: ntfyBody(order) });
    if (!r.ok) console.log("ntfy_failed", r.status);
  } catch (e) {
    console.log("ntfy_error", String(e && e.message));
  }
}

/** Read a Worker variable by name, ignoring upper/lower case (Telegram_bot_token == TELEGRAM_BOT_TOKEN). */
function envVar(env, name) {
  if (env[name] != null) return String(env[name]).trim();
  const want = name.toLowerCase();
  for (const k of Object.keys(env || {})) {
    if (k.toLowerCase() === want && env[k] != null) return String(env[k]).trim();
  }
  return "";
}

/** Second channel: Telegram message (set TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID secrets). No prices. Never throws. */
async function notifyTelegram(env, order) {
  const token = envVar(env, "TELEGRAM_BOT_TOKEN");
  const chat = envVar(env, "TELEGRAM_CHAT_ID");
  if (!token || !chat) return;
  let late = "";
  if (order.clientCreatedAt) {
    const mins = Math.round((Date.parse(order.createdAt) - Date.parse(order.clientCreatedAt)) / 60000);
    if (Number.isFinite(mins) && mins >= 5) {
      late = `⏱ PEDIDO RETRASADO: lo hicieron hace ${mins >= 120 ? Math.round(mins / 60) + " h" : mins + " min"} y apenas llegó al sistema. Confirma con el cliente.\n`;
    }
  }
  const head = order.mealPrep && order.scheduledFor ? "🥗 Meal Prep programado" : "🔔 Nuevo pedido";
  try {
    const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chat, text: `${head}\n${late}${ntfyBody(order)}`.slice(0, 3500) }),
    });
    if (!resp.ok) console.error("telegram_failed", resp.status, await resp.text().catch(() => ""));
  } catch (e) {
    console.error("telegram_error", String(e));
  }
}

/** Generic alert (inventory etc.) to ntfy + Telegram. Never throws. */
async function notifyText(env, title, lines) {
  const text = (Array.isArray(lines) ? lines : [String(lines)]).join("\n").slice(0, 3500);
  if (!text) return;
  const topic = envVar(env, "NTFY_TOPIC");
  if (topic) {
    try {
      const r = await fetch(
        `https://ntfy.sh/${encodeURIComponent(topic)}?title=${encodeURIComponent(title)}&priority=4&tags=${encodeURIComponent("warning,package")}`,
        { method: "POST", headers: ntfyHeaders(env), body: text }
      );
      if (!r.ok) console.log("ntfy_failed", r.status);
    } catch (e) {
      console.log("ntfy_error", String(e && e.message));
    }
  }
  const token = envVar(env, "TELEGRAM_BOT_TOKEN");
  const chat = envVar(env, "TELEGRAM_CHAT_ID");
  if (token && chat) {
    try {
      await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chat, text: `${title}\n${text}`.slice(0, 3500) }),
      });
    } catch (e) {
      console.error("telegram_error", String(e));
    }
  }
}

// ----------------------------------------------------------------- Worker

const PUBLIC_GET = new Set(["/api/stock", "/api/hours", "/api/menu", "/api/announcement"]);
const ADMIN_GET = new Set(["/api/orders", "/api/analytics", "/api/bar-inventory", "/api/kitchen-inventory", "/api/tower", "/api/magnets", "/api/attention", "/api/event"]);
const POST_ROUTES = new Set([
  "/api/stock",
  "/api/bar-inventory",
  "/api/kitchen-inventory",
  "/api/tower",
  "/api/magnets",
  "/api/attention",
  "/api/event",
  "/api/hours",
  "/api/menu/item",
  "/api/menu/image",
  "/api/announcement",
  "/api/orders",
  "/api/analytics",
  "/api/admin/login",
  "/api/admin/import",
  "/api/admin/telegram-test",
]);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }
    if (path === "/api/health") return reply(request, env, 200, { ok: true });
    if (!path.startsWith("/api/")) return reply(request, env, 404, { error: "not_found" });

    const stub = env.STORE.get(env.STORE.idFromName("main"));
    const ip = clientIp(request);

    // ---------------------------------------------------------- GET
    if (request.method === "GET" && path === "/api/shopping-feed") {
      // Plain text, one item per line, for an iPhone Shortcut that creates Reminders.
      if (!env.ADMIN_CODE) return reply(request, env, 503, { error: "admin_not_configured" });
      if (await stub.isLocked(ip)) return reply(request, env, 429, { error: "too_many_attempts" });
      const t = url.searchParams.get("t") || "";
      if (!t || !(await safeEqual(t, await feedToken(env)))) {
        await stub.recordFailure(ip);
        return reply(request, env, 401, { error: "unauthorized" });
      }
      const [, list] = await stub.op("/api/kitchen-shopping-list", "GET", {}, ip);
      return new Response(((list && list.items) || []).join("\n"), { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
    }
    if (request.method === "GET") {
      if (PUBLIC_GET.has(path)) {
        const [status, body] = await stub.op(path, "GET", {}, ip);
        return reply(request, env, status, body);
      }
      if (ADMIN_GET.has(path)) {
        const code = request.headers.get("X-Admin-Code") || url.searchParams.get("code") || "";
        const denied = await checkAdmin(env, stub, ip, code);
        if (denied) return reply(request, env, denied[0], denied[1]);
        const [status, body] = await stub.op(path, "GET", { since: url.searchParams.get("since") || "" }, ip);
        return reply(request, env, status, body);
      }
      return reply(request, env, 404, { error: "not_found" });
    }

    // --------------------------------------------------------- POST
    if (request.method !== "POST" || !POST_ROUTES.has(path)) {
      return reply(request, env, 404, { error: "not_found" });
    }
    const limit = path === "/api/admin/import" ? 8_000_000 : 300_000;
    const len = parseInt(request.headers.get("Content-Length") || "0", 10);
    if (len > limit) return reply(request, env, 413, { error: "too_large" });

    let data;
    try {
      const text = await request.text();
      if (text.length > limit) return reply(request, env, 413, { error: "too_large" });
      data = JSON.parse(text || "{}");
      if (!data || typeof data !== "object" || Array.isArray(data)) data = {};
    } catch {
      return reply(request, env, 400, { error: "invalid_json" });
    }

    const action = String(data.action || "").toLowerCase();

    // Public: create order
    if (path === "/api/orders" && (action === "" || action === "create")) {
      const [status, body] = await stub.op(path, "CREATE", data, ip);
      if (status === 200 && body.order && !body.duplicate) {
        ctx.waitUntil(notifyKitchen(env, body.order));
        ctx.waitUntil(notifyTelegram(env, body.order));
      }
      // Inventory alerts are no longer sent one by one: a daily shopping list goes out at 10 pm (see scheduled()).
      if (body && body.barAlerts && body.barAlerts.length) ctx.waitUntil(notifyText(env, "The Kitchen · Barra por agotarse", body.barAlerts));
      if (body) delete body.barAlerts;
      if (body && body.inventoryAlerts) delete body.inventoryAlerts;
      return reply(request, env, status, body);
    }
    // Public: analytics tracking
    if (path === "/api/analytics" && ["", "track", "create"].includes(action)) {
      const events = Array.isArray(data.events) ? data.events : [data];
      const [status, body] = await stub.op(path, "TRACK", { events }, ip);
      return reply(request, env, status, body);
    }

    // Everything else needs the admin code
    const code =
      request.headers.get("X-Admin-Code") || url.searchParams.get("code") || data.code || "";
    const denied = await checkAdmin(env, stub, ip, code);
    if (denied) return reply(request, env, denied[0], denied[1]);

    if (path === "/api/admin/login") return reply(request, env, 200, { ok: true });
    if (path === "/api/admin/telegram-test") {
      let ntfy = "NTFY: falta la variable NTFY_TOPIC en el Worker.";
      const nt = envVar(env, "NTFY_TOPIC");
      if (nt) {
        try {
          const nr = await fetch(`https://ntfy.sh/${encodeURIComponent(nt)}?title=${encodeURIComponent("The Kitchen · prueba")}&priority=5`, {
            method: "POST",
            headers: ntfyHeaders(env),
            body: "✅ Prueba de ntfy",
          });
          ntfy = nr.ok
            ? "NTFY: enviado"
            : "NTFY: error " + nr.status + (nr.status === 429 ? " (límite de ntfy.sh; falta NTFY_TOKEN)" : "");
        } catch (e) {
          ntfy = "NTFY: no se pudo contactar";
        }
      }
      const token = envVar(env, "TELEGRAM_BOT_TOKEN");
      const chat = envVar(env, "TELEGRAM_CHAT_ID");
      if (!token || !chat) {
        return reply(request, env, 200, {
          ok: false,
          configured: false,
          hasToken: !!token,
          hasChatId: !!chat,
          ntfy,
          description: "Faltan TELEGRAM_BOT_TOKEN y/o TELEGRAM_CHAT_ID en el Worker (o falta volver a desplegar).",
        });
      }
      try {
        const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat_id: chat, text: "✅ Prueba de The Kitchen: Telegram está conectado." }),
        });
        const j = await r.json().catch(() => ({}));
        return reply(request, env, 200, { ok: !!j.ok, configured: true, status: r.status, ntfy, description: j.description || "" });
      } catch (e) {
        return reply(request, env, 200, { ok: false, configured: true, description: "No se pudo contactar a Telegram." });
      }
    }
    delete data.code;

    if (path === "/api/kitchen-inventory" && String(data.action || "").toLowerCase() === "feed_url") {
      return reply(request, env, 200, { ok: true, url: `${url.origin}/api/shopping-feed?t=${await feedToken(env)}` });
    }
    if (path === "/api/kitchen-inventory" && String(data.action || "").toLowerCase() === "send_list") {
      const [, list] = await stub.op("/api/kitchen-shopping-list", "GET", {}, ip);
      await notifyText(env, "The Kitchen · Lista de compras", (list && list.lines) || []);
      return reply(request, env, 200, { ok: true, count: (list && list.count) || 0 });
    }

    const [status, body] = await stub.op(path, "POST", data, ip);
    if (body && body.inventoryAlerts) delete body.inventoryAlerts;
    return reply(request, env, status, body);
  },

  /** Cron (wrangler.toml): daily shopping list at 10 pm Mexico City (04:00 UTC). */
  async scheduled(event, env, ctx) {
    const stub = env.STORE.get(env.STORE.idFromName("main"));
    const [, body] = await stub.op("/api/kitchen-shopping-list", "GET", {}, "cron");
    if (body && body.notifPaused) return; // vacations: no nightly list (Mario 2026-12-24)
    ctx.waitUntil(notifyText(env, "The Kitchen · Lista de compras", (body && body.lines) || ["No se pudo armar la lista."]));
  },
};

/** Private read-only token for the Apple Shortcuts feed (derived from the admin secret; never reveals it). */
async function feedToken(env) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(String(env.ADMIN_CODE)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("shopping-feed-v1")));
  return [...sig].slice(0, 16).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Returns null when authorized, otherwise [status, body]. Fails closed. */
async function checkAdmin(env, stub, ip, code) {
  if (!env.ADMIN_CODE) return [503, { error: "admin_not_configured" }];
  if (await stub.isLocked(ip)) return [429, { error: "too_many_attempts" }];
  if (code && (await safeEqual(code, env.ADMIN_CODE))) return null;
  await stub.recordFailure(ip);
  return [401, { error: "unauthorized" }];
}

// ---------------------------------------------------------- Durable Object

export class KitchenStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS orders (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT UNIQUE NOT NULL,
        json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS analytics (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS ratelimit (
        k TEXT PRIMARY KEY, ws INTEGER NOT NULL, n INTEGER NOT NULL
      );
    `);
  }

  // ---- key/value docs
  kvGet(key, fallback) {
    const rows = this.sql.exec("SELECT v FROM kv WHERE k = ?", key).toArray();
    if (!rows.length) return fallback;
    try {
      return JSON.parse(rows[0].v);
    } catch {
      return fallback;
    }
  }
  kvSet(key, value) {
    this.sql.exec(
      "INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v",
      key,
      JSON.stringify(value)
    );
    return value;
  }

  // ---- rate limiting (admin failures)
  async isLocked(ip) {
    if (!ip) return false;
    const row = this.sql.exec("SELECT ws, n FROM ratelimit WHERE k = ?", `fail:${ip}`).toArray()[0];
    if (!row) return false;
    if (Date.now() - row.ws > 10 * 60_000) return false;
    return row.n >= 10;
  }
  async recordFailure(ip) {
    if (!ip) return;
    const k = `fail:${ip}`;
    const now = Date.now();
    const row = this.sql.exec("SELECT ws, n FROM ratelimit WHERE k = ?", k).toArray()[0];
    if (!row || now - row.ws > 10 * 60_000) {
      this.sql.exec(
        "INSERT INTO ratelimit (k, ws, n) VALUES (?, ?, 1) ON CONFLICT(k) DO UPDATE SET ws = excluded.ws, n = 1",
        k,
        now
      );
    } else {
      this.sql.exec("UPDATE ratelimit SET n = n + 1 WHERE k = ?", k);
    }
  }
  /** Public endpoint throttle. Returns true when the call is allowed. */
  throttle(kind, ip, max) {
    if (!ip) return true;
    const k = `${kind}:${ip}`;
    const now = Date.now();
    const row = this.sql.exec("SELECT ws, n FROM ratelimit WHERE k = ?", k).toArray()[0];
    if (!row || now - row.ws > 10 * 60_000) {
      this.sql.exec(
        "INSERT INTO ratelimit (k, ws, n) VALUES (?, ?, 1) ON CONFLICT(k) DO UPDATE SET ws = excluded.ws, n = 1",
        k,
        now
      );
      return true;
    }
    if (row.n >= max) return false;
    this.sql.exec("UPDATE ratelimit SET n = n + 1 WHERE k = ?", k);
    return true;
  }

  // ---- kitchen inventory (ingredients deducted from orders)
  invRead() {
    let inv = this.kvGet("kitchenInv", null);
    if (!inv || !inv.items) {
      inv = JSON.parse(JSON.stringify(INV_DEFAULT));
      this.kvSet("kitchenInv", inv);
    }
    inv.recipes = inv.recipes || {};
    if ((inv.v || 1) < INV_VERSION) {
      // v2-v4: separate 100 g chicken, club chicken, burger patty/bun/breaded chicken, pasta/salad chicken, bagels. Keeps quantities already edited.
      for (const [id, it] of Object.entries(INV_DEFAULT.items)) if (!inv.items[id]) inv.items[id] = { ...it };
      for (const k of ["m-pollo-100", "f-club", "f-burger", "f-alfredo", "f-pesto", "f-ensalada", "f-pechuga-pomodoro", "f-bagel-pizza", "f-bagel-h", "f-guac", "f-grilled", "side:sopaTomate", "f-empanadas", "f-papas-t", "f-papas-queso", "f-papas-g", "f-salmon-plate", "f-waffle-m", "f-waffle-d", "side:vegetales", "f-boneless", "f-bolsa", "f-galletas", "f-paletas", "f-ensalada-sin", "side:ensalada", "side:cremaEspinacas"]) inv.recipes[k] = JSON.parse(JSON.stringify(INV_DEFAULT.recipes[k]));
      // v5: alert thresholds requested by Mario (burger buns at 4, bagels at 1)
      if ((inv.v || 1) < 5) {
        if (inv.items["pan-hamburguesa"]) inv.items["pan-hamburguesa"].min = 4;
        if (inv.items.bagel) inv.items.bagel.min = 1;
      }
      if ((inv.v || 1) < 9 && inv.items.guacamole && inv.items.guacamole.target == null) inv.items.guacamole.target = 2;
      // v12: queso rayado alert at 200 g (Mario)
      if ((inv.v || 1) < 12 && inv.items["queso-rayado"]) inv.items["queso-rayado"].min = 200;
      // v15: salami alert at 32 g (Mario)
      if ((inv.v || 1) < 15 && inv.items.salami) inv.items.salami.min = 32;
      if ((inv.v || 1) < 16 && inv.items.salami) inv.items.salami.min = 36; // 2 pizza bagels
      if ((inv.v || 1) < 18 && inv.items["papas-francesa"]) inv.items["papas-francesa"].min = 1300;
      if ((inv.v || 1) < 20 && inv.items["papas-gajo"]) inv.items["papas-gajo"].min = 500;
      if ((inv.v || 1) < 24 && inv.items["verduras-salteadas"]) inv.items["verduras-salteadas"].min = 600;
      if ((inv.v || 1) < 26 && inv.items.pasta) {
        Object.assign(inv.items.pasta, INV_DEFAULT.items.pasta);
      }
      if ((inv.v || 1) < 29 && inv.items["bolsa-papa"]) inv.items["bolsa-papa"].min = 5;
      if ((inv.v || 1) < 32 && inv.items.tocino) inv.items.tocino.min = 165;
      delete inv.recipes["f-paletas-choc"];
      delete inv.recipes["f-paletas-fruta"];
      if ((inv.v || 1) < 38 && inv.items.chips) inv.items.chips.min = 200;
      if ((inv.v || 1) < 40 && inv.items.totopos) inv.items.totopos.min = 140;
      if ((inv.v || 1) < 41 && inv.items.ensalada) inv.items.ensalada.min = 160;
      // v44: zanahoria baby was entered as 1790 g, correct stock is 1870 g (+80 g)
      if ((inv.v || 1) < 44 && inv.items["zanahoria-baby"] && inv.items["zanahoria-baby"].qty != null && (inv.v || 1) >= 43) inv.items["zanahoria-baby"].qty = Math.round((inv.items["zanahoria-baby"].qty + 80) * 100) / 100;
      if ((inv.v || 1) < 45 && inv.items["zanahoria-baby"]) inv.items["zanahoria-baby"].min = 200;
      if ((inv.v || 1) < 48 && inv.items.parmesano) inv.items.parmesano.min = 150;
      if ((inv.v || 1) < 51 && inv.items["salsa-alfredo"]) inv.items["salsa-alfredo"].min = 3;
      if ((inv.v || 1) < 54 && inv.items["salsa-pomodoro"]) inv.items["salsa-pomodoro"].min = 150;
      if ((inv.v || 1) < 58 && inv.items.arroz) {
        Object.assign(inv.items.arroz, INV_DEFAULT.items.arroz);
        if (inv.items["arroz-crudo"] == null) inv.items["arroz-crudo"] = { ...INV_DEFAULT.items["arroz-crudo"] };
      }
      // v59: Mario has 12 cooked rice portions, not 6 (v58 set 6 by mistake: add the 6 back, keeping any orders since)
      if ((inv.v || 1) === 58 && inv.items.arroz && inv.items.arroz.qty != null) inv.items.arroz.qty = Math.round((inv.items.arroz.qty + 6) * 100) / 100;
      if ((inv.v || 1) < 62) {
        const it = inv.items;
        if (it["salsa-cfa-original"] && it["salsa-cfa-original"].qty == null) Object.assign(it["salsa-cfa-original"], { qty: 60, min: 100 });
        if (it["salsa-cfa-bbq"] && it["salsa-cfa-bbq"].qty == null) it["salsa-cfa-bbq"].qty = 420;
      }
      for (const id of ["pollo-200", "pollo-100", "pollo-club"]) if (inv.items[id] && inv.items[id].costFrom == null) inv.items[id].costFrom = "pollo-crudo";
      // v64: all breads under one group; v65 (2026-11-18): that group is now "Panes y harinas" and holds the flour tortilla too
      if ((inv.v || 1) < 64) for (const id of ["pan-hamburguesa", "bagel", "pan-rebanada", "waffle"]) if (inv.items[id]) inv.items[id].group = "Panes y harinas";
      if ((inv.v || 1) < 65) for (const it of Object.values(inv.items)) if (it && (it.group === "Panes" || /tortilla/i.test(it.name || ""))) it.group = "Panes y harinas";
      inv.v = INV_VERSION;
      this.kvSet("kitchenInv", inv);
    }
    // Sopa de tomate recipe (Mario 2026-10-26): one batch = 907 g tomate en racimo + 2 cebollas + 1 cabeza de ajo -> 8 portions.
    if (!inv.sopaTomateRecipe) {
      const mk = (o) => ({ qty: 0, buyWith: "sopa-tomate", ...o }); // none on hand; only bought when the soup is at its minimum
      if (!inv.items["tomate-racimo"]) inv.items["tomate-racimo"] = mk({ name: "Tomate en racimo", unit: "g", group: "Verdura", supplier: "Costco", presentation: "paquete", packText: "907 g", packQty: 907 });
      if (!inv.items.cebolla) inv.items.cebolla = mk({ name: "Cebolla", unit: "piezas", group: "Verdura", supplier: "Carnicería" });
      if (!inv.items["ajo-cabeza"]) inv.items["ajo-cabeza"] = mk({ name: "Ajo (cabeza)", unit: "piezas", group: "Verdura", supplier: "Carnicería" });
      if (inv.items["sopa-tomate"]) Object.assign(inv.items["sopa-tomate"], { cookRecipe: [{ ing: "tomate-racimo", qty: 907 }, { ing: "cebolla", qty: 2 }, { ing: "ajo-cabeza", qty: 1 }], cookBatch: 8, cookLabel: "Ya cociné una tanda (8 porciones)" });
      inv.sopaTomateRecipe = true;
      this.kvSet("kitchenInv", inv);
    }
    // Sopa de tomate also uses 60 g queso rayado per batch (Mario 2026-10-26). The batch he just cooked is deducted once here.
    if (!inv.sopaQueso) {
      const sopa = inv.items["sopa-tomate"];
      if (sopa && Array.isArray(sopa.cookRecipe) && !sopa.cookRecipe.some((r) => r.ing === "queso-rayado")) sopa.cookRecipe.push({ ing: "queso-rayado", qty: 60 });
      const q = inv.items["queso-rayado"];
      if (q && q.qty != null) q.qty = Math.max(0, Math.round((q.qty - 60) * 100) / 100);
      inv.sopaQueso = true;
      this.kvSet("kitchenInv", inv);
    }
    // The 10 g queso rayado per soup portion is part of the 60 g used in the batch: stop deducting it per order (Mario 2026-10-26).
    if (!inv.sopaQuesoOnce) {
      const r = inv.recipes["side:sopaTomate"];
      if (Array.isArray(r)) inv.recipes["side:sopaTomate"] = r.filter((x) => x.ing !== "queso-rayado");
      inv.sopaQuesoOnce = true;
      this.kvSet("kitchenInv", inv);
    }
    // Salmón con papas gajo uses 140 g of papas gajo, not 250 (Mario 2026-10-26).
    if (!inv.salmonGajo140) {
      const r = inv.recipes["f-salmon-plate"];
      if (Array.isArray(r)) for (const x of r) if (x.ing === "papas-gajo") x.qty = 140;
      inv.salmonGajo140 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Pechuga Pomodoro and Pasta Pesto use 30 g parmesano, not 60 (Mario 2026-11-01). Only changes a recipe that still says 60.
    if (!inv.parmesano30) {
      for (const k of ["f-pechuga-pomodoro", "f-pesto"]) {
        const r = inv.recipes[k];
        if (Array.isArray(r)) for (const x of r) if (x.ing === "parmesano" && x.qty === 60) x.qty = 30;
      }
      inv.parmesano30 = true;
      this.kvSet("kitchenInv", inv);
    }
    // The salmon plate's salad also has 30 g tomate cherry (Mario 2026-10-26).
    if (!inv.salmonCherry30) {
      const r = inv.recipes["f-salmon-plate"];
      if (Array.isArray(r) && !r.some((x) => x.ing === "tomate-cherry")) r.push({ ing: "tomate-cherry", qty: 30 });
      inv.salmonCherry30 = true;
      this.kvSet("kitchenInv", inv);
    }
    // The salmon plate's salad is 30 g of mixed greens, not 50 (Mario 2026-10-26).
    if (!inv.salmonEnsalada30) {
      const r = inv.recipes["f-salmon-plate"];
      if (Array.isArray(r)) for (const x of r) if (x.ing === "ensalada") x.qty = 30;
      inv.salmonEnsalada30 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Every side salad carries 30 g tomate cherry (was 25) (Mario 2026-10-26).
    if (!inv.cherry30sides) {
      for (const k of ["f-club", "f-grilled", "f-burger", "f-bagel-pizza", "f-bagel-h", "side:ensalada"]) {
        for (const x of inv.recipes[k] || []) if (x.ing === "tomate-cherry" && x.qty === 25) x.qty = 30;
      }
      inv.cherry30sides = true;
      this.kvSet("kitchenInv", inv);
    }
    // No salad right now: qty 0 makes every dish/side that uses it show as agotado, and it stays on the shopping list to resupply (Mario 2026-11-02). Restock in Inventario to bring it back.
    if (!inv.noSalad) {
      const e = inv.items && inv.items.ensalada;
      if (e) { e.qty = 0; if (e.min == null) e.min = INV_DEFAULT.items.ensalada.min; }
      inv.noSalad = true;
      this.kvSet("kitchenInv", inv);
    }
    // Undo of an earlier version of the change above that also zeroed every "Complementos" item: put them back to their default levels (rice, beans, quinoa, soups, vegetables are not gone).
    if (inv.noSaladNoSides && !inv.sidesRestored) {
      for (const [k, d] of Object.entries(INV_DEFAULT.items)) {
        const it = inv.items && inv.items[k];
        if (d.group !== "Complementos" || !it) continue;
        it.qty = d.qty;
        if (d.min != null) it.min = d.min; else delete it.min;
        if (d.target != null) it.target = d.target; else delete it.target;
      }
      inv.sidesRestored = true;
      this.kvSet("kitchenInv", inv);
    }
    // Ranch in both burgers (30 g, beef or chicken), club sandwich and grilled cheese (40 g) (Mario 2026-11-01). Added only where the recipe has no ranch yet.
    if (!inv.ranchSandwiches) {
      for (const [k, q] of [["f-burger", 30], ["f-club", 40], ["f-grilled", 40]]) {
        const r = inv.recipes[k];
        if (!Array.isArray(r) || r.some((x) => x.ing === "ranch" || x.ing === "tzatziki")) continue;
        let at = 0;
        r.forEach((x, i) => { if (!x.if) at = i + 1; });
        r.splice(at, 0, { ing: "ranch", qty: q });
      }
      inv.ranchSandwiches = true;
      this.kvSet("kitchenInv", inv);
    }
    // (superseded by guacClean below)
    if (!inv.guacAguacate) {
      inv.guacAguacate = true;
      this.kvSet("kitchenInv", inv);
    }
    // Guacamole stays a single inventory item (portions). Its recipe note says 1 portion = 2 aguacates; no separate Aguacate item (Mario 2026-10-27).
    if (!inv.guacClean) {
      delete inv.items.aguacate;
      const g = inv.items.guacamole;
      if (g) {
        delete g.cookRecipe;
        delete g.cookBatch;
        delete g.cookLabel;
        g.recipeNote = "2 aguacates";
        if (g.packQty == null) Object.assign(g, { presentation: g.presentation || "Porción (2 aguacates)", packText: "1 porción", packQty: 1 });
      }
      inv.guacClean = true;
      this.kvSet("kitchenInv", inv);
    }
    // Rollos primavera de vegetales (Mario 2026-11-04): new first bowl side, 5 pieces per portion, 50 per pack, 46 on hand.
    if (!inv.rollosPrimavera) {
      if (!inv.items["rollos-primavera"]) inv.items["rollos-primavera"] = { name: "Rollos primavera de vegetales", unit: "piezas", group: "Complementos", qty: 46, min: 10, supplier: "Costco", presentation: "paquete", packText: "50 piezas", packQty: 50 };
      inv.recipes = inv.recipes || {};
      inv.recipes["side:rollosPrimavera"] = [{ ing: "rollos-primavera", qty: 5 }];
      inv.rollosPrimavera = true;
      this.kvSet("kitchenInv", inv);
    }
    // Palitos de mozzarella (Mario 2026-11-22): new meal prep side, 5 pieces per portion, box of 90 for $299; stock not entered yet (qty null = not controlled).
    if (!inv.mozzarella1122) {
      if (!inv.items["palitos-mozzarella"]) inv.items["palitos-mozzarella"] = { name: "Palitos de mozzarella", unit: "piezas", group: "Complementos", qty: null, min: 15, presentation: "caja", packText: "caja de 90 piezas", packQty: 90, packCost: 299 };
      inv.recipes = inv.recipes || {};
      inv.recipes["side:mozzarellaSticks"] = [{ ing: "palitos-mozzarella", qty: 5 }];
      inv.mozzarella1122 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Edamames preparados (Mario 2026-11-05): 1.9 kg on hand; 100 g per bowl side, 220 g per Street-food plate.
    if (!inv.edamames1105) {
      if (!inv.items.edamames) inv.items.edamames = { name: "Edamames preparados", unit: "g", group: "Verdura", qty: 1900, min: 440 };
      inv.recipes = inv.recipes || {};
      inv.recipes["side:edamames"] = [{ ing: "edamames", qty: 100 }];
      inv.recipes["f-edamames"] = [{ ing: "edamames", qty: 220 }];
      inv.edamames1105 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Pasta (Mario 2026-11-06): raw pasta counts CLOSED PACKAGES (1 package = 6 cooked portions); buy when it reaches 0. Cooked pasta keeps its minimum of 2.
    if (!inv.pastaPaquetes1106) {
      const raw = inv.items["pasta-cruda"];
      const cooked = inv.items.pasta;
      if (raw && cooked) {
        raw.unit = "paquetes";
        raw.min = null;
        delete raw.target;
        cooked.cookRatio = 1 / 6;
        inv.pastaPaquetes1106 = true;
        this.kvSet("kitchenInv", inv);
      }
    }
    // CFA honey mustard sauce (Mario 2026-11-08): ran out and will not be restocked; removed from the inventory and every recipe so it never shows up in the shopping list.
    if (!inv.cfaHoneyGone1108) {
      delete inv.items["salsa-cfa-honey"];
      for (const k of Object.keys(inv.recipes || {})) {
        if (Array.isArray(inv.recipes[k])) inv.recipes[k] = inv.recipes[k].filter((x) => x.ing !== "salsa-cfa-honey");
      }
      inv.cfaHoneyGone1108 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Queso amarillo suave for the papas con queso (Mario 2026-11-22): new item, stock entered by Mario; 60 g per order is a placeholder.
    if (!inv.quesoSuave1122) {
      if (!inv.items["queso-suave"]) inv.items["queso-suave"] = { name: "Queso amarillo suave", unit: "g", group: "Lácteos", qty: null, min: null };
      inv.recipes = inv.recipes || {};
      // Reset to the default recipe (papas + queso) and clear any stale manual "agotado" flag: it was shown unavailable with papas in stock.
      inv.recipes["f-papas-queso"] = JSON.parse(JSON.stringify(INV_DEFAULT.recipes["f-papas-queso"]));
      const st = this.kvGet("stock", {});
      if (Array.isArray(st.outOfStock) && st.outOfStock.includes("f-papas-queso")) this.kvSet("stock", { ...st, outOfStock: st.outOfStock.filter((x) => String(x) !== "f-papas-queso") });
      inv.quesoSuave1122 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Papas con queso: 50 g of soft cheese per order (Mario 2026-11-22), replaces the 60 g placeholder.
    if (!inv.quesoSuave50_1122) {
      const r = inv.recipes["f-papas-queso"];
      if (Array.isArray(r)) for (const x of r) if (x.ing === "queso-suave") x.qty = 50;
      inv.quesoSuave50_1122 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Tzatziki never blocks dishes (Mario 2026-11-22): it was still deducted, but only warns when low.
    if (!inv.tzatzikiOptional1122) {
      for (const r of Object.values(inv.recipes || {})) {
        if (Array.isArray(r)) for (const x of r) if (x && x.ing === "tzatziki") x.optional = true;
      }
      inv.tzatzikiOptional1122 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Dip Tzatziki (Mario 2026-11-10): the sandwiches/burgers/bagel actually use tzatziki, not ranch (same grams). Ranch stays for boneless and the ranch dressing options.
    if (!inv.tzatziki1110) {
      if (!inv.items.tzatziki) inv.items.tzatziki = { name: "Dip Tzatziki", unit: "g", group: "Salsas", qty: null, min: null };
      for (const k of ["f-burger", "f-club", "f-grilled"]) {
        const r = inv.recipes[k];
        if (!Array.isArray(r) || r.some((x) => x.ing === "tzatziki")) continue;
        const at = r.findIndex((x) => x.ing === "ranch" && !x.if);
        if (at >= 0) r[at] = { ...r[at], ing: "tzatziki" };
        else r.push({ ing: "tzatziki", qty: k === "f-burger" ? 30 : 40, optional: true });
      }
      const bh = inv.recipes["f-bagel-h"];
      if (Array.isArray(bh) && !bh.some((x) => x.ing === "tzatziki")) {
        const at = bh.findIndex((x) => x.ing === "tocino");
        bh.splice(at >= 0 ? at + 1 : bh.length, 0, { ing: "tzatziki", qty: 30, optional: true });
      }
      inv.tzatziki1110 = true;
      this.kvSet("kitchenInv", inv);
    }
    // 200 g chicken falls back to 2 x 100 g portions (Mario 2026-11-14).
    if (!inv.pollo200alt1114) {
      const mp = inv.recipes["m-pollo-100"];
      if (Array.isArray(mp)) for (const r of mp) if (r.ing === "pollo-200" && !r.alt) r.alt = { ing: "pollo-100", qty: 2 };
      inv.pollo200alt1114 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Pasta Boloñesa (Mario 2026-11-15): 1 pasta portion (same as Alfredo/Pesto) + 100 g parmesano 30 g (same as Pomodoro) + 1 portion (100 g) of bolognese meat at ~$35 per portion, counted in portions like the chicken (Mario 2026-11-15).
    if (!inv.bolognesa1115) {
      if (!inv.items["carne-bolognesa"]) inv.items["carne-bolognesa"] = { name: "Carne boloñesa 100 g", unit: "unidades", group: "Proteínas", qty: null, min: null, packText: "1 porción", packQty: 1, packCost: 35 };
      if (!inv.recipes["f-bolognesa"]) inv.recipes["f-bolognesa"] = [{ ing: "pasta", qty: 1 }, { ing: "carne-bolognesa", qty: 1 }, { ing: "parmesano", qty: 30 }];
      inv.bolognesa1115 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Bolognese meat counted in portions of 100 g, like the chicken (Mario 2026-11-15). Converts the first version (grams).
    if (!inv.bolognesaPortions1115) {
      const it = inv.items["carne-bolognesa"];
      if (it && it.unit === "g") {
        it.name = "Carne boloñesa 100 g";
        it.unit = "unidades";
        it.qty = it.qty == null ? null : Math.round((it.qty / 100) * 100) / 100;
        it.min = it.min == null ? null : Math.round((it.min / 100) * 100) / 100;
        it.packText = "1 porción";
        it.packQty = 1;
        it.packCost = 35;
        const r = inv.recipes["f-bolognesa"];
        if (Array.isArray(r)) for (const x of r) if (x.ing === "carne-bolognesa" && x.qty === 100) x.qty = 1;
      }
      inv.bolognesaPortions1115 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Bolognese meat: at 2 portions the alert is "cook", not "buy" (Mario 2026-11-15).
    if (!inv.bolognesaCook1115) {
      const it = inv.items["carne-bolognesa"];
      if (it) {
        it.cookAlert = true;
        it.lowMsg = "🍖 HAY QUE COCINAR CARNE BOLOÑESA (quedan {n})";
        if (it.min == null) it.min = 2;
      }
      inv.bolognesaCook1115 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Lasagna meal prep replaces ground beef (Mario 2026-11-18): 8 portions, $408 total.
    if (!inv.lasagna1118) {
      if (!inv.items.lasagna) inv.items.lasagna = { name: "Lasagna 320 g", unit: "unidades", group: "Proteínas", qty: 8, min: 1, packText: "1 porción (~320 g)", packQty: 1, packCost: 51 };
      if (!inv.recipes["m-lasagna"]) inv.recipes["m-lasagna"] = [{ ing: "lasagna", qty: 1 }];
      inv.lasagna1118 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Rollos primavera and carne molida out of the shopping list (Mario 2026-11-18): no longer sold / replaced by lasagna.
    if (!inv.noShop1118) {
      for (const k of ["rollos-primavera", "carne-molida"]) if (inv.items[k]) inv.items[k].noShop = true;
      inv.noShop1118 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Items no longer on the menu get their own "Fuera de menú" section (Mario 2026-11-25): carne molida (meal prep -> lasagna) and quinoa.
    if (!inv.offMenu1125) {
      for (const k of ["carne-molida", "quinoa"]) if (inv.items[k]) inv.items[k].offMenu = true;
      inv.offMenu1125 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Sopa de tomate replaced by sopa de cebolla con crotones (Mario 2026-11-26): new item (stock entered by Mario);
    // the tomato soup and the ingredients bought only for it move to "Fuera de menú".
    if (!inv.sopaCebolla1126) {
      if (!inv.items["sopa-cebolla"]) inv.items["sopa-cebolla"] = { name: "Sopa de cebolla", unit: "unidades", group: "Complementos", qty: null, min: 1 };
      inv.recipes = inv.recipes || {};
      inv.recipes["side:sopaCebolla"] = [{ ing: "sopa-cebolla", qty: 1 }];
      for (const [k, it] of Object.entries(inv.items)) if (k === "sopa-tomate" || it.buyWith === "sopa-tomate") it.offMenu = true;
      inv.sopaCebolla1126 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Sopa de tomate stays on the menu until the last portions are sold (Mario 2026-11-26): back from "Fuera de menú",
    // but not restocked (no shopping list); its ingredients stay off the menu.
    if (!inv.sopaTomateBack1126) {
      const st = inv.items["sopa-tomate"];
      if (st) {
        delete st.offMenu;
        st.noShop = true;
      }
      inv.sopaTomateBack1126 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Sopa de tomate sold out and retired (Mario 2026-11-29): back to "Fuera de menú".
    if (!inv.sopaTomateOut1129) {
      if (inv.items["sopa-tomate"]) inv.items["sopa-tomate"].offMenu = true;
      inv.sopaTomateOut1129 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Pulled pork sandwich (Mario 2026-11-27): 1 portion of pulled pork + side (salad or potato wedges); stock entered by Mario.
    if (!inv.pulledPork1127) {
      if (!inv.items["pulled-pork"]) inv.items["pulled-pork"] = { name: "Cochinita pibil", unit: "porciones", group: "Proteínas", qty: null, min: 2 };
      // optional = never blocks the dish
      if (!inv.items["cebolla-curtida"]) inv.items["cebolla-curtida"] = { name: "Cebolla morada curtida", unit: "porciones", group: "Verdura", qty: null, min: null };
      inv.recipes = inv.recipes || {};
      inv.recipes["f-pulled-pork"] = JSON.parse(JSON.stringify(INV_DEFAULT.recipes["f-pulled-pork"]));
      inv.pulledPork1127 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Pulled pork uses 2 slices of the same sandwich bread as the club (Mario 2026-11-27).
    if (!inv.pulledPorkPan1127) {
      const r = inv.recipes["f-pulled-pork"];
      if (Array.isArray(r) && !r.some((x) => x.ing === "pan-rebanada")) r.splice(1, 0, { ing: "pan-rebanada", qty: 2 });
      inv.pulledPorkPan1127 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Cebolla morada curtida is counted in portions, 1 per pulled pork (Mario 2026-11-27); replaces the 30 g placeholder.
    if (!inv.cebollaPorcion1127) {
      const r = inv.recipes["f-pulled-pork"];
      if (Array.isArray(r)) for (const x of r) if (x.ing === "cebolla-curtida") x.qty = 1;
      const it = inv.items["cebolla-curtida"];
      if (it && it.unit === "g") it.unit = "porciones";
      inv.cebollaPorcion1127 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Pulled pork renamed "Cochinita pibil" (Mario 2026-12-04); ids stay so history and stock keep working.
    if (!inv.cochinita1204) {
      if (inv.items["pulled-pork"]) inv.items["pulled-pork"].name = "Cochinita pibil";
      inv.cochinita1204 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Pulled pork also offers french fries as a side, no extra charge (Mario 2026-11-27).
    if (!inv.pulledPorkFrench1127) {
      const r = inv.recipes["f-pulled-pork"];
      if (Array.isArray(r) && !r.some((x) => x.ing === "papas-francesa")) {
        const at = r.findIndex((x) => x.ing === "papas-gajo");
        r.splice(at < 0 ? r.length : at, 0, { ing: "papas-francesa", qty: 120, if: { side: "french" }, variant: true, outId: "side-french" });
      }
      inv.pulledPorkFrench1127 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Rollos primavera back on the menu (Mario 2026-11-25): show them in the shopping list again.
    if (!inv.rollosBack1125) {
      if (inv.items["rollos-primavera"]) delete inv.items["rollos-primavera"].noShop;
      inv.rollosBack1125 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Guacamole stuck as "agotado" with stock on hand (Mario 2026-11-22): reset its recipe to the default and clear any stale manual out flag.
    if (!inv.guacFix1122) {
      inv.recipes = inv.recipes || {};
      inv.recipes["f-guac"] = JSON.parse(JSON.stringify(INV_DEFAULT.recipes["f-guac"]));
      const st = this.kvGet("stock", {});
      if (Array.isArray(st.outOfStock) && st.outOfStock.includes("f-guac")) this.kvSet("stock", { ...st, outOfStock: st.outOfStock.filter((x) => String(x) !== "f-guac") });
      inv.guacFix1122 = true;
      this.kvSet("kitchenInv", inv);
    }
    // One chicken portion for everything (Mario 2026-12-12): the club sandwich now takes the same 100 g portion as the
    // other dishes (was its own 80 g portion), and 200 g dishes take 2 x 100 g. The 200 g and club portions are no longer
    // made: they move to "Fuera de menú", and chicken dishes held out by hand are released.
    if (!inv.pollo100Unify1212) {
      for (const rules of Object.values(inv.recipes || {})) {
        for (const r of Array.isArray(rules) ? rules : []) {
          if (r.ing === "pollo-club") r.ing = "pollo-100";
          if (r.ing === "pollo-200") { r.ing = "pollo-100"; r.qty = 2 * (Number(r.qty) || 1); delete r.alt; }
        }
      }
      for (const k of ["pollo-200", "pollo-club"]) if (inv.items[k]) inv.items[k].offMenu = true;
      const st = this.kvGet("stock", {});
      const chickenIds = ["f-club", "m-pollo-100", "mp-chicken-200", "mp-chicken-100", "f-alfredo", "f-pesto", "f-ensalada"];
      if (Array.isArray(st.outOfStock) && st.outOfStock.some((x) => chickenIds.includes(String(x)))) {
        this.kvSet("stock", { ...st, outOfStock: st.outOfStock.filter((x) => !chickenIds.includes(String(x))) });
      }
      inv.pollo100Unify1212 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Menu cut (Mario 2026-12-16): Rib Eye, Pechuga pomodoro, chicken burger and breaded meal prep chicken are off the menu,
    // so their only ingredients (rib eye and breaded chicken) move to "Fuera de menú" (no alerts, no shopping list).
    // Crema/sopa de espinaca is no longer a side (Mario 2026-12-16).
    if (!inv.espinacaOut1216) {
      if (inv.items["crema-espinaca"]) inv.items["crema-espinaca"].offMenu = true;
      inv.espinacaOut1216 = true;
      this.kvSet("kitchenInv", inv);
    }
    if (!inv.menuCut1216) {
      for (const k of ["res", "pollo-empanizado"]) if (inv.items[k]) inv.items[k].offMenu = true;
      inv.menuCut1216 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Pechuga Pomodoro: customer picks pasta Alfredo or Pesto (Mario 2026-11-18); each uses 1 portion of that sauce.
    if (!inv.pomodoroPasta1118) {
      const rec = inv.recipes["f-pechuga-pomodoro"];
      if (Array.isArray(rec) && !rec.some((r) => r.if && r.if.pastaSauce)) {
        rec.push({ ing: "salsa-alfredo", qty: 1, if: { pastaSauce: "alfredo" }, variant: true, outId: "pasta-sauce-alfredo" });
        rec.push({ ing: "salsa-pesto", qty: 1, if: { pastaSauce: "pesto" }, variant: true, outId: "pasta-sauce-pesto" });
      }
      inv.pomodoroPasta1118 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Meal prep breaded chicken option (Mario 2026-11-18): uses 1 pollo-empanizado.
    if (!inv.mpEmpanizado1118) {
      const rec = inv.recipes["m-pollo-100"];
      if (Array.isArray(rec) && !rec.some((r) => r.if && r.if.chickenSize === "empanizado")) {
        rec.push({ ing: "pollo-empanizado", qty: 1, if: { chickenSize: "empanizado" }, outId: "mp-chicken-empanizado" });
      }
      inv.mpEmpanizado1118 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Stroopwafel (Mario 2026-11-18): new dessert, 1 piece per order; stock/cost to be entered by Mario (qty null = not controlled).
    if (!inv.stroopwafel1118) {
      if (!inv.items.stroopwafel) inv.items.stroopwafel = { name: "Stroopwafel", unit: "piezas", group: "Dulces", qty: null, min: null };
      if (!inv.recipes["f-stroopwafel"]) inv.recipes["f-stroopwafel"] = [{ ing: "stroopwafel", qty: 1 }];
      inv.stroopwafel1118 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Burrito inventory (Mario 2026-11-18): the mix (meat + rice + beans) is a protein; recipe also uses flour tortilla (reuse an existing tortilla item if one was created), cheese, tzatziki, lettuce and the club-style sides.
    if (!inv.burrito1118) {
      if (!inv.items["mix-burrito"]) inv.items["mix-burrito"] = { name: "Mix burrito (carne, arroz y frijol)", unit: "porciones", group: "Proteínas", qty: null, min: 2, packText: "1 cubo (100 g carne + 100 g arroz + 100 g frijol)", packQty: 1, cookAlert: true, lowMsg: "🌯 HAY QUE COCINAR MIX DE BURRITO (quedan {n})" };
      let tid = Object.keys(inv.items).find((k) => /tortilla/i.test(inv.items[k].name || "") && /harina/i.test(inv.items[k].name || ""));
      if (!tid) {
        tid = "tortilla-harina";
        inv.items[tid] = { name: "Tortilla de harina", unit: "piezas", group: "Panes y harinas", qty: null, min: null, packText: "paquete de 10", packQty: 10, packCost: 52 };
      }
      if (!inv.recipes["f-burrito"]) {
        inv.recipes["f-burrito"] = JSON.parse(JSON.stringify(INV_DEFAULT.recipes["f-burrito"])).map((r) => (r.ing === "tortilla-harina" ? { ...r, ing: tid } : r));
      }
      inv.burrito1118 = true;
      this.kvSet("kitchenInv", inv);
    }
    // Takeout containers (Mario 2026-10-26): 82 on hand; each dish in an order that is not "dine in" uses TAKEOUT_BOXES_PER_DISH.
    // One-time seed guarded by a flag instead of an INV_VERSION bump, so recipes Mario edited are not reset.
    if (!inv.takeoutBoxes) {
      if (!inv.items["recipiente-llevar"]) inv.items["recipiente-llevar"] = { name: "Recipiente para llevar 7x7", unit: "piezas", group: "Empaques", qty: 82, min: 10, presentation: "Biodegradable plano 7x7" };
      if (!inv.recipes["order:takeout"]) inv.recipes["order:takeout"] = [{ ing: "recipiente-llevar", qty: TAKEOUT_BOXES_PER_DISH }];
      inv.takeoutBoxes = true;
      this.kvSet("kitchenInv", inv);
    }
    // Boneless moved to the Proteínas group (Mario 2026-11-03). One-time, flag-guarded.
    if (!inv.bonelessProteinas) {
      if (inv.items.boneless && inv.items.boneless.group === "Pollo") inv.items.boneless.group = "Proteínas";
      inv.bonelessProteinas = true;
      this.kvSet("kitchenInv", inv);
    }
    // Guacamole -> Verdura, Totopos -> Snacks (Mario 2026-11-03). One-time, flag-guarded.
    if (!inv.guacVerduraTotoposSnacks) {
      if (inv.items.guacamole && inv.items.guacamole.group === "Entradas") inv.items.guacamole.group = "Verdura";
      if (inv.items.totopos && inv.items.totopos.group === "Entradas") inv.items.totopos.group = "Snacks";
      inv.guacVerduraTotoposSnacks = true;
      this.kvSet("kitchenInv", inv);
    }
    return inv;
  }
  /** Which ingredients does this order use? -> { ingredientId: amount } */
  invConsumption(items, inv, order) {
    const used = {};
    const add = (ing, q) => {
      used[ing] = Math.round(((used[ing] || 0) + q) * 100) / 100;
    };
    const rulesFor = (rules, opts) => {
      const list = Array.isArray(rules) ? rules : [];
      const match = (r) => r.if && Object.entries(r.if).every(([k, v]) => String((opts || {})[k] || "") === String(v));
      const always = list.filter((r) => !r.if);
      const hit = list.filter(match);
      // alternatives (e.g. chicken size) fall back to their default when no option was recorded
      const hasAlt = list.some((r) => r.if && !r.optional);
      const altHit = hit.filter((r) => !r.optional);
      const fallback = hasAlt && !altHit.length ? list.filter((r) => r.default) : [];
      return [...always, ...hit, ...fallback.filter((r) => !hit.includes(r))];
    };
    for (const it of items || []) {
      const mult = Math.max(1, parseInt(it.qty, 10) || 1);
      for (const r of rulesFor(inv.recipes[it.id], it.opts)) {
        // r.alt = fallback ingredient used when the main one can't cover this order (e.g. 200 g chicken -> 2 x 100 g)
        const main = inv.items[r.ing];
        const alt = r.alt && inv.items[r.alt.ing];
        if (alt && main && main.qty != null && main.qty - (used[r.ing] || 0) < r.qty * mult && (alt.qty == null || alt.qty - (used[r.alt.ing] || 0) >= r.alt.qty * mult)) add(r.alt.ing, r.alt.qty * mult);
        else add(r.ing, r.qty * mult);
      }
      for (const [k, n] of Object.entries((it.opts && it.opts.mpSides) || {})) {
        for (const r of inv.recipes["side:" + k] || []) add(r.ing, r.qty * n * mult);
      }
      // "Dedos de queso" extra on street-food dishes uses one mozzarella-sticks side portion
      if (it.opts && it.opts.mozzaExtra === "1") for (const r of inv.recipes["side:mozzarellaSticks"] || []) add(r.ing, r.qty * mult);
    }
    // orders that are NOT "dine in" (apartment / amenity): every dish goes in its own takeout container
    if (order && order.orderType && order.orderType !== "dinein") {
      let dishes = 0;
      for (const it of items || []) if (!TAKEOUT_NO_BOX(it.id)) dishes += Math.max(1, parseInt(it.qty, 10) || 1);
      if (dishes) for (const r of inv.recipes["order:takeout"] || []) add(r.ing, r.qty * dishes);
    }
    return used;
  }
  /** Deduct this order's ingredients (tracked ones only). Returns alert lines. */
  invApply(order) {
    const inv = this.invRead();
    const used = this.invConsumption(order.items, inv, order);
    const applied = {};
    const alerts = [];
    for (const [ing, q] of Object.entries(used)) {
      const it = inv.items[ing];
      if (!it || it.qty == null) continue;
      const before = it.qty;
      const quiet = !!it.offMenu; // off-menu items never alert
      const after = Math.max(0, Math.round((before - q) * 100) / 100);
      it.qty = after;
      applied[ing] = Math.round((before - after) * 100) / 100;
      if (quiet) continue;
      if (after <= 0 && before > 0) alerts.push(`🚫 AGOTADO: ${it.name}. Se bloquean en el menú los platillos que lo usan.`);
      else if (it.min != null && after <= it.min && before > it.min && it.lowMsg) alerts.push(String(it.lowMsg).replace("{n}", after).replace("{t}", it.target || ""));
      else if (it.min != null && after <= it.min && before > it.min) alerts.push(`⚠️ Inventario bajo: ${it.name} · quedan ${after} ${it.unit || ""}${it.target ? ` · resurtir a ${it.target}` : ""}`.trim());
    }
    if (Object.keys(applied).length) {
      this.kvSet("kitchenInv", inv);
      order.inv = applied;
    }
    try {
      this.barApply(order);
    } catch (e) {
      console.error("bar_apply_failed", String(e));
    }
    return alerts;
  }
  /** Give back what this order deducted (discarded / deleted / edited). */
  invRelease(order) {
    if (!order) return;
    try {
      this.barRelease(order);
    } catch (e) {
      console.error("bar_release_failed", String(e));
    }
    if (!order.inv) return;
    const inv = this.invRead();
    for (const [ing, q] of Object.entries(order.inv)) {
      const it = inv.items[ing];
      if (it && it.qty != null) it.qty = Math.round((it.qty + q) * 100) / 100;
    }
    this.kvSet("kitchenInv", inv);
    delete order.inv;
  }
  // ---- bar inventory (server-side)
  barRead() {
    let b = this.kvGet("barInv", null);
    const day = barDay();
    let dirty = false;
    if (!b || !b.items) {
      // First run: carry over the count the browser-based bar inventory had.
      b = { v: 1, day, items: {} };
      const legacy = this.kvGet("barInventory", {}) || {};
      const onHand = legacy.onHand || {};
      const starts = legacy.starts || {};
      const openPct = legacy.openPct || {};
      for (const sku of BAR_SKUS) {
        // qty null = not counted / not controlled (same meaning as the kitchen inventory)
        let qty = null;
        const counted = Number(starts[sku.id]) > 0;
        if (onHand[sku.id] != null && (counted || Number(onHand[sku.id]) > 0)) qty = (Number(onHand[sku.id]) || 0) * (sku.perBot || 1);
        else if (counted) {
          const st = Number(starts[sku.id]);
          const op = Number.isFinite(Number(openPct[sku.id])) ? Number(openPct[sku.id]) : 100;
          qty = sku.perBot ? (st - 1 + op / 100) * sku.perBot : st;
        }
        b.items[sku.id] = { qty: qty == null ? null : r2(Math.max(0, qty)), sold: 0 };
      }
      // "agotado" for drinks used to be pushed into the manual list by the browser; it is derived here now.
      const st = this.kvGet("stock", {});
      if (st && Array.isArray(st.outOfStock)) this.kvSet("stock", { outOfStock: st.outOfStock.filter((x) => !BAR_BY_ID[String(x)]) });
      dirty = true;
    }
    for (const sku of BAR_SKUS) {
      if (!b.items[sku.id]) {
        b.items[sku.id] = { qty: null, sold: 0 };
        dirty = true;
      }
    }
    if (!b.seed65) {
      // One-time count given by Mario on 2026-10-26.
      const seed = {
        "b-beer-stella": 11, "b-beer-pacifico": 31, "b-beer-victoria": 13, "b-cerveza-na": 6, "b-beer-modelo": 10, "b-beer-corona": 19,
        "d-soda-sprite": 5, "d-soda-sprite-zero": 1, "d-soda-coke": 9, "d-soda-coke-light": 14, "d-soda-coke-zero": 5,
        "d-agua": 5, "b-tinto-v": 1, "b-blanco": 2, "b-rosado": 0,
      };
      for (const [id, q] of Object.entries(seed)) b.items[id] = { qty: q, sold: 0 };
      b.seed65 = true;
      dirty = true;
    }
    if (!b.seed66) {
      // Brands Mario does not stock for now: 0 hides them from the menu; entering a count later brings them back.
      for (const id of ["b-beer-negra-modelo", "b-beer-amstel", "b-beer-heineken"]) b.items[id] = { qty: 0, sold: 0 };
      b.seed66 = true;
      dirty = true;
    }
    if (b.day !== day) {
      b.day = day;
      for (const it of Object.values(b.items)) it.sold = 0;
      dirty = true;
    }
    if (dirty) this.kvSet("barInv", b);
    return b;
  }
  /** Drinks (in servings or pieces) an order's lines use. */
  barConsumption(items) {
    const used = {};
    for (const line of items || []) {
      const qty = Math.max(1, parseInt(line.qty, 10) || 1);
      const lid = String(line.id || "");
      const rec = BAR_RECIPES[lid];
      if (rec) {
        for (const ing of rec) used[ing.id] = (used[ing.id] || 0) + qty * (ing.qty || 1);
        continue;
      }
      let sku = BAR_BY_ID[lid] ? lid : null;
      // "Cerveza sin alcohol" comes as Modelo 0.0% or Heineken 0.0% (Mario 2026-12-11)
      if (lid === "b-cerveza-na" && normTxt(`${line.customizations || ""} ${line.notes || ""}`).includes("heineken")) sku = "b-beer-heineken";
      if (!sku && BAR_PRODUCT_TO_GROUP[lid]) {
        const hay = normTxt(`${line.customizations || ""} ${line.name || ""} ${line.notes || ""}`);
        let bestLen = 0;
        for (const s of BAR_SKUS.filter((x) => x.group === BAR_PRODUCT_TO_GROUP[lid])) {
          for (const n of [s.name, ...(s.aliases || [])].map(normTxt).filter(Boolean)) {
            if (hay.includes(n) && n.length > bestLen) {
              sku = s.id;
              bestLen = n.length;
            }
          }
        }
      }
      if (sku) used[sku] = (used[sku] || 0) + qty;
    }
    return used;
  }
  barApply(order) {
    const used = this.barConsumption(order.items);
    if (!Object.keys(used).length) return;
    const b = this.barRead();
    const applied = {};
    for (const [id, q] of Object.entries(used)) {
      const it = b.items[id];
      if (!it) continue;
      if (it.qty != null) {
        const after = Math.max(0, r2(it.qty - q));
        applied[id] = r2(it.qty - after);
        it.qty = after;
      }
      it.sold = r2((it.sold || 0) + q);
    }
    this.kvSet("barInv", b);
    order.bar = applied;
    order.barSold = used;
    order.barDay = b.day;
  }
  barRelease(order) {
    if (!order || !order.bar) return;
    const b = this.barRead();
    for (const [id, q] of Object.entries(order.bar)) {
      if (b.items[id] && b.items[id].qty != null) b.items[id].qty = r2(b.items[id].qty + q);
    }
    if (order.barDay === b.day) {
      for (const [id, q] of Object.entries(order.barSold || {})) {
        if (b.items[id]) b.items[id].sold = Math.max(0, r2((b.items[id].sold || 0) - q));
      }
    }
    this.kvSet("barInv", b);
    delete order.bar;
    delete order.barSold;
    delete order.barDay;
  }
  barView() {
    const b = this.barRead();
    const TH = 0.2;
    const groups = BAR_GROUPS.map((g) => ({
      id: g.id,
      label: g.label,
      note: g.note || "",
      unit: g.unit,
      rows: g.skus.map((sku) => {
        const it = b.items[sku.id];
        const tracked = it.qty != null;
        const qty = tracked ? it.qty : 0;
        const sold = it.sold || 0;
        const base = qty + sold;
        const pct = tracked && base > 0 ? qty / base : null;
        const row = { id: sku.id, name: sku.name, unit: g.unit, qty: tracked ? r2(qty) : null, sold: r2(sold), pct, tracked, low: tracked && pct != null && pct <= TH, empty: tracked && qty < 1, perBot: sku.perBot || null, pourOz: sku.pourOz || null };
        if (sku.perBot) {
          const eq = Math.round((qty / sku.perBot) * 1000) / 1000;
          const full = Math.floor(eq + 1e-6);
          const frac = Math.max(0, eq - full);
          if (eq <= 0) Object.assign(row, { bottles: 0, openPct: 0 });
          else if (frac < 0.02) Object.assign(row, { bottles: full, openPct: full ? 100 : 0 });
          else Object.assign(row, { bottles: full + 1, openPct: Math.round(frac * 100) });
          Object.assign(row, { leftFull: full, leftOpenPct: Math.round(frac * 100) });
        }
        return row;
      }),
    }));
    return { day: b.day, groups };
  }
  barAdmin(data) {
    const act = String(data.action || "").toLowerCase();
    if (act !== "set" && act !== "own") return [400, { error: "bad_action" }];
    const id = str(data.id, 60).trim();
    const sku = BAR_BY_ID[id];
    if (!sku) return [404, { error: "not_found" }];
    const b = this.barRead();
    if (act === "own") {
      // Staff drink / waste: deducts the count but is NOT a sale (sold stays as is).
      const q = Number(data.qty);
      if (!Number.isFinite(q) || q <= 0) return [400, { error: "bad_qty" }];
      const it0 = b.items[id];
      let applied = 0;
      if (it0.qty != null) {
        const after = Math.max(0, r2(it0.qty - q));
        applied = r2(it0.qty - after);
        it0.qty = after;
      }
      const log = this.kvGet("ownLog", []);
      const entry = {
        id: "o" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
        ts: nowIso(),
        kind: data.kind === "merma" ? "merma" : "consumo",
        who: str(data.who, 30).trim() || "—",
        note: str(data.note, 120).trim(),
        lines: [{ t: "bar", id, name: sku.name, qty: q }],
        applied: {},
        barApplied: applied ? { [id]: applied } : {},
      };
      log.unshift(entry);
      this.kvSet("ownLog", log.slice(0, 300));
      this.kvSet("barInv", b);
      return [200, { ok: true, bar: this.barView(), autoOut: this.invAutoOut(), entry }];
    }
    const it = b.items[id];
    let qty;
    if ("qty" in data && (data.qty === null || data.qty === "")) {
      it.qty = null; // back to "not controlled"
      it.sold = 0;
      this.kvSet("barInv", b);
      return [200, { ok: true, bar: this.barView(), autoOut: this.invAutoOut() }];
    }
    if (sku.perBot && ("bottles" in data || "openPct" in data)) {
      const cur = this.barView().groups.flatMap((g) => g.rows).find((r) => r.id === id);
      const bottles = "bottles" in data ? Number(data.bottles) : cur.bottles;
      let op = "openPct" in data ? Number(data.openPct) : cur.tracked ? cur.openPct : 100;
      if (!Number.isFinite(bottles) || bottles < 0 || !Number.isFinite(op)) return [400, { error: "bad_qty" }];
      op = Math.max(0, Math.min(100, op));
      qty = bottles <= 0 ? 0 : (bottles - 1 + op / 100) * sku.perBot;
    } else {
      qty = Number(data.qty);
      if (!Number.isFinite(qty) || qty < 0) return [400, { error: "bad_qty" }];
    }
    it.qty = r2(qty);
    it.sold = 0; // the count you enter is the new 100%
    this.kvSet("barInv", b);
    return [200, { ok: true, bar: this.barView(), autoOut: this.invAutoOut() }];
  }
  /** Menu ids that can't be served because a tracked ingredient ran out. */
  invAutoOut() {
    const out = new Set();
    const bar = this.kvGet("barInv", null);
    if (bar && bar.items) {
      for (const [id, it] of Object.entries(bar.items)) if (BAR_BY_ID[id] && !BAR_NO_AUTO_OUT.has(BAR_BY_ID[id].group) && it.qty != null && it.qty < 1) out.add(id);
    }
    // invRead() also runs the one-time inventory migrations, so a change like "no salad" reaches the public menu without anyone opening Inventario first.
    const inv = this.invRead();
    if (!inv || !inv.items) return [...out];
    const short = (ing, q) => {
      const it = inv.items[ing];
      return !!(it && it.qty != null && it.qty < q);
    };
    // r.alt: a fallback ingredient (e.g. 2 x 100 g chicken stands in for a 200 g portion) keeps the option available
    const blocked = (r) => short(r.ing, r.qty) && !(r.alt && !short(r.alt.ing, r.alt.qty));
    for (const [key, rules] of Object.entries(inv.recipes || {})) {
      const list = Array.isArray(rules) ? rules : [];
      const must = list.filter((r) => !r.if && !r.variant && !r.optional);
      const alts = list.filter((r) => r.if && !r.variant && !r.optional);
      const whole = must.some(blocked) || (alts.length > 0 && alts.every(blocked));
      if (whole) out.add(key.startsWith("side:") ? "mp-side-" + key.slice(5) : key);
      for (const r of list) if (r.outId && !r.optional && blocked(r)) out.add(r.outId);
    }
    // Side/dressing options (salad, fries, dressings...) also follow the default recipes, so an older or edited live recipe that lacks the option link can't keep selling it with the ingredient at 0.
    for (const rules of Object.values(INV_DEFAULT.recipes || {})) {
      for (const r of Array.isArray(rules) ? rules : []) if (r.outId && !r.optional && blocked(r)) out.add(r.outId);
    }
    return [...out];
  }
  /** Daily shopping list: everything that is out, low, or needs cooking. */
  shoppingList() {
    const inv = this.invRead();
    const areas = { cocina: new Map(), barra: new Map() };
    let bySup = areas.cocina;
    const cook = [];
    const fmt = (n) => String(Math.round(n * 100) / 100);
    const add = (sup, rank, text) => {
      if (!bySup.has(sup)) bySup.set(sup, []);
      bySup.get(sup).push({ rank, text });
    };
    for (const it of Object.values(inv.items || {})) {
      if (it.qty == null || it.noShop || it.offMenu) continue;
      const unit = it.unit ? " " + it.unit : "";
      if (it.buyWith) {
        // bought only when the dish it feeds is at its minimum (time to cook again)
        const par = inv.items[it.buyWith];
        if (par && par.qty != null && par.min != null && par.qty <= par.min && it.qty <= 0) {
          const det0 = [it.brand, it.presentation, it.packText].filter(Boolean).join(" · ");
          add((it.supplier || "").trim() || "Sin proveedor", 1, `⚠️ ${it.name}: para ${par.name} (quedan ${fmt(par.qty)})${det0 ? ` [${det0}]` : ""}`);
        }
        continue;
      }
      if (it.cookFrom || it.cookAlert) {
        if (it.min != null && it.qty <= it.min) cook.push(`• ${it.name}: quedan ${fmt(it.qty)}${unit}`);
        continue;
      }
      // chicken portions share the purchase data of their raw source
      const src = it.costFrom && inv.items[it.costFrom] ? inv.items[it.costFrom] : it;
      const sup = (src.supplier || it.supplier || "").trim() || "Sin proveedor";
      const det = [src.brand, src.presentation, src.packText, src.itemNo ? "#" + src.itemNo : ""].filter(Boolean).join(" · ");
      const tail = det ? ` [${det}]` : "";
      if (it.qty <= 0) add(sup, 0, `🚫 ${it.name}${tail}`);
      else if (it.min != null && it.qty <= it.min) add(sup, 1, `⚠️ ${it.name}: quedan ${fmt(it.qty)}${unit}${it.target ? ` (resurtir a ${it.target})` : ""}${tail}`);
      else if (it.min == null && it.target && it.qty < it.target) add(sup, 1, `⚠️ ${it.name}: ${fmt(it.qty)} de ${it.target}${unit} (comprar paquete)${tail}`);
    }
    const bar = this.kvGet("barInv", null);
    bySup = areas.barra;
    if (bar && bar.items) {
      for (const [id, lim] of Object.entries(BAR_ALERT_AT)) {
        const b = bar.items[id];
        const sku = BAR_BY_ID[id];
        if (!b || !sku || b.qty == null || b.qty > lim) continue;
        add(BAR_SUPPLIER[id] || "Sin proveedor", b.qty <= 0 ? 0 : 1, b.qty <= 0 ? `🚫 ${sku.name}` : `⚠️ ${sku.name}: quedan ${fmt(b.qty)} (resurtir)`);
      }
    }
    const lines = [];
    const items = [];
    let count = 0;
    const emit = (areaKey, title, label) => {
      const map = areas[areaKey];
      const names = [...map.keys()].sort((x, y) => (x === "Sin proveedor") - (y === "Sin proveedor") || x.localeCompare(y, "es"));
      const cookHere = areaKey === "cocina" ? cook : [];
      if (!names.length && !cookHere.length) return;
      lines.push(...(lines.length ? [""] : []), title);
      let first = true;
      for (const n of names) {
        const list = map.get(n).sort((x, y) => x.rank - y.rank);
        count += list.length;
        lines.push(...(first ? [] : [""]), `🛒 ${n.toUpperCase()} (${list.length})`, ...list.map((x) => x.text));
        first = false;
        for (const x of list) items.push(`${label} · ${n}: ${x.text.replace(/^[^\p{L}\p{N}]+/u, "")}`);
      }
      if (cookHere.length) {
        lines.push(...(first ? [] : [""]), "🍳 HAY QUE COCINAR", ...cookHere);
        for (const c of cookHere) items.push(`${label} · Cocinar: ` + c.replace(/^•\s*/, ""));
      }
    };
    emit("cocina", "━━ 🍽️ COCINA ━━", "Cocina");
    emit("barra", "━━ 🍸 BARRA ━━", "Barra");
    if (!lines.length) lines.push("✅ Nada por comprar hoy.");
    return { lines, items, count: count + cook.length };
  }
  /** "8 pza", "1 kg", "2 x 500 g", "1.5 l" -> quantity in the ingredient's own unit (null if it can't be read). */
  parsePack(text, unit) {
    const t = String(text || "").toLowerCase().replace(/,/g, ".").trim();
    if (!t) return null;
    const m = /^(?:(\d+(?:\.\d+)?)\s*[x×]\s*)?(\d+(?:\.\d+)?)\s*([a-záéíóúñ.]*)/.exec(t);
    if (!m) return null;
    const mult = m[1] ? Number(m[1]) : 1;
    let n = Number(m[2]) * mult;
    const u = (m[3] || "").replace(/\./g, "");
    const mass = /^(kg|kilo|kilos|kilogramo|kilogramos)$/.test(u) ? 1000 : /^(g|gr|grs|gramo|gramos)$/.test(u) ? 1 : null;
    const vol = /^(l|lt|lts|litro|litros)$/.test(u) ? 1000 : /^(ml|mililitro|mililitros)$/.test(u) ? 1 : null;
    const base = String(unit || "").toLowerCase();
    if (base === "g") {
      if (mass == null) return null;
      n *= mass;
    } else if (base === "ml") {
      if (vol == null) return null;
      n *= vol;
    } else if (mass != null || vol != null) {
      return null; // weight/volume given for an ingredient counted in pieces
    }
    return Math.round(n * 100) / 100;
  }
  /** Inventory notifications paused (vacations / restaurant closed; Mario 2026-12-24). Starts paused once. */
  notifPaused() {
    if (!this.kvGet("notifPause1224", false)) {
      this.kvSet("notifPause", { paused: true, at: nowIso() });
      this.kvSet("notifPause1224", true);
    }
    const p = this.kvGet("notifPause", null);
    return !!(p && p.paused);
  }
  invAdmin(data) {
    const act = String(data.action || "").toLowerCase();
    if (act === "notif_pause") {
      this.notifPaused();
      this.kvSet("notifPause", { paused: data.paused !== false, at: nowIso() });
      return [200, { ok: true, notifPaused: this.notifPaused(), inventory: this.invRead(), autoOut: this.invAutoOut() }];
    }
    const inv = this.invRead();
    const num = (v) => {
      if (v === null || v === "" || v === undefined) return null;
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : undefined;
    };
    const id = str(data.id, 60).trim();
    if (act === "set") {
      const it = inv.items[id];
      if (!it) return [404, { error: "not_found" }];
      if ("qty" in data) {
        const n = num(data.qty);
        if (n === undefined) return [400, { error: "bad_qty" }];
        it.qty = n;
      }
      if ("min" in data) {
        const n = num(data.min);
        if (n === undefined) return [400, { error: "bad_min" }];
        it.min = n;
      }
      if (data.name) it.name = str(data.name, 80);
      if (data.unit != null) it.unit = str(data.unit, 20);
    } else if (act === "add") {
      const it = inv.items[id];
      if (!it) return [404, { error: "not_found" }];
      const n = Number(data.delta);
      if (!Number.isFinite(n)) return [400, { error: "bad_delta" }];
      it.qty = Math.max(0, Math.round(((it.qty == null ? 0 : it.qty) + n) * 100) / 100);
    } else if (act === "create") {
      const name = str(data.name, 80).trim();
      if (!name) return [400, { error: "name_required" }];
      const nid = id || name.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
      if (!nid || inv.items[nid]) return [400, { error: "id_taken" }];
      const q = num(data.qty);
      inv.items[nid] = { name, unit: str(data.unit, 20) || "unidades", group: str(data.group, 30), qty: q === undefined ? null : q, min: num(data.min) ?? null };
    } else if (act === "cost_params") {
      // Pricing model (from Mario's costeo_platillos sheet): % of net sales, set from the Costeo tab.
      const src = data.params && typeof data.params === "object" ? data.params : {};
      const out = {};
      for (const k of ["rent", "resico", "services", "grease", "terminal", "margin", "iva"]) {
        const n = Number(src[k]);
        if (!Number.isFinite(n) || n < 0 || n > 99) return [400, { error: "bad_" + k }];
        out[k] = Math.round(n * 100) / 100;
      }
      if (out.rent + out.resico + out.services + out.grease + out.terminal + out.margin >= 100) return [400, { error: "percent_total_too_high" }];
      inv.costParams = out;
    } else if (act === "meta") {
      const it = inv.items[id];
      if (!it) return [404, { error: "not_found" }];
      if ("offMenu" in data) {
        // "Fuera de menú": item kept for the record but out of the shopping list, alerts and stock counts
        if (data.offMenu === true || data.offMenu === "1") it.offMenu = true;
        else delete it.offMenu;
      }
      if ("supplier" in data) it.supplier = str(data.supplier, 60).trim();
      if ("itemNo" in data) it.itemNo = str(data.itemNo, 40).trim();
      if ("brand" in data) it.brand = str(data.brand, 60).trim();
      if ("presentation" in data) it.presentation = str(data.presentation, 80).trim();
      if ("costFrom" in data) {
        const src = str(data.costFrom, 60).trim();
        if (src && (src === id || !inv.items[src])) return [400, { error: "bad_costFrom" }];
        it.costFrom = src || null;
      }
      if ("costGrams" in data) {
        const n = num(data.costGrams);
        if (n === undefined) return [400, { error: "bad_costGrams" }];
        it.costGrams = n;
      }
      if ("packText" in data) {
        it.packText = str(data.packText, 40).trim();
        it.packQty = this.parsePack(it.packText, it.unit);
      }
      if ("packCost" in data) {
        const n = num(data.packCost);
        if (n === undefined) return [400, { error: "bad_packCost" }];
        it.packCost = n;
      }
    } else if (act === "receive") {
      // Purchase ticket: lines "<item #> <packs bought> [price per pack]" -> adds packs x quantity per pack to stock.
      const lines = String(data.text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 200);
      const report = [];
      let changed = false;
      for (const line of lines) {
        const m = /^([A-Za-z0-9-]+)[\s,;:x×]+(\d+(?:[.,]\d+)?)(?:[\s,;:x×$]+(\d+(?:[.,]\d+)?))?$/.exec(line);
        if (!m) {
          report.push({ line, status: "unreadable" });
          continue;
        }
        const code = m[1].toLowerCase();
        const count = Number(m[2].replace(",", "."));
        const price = m[3] != null ? Number(m[3].replace(",", ".")) : null;
        const hit = Object.entries(inv.items).find(([, x]) => x.itemNo && String(x.itemNo).toLowerCase() === code);
        if (!hit) {
          report.push({ line, status: "no_match" });
          continue;
        }
        const [hid, it] = hit;
        if (!(it.packQty > 0)) {
          report.push({ line, id: hid, name: it.name, status: "no_pack" });
          continue;
        }
        const add = Math.round(count * it.packQty * 100) / 100;
        if (it.qty == null) {
          report.push({ line, id: hid, name: it.name, status: "not_tracked", count });
          if (!data.dry && price != null && price > 0) {
            it.packCost = price;
            changed = true;
          }
          continue;
        }
        report.push({ line, id: hid, name: it.name, unit: it.unit, status: "ok", count, add, before: it.qty, after: Math.round((it.qty + add) * 100) / 100, price });
        if (!data.dry) {
          it.qty = Math.round((it.qty + add) * 100) / 100;
          if (price != null && price > 0) it.packCost = price;
          changed = true;
        }
      }
      if (data.dry || !changed) return [200, { ok: true, report, applied: false }];
      this.kvSet("kitchenInv", inv);
      return [200, { ok: true, report, applied: true, inventory: inv, autoOut: this.invAutoOut() }];
    } else if (act === "photo") {
      const it = inv.items[id];
      if (!it) return [404, { error: "not_found" }];
      const img = String(data.image || "");
      if (!/^data:image\/(jpeg|png|webp);base64,/.test(img) || img.length > 250000) return [400, { error: "bad_image" }];
      this.kvSet("invPhoto:" + id, img);
      it.photo = true;
    } else if (act === "photo_get") {
      return [200, { ok: true, image: this.kvGet("invPhoto:" + id, null) }];
    } else if (act === "photo_delete") {
      const it = inv.items[id];
      if (!it) return [404, { error: "not_found" }];
      this.sql.exec("DELETE FROM kv WHERE k = ?", "invPhoto:" + id);
      delete it.photo;
    } else if (act === "cook" && inv.items[id] && inv.items[id].cookRecipe) {
      // Multi-ingredient batch (e.g. soup): n = number of batches; adds cookBatch portions per batch, deducts the recipe.
      const it = inv.items[id];
      const batches = data.n == null || data.n === "" ? 1 : Number(data.n);
      if (!Number.isFinite(batches) || batches <= 0 || batches > 20) return [400, { error: "bad_n" }];
      for (const r of it.cookRecipe) {
        const ing = inv.items[r.ing];
        if (ing && ing.qty != null) ing.qty = Math.max(0, Math.round((ing.qty - r.qty * batches) * 100) / 100);
      }
      it.qty = Math.round(((it.qty == null ? 0 : it.qty) + (it.cookBatch || 1) * batches) * 100) / 100;
      this.kvSet("kitchenInv", inv);
      return [200, { ok: true, inventory: inv, autoOut: this.invAutoOut(), inventoryAlerts: [] }];
    } else if (act === "cook") {
      const it = inv.items[id];
      const raw = it && it.cookFrom && inv.items[it.cookFrom];
      if (!it || !raw) return [400, { error: "not_cookable" }];
      const have = it.qty == null ? 0 : it.qty;
      const ratio = it.cookRatio || 1;
      let n = data.n == null || data.n === "" ? it.cookBatch || (it.target || 6) - have : Number(data.n);
      if (!Number.isFinite(n) || n <= 0) return [400, { error: "bad_n" }];
      if (raw.qty != null) n = Math.min(n, Math.floor((raw.qty / ratio) * 100) / 100);
      if (n <= 0) return [400, { error: "no_raw_stock" }];
      const rawBefore = raw.qty;
      it.qty = Math.round((have + n) * 100) / 100;
      if (raw.qty != null) raw.qty = Math.round((raw.qty - n * ratio) * 100) / 100;
      const alerts = [];
      if (it.cookFrom === "pasta-cruda") {
        if (raw.qty == null || raw.qty <= 0.0001) alerts.push("🛒 COMPRAR paquete de pasta: ya no quedan paquetes cerrados.");
      } else if (raw.min != null && raw.qty != null && raw.qty <= raw.min && (rawBefore == null || rawBefore > raw.min)) {
        alerts.push(`⚠️ Inventario bajo: ${raw.name} · quedan ${raw.qty} ${raw.unit || ""}`.trim());
      }
      this.kvSet("kitchenInv", inv);
      return [200, { ok: true, inventory: inv, autoOut: this.invAutoOut(), inventoryAlerts: alerts }];
    } else if (act === "delete") {
      delete inv.items[id];
      this.sql.exec("DELETE FROM kv WHERE k = ?", "invPhoto:" + id);
      for (const k of Object.keys(inv.recipes)) inv.recipes[k] = (inv.recipes[k] || []).filter((r) => r.ing !== id);
    } else if (act === "recipe") {
      const key = str(data.itemId, 80).trim();
      if (!key) return [400, { error: "item_required" }];
      const rules = (Array.isArray(data.rules) ? data.rules : []).slice(0, 20).map((r) => ({ ing: str(r.ing, 60), qty: Number(r.qty), ...(r.if && typeof r.if === "object" ? { if: r.if } : {}), ...(r.default ? { default: true } : {}) })).filter((r) => inv.items[r.ing] && Number.isFinite(r.qty) && r.qty > 0);
      if (rules.length) inv.recipes[key] = rules;
      else delete inv.recipes[key];
    } else if (act === "own") {
      // Staff meal / waste: deduct by recipe (or by ingredient) without creating an order or a sale.
      const kind = data.kind === "merma" ? "merma" : "consumo";
      const lines = [];
      const dishes = [];
      for (const d of (Array.isArray(data.dishes) ? data.dishes : []).slice(0, 30)) {
        const key = str(d.id, 80).trim();
        const q = Math.max(1, Math.min(50, parseInt(d.qty, 10) || 1));
        if (!key || !inv.recipes[key]) continue;
        dishes.push({ id: key, qty: q });
        lines.push({ t: "dish", id: key, qty: q });
      }
      const used = this.invConsumption(dishes, inv, null);
      for (const g of (Array.isArray(data.ings) ? data.ings : []).slice(0, 30)) {
        const ing = str(g.id, 60).trim();
        const q = Number(g.qty);
        if (!inv.items[ing] || !Number.isFinite(q) || q <= 0) continue;
        used[ing] = Math.round(((used[ing] || 0) + q) * 100) / 100;
        lines.push({ t: "ing", id: ing, qty: q });
      }
      if (!lines.length) return [400, { error: "empty" }];
      const applied = {};
      for (const [ing, q] of Object.entries(used)) {
        const it = inv.items[ing];
        if (!it || it.qty == null) continue;
        const after = Math.max(0, Math.round((it.qty - q) * 100) / 100);
        applied[ing] = Math.round((it.qty - after) * 100) / 100;
        it.qty = after;
      }
      const log = this.kvGet("ownLog", []);
      const entry = {
        id: "o" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
        ts: nowIso(),
        kind,
        who: str(data.who, 30).trim() || "—",
        note: str(data.note, 120).trim(),
        lines,
        applied,
      };
      log.unshift(entry);
      this.kvSet("ownLog", log.slice(0, 300));
      this.kvSet("kitchenInv", inv);
      return [200, { ok: true, inventory: inv, autoOut: this.invAutoOut(), entry, ownLog: log.slice(0, 40) }];
    } else if (act === "own_list") {
      return [200, { ok: true, ownLog: this.kvGet("ownLog", []).slice(0, 40) }];
    } else if (act === "own_undo") {
      const log = this.kvGet("ownLog", []);
      const k = log.findIndex((e) => e.id === id);
      if (k < 0) return [404, { error: "not_found" }];
      for (const [ing, q] of Object.entries(log[k].applied || {})) {
        const it = inv.items[ing];
        if (it && it.qty != null) it.qty = Math.round((it.qty + q) * 100) / 100;
      }
      const bu = log[k].barApplied || {};
      if (Object.keys(bu).length) {
        const b = this.barRead();
        for (const [bid, q] of Object.entries(bu)) if (b.items[bid] && b.items[bid].qty != null) b.items[bid].qty = r2(b.items[bid].qty + q);
        this.kvSet("barInv", b);
      }
      log.splice(k, 1);
      this.kvSet("ownLog", log);
      this.kvSet("kitchenInv", inv);
      return [200, { ok: true, inventory: inv, autoOut: this.invAutoOut(), ownLog: log.slice(0, 40) }];
    } else {
      return [400, { error: "bad_action" }];
    }
    this.kvSet("kitchenInv", inv);
    return [200, { ok: true, inventory: inv, autoOut: this.invAutoOut() }];
  }

  // ---- stock / hours / announcement / bar
  readStock() {
    const s = this.kvGet("stock", {});
    const ids = Array.isArray(s.outOfStock) ? s.outOfStock : [];
    const auto = this.invAutoOut();
    return { outOfStock: [...new Set([...ids.map(String), ...auto])].sort(), auto };
  }
  writeStock(ids) {
    // ingredient-driven "agotado" is derived, never saved into the manual list
    const auto = new Set(this.invAutoOut());
    const clean = [...new Set(ids.filter(Boolean).map(String))].filter((x) => !auto.has(x)).sort();
    this.kvSet("stock", { outOfStock: clean });
    return this.readStock();
  }
  normalizeHours(raw) {
    const base = { ...DEFAULT_HOURS };
    if (!raw || typeof raw !== "object") return base;
    if (Array.isArray(raw.closedDays)) {
      base.closedDays = [
        ...new Set(
          raw.closedDays
            .map((d) => parseInt(d, 10))
            .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
        ),
      ].sort((a, b) => a - b);
    }
    for (const key of ["open", "close", "deliveryClose"]) {
      const val = String(raw[key] == null ? base[key] : raw[key]).trim();
      const m = TIME_RE.exec(val);
      if (m) base[key] = `${m[1].padStart(2, "0")}:${m[2]}`;
    }
    base.forceClosed = !!raw.forceClosed;
    base.forceOpen = !!raw.forceOpen;
    if (base.forceClosed && base.forceOpen) base.forceOpen = false;
    return base;
  }
  readAnnouncement() {
    return this.normalizeAnnouncement(this.kvGet("announcement", null));
  }
  normalizeAnnouncement(raw) {
    const a = raw && typeof raw === "object" ? raw : {};
    return {
      enabled: !!a.enabled,
      messageEs: str(a.messageEs, 2000),
      messageEn: str(a.messageEn, 2000),
      updatedAt: a.updatedAt || null,
    };
  }

  // ---- menu
  findItem(menu, itemId) {
    for (const [secKey, section] of Object.entries(menu || {})) {
      const subs = (section && section.subcategories) || {};
      for (const [subKey, sub] of Object.entries(subs)) {
        const items = (sub && sub.items) || [];
        for (let idx = 0; idx < items.length; idx++) {
          if (String(items[idx].id) === String(itemId)) return { secKey, subKey, idx, item: items[idx] };
        }
      }
    }
    return null;
  }
  slugId(name, prefix) {
    const base =
      String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "item";
    return `${prefix}-${base}-${hex(6)}`;
  }
  /** One-time: create the Meal Prep section (first) with the starting dishes. */
  seedMealPrep(menu) {
    if (this.kvGet("mealprepSeeded", false)) return;
    if (!menu.mealprep) {
      const rest = { ...menu };
      for (const k of Object.keys(menu)) delete menu[k];
      menu.mealprep = {
        id: "mealprep",
        title: "MEAL PREP",
        icon: "🥗",
        subcategories: { Plan: { label: "Meal Prep", items: [] } },
      };
      Object.assign(menu, rest);
    }
    const sub = menu.mealprep.subcategories.Plan || Object.values(menu.mealprep.subcategories)[0];
    if (sub && !(sub.items || []).length) {
      const mk = (id, name, en, ja, price) => ({
        id,
        name,
        price,
        notes: "",
        notesKey: "mpIncludesSides",
        flags: ["sides2"],
        img: "",
        name_en: en,
        name_ja: ja,
      });
      sub.items = [
        mk("m-pollo-100", "Pollo · 100 g", "Chicken · 100 g", "チキン · 100g", 119),
        mk("m-pollo-200", "Pollo · 200 g", "Chicken · 200 g", "チキン · 200g", 179),
        mk("m-atun", "Atún · 1 pieza (~160 g)", "Tuna · 1 piece (~160 g)", "ツナ · 1枚 (約160g)", 179),
        mk("m-carne-molida", "Carne molida · 180 g", "Ground beef · 180 g", "牛ひき肉 · 180g", 199),
        mk("m-sirloin", "Res · 1 pieza (230-250 g)", "Beef · 1 piece (230-250 g)", "牛肉 · 1枚 (230-250g)", 269),
        mk("m-salmon", "Salmón · 1 pieza (180-200 g)", "Salmon · 1 piece (180-200 g)", "サーモン · 1枚 (180-200g)", 269),
      ];
    }
    this.kvSet("menu", menu);
    this.kvSet("mealprepSeeded", true);
  }
  /** One-time: add "Cerveza sin alcohol" ($65) inside the bar's Cerveza subcategory. */
  seedBeerNA(menu) {
    if (this.kvGet("beerNASeeded", false)) {
      // one-time photo swap for the item seeded earlier (only if still the placeholder photo)
      const subs0 = (menu.bar && menu.bar.subcategories) || {};
      let changed = false;
      for (const sb of Object.values(subs0)) {
        for (const it of sb.items || []) {
          if (it.id === "b-cerveza-na" && it.img === "assets/products/b-cerveza.jpg") {
            it.img = "assets/products/b-cerveza-na.jpg";
            changed = true;
          }
        }
      }
      if (changed) this.kvSet("menu", menu);
      return;
    }
    const subs = (menu.bar && menu.bar.subcategories) || null;
    const sub = subs && (subs.Cerveza || Object.values(subs).find((x) => /cerveza/i.test(x.label || "")));
    if (sub) {
      sub.items = sub.items || [];
      if (!sub.items.some((i) => i.id === "b-cerveza-na")) {
        sub.items.push({
          id: "b-cerveza-na",
          name: "Cerveza sin alcohol",
          price: 65,
          notes: "",
          notesKey: "",
          flags: [],
          img: "assets/products/b-cerveza-na.jpg",
          name_en: "Non-alcoholic beer",
          name_ja: "ノンアルコールビール",
        });
      }
      this.kvSet("menu", menu);
    }
    this.kvSet("beerNASeeded", true);
  }
  /** One-time: add "Ensalada sin proteína" ($100) next to the chicken salad (same dressings, same photo). */
  seedSaladNoProtein(menu) {
    if (this.kvGet("saladNoProtein", false)) return;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        const items = sb.items || [];
        const idx = items.findIndex((i) => i.id === "f-ensalada");
        if (idx < 0) continue;
        if (!items.some((i) => i.id === "f-ensalada-sin")) {
          items.splice(idx + 1, 0, {
            id: "f-ensalada-sin",
            name: "Ensalada sin proteína",
            price: 100,
            notes: "",
            notesKey: "dressingNote",
            flags: ["dressing"],
            img: items[idx].img || "assets/products/f-ensalada.jpg",
            name_en: "Salad, no protein",
            name_ja: "サラダ（プロテインなし）",
          });
          sb.items = items;
        }
        this.kvSet("menu", menu);
        this.kvSet("saladNoProtein", true);
        return;
      }
    }
  }
  /** One-time: add "Papas con queso amarillo suave" ($119) right before the truffle fries. */
  /** One-time: one "Paletas" item with a flavor choice (chocolate / frutas); merges the briefly split items back. */
  seedPaletasOne(menu) {
    if (this.kvGet("paletasOne", false)) return;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        const items = sb.items || [];
        const idx = items.findIndex((i) => i.id === "f-paletas" || i.id === "f-paletas-choc" || i.id === "f-paletas-fruta");
        if (idx < 0) continue;
        const base = items[idx];
        const merged = { ...base, id: "f-paletas", name: "Paletas", name_en: "Popsicles", name_ja: "アイスキャンディー", flags: ["paletas"] };
        sb.items = items.filter((i) => !["f-paletas", "f-paletas-choc", "f-paletas-fruta"].includes(i.id));
        sb.items.splice(idx, 0, merged);
        this.kvSet("menu", menu);
        this.kvSet("paletasOne", true);
        return;
      }
    }
  }
  /** One-time (2026-10-26): own photos for "Ensalada sin proteína" and "Papas con queso amarillo suave". */
  seedPhotos2610(menu) {
    if (this.kvGet("photos2610", false)) return;
    const want = { "f-ensalada-sin": "assets/products/f-ensalada-sin.jpg", "f-papas-queso": "assets/products/f-papas-queso.jpg" };
    let n = 0;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        for (const it of sb.items || []) if (want[it.id]) { it.img = want[it.id]; n++; }
      }
    }
    if (n >= 2) {
      this.kvSet("menu", menu);
      this.kvSet("photos2610", true);
    }
  }
  /** One-time (2026-11-07): wines (tinto, blanco, rosado) 95 -> 99. */
  seedWinePrice1107(menu) {
    if (this.kvGet("winePrice1107", false)) return;
    let n = 0;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        for (const it of sb.items || []) if (["b-tinto-v", "b-blanco", "b-rosado"].includes(it.id)) { it.price = 99; n++; }
      }
    }
    if (n >= 3) {
      this.kvSet("menu", menu);
      this.kvSet("winePrice1107", true);
    }
  }
  /** One-time (2026-11-05): Boneless price 165 -> 169 (extras stay as they are). */
  seedBonelessPrice1105(menu) {
    if (this.kvGet("bonelessPrice1105", false)) return;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        for (const it of sb.items || []) {
          if (it.id === "f-boneless") {
            it.price = 169;
            this.kvSet("menu", menu);
            this.kvSet("bonelessPrice1105", true);
            return;
          }
        }
      }
    }
  }
  /** One-time (2026-11-05): photo for "Edamames preparados". */
  seedEdamamesPhoto1105(menu) {
    if (this.kvGet("edamamesPhoto1105", false)) return;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        for (const it of sb.items || []) {
          if (it.id === "f-edamames") {
            it.img = "assets/products/f-edamames.jpg";
            this.kvSet("menu", menu);
            this.kvSet("edamamesPhoto1105", true);
            return;
          }
        }
      }
    }
  }
  /** One-time (2026-11-04): Bagel pizza and Salmón con ensalada y papas gajo are no longer "Nuevo". */
  seedUnNew1104(menu) {
    if (this.kvGet("unNew1104", false)) return;
    let n = 0;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        for (const it of sb.items || []) if (it.id === "f-bagel-pizza" || it.id === "f-salmon-plate") { it.isNew = false; n++; }
      }
    }
    if (n >= 2) {
      this.kvSet("menu", menu);
      this.kvSet("unNew1104", true);
    }
  }
  /** One-time (2026-11-04): "Papas con queso amarillo suave" gets the "Nuevo" label. */
  seedNewFries1104(menu) {
    if (this.kvGet("newFries1104", false)) return;
    let n = 0;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        for (const it of sb.items || []) if (it.id === "f-papas-queso") { it.isNew = true; n++; }
      }
    }
    if (n >= 1) {
      this.kvSet("menu", menu);
      this.kvSet("newFries1104", true);
    }
  }
  /** One-time (2026-11-05): "Edamames preparados" plate ($99) in Street food, first, right before Papas con queso. Moves it if an earlier seed placed it elsewhere. */
  seedEdamames1105(menu) {
    if (this.kvGet("edamames1105b", false)) return;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        const items = sb.items || [];
        if (!items.some((i) => i.id === "f-papas-queso")) continue;
        let it = items.find((i) => i.id === "f-edamames");
        const rest = items.filter((i) => i.id !== "f-edamames");
        if (!it) it = { id: "f-edamames", name: "Edamames preparados", price: 99, notes: "", notesKey: "edamamesNote", flags: [], isNew: true, img: "", name_en: "Seasoned edamame", name_ja: "味付け枝豆" };
        rest.splice(rest.findIndex((i) => i.id === "f-papas-queso"), 0, it);
        sb.items = rest;
        this.kvSet("menu", menu);
        this.kvSet("edamames1105b", true);
        return;
      }
    }
  }
  /** One-time (2026-11-15): "Pasta Boloñesa" ($185, NUEVO) right before Alfredo. The live menu lives in the DO, so bundled menu-data.js alone doesn't add it. */
  seedBolognesa1115(menu) {
    if (this.kvGet("bolognesa1115", false)) return;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        const items = sb.items || [];
        const i = items.findIndex((x) => x.id === "f-alfredo");
        if (i < 0) continue;
        if (!items.some((x) => x.id === "f-bolognesa")) {
          items.splice(i, 0, { id: "f-bolognesa", name: "Pasta Boloñesa", price: 185, notes: "", flags: [], isNew: true, img: "assets/products/f-bolognesa.jpg", name_en: "Pasta Bolognese", name_ja: "ボロネーゼ" });
          sb.items = items;
        }
        this.kvSet("menu", menu);
        this.kvSet("bolognesa1115", true);
        return;
      }
    }
  }
  /** One-time (2026-11-18): meal prep "Carne molida" becomes "Lasagna · 320 g" ($219, NUEVO), same position. */
  seedLasagna1118(menu) {
    if (this.kvGet("lasagna1118", false)) return;
    const sub = menu.mealprep && (menu.mealprep.subcategories.Plan || Object.values(menu.mealprep.subcategories)[0]);
    if (!sub) return;
    const items = sub.items || [];
    const i = items.findIndex((x) => x.id === "m-carne-molida");
    const lasa = { id: "m-lasagna", name: "Lasagna · 320 g", price: 219, notes: "", notesKey: "mpIncludesSides", flags: ["sides2"], isNew: true, img: "assets/products/m-lasagna.jpg", name_en: "Lasagna · 320 g", name_ja: "ラザニア · 320g" };
    if (i >= 0) {
      const old = items[i];
      items[i] = { ...old, ...lasa, flags: old.flags || lasa.flags, notesKey: old.notesKey != null ? old.notesKey : lasa.notesKey };
    } else if (!items.some((x) => x.id === "m-lasagna")) items.splice(Math.min(3, items.length), 0, lasa);
    sub.items = items;
    this.kvSet("menu", menu);
    this.kvSet("lasagna1118", true);
  }
  /** One-time (2026-11-18): photo for the lasagna meal prep. */
  seedLasagnaPhoto1118(menu) {
    if (this.kvGet("lasagnaPhoto1118", false)) return;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        for (const it of sb.items || []) {
          if (it.id === "m-lasagna") {
            it.img = "assets/products/m-lasagna.jpg";
            this.kvSet("menu", menu);
            this.kvSet("lasagnaPhoto1118", true);
            return;
          }
        }
      }
    }
  }
  /** One-time (2026-11-18): cache-bust the lasagna photo (replaced with a black-background cutout; browsers kept the old file). */
  seedLasagnaPhoto1118b(menu) {
    if (this.kvGet("lasagnaPhoto1118b", false)) return;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        for (const it of sb.items || []) {
          if (it.id === "m-lasagna") {
            it.img = "https://thekitchenat22.com/assets/products/m-lasagna.jpg?v=20261118b";
            this.kvSet("menu", menu);
            this.kvSet("lasagnaPhoto1118b", true);
            return;
          }
        }
      }
    }
  }
  /** One-time (2026-11-18): new "Burrito de carne molida" ($189, NUEVO) in Street food, right after the burger; same sides as the burger (salad, french fries, wedges). */
  seedBurrito1118(menu) {
    if (this.kvGet("burrito1118", false)) return;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        const items = sb.items || [];
        const idx = items.findIndex((i) => i.id === "f-burger");
        if (idx < 0) continue;
        if (!items.some((i) => i.id === "f-burrito")) {
          items.splice(idx + 1, 0, {
            id: "f-burrito",
            name: "Burrito de carne molida",
            price: 189,
            notesKey: "burgerNote",
            flags: ["side", "chipsUpgrade"],
            isNew: true,
            img: "assets/products/f-burrito.jpg",
            name_en: "Ground beef burrito",
            name_ja: "牛ひき肉のブリトー",
          });
        }
        sb.items = items;
        this.kvSet("menu", menu);
        this.kvSet("burrito1118", true);
        return;
      }
    }
  }
  /** One-time (2026-11-18): "Salsa Alfredo/Pesto con pollo" -> "Pasta ..."; Pechuga Pomodoro gets the pasta-sauce choice. */
  seedPastaNames1118(menu) {
    if (this.kvGet("pastaNames1118", false)) return;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        for (const it of sb.items || []) {
          if (it.id === "f-alfredo") { it.name = "Pasta Alfredo con pollo"; it.name_en = "Alfredo pasta with chicken"; }
          if (it.id === "f-pesto") { it.name = "Pasta Pesto con pollo"; it.name_en = "Pesto pasta with chicken"; }
          if (it.id === "f-pechuga-pomodoro") it.flags = Array.from(new Set([...(it.flags || []), "pastaSauce"]));
        }
      }
    }
    this.kvSet("menu", menu);
    this.kvSet("pastaNames1118", true);
  }
  /** One-time (2026-11-18): "Pechuga Pomodoro" -> "Pasta c/ pechuga pomodoro". */
  seedPomodoroName1118(menu) {
    if (this.kvGet("pomodoroName1118", false)) return;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        for (const it of sb.items || []) {
          if (it.id === "f-pechuga-pomodoro") { it.name = "Pasta c/ pechuga pomodoro"; if (it.name_en) it.name_en = "Pasta w/ chicken pomodoro"; }
        }
      }
    }
    this.kvSet("menu", menu);
    this.kvSet("pomodoroName1118", true);
  }
  /** One-time (2026-11-18): Stroopwafel ($25) right after Galletas, before Paletas. */
  /** One-time (2026-11-27): Pulled pork sandwich $189, NUEVO, right before the grilled cheese; side = salad or potato wedges. */
  seedPulledPork1127(menu) {
    if (this.kvGet("pulledPork1127", false)) return;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        const items = sb.items || [];
        const idx = items.findIndex((i) => i.id === "f-grilled");
        if (idx < 0) continue;
        if (!items.some((i) => i.id === "f-pulled-pork")) {
          items.splice(idx, 0, {
            id: "f-pulled-pork",
            name: "Cochinita pibil sandwich",
            price: 189,
            notesKey: "pulledPorkNote",
            flags: ["side", "burgerSides"],
            isNew: true,
            img: "assets/products/f-pulled-pork.jpg",
            name_en: "Cochinita pibil sandwich",
            name_ja: "コチニータ・ピビル・サンド",
          });
        }
        sb.items = items;
        this.kvSet("menu", menu);
        this.kvSet("pulledPork1127", true);
        return;
      }
    }
  }
  /** One-time (2026-11-27): pulled pork side = salad, french fries or potato wedges (same as the burger, no extra charge). */
  /** One-time (2026-12-04): "Pulled pork sandwich" renamed "Cochinita pibil sandwich" (same id, price and sides). */
  /** One-time (2026-12-09): hide Waffle dulce and Chicken and Waffle (same as "Ocultar" in 📸 Menú; "Mostrar" brings them back). */
  /** One-time (2026-12-10): hide the meal prep Lasagna (same as "Ocultar" in 📸 Menú; "Mostrar" brings it back). */
  /**
   * One-time (2026-12-16): take off the online menu the meal prep Rib Eye and the Pasta c/ pechuga pomodoro (hidden, like
   * "Ocultar" in 📸 Menú), and the burger becomes beef only ("Hamburguesa de res"); the breaded-chicken option of the meal
   * prep chicken and the chicken burger are removed in the menu page.
   */
  seedMenuCut1216(menu) {
    if (this.kvGet("menuCut1216", false)) return;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        for (const it of sb.items || []) {
          if (it.id === "m-sirloin" || it.id === "f-pechuga-pomodoro") it.isHidden = true;
          if (it.id === "f-burger") {
            it.name = "Hamburguesa de res";
            it.name_en = "Beef burger";
            it.name_ja = "ビーフバーガー";
          }
        }
      }
    }
    this.kvSet("menu", menu);
    this.kvSet("menuCut1216", true);
  }
  seedHideLasagna1210(menu) {
    if (this.kvGet("hideLasagna1210", false)) return;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        for (const it of sb.items || []) {
          if (it.id === "m-lasagna") {
            it.isHidden = true;
            this.kvSet("menu", menu);
            this.kvSet("hideLasagna1210", true);
            return;
          }
        }
      }
    }
  }
  seedHideWaffles1209(menu) {
    if (this.kvGet("hideWaffles1209", false)) return;
    const ids = new Set(["f-waffle-d", "f-waffle-m"]);
    let n = 0;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        for (const it of sb.items || []) {
          if (ids.has(it.id)) {
            it.isHidden = true;
            n++;
          }
        }
      }
    }
    if (!n) return;
    this.kvSet("menu", menu);
    this.kvSet("hideWaffles1209", true);
  }
  seedCochinita1204(menu) {
    if (this.kvGet("cochinita1204", false)) return;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        for (const it of sb.items || []) {
          if (it.id === "f-pulled-pork") {
            it.name = "Cochinita pibil sandwich";
            it.name_en = "Cochinita pibil sandwich";
            it.name_ja = "コチニータ・ピビル・サンド";
            this.kvSet("menu", menu);
            this.kvSet("cochinita1204", true);
            return;
          }
        }
      }
    }
  }
  seedPulledPorkSides1127(menu) {
    if (this.kvGet("pulledPorkSides1127", false)) return;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        for (const it of sb.items || []) {
          if (it.id === "f-pulled-pork") {
            it.flags = ["side", "burgerSides"];
            this.kvSet("menu", menu);
            this.kvSet("pulledPorkSides1127", true);
            return;
          }
        }
      }
    }
  }
  seedStroopwafel1118(menu) {
    if (this.kvGet("stroopwafel1118", false)) return;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        const items = sb.items || [];
        const i = items.findIndex((x) => x.id === "f-galletas");
        if (i < 0) continue;
        if (!items.some((x) => x.id === "f-stroopwafel")) {
          items.splice(i + 1, 0, { id: "f-stroopwafel", name: "Stroopwafel", price: 25, notes: "", flags: [], isNew: true, img: "assets/products/f-stroopwafel.jpg", name_en: "Stroopwafel", name_ja: "ストロープワッフル" });
          sb.items = items;
        }
        this.kvSet("menu", menu);
        this.kvSet("stroopwafel1118", true);
        return;
      }
    }
  }
  /** One-time (2026-11-18): "Burrito de carne molida" -> "Burrito" with ingredient description. */
  seedBurritoName1118(menu) {
    if (this.kvGet("burritoName1118", false)) return;
    let found = false;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        for (const it of sb.items || []) {
          if (it.id === "f-burrito") { it.name = "Burrito"; it.name_en = "Burrito"; it.name_ja = "ブリトー"; it.notesKey = "burritoNote"; found = true; }
        }
      }
    }
    if (!found) return;
    this.kvSet("menu", menu);
    this.kvSet("burritoName1118", true);
  }
  /** One-time (2026-11-18): Stroopwafel photo. */
  seedStroopwafelPhoto1118(menu) {
    if (this.kvGet("stroopPhoto1118", false)) return;
    let found = false;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        for (const it of sb.items || []) if (it.id === "f-stroopwafel") { it.img = "assets/products/f-stroopwafel.jpg"; found = true; }
      }
    }
    if (!found) return;
    this.kvSet("menu", menu);
    this.kvSet("stroopPhoto1118", true);
  }
  /** One-time (2026-11-18): Stroopwafel gets the "Nuevo" tag. */
  /** One-time (2026-11-22): Dedos de queso (palitos de mozzarella) as a +$60 extra on papas trufadas / gajo / con queso, guacamole and boneless. */
  seedMozzaExtra1122(menu) {
    if (this.kvGet("mozzaExtra1122", false)) return;
    const ids = new Set(["f-papas-t", "f-papas-g", "f-papas-queso", "f-guac", "f-boneless"]);
    let n = 0;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        for (const it of sb.items || []) {
          if (ids.has(it.id)) {
            it.flags = Array.from(new Set([...(it.flags || []), "mozzaExtra"]));
            n++;
          }
        }
      }
    }
    if (n < ids.size) return;
    this.kvSet("menu", menu);
    this.kvSet("mozzaExtra1122", true);
  }
  /** One-time (2026-11-25): Milkshake de vainilla -> Milkshake de mazapán (same price) and XI-PI Kombucha removed from the menu. */
  seedDrinks1125(menu) {
    if (this.kvGet("drinks1125", false)) return;
    let swapped = false;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        if (!Array.isArray(sb.items)) continue;
        sb.items = sb.items.filter((it) => it.id !== "d-xipi-kombucha");
        sb.items = sb.items.map((it) => {
          if (it.id !== "d-ms-vain") return it;
          swapped = true;
          return { ...it, id: "d-ms-mazapan", name: "Milkshake de mazapán", img: "assets/products/d-ms-mazapan.jpg" };
        });
      }
    }
    if (!swapped && !JSON.stringify(menu || {}).includes("d-ms-mazapan")) return;
    this.kvSet("menu", menu);
    this.kvSet("drinks1125", true);
  }
  seedStroopwafelNew1118(menu) {
    if (this.kvGet("stroopNew1118", false)) return;
    let found = false;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        for (const it of sb.items || []) if (it.id === "f-stroopwafel") { it.isNew = true; found = true; }
      }
    }
    if (!found) return;
    this.kvSet("menu", menu);
    this.kvSet("stroopNew1118", true);
  }
  /** One-time (2026-11-18): Burrito sides like the club sandwich (salad or chips, +french fries upgrade) and its photo. */
  seedBurritoSides1118(menu) {
    if (this.kvGet("burritoSides1118", false)) return;
    let found = false;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        for (const it of sb.items || []) {
          if (it.id === "f-burrito") { it.flags = ["side", "chipsUpgrade"]; it.img = "assets/products/f-burrito.jpg"; found = true; }
        }
      }
    }
    if (!found) return;
    this.kvSet("menu", menu);
    this.kvSet("burritoSides1118", true);
  }
  seedCheeseFries(menu) {
    if (this.kvGet("cheeseFries", false)) return;
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        const items = sb.items || [];
        const idx = items.findIndex((i) => i.id === "f-papas-t");
        if (idx < 0) continue;
        if (!items.some((i) => i.id === "f-papas-queso")) {
          items.splice(idx, 0, {
            id: "f-papas-queso",
            name: "Papas con queso amarillo suave",
            price: 119,
            notes: "",
            flags: [],
            img: "",
            name_en: "Fries with mild yellow cheese",
            name_ja: "マイルドなイエローチーズのポテト",
          });
          sb.items = items;
        }
        this.kvSet("menu", menu);
        this.kvSet("cheeseFries", true);
        return;
      }
    }
  }
  /** One-time: Meal Prep "Sirloin" is now called "Res" (keeps id, price, photo and stock). */
  seedRenameSirloin(menu) {
    if (this.kvGet("sirloinRenamed", false)) return;
    let changed = false;
    for (const sb of Object.values((menu.mealprep && menu.mealprep.subcategories) || {})) {
      for (const it of sb.items || []) {
        if (it.id === "m-sirloin" && /sirloin/i.test(it.name || "")) {
          it.name = "Res · 1 pieza (230-250 g)";
          it.name_en = "Beef · 1 piece (230-250 g)";
          it.name_ja = "牛肉 · 1枚 (230-250g)";
          changed = true;
        }
      }
    }
    if (changed) this.kvSet("menu", menu);
    this.kvSet("sirloinRenamed", true);
  }
  /** One-time: Meal Prep "Res" is now called "Rib Eye" (Mario 2026-11-01; keeps id, price, photo and stock). Only if the name is still the one set by seedRenameSirloin. */
  /** One-time (2026-11-25): Meal Prep Rib Eye (m-sirloin) and Salmón go to $269 (Mario already changed them in Clip). */
  /** One-time (2026-11-28): Meal Prep Atún goes to $179. */
  seedAtun179(menu) {
    if (this.kvGet("atun179", false)) return;
    for (const sb of Object.values((menu.mealprep && menu.mealprep.subcategories) || {})) {
      for (const it of sb.items || []) {
        if (it.id === "m-atun") {
          it.price = 179;
          this.kvSet("menu", menu);
          this.kvSet("atun179", true);
          return;
        }
      }
    }
  }
  seedMealPrep269(menu) {
    if (this.kvGet("mealPrep269", false)) return;
    let n = 0;
    for (const sb of Object.values((menu.mealprep && menu.mealprep.subcategories) || {})) {
      for (const it of sb.items || []) {
        if (it.id === "m-sirloin" || it.id === "m-salmon") {
          it.price = 269;
          n++;
        }
      }
    }
    if (!n) return;
    this.kvSet("menu", menu);
    this.kvSet("mealPrep269", true);
  }
  seedRenameRibEye(menu) {
    if (this.kvGet("ribEyeRenamed", false)) return;
    let changed = false;
    for (const sb of Object.values((menu.mealprep && menu.mealprep.subcategories) || {})) {
      for (const it of sb.items || []) {
        if (it.id === "m-sirloin" && it.name === "Res · 1 pieza (230-250 g)") {
          it.name = "Rib Eye · 1 pieza (230-250 g)";
          it.name_en = "Rib Eye · 1 piece (230-250 g)";
          it.name_ja = "リブアイ · 1枚 (230-250g)";
          changed = true;
        }
      }
    }
    if (changed) this.kvSet("menu", menu);
    this.kvSet("ribEyeRenamed", true);
  }
  /** One-time: Meal Prep Rib Eye weight is "~220 g" (Mario 2026-11-01). Applies whether the name is still "Res" or already "Rib Eye"; a name edited by hand is left alone. */
  seedRibEyeWeight(menu) {
    if (this.kvGet("ribEye220", false)) return;
    let changed = false;
    for (const sb of Object.values((menu.mealprep && menu.mealprep.subcategories) || {})) {
      for (const it of sb.items || []) {
        if (it.id === "m-sirloin" && (it.name === "Rib Eye · 1 pieza (230-250 g)" || it.name === "Res · 1 pieza (230-250 g)")) {
          it.name = "Rib Eye · 1 pieza (~220 g)";
          it.name_en = "Rib Eye · 1 piece (~220 g)";
          it.name_ja = "リブアイ · 1枚 (約220g)";
          changed = true;
        }
      }
    }
    if (changed) this.kvSet("menu", menu);
    this.kvSet("ribEye220", true);
  }
  /** One-time: add the Meal Prep "Solo complementos" option (no protein, up to 3 sides, $120). */
  seedMealPrepSidesOnly(menu) {
    if (this.kvGet("mealprepSidesOnlySeeded", false)) return;
    const sub = menu.mealprep && (menu.mealprep.subcategories.Plan || Object.values(menu.mealprep.subcategories)[0]);
    if (sub) {
      sub.items = sub.items || [];
      if (!sub.items.some((i) => i.id === "m-solo-complementos")) {
        sub.items.push({
          id: "m-solo-complementos",
          name: "Solo complementos · sin proteína",
          price: 120,
          notes: "",
          notesKey: "mpIncludesSides3",
          flags: ["sides3"],
          img: "",
          name_en: "Sides only · no protein",
          name_ja: "サイドのみ · プロテインなし",
        });
      }
      this.kvSet("menu", menu);
      this.kvSet("mealprepSidesOnlySeeded", true);
    }
  }
  /** One-time: Meal Prep sides-only becomes "Solo complementos": choose 1 ($60) or 3 ($120); no price on the card. */
  seedSidesOnlyChoice(menu) {
    if (this.kvGet("sidesOnlyChoice", false)) return;
    for (const sb of Object.values((menu.mealprep && menu.mealprep.subcategories) || {})) {
      for (const it of sb.items || []) {
        if (it.id !== "m-solo-complementos") continue;
        it.name = "Solo complementos";
        it.name_en = "Sides only";
        it.name_ja = "サイドのみ";
        it.price = 120; // base = 3 sides; the client subtracts $60 for the 1-side option
        it.notes = "";
        it.notesKey = "mpSidesOnlyNote";
        it.flags = ["sides3", "sidesOnly"];
      }
    }
    this.kvSet("menu", menu);
    this.kvSet("sidesOnlyChoice", true);
  }
  /** One-time: merge Meal Prep "Pollo 100 g" + "Pollo 200 g" into one "Pollo" dish with a portion option. */
  seedMergeChicken(menu) {
    if (this.kvGet("chickenMerged", false)) return;
    let changed = false;
    for (const sb of Object.values((menu.mealprep && menu.mealprep.subcategories) || {})) {
      const items = sb.items || [];
      const p100 = items.find((i) => i.id === "m-pollo-100");
      if (!p100) continue;
      p100.name = "Pollo";
      p100.name_en = "Chicken";
      p100.name_ja = "チキン";
      p100.price = 179;
      p100.flags = Array.from(new Set([...(p100.flags || []), "chickenSize"]));
      sb.items = items.filter((i) => i.id !== "m-pollo-200");
      changed = true;
    }
    if (changed) this.kvSet("menu", menu);
    this.kvSet("chickenMerged", true);
  }
  /** One-time: the merged "Pollo" now defaults to 200 g ($179); 100 g is the -$60 option. */
  seedChickenDefault200(menu) {
    if (this.kvGet("chickenDefault200", false)) return;
    let changed = false;
    for (const sb of Object.values((menu.mealprep && menu.mealprep.subcategories) || {})) {
      for (const it of sb.items || []) {
        if (it.id === "m-pollo-100" && (it.flags || []).includes("chickenSize") && it.price === 119) {
          it.price = 179;
          changed = true;
        }
      }
    }
    if (changed) this.kvSet("menu", menu);
    this.kvSet("chickenDefault200", true);
  }
  /** One-time: the Ramen is discontinued — remove it from the menu. */
  seedRemoveRamen(menu) {
    if (this.kvGet("ramenRemoved", false)) return;
    let changed = false;
    for (const sec of Object.values(menu)) {
      for (const sb of Object.values((sec && sec.subcategories) || {})) {
        const before = (sb.items || []).length;
        sb.items = (sb.items || []).filter((it) => it.id !== "f-ramen-chicharron");
        if (sb.items.length !== before) changed = true;
      }
    }
    if (changed) this.kvSet("menu", menu);
    this.kvSet("ramenRemoved", true);
  }
  menuItem(data) {
    const menu = this.kvGet("menu", null);
    if (!menu || !Object.keys(menu).length) {
      return [500, { error: "menu_missing", message: "Menu not imported yet." }];
    }
    const action = String(data.action || "").toLowerCase();

    if (action === "add") {
      const section = String(data.section || "");
      const subKey = String(data.subKey || "");
      if (!menu[section] && section === "mealprep") {
        // Meal Prep section is created on demand and always listed first
        const rest = { ...menu };
        for (const k of Object.keys(menu)) delete menu[k];
        menu.mealprep = {
          id: "mealprep",
          title: "MEAL PREP",
          icon: "🥗",
          subcategories: { Plan: { label: "Meal Prep", items: [] } },
        };
        Object.assign(menu, rest);
      }
      if (!menu[section]) return [400, { error: "bad_section" }];
      menu[section].subcategories = menu[section].subcategories || {};
      const subs = menu[section].subcategories;
      if (!subs[subKey]) return [400, { error: "bad_subcategory" }];
      const name = String(data.name || "").trim();
      if (!name) return [400, { error: "name_required" }];
      const price = Math.trunc(Number(data.price == null ? 0 : data.price));
      if (!Number.isFinite(price) || price < 0) return [400, { error: "bad_price" }];
      const prefix = { drinks: "d", bar: "b", food: "f", mealprep: "m" }[section] || "x";
      let itemId = String(data.id || "").trim() || this.slugId(name, prefix);
      if (this.findItem(menu, itemId)) itemId = this.slugId(name, prefix);
      const item = {
        id: itemId,
        name,
        price,
        notes: String(data.notes || ""),
        notesKey: String(data.notesKey || ""),
        flags: Array.isArray(data.flags) ? data.flags.map(String) : [],
        img: String(data.img || ""),
        name_en: String(data.name_en || name),
        name_ja: String(data.name_ja || name),
      };
      (subs[subKey].items = subs[subKey].items || []).push(item);
      this.kvSet("menu", menu);
      return [200, { ok: true, item, menu }];
    }

    if (action === "delete") {
      const itemId = String(data.itemId || data.id || "").trim();
      const found = this.findItem(menu, itemId);
      if (!found) return [404, { error: "not_found" }];
      menu[found.secKey].subcategories[found.subKey].items.splice(found.idx, 1);
      const stock = this.readStock().outOfStock;
      if (stock.includes(itemId)) this.writeStock(stock.filter((x) => x !== itemId));
      this.kvSet("menu", menu);
      return [200, { ok: true, deleted: itemId, menu }];
    }

    if (action === "update") {
      const itemId = String(data.itemId || data.id || "").trim();
      const found = this.findItem(menu, itemId);
      if (!found) return [404, { error: "not_found" }];
      const item = found.item;
      if ("name" in data && String(data.name).trim()) item.name = String(data.name).trim();
      if ("name_en" in data) item.name_en = String(data.name_en).trim();
      if ("name_ja" in data) item.name_ja = String(data.name_ja).trim();
      if ("price" in data) {
        const p = Math.trunc(Number(data.price));
        if (!Number.isFinite(p)) return [400, { error: "bad_price" }];
        item.price = p;
      }
      if ("notes" in data) item.notes = String(data.notes);
      if ("img" in data && data.img) item.img = String(data.img);
      if ("flags" in data && Array.isArray(data.flags)) item.flags = data.flags.map(String);
      if ("isNew" in data) item.isNew = !!data.isNew;
      if ("isWeeklySpecial" in data) item.isWeeklySpecial = !!data.isWeeklySpecial;
      if ("weeklyQty" in data) {
        const n = Math.trunc(Number(data.weeklyQty));
        if (!Number.isFinite(n)) return [400, { error: "bad_weekly_qty" }];
        item.weeklyQty = Math.max(0, n);
      }
      if ("dineInOnly" in data) item.dineInOnly = !!data.dineInOnly;
      if ("isHidden" in data) item.isHidden = !!data.isHidden;
      this.kvSet("menu", menu);
      return [200, { ok: true, item, menu }];
    }

    return [400, { error: "bad_action" }];
  }

  // ---- orders
  sanitizeOrderItem(raw) {
    if (!raw || typeof raw !== "object") return null;
    const name = str(raw.name, 200).trim();
    if (!name) return null;
    let qty = parseInt(raw.qty, 10);
    if (!Number.isFinite(qty)) qty = 1;
    qty = Math.max(1, Math.min(99, qty));
    return {
      id: str(raw.id, 80),
      name,
      qty,
      customizations: str(raw.customizations, 500),
      notes: str(raw.notes, 500),
      dineInOnly: !!raw.dineInOnly,
      sectionId: str(raw.sectionId || raw.section, 40),
      subKey: str(raw.subKey, 40),
      ...this.sanitizeOpts(raw.opts),
    };
  }
  /** Machine-readable choices used by the kitchen inventory (chicken size, Meal Prep sides). */
  sanitizeOpts(raw) {
    if (!raw || typeof raw !== "object") return {};
    const opts = {};
    const cs = str(raw.chickenSize, 10).trim();
    if (cs) opts.chickenSize = cs;
    const bg = str(raw.burger, 20).trim();
    if (bg) opts.burger = bg;
    const ps = str(raw.pastaSauce, 10).trim();
    if (ps === "alfredo" || ps === "pesto") opts.pastaSauce = ps;
    const sd = str(raw.side, 12).trim();
    if (sd) opts.side = sd;
    const bs = str(raw.burgerSauce, 24).trim();
    if (bs) opts.burgerSauce = bs;
    const fl = str(raw.flavor, 24).trim();
    if (fl) opts.flavor = fl;
    if (str(raw.xsBuffalo, 4).trim() === "1") opts.xsBuffalo = "1";
    if (str(raw.xsBbq, 4).trim() === "1") opts.xsBbq = "1";
    for (const k of ["xsCfaOriginal", "xsCfaBbq", "xsCfaHoney"]) if (str(raw[k], 4).trim() === "1") opts[k] = "1";
    const dr = str(raw.dressing, 12).trim();
    if (dr) opts.dressing = dr;
    const pl = str(raw.paleta, 10).trim();
    if (pl) opts.paleta = pl;
    if (str(raw.extraChicken, 4).trim() === "1") opts.extraChicken = "1";
    if (str(raw.bacon, 4).trim() === "1") opts.bacon = "1";
    if (str(raw.mozzaExtra, 4).trim() === "1") opts.mozzaExtra = "1";
    if (raw.mpSides && typeof raw.mpSides === "object") {
      const sides = {};
      for (const [k, v] of Object.entries(raw.mpSides).slice(0, 12)) {
        const n = parseInt(v, 10);
        if (Number.isFinite(n) && n > 0) sides[str(k, 30)] = Math.min(9, n);
      }
      if (Object.keys(sides).length) opts.mpSides = sides;
    }
    return Object.keys(opts).length ? { opts } : {};
  }
  /** Orders revision: changes on every order write, so admin screens can poll with ?since=rev and get
   * "unchanged" (1 row read) instead of every order (Cloudflare free plan: 5M rows read / day, 2026-12-11). */
  ordersRev() {
    if (!this._ordersRev) {
      this._ordersRev = this.kvGet("ordersRev", "") || "";
      if (!this._ordersRev) this.ordersChanged();
    }
    return this._ordersRev;
  }
  ordersChanged() {
    this._ordersRev = Date.now().toString(36) + hex(3);
    this.kvSet("ordersRev", this._ordersRev);
  }
  listOrders() {
    return this.sql
      .exec("SELECT json FROM orders ORDER BY seq DESC")
      .toArray()
      .map((r) => JSON.parse(r.json));
  }
  saveOrder(o) {
    this.sql.exec("UPDATE orders SET json = ? WHERE id = ?", JSON.stringify(o), String(o.id));
    this.ordersChanged();
  }
  getOrder(id) {
    const r = this.sql.exec("SELECT json FROM orders WHERE id = ?", String(id)).toArray()[0];
    return r ? JSON.parse(r.json) : null;
  }
  createOrder(data) {
    const orderType = String(data.orderType || "").trim();
    if (!["dinein", "apartment", "amenity"].includes(orderType)) return [400, { error: "bad_order_type" }];
    const itemsIn = Array.isArray(data.items) ? data.items : [];
    const items = itemsIn.slice(0, 40).map((r) => this.sanitizeOrderItem(r)).filter(Boolean);
    if (!items.length) return [400, { error: "items_required" }];
    const apartment = str(data.apartment, 40).trim();
    const amenity = str(data.amenity, 120).trim();
    const amenityId = str(data.amenityId, 40).trim();
    if (orderType === "apartment" && !apartment) return [400, { error: "apartment_required" }];
    if (orderType === "amenity" && !amenity && !amenityId) return [400, { error: "amenity_required" }];

    const mealPrep = data.mealPrep === true;
    let scheduledFor = "";
    if (mealPrep && data.scheduledFor) {
      const sf = String(data.scheduledFor);
      const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(sf);
      if (!m) return [400, { error: "bad_schedule" }];
      const ms = Date.parse(`${sf}:00Z`);
      const now = Date.now();
      // Local Mexico time vs UTC: allow ±1 day slack around a 0..30 day window
      if (!Number.isFinite(ms) || ms < now - 86400000 || ms > now + 30 * 86400000) {
        return [400, { error: "bad_schedule" }];
      }
      scheduledFor = sf;
    }

    // Idempotency: the browser may re-send the same order (retry / back online)
    const clientRef = str(data.clientRef, 40).trim();
    if (clientRef) {
      const dup = this.sql
        .exec("SELECT json FROM orders WHERE json LIKE ?", `%"clientRef":${JSON.stringify(clientRef)}%`)
        .toArray()[0];
      if (dup) return [200, { ok: true, order: JSON.parse(dup.json), duplicate: true }];
    }
    let clientCreatedAt = "";
    const cc = str(data.clientCreatedAt, 40);
    const ccMs = Date.parse(cc);
    if (cc && Number.isFinite(ccMs) && ccMs <= Date.now() + 60000 && ccMs > Date.now() - 7 * 86400000) {
      clientCreatedAt = new Date(ccMs).toISOString();
    }
    const order = {
      id: hex(12),
      ...(clientRef ? { clientRef } : {}),
      ...(clientCreatedAt ? { clientCreatedAt } : {}),
      createdAt: nowIso(),
      status: "open",
      orderType,
      apartment: orderType === "apartment" || orderType === "dinein" ? apartment : "", // dine in: optional
      amenity: orderType === "amenity" ? amenity : "",
      amenityId: orderType === "amenity" ? amenityId : "",
      items,
      ...(mealPrep ? { mealPrep: true, scheduledFor } : {}),
      source: "whatsapp",
    };
    let inventoryAlerts = [];
    this.ctx.storage.transactionSync(() => {
      try {
        inventoryAlerts = this.invApply(order);
      } catch (e) {
        console.error("inventory_apply_failed", String(e));
      }
      this.sql.exec("INSERT INTO orders (id, json) VALUES (?, ?)", order.id, JSON.stringify(order));
      this.sql.exec(
        "DELETE FROM orders WHERE seq NOT IN (SELECT seq FROM orders ORDER BY seq DESC LIMIT ?)",
        MAX_ORDERS
      );
      this.ordersChanged();
    });
    const barAlerts = this.notifPaused() ? [] : this._barAlerts || [];
    this._barAlerts = [];
    return [200, { ok: true, order, inventoryAlerts, barAlerts }];
  }
  // ---- tower: resident names + salon (dine-in) visits per apartment. Dine-in orders carry no apartment,
  // so these are entered by hand from the admin "Torre" tab. { apts: { "3108": { name, visits: [ISO...] } } }
  towerRead() {
    const raw = this.kvGet("tower", null);
    const t = raw && typeof raw === "object" && raw.apts && typeof raw.apts === "object" ? raw : { apts: {} };
    if (!t.vacant || typeof t.vacant !== "object") t.vacant = {};
    // One-time (Mario 2026-11-07): empty Riga apartments, shown in red on the Torre map.
    if (!t.vacantSeed1107) {
      for (const k of ["2919", "2911", "3118", "2520", "3120", "2509", "2314", "2702", "2703", "2717", "3114", "2312", "2315", "2907", "2307"]) t.vacant[k] = true;
      t.vacantSeed1107 = true;
      this.kvSet("tower", t);
    }
    // One-time (Mario 2026-11-07, later): 3003 also empty.
    if (!t.vacantSeed1107b) {
      t.vacant["3003"] = true;
      t.vacantSeed1107b = true;
      this.kvSet("tower", t);
    }
    // One-time (Mario 2026-11-07, later): 2417 will be empty in a week; marked red now.
    if (!t.vacantSeed1107c) {
      t.vacant["2417"] = true;
      t.vacantSeed1107c = true;
      this.kvSet("tower", t);
    }
    // One-time (Mario 2026-11-09): 14 more empty apartments.
    if (!t.vacantSeed1109) {
      for (const k of ["2212", "2408", "2409", "2412", "2420", "2601", "2603", "2616", "2618", "2622", "2802", "2807", "2319", "3220"]) t.vacant[k] = true;
      t.vacantSeed1109 = true;
      this.kvSet("tower", t);
    }
    // One-time (Mario 2026-11-19): 5 more empty apartments; 2319 was listed by mistake (it is occupied).
    if (!t.vacantSeed1119) {
      for (const k of ["2308", "2507", "2519", "2721", "3219"]) t.vacant[k] = true;
      delete t.vacant["2319"];
      t.vacantSeed1119 = true;
      this.kvSet("tower", t);
    }
    // One-time (Mario 2026-12-13): apartments marked empty (red) that have orders or salon visits since they were marked
    // are lived in now -> back to occupied (green). Ones whose orders are all from before the mark (likely the previous
    // tenant) stay red and are listed so Mario can decide.
    if (!t.occupied1213) {
      const markedOn = {};
      for (const k of ["2919", "2911", "3118", "2520", "3120", "2509", "2314", "2702", "2703", "2717", "3114", "2312", "2315", "2907", "2307", "3003"]) markedOn[k] = "2026-11-07";
      markedOn["2417"] = "2026-11-14"; // empty "in a week" from Nov 7
      for (const k of ["2212", "2408", "2409", "2412", "2420", "2601", "2603", "2616", "2618", "2622", "2802", "2807", "3220"]) markedOn[k] = "2026-11-09";
      for (const k of ["2308", "2507", "2519", "2721", "3219"]) markedOn[k] = "2026-11-19";
      const vac = Object.keys(t.vacant);
      const since = (k) => Date.parse((markedOn[k] || "2026-11-07") + "T06:00:00Z");
      const aptsOf = (raw) => {
        const txt = String(raw || "");
        const set = new Set(txt.match(/(?<!\d)\d{4}(?!\d)/g) || []);
        const digits = txt.replace(/\D/g, "");
        if (digits.length === 4) set.add(digits);
        return set;
      };
      const after = {}, before = {};
      const note = (k, iso) => {
        const ts = Date.parse(iso);
        if (!Number.isFinite(ts)) return;
        if (ts >= since(k)) after[k] = after[k] && after[k] < iso ? after[k] : iso;
        else before[k] = before[k] && before[k] > iso ? before[k] : iso;
      };
      for (const o of this.listOrders()) {
        if (o.status === "dismissed") continue;
        if (o.orderType !== "apartment" && o.orderType !== "dinein") continue;
        const ks = aptsOf(o.apartment);
        for (const k of vac) if (ks.has(k)) note(k, o.createdAt);
      }
      for (const k of vac) for (const v of (t.apts[k] && t.apts[k].visits) || []) note(k, v);
      for (const k of Object.keys(after)) delete t.vacant[k];
      const olderOnly = {};
      for (const k of Object.keys(before)) if (!after[k]) olderOnly[k] = before[k];
      t.occupied1213 = { at: nowIso(), madeOccupied: after, olderOnly };
      this.kvSet("tower", t);
    }
    // One-time (Mario 2026-11-19): apartment 3312 does not exist; drop any stored trace of it from the tower record.
    if (!t.drop3312) {
      delete t.apts["3312"];
      delete t.vacant["3312"];
      t.drop3312 = true;
      this.kvSet("tower", t);
    }
    return t;
  }
  /** "Atención" call between the two dashboards (Mario 2026-11-21): shared flag; auto-expires after 30 min so a forgotten alert doesn't flash forever. */
  attentionView() {
    const a = this.kvGet("attention", { active: false, since: null });
    if (a.active && a.since && Date.now() - Date.parse(a.since) > 30 * 60 * 1000) return { active: false, since: null };
    return { active: !!a.active, since: a.active ? a.since : null };
  }
  attentionAdmin(data) {
    const act = str(data.action, 10);
    if (act === "raise") {
      const cur = this.attentionView();
      if (!cur.active) this.kvSet("attention", { active: true, since: nowIso() });
    } else if (act === "clear") {
      this.kvSet("attention", { active: false, since: null });
    } else return [400, { error: "bad_action" }];
    return [200, { ok: true, attention: this.attentionView() }];
  }
  /**
   * Event tab (Mario 2026-12-03): pre-paid items to hand out during a private event, shared by kitchen (iPad mini)
   * and bar (iPad 14"). Kitchen and bar items count down to 0; kitchen can add extras (boneless, papas, guacamole)
   * that are charged at the end. National beer is a pooled counter that counts UP against the pre-paid total;
   * anything over it is charged at the end. Separate from the regular kitchen/bar inventory.
   */
  eventDefault() {
    const it = (id, name, total, extra) => ({ id, name, total, used: 0, extra: 0, ...(extra ? { extraOk: true } : {}) });
    return {
      v: 1,
      name: "Evento",
      kitchen: [
        it("guacamole", "Guacamole", 6, true),
        it("papas-trufadas", "Papas trufadas", 7, true),
        it("boneless", "Boneless", 6, true),
        it("tabla-quesos", "Tabla de quesos", 4),
        it("hamburguesa", "Hamburguesa", 25),
        it("paleta-chocolate", "Paleta de chocolate", 15),
      ],
      bar: [
        { ...it("margarita", "Margarita", 15), group: "Cócteles" },
        { ...it("mezcalita", "Mezcalita", 15), group: "Cócteles" },
        { ...it("cafe", "Café", 10), group: "Sin alcohol" },
        { ...it("refresco", "Refresco", 20), group: "Sin alcohol" },
        { ...it("heineken-0", "Heineken 0.0%", 10), group: "Sin alcohol" },
        { ...it("tempus", "Tempus", 12), group: "Cerveza artesanal" },
        { ...it("jabali", "Jabalí", 12), group: "Cerveza artesanal" },
        { ...it("colimita", "Colimita", 6), group: "Cerveza artesanal" },
      ],
      beer: {
        prepaid: 40,
        brands: [
          { id: "corona", name: "Corona", count: 0 },
          { id: "pacifico", name: "Pacífico", count: 0 },
          { id: "modelo", name: "Modelo Especial", count: 0 },
        ],
      },
      updatedAt: nowIso(),
    };
  }
  eventRead() {
    let e = this.kvGet("event", null);
    if (!e || e.v !== 1 || !Array.isArray(e.kitchen) || !Array.isArray(e.bar) || !e.beer) e = this.eventDefault();
    // Evento 11 dic (Mario 2026-12-11): kitchen hands out pre-paid dishes; bar sells national beer à la carte from stock
    // (count down per brand) and charges the total sold at the end. No pre-paid beer pool.
    if (!this.kvGet("event1211", false)) {
      const it = (id, name, total, more) => ({ id, name, total, used: 0, extra: 0, ...(more || {}) });
      e = {
        ...e,
        v: 1,
        name: "Evento",
        kitchen: [
          it("bagel-pizza", "Bagel pizza", 8, { extraOk: true }),
          it("boneless", "Boneless", 6, { extraOk: true }),
          it("club", "Club sandwich", 4, { extraOk: true }),
          it("hamburguesa-res", "Hamburguesa de res", 2, { extraOk: true }),
          it("hamburguesa-pollo", "Hamburguesa de pollo", 1, { extraOk: true }),
        ],
        bar: [
          it("corona", "Corona", 32, { charge: true }),
          it("pacifico", "Pacífico", 28, { charge: true }),
          it("modelo", "Modelo", 28, { charge: true }),
          it("victoria", "Victoria", 20, { charge: true }),
          it("heineken-0", "Heineken 0.0%", 9, { charge: true }),
        ],
        beer: { prepaid: 0, brands: [] },
        updatedAt: nowIso(),
      };
      delete e.mode;
      this.kvSet("event", e);
      this.kvSet("event1211", true);
      this.kvSet("posada1210", true);
    }
    // Evento 11 dic: bar beers count down from the REAL bar inventory (Mario 2026-12-11), not a fixed number.
    if (!this.kvGet("event1211sku", false)) {
      const map = { corona: "b-beer-corona", pacifico: "b-beer-pacifico", modelo: "b-beer-modelo", victoria: "b-beer-victoria" };
      if (this.kvGet("event1211", false)) for (const x of e.bar) if (map[x.id]) x.sku = map[x.id];
      this.kvSet("event", e);
      this.kvSet("event1211sku", true);
    }
    // Evento 11 dic: kitchen dishes deduct their real recipe from the kitchen inventory (Mario 2026-12-11).
    // Burgers with french fries, bagel pizza and club with chips; boneless without a sauce (none was given).
    if (!this.kvGet("event1211kinv", false)) {
      const map = {
        "bagel-pizza": { id: "f-bagel-pizza", opts: { side: "fries" } },
        boneless: { id: "f-boneless", opts: {} },
        club: { id: "f-club", opts: { side: "fries" } },
        "hamburguesa-res": { id: "f-burger", opts: { burger: "beef", side: "french" } },
        "hamburguesa-pollo": { id: "f-burger", opts: { burger: "chicken", side: "french" } },
      };
      if (this.kvGet("event1211", false)) for (const x of e.kitchen) if (map[x.id]) x.menu = map[x.id];
      this.kvSet("event", e);
      this.kvSet("event1211kinv", true);
    }
    // Evento 11 dic: the 6 boneless are 3 buffalo + 3 BBQ (Mario 2026-12-11) -> two tiles, each deducting its sauce.
    if (!this.kvGet("event1211boneless", false)) {
      const i = this.kvGet("event1211", false) ? e.kitchen.findIndex((x) => x.id === "boneless") : -1;
      if (i >= 0) {
        const old = e.kitchen[i];
        const used = old.used || 0;
        const mk = (id, name, flavor, u) => ({ id, name, total: 3, used: u, extra: 0, extraOk: true, menu: { id: "f-boneless", opts: { flavor } } });
        const buf = mk("boneless-buffalo", "Boneless buffalo", "buffalo", Math.min(3, used));
        const bbq = mk("boneless-bbq", "Boneless BBQ", "bbq", Math.max(0, used - 3));
        if (old.extra) buf.extra = old.extra;
        if (Array.isArray(old.applied) && old.applied.length) buf.applied = old.applied;
        e.kitchen.splice(i, 1, buf, bbq);
      }
      this.kvSet("event", e);
      this.kvSet("event1211boneless", true);
    }
    // Evento 11 dic: food is paid by the host, but each guest pays their own beers (Mario 2026-12-11) -> per-person tabs.
    if (!this.kvGet("event1211tabs", false)) {
      if (this.kvGet("event1211", false)) {
        e.tabsOn = true;
        e.tabs = e.tabs || [];
      }
      this.kvSet("event", e);
      this.kvSet("event1211tabs", true);
    }
    // Heineken 0.0% is charged at the non-alcoholic beer price ($65), incl. ones already on a tab (Mario 2026-12-11).
    if (!this.kvGet("event1211naPrice", false)) {
      const h = (e.bar || []).find((x) => x.sku === "b-beer-heineken");
      if (h) for (const t of e.tabs || []) for (const l of t.lines) if (l.item === h.id) l.price = this.eventBeerPrice(h);
      this.kvSet("event", e);
      this.kvSet("event1211naPrice", true);
    }
    // Heineken 0.0 is registered as "Heineken" in the bar inventory (Mario 2026-12-11).
    if (!this.kvGet("event1211heineken", false)) {
      if (this.kvGet("event1211", false)) {
        const h = e.bar.find((x) => x.id === "heineken-0");
        if (h) h.sku = "b-beer-heineken";
      }
      this.kvSet("event", e);
      this.kvSet("event1211heineken", true);
    }
    // Evento 11 dic: extras allowed on every kitchen item, not only boneless (Mario 2026-12-11).
    if (!this.kvGet("event1211extras", false)) {
      if (this.kvGet("event1211", false)) for (const x of e.kitchen) x.extraOk = true;
      this.kvSet("event", e);
      this.kvSet("event1211extras", true);
    }
    // Evento 18 dic (Mario 2026-12-18): 30 personas, bufete a las 7:00 pm. Cocina is a prep checklist (tap when each thing
    // is ready); no bar for this event. Skipped in local tests (EVENT_TEST) so the 11-dic setup stays testable.
    if (!this.kvGet("event1218", false) && !(this.env && this.env.EVENT_TEST)) {
      const ck = (id, name, total, detail) => ({ id, name, detail, total, used: 0, extra: 0, check: true });
      e = {
        ...e,
        v: 1,
        name: "Evento",
        title: "Evento 18 dic",
        info: "30 personas · bufete",
        serveAt: "2026-12-19T01:00:00Z", // 7:00 pm Guadalajara
        noBar: true,
        kitchen: [
          ck("pollo", "Pechuga de pollo", 1, "4.5 kg"),
          ck("arrachera", "Arrachera", 1, "4 kg"),
          ck("arroz", "Arroz", 1, "3 kg"),
          ck("pure", "Puré de papa", 1, "3 kg"),
          ck("ensaladas", "Ensaladas", 2, "2 ensaladas"),
          ck("panes", "Panes calientitos", 1, ""),
          ck("quesos", "Tablas de quesos", 2, "2 tablas"),
        ],
        bar: [],
        beer: { prepaid: 0, brands: [] },
        tabsOn: false,
        tabs: [],
        updatedAt: nowIso(),
      };
      delete e.mode;
      this.kvSet("event", e);
      this.kvSet("event1218", true);
    }
    // Evento 19 dic (Mario 2026-12-19): 17 personas, starts 5:00 pm (food later). Cocina counts portions down; Barra has
    // 17 glasses each of white and red wine (included, can go over), national beers from the real bar inventory, and Aperol
    // and coffee counted up. Beers, Aperol and coffee are charged apart (Mario 2026-12-19) at menu price.
    if (!this.kvGet("event1219", false) && !(this.env && this.env.EVENT_TEST)) {
      const it = (id, name, total, more) => ({ id, name, total, used: 0, extra: 0, ...(more || {}) });
      e = {
        ...e,
        v: 1,
        name: "Evento",
        title: "Evento 19 dic",
        info: "17 personas · la comida se sirve más tarde",
        startAt: "2026-12-19T23:00:00Z", // 5:00 pm Guadalajara
        serveAt: null,
        noBar: false,
        barSummary: "consumo",
        kitchen: [
          it("salmon", "Salmón al horno", 11),
          it("ribeye", "Rib Eye", 8),
          it("ensalada", "Ensalada", 19),
          it("pure", "Puré de papa", 19),
          it("salsa-pure", "Salsa para el puré", 19),
        ],
        bar: [
          it("vino-blanco", "Vino blanco (copa)", 17, { allowOver: true }),
          it("vino-tinto", "Vino tinto (copa)", 17, { allowOver: true }),
          it("corona", "Corona", 0, { sku: "b-beer-corona", charge: true, priceId: "b-cerveza" }),
          it("pacifico", "Pacífico", 0, { sku: "b-beer-pacifico", charge: true, priceId: "b-cerveza" }),
          it("modelo", "Modelo", 0, { sku: "b-beer-modelo", charge: true, priceId: "b-cerveza" }),
          it("victoria", "Victoria", 0, { sku: "b-beer-victoria", charge: true, priceId: "b-cerveza" }),
          it("aperol", "Aperol Spritz", 0, { open: true, charge: true, priceId: "b-aperol" }),
          it("cafe", "Café americano", 0, { open: true, charge: true, priceId: "d-americano" }),
          it("cafe-leche", "Café con leche", 0, { open: true, charge: true, priceId: "d-latte" }),
        ],
        beer: { prepaid: 0, brands: [] },
        tabsOn: false,
        tabs: [],
        updatedAt: nowIso(),
      };
      delete e.mode;
      this.kvSet("event", e);
      this.kvSet("event1219", true);
      this.kvSet("event1218", true);
    }
    // Evento 19 dic: the 17 + 17 wine glasses are the prepaid ones; any glass past that is charged apart at menu price
    // (Mario 2026-12-19).
    if (!this.kvGet("event1219wine", false) && !(this.env && this.env.EVENT_TEST)) {
      if (this.kvGet("event1219", false) && Array.isArray(e.bar)) {
        for (const x of e.bar) {
          if (x.id === "vino-blanco") Object.assign(x, { overCharge: true, priceId: "b-blanco" });
          if (x.id === "vino-tinto") Object.assign(x, { overCharge: true, priceId: "b-tinto-v" });
        }
        this.kvSet("event", e);
      }
      this.kvSet("event1219wine", true);
    }
    // Evento 19 dic: carajillos and paletas (from the dulces menu; they come off the kitchen inventory) added to the bar,
    // charged apart at menu price (Mario 2026-12-19).
    if (!this.kvGet("event1219dulces", false) && !(this.env && this.env.EVENT_TEST)) {
      if (this.kvGet("event1219", false) && Array.isArray(e.bar)) {
        const add = (id, name, priceId, menu) => {
          if (!e.bar.some((x) => x.id === id)) e.bar.push({ id, name, total: 0, used: 0, extra: 0, open: true, charge: true, priceId, ...(menu ? { menu } : {}) });
        };
        add("carajillo", "Carajillo", "b-carajillo");
        add("paleta-choc", "Paleta de chocolate", "f-paletas", { id: "f-paletas", opts: { paleta: "choc" } });
        add("paleta-fruta", "Paleta de frutas", "f-paletas", { id: "f-paletas", opts: { paleta: "fruta" } });
        this.kvSet("event", e);
      }
      this.kvSet("event1219dulces", true);
    }
    // Evento 19 dic: one single "Paletas" button is enough (Mario 2026-12-19). The two flavor buttons are merged, keeping
    // what was already counted; the merged button does not touch the kitchen inventory (flavor unknown).
    if (!this.kvGet("event1219paleta1", false) && !(this.env && this.env.EVENT_TEST)) {
      if (Array.isArray(e.bar) && e.bar.some((x) => x.id === "paleta-choc" || x.id === "paleta-fruta")) {
        const olds = e.bar.filter((x) => x.id === "paleta-choc" || x.id === "paleta-fruta");
        const used = olds.reduce((a, x) => a + (Number(x.used) || 0), 0);
        const at = e.bar.indexOf(olds[0]);
        e.bar = e.bar.filter((x) => !olds.includes(x));
        e.bar.splice(at, 0, { id: "paletas", name: "Paletas", total: 0, used, extra: 0, open: true, charge: true, priceId: "f-paletas" });
        this.kvSet("event", e);
      }
      this.kvSet("event1219paleta1", true);
    }
    // Evento 19 dic: back to two paleta buttons so the kitchen inventory stays right (Mario 2026-12-19, a minute later).
    if (!this.kvGet("event1219paleta2", false) && !(this.env && this.env.EVENT_TEST)) {
      const one = Array.isArray(e.bar) ? e.bar.find((x) => x.id === "paletas") : null;
      if (one) {
        const at = e.bar.indexOf(one);
        const mk = (id, name, flavor, used) => ({ id, name, total: 0, used, extra: 0, open: true, charge: true, priceId: "f-paletas", menu: { id: "f-paletas", opts: { paleta: flavor } }, applied: [] });
        // anything counted on the single button had already come off the inventory (or had no flavor): kept on chocolate
        e.bar.splice(at, 1, mk("paleta-choc", "Paleta de chocolate", "choc", Number(one.used) || 0), mk("paleta-fruta", "Paleta de frutas", "fruta", 0));
        this.kvSet("event", e);
      }
      this.kvSet("event1219paleta2", true);
    }
    // Evento 19 dic: corkage button, $180 each, charged apart (Mario 2026-12-19).
    if (!this.kvGet("event1219corkage", false) && !(this.env && this.env.EVENT_TEST)) {
      if (this.kvGet("event1219", false) && Array.isArray(e.bar) && !e.bar.some((x) => x.id === "descorche")) {
        e.bar.push({ id: "descorche", name: "Descorche", total: 0, used: 0, extra: 0, open: true, charge: true, price: 180 });
        this.kvSet("event", e);
      }
      this.kvSet("event1219corkage", true);
    }
    // Evento 19 dic: soda and mineral water added to the bar, also charged apart (Mario 2026-12-19).
    if (!this.kvGet("event1219soda", false) && !(this.env && this.env.EVENT_TEST)) {
      if (this.kvGet("event1219", false) && Array.isArray(e.bar)) {
        const add = (id, name, priceId) => {
          if (!e.bar.some((x) => x.id === id)) e.bar.push({ id, name, total: 0, used: 0, extra: 0, open: true, charge: true, priceId });
        };
        add("refresco", "Refresco", "d-refresco");
        add("agua-mineral", "Agua mineral", "d-agua");
        e.updatedAt = nowIso();
        this.kvSet("event", e);
      }
      this.kvSet("event1219soda", true);
    }
    // Posada del edificio (Mario 2026-12-10): 24 free beers for residents, one per apartment, typed on a touch kiosk.
    if (!this.kvGet("posada1210", false)) {
      e.mode = "giveaway";
      e.give = { title: "Posada", total: 24, onePerApt: true, claims: [] };
      e.updatedAt = nowIso();
      this.kvSet("event", e);
      this.kvSet("posada1210", true);
    }
    return e;
  }
  /**
   * Menu price charged to a guest's tab for an event bar item: regular beers use "Cerveza" (b-cerveza, $55),
   * Heineken 0.0% uses "Cerveza sin alcohol" (b-cerveza-na, $65) (Mario 2026-12-11).
   */
  eventBeerPrice(x) {
    const na = x && (x.sku === "b-beer-heineken" || x.sku === "b-cerveza-na" || x.group === "Sin alcohol");
    const want = na ? "b-cerveza-na" : "b-cerveza";
    const menu = this.kvGet("menu", null);
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        for (const it of sb.items || []) if (it.id === want && Number(it.price) > 0) return Number(it.price);
      }
    }
    return na ? 65 : 55;
  }
  /**
   * Staff view of the giveaway: each claim gets the apartment's history BEFORE it took the beer
   * (orders to the apartment or dine-in with that apartment, plus visits logged in Torre), so Mario sees
   * whether it is an existing customer or someone new (Mario 2026-12-09). Not stored, computed on read.
   */
  /** Price of a menu item by id, from the live menu (fallback: menu-data defaults). */
  menuPriceOf(id) {
    const menu = this.kvGet("menu", null);
    for (const cat of Object.values(menu || {})) {
      for (const sb of Object.values((cat && cat.subcategories) || {})) {
        for (const it of sb.items || []) if (it.id === id && Number(it.price) > 0) return Number(it.price);
      }
    }
    return { "b-cerveza": 55, "b-cerveza-na": 65, "b-aperol": 135, "d-americano": 50, "d-latte": 65, "d-refresco": 40, "d-agua": 40, "b-blanco": 99, "b-tinto-v": 99, "b-carajillo": 135, "f-paletas": 35 }[id] || 0;
  }
  eventOut(e) {
    if (e && Array.isArray(e.bar) && e.bar.some((x) => x.priceId)) {
      e = JSON.parse(JSON.stringify(e));
      for (const x of e.bar) if (x.priceId) x.price = this.menuPriceOf(x.priceId);
    }
    if (e && e.tabsOn) {
      e = JSON.parse(JSON.stringify(e));
      e.beerPrice = this.eventBeerPrice();
      for (const x of e.bar || []) if (x.sku) x.price = this.eventBeerPrice(x);
    }
    if (e && Array.isArray(e.bar) && e.bar.some((x) => x.sku)) {
      const b = this.barRead();
      e = JSON.parse(JSON.stringify(e));
      for (const x of e.bar) if (x.sku && b.items[x.sku]) x.stock = b.items[x.sku].qty;
    }
    if (!e || e.mode !== "giveaway" || !e.give || !e.give.claims.length) return e;
    const out = JSON.parse(JSON.stringify(e));
    const tower = this.towerRead();
    const orders = this.listOrders().filter((o) => o && o.status !== "dismissed" && (o.orderType === "apartment" || (o.orderType === "dinein" && String(o.apartment || "").trim())));
    for (const c of out.give.claims) {
      const at = Date.parse(c.at) || Date.now();
      const re = new RegExp("(?<!\\d)" + c.apt + "(?!\\d)");
      const mine = orders.filter((o) => {
        const ts = Date.parse(o.createdAt);
        if (!Number.isFinite(ts) || ts >= at) return false;
        const raw = String(o.apartment || "");
        return raw.replace(/\D/g, "") === c.apt || re.test(raw);
      });
      const a = (tower.apts && tower.apts[c.apt]) || {};
      const visits = (a.visits || []).map((v) => Date.parse(v)).filter((t) => Number.isFinite(t) && t < at);
      const times = mine.map((o) => Date.parse(o.createdAt)).concat(visits);
      c.hist = {
        known: times.length > 0,
        orders: mine.length,
        visits: visits.length,
        first: times.length ? new Date(Math.min(...times)).toISOString() : null,
        last: times.length ? new Date(Math.max(...times)).toISOString() : null,
        name: a.name || "",
        vacant: !!(tower.vacant && tower.vacant[c.apt]),
      };
    }
    const known = out.give.claims.filter((c) => c.hist.known).length;
    out.give.summary = { known, fresh: out.give.claims.length - known };
    return out;
  }
  eventAdmin(data) {
    const e = this.eventRead();
    const act = str(data.action, 20);
    const id = str(data.id, 40);
    const side = data.side === "bar" ? "bar" : "kitchen";
    const find = () => e[side].find((x) => x.id === id);
    const pending = (x) => x.total + (x.extra || 0) - x.used;
    if (act === "use") {
      const x = find();
      if (!x) return [400, { error: "bad_item" }];
      if (x.sku) {
        // sold from the real bar inventory: deduct 1 and count it as a sale
        const b = this.barRead();
        const it = b.items[x.sku];
        // no selling past what is in the bar inventory (Mario 2026-12-19: there are no more beers than those)
        if (it && it.qty != null && Number(it.qty) < 1) return [409, { error: "out_of_stock" }];
        if (it) {
          if (it.qty != null) it.qty = Math.max(0, r2(it.qty - 1));
          it.sold = r2((it.sold || 0) + 1);
          this.kvSet("barInv", b);
        }
        x.used++;
        if (e.tabsOn) {
          e.tabs = e.tabs || [];
          const t = e.tabs.find((tb) => tb.id === str(data.tabId, 20));
          if (t) t.lines.push({ item: x.id, name: x.name, price: this.eventBeerPrice(x), at: nowIso() });
        }
      } else if (x.open || x.allowOver || pending(x) > 0) {
        x.used++;
        if (x.menu) {
          // same deduction as a dine-in order of that dish; remembered so "deshacer" can give it back
          const o = { orderType: "dinein", items: [{ id: x.menu.id, qty: 1, opts: x.menu.opts || {} }] };
          this.invApply(o);
          (x.applied = x.applied || []).push(o.inv || {});
        }
      }
    } else if (act === "unuse") {
      const x = find();
      if (!x) return [400, { error: "bad_item" }];
      if (x.used > 0) {
        x.used--;
        if (x.menu && Array.isArray(x.applied) && x.applied.length) this.invRelease({ inv: x.applied.pop() });
        if (x.sku && e.tabsOn && Array.isArray(e.tabs)) {
          // take the beer off the tab it was charged to: the given tab, else the most recent charge of that beer
          const tid = str(data.tabId, 20);
          let best = null;
          for (const t of e.tabs) {
            if (tid && t.id !== tid) continue;
            t.lines.forEach((l, k) => {
              if (l.item === x.id && (!best || l.at > best.l.at)) best = { t, k, l };
            });
          }
          if (best) best.t.lines.splice(best.k, 1);
        }
        if (x.sku) {
          const b = this.barRead();
          const it = b.items[x.sku];
          if (it) {
            if (it.qty != null) it.qty = r2(it.qty + 1);
            it.sold = Math.max(0, r2((it.sold || 0) - 1));
            this.kvSet("barInv", b);
          }
        }
      }
    } else if (act === "extra" || act === "unextra") {
      const x = e.kitchen.find((k) => k.id === id);
      if (!x || !x.extraOk) return [400, { error: "bad_item" }];
      if (act === "extra") x.extra = (x.extra || 0) + 1;
      else if ((x.extra || 0) > 0 && pending(x) > 0) x.extra--;
    } else if (act === "beer" || act === "unbeer") {
      const b = e.beer.brands.find((x) => x.id === id);
      if (!b) return [400, { error: "bad_item" }];
      if (act === "beer") b.count++;
      else if (b.count > 0) b.count--;
    } else if (act === "tabOpen") {
      const name = str(data.name, 40).trim();
      if (!name) return [400, { error: "name_required" }];
      e.tabs = e.tabs || [];
      e.tabs.push({ id: crypto.randomUUID().slice(0, 8), name, lines: [], paid: false, openedAt: nowIso() });
    } else if (act === "tabPaid") {
      const t = (e.tabs || []).find((tb) => tb.id === id);
      if (!t) return [400, { error: "bad_tab" }];
      t.paid = data.paid !== false;
      t.paidAt = t.paid ? nowIso() : null;
    } else if (act === "tabDelete") {
      const t = (e.tabs || []).find((tb) => tb.id === id);
      if (!t) return [400, { error: "bad_tab" }];
      if (t.lines.length) return [409, { error: "tab_not_empty" }];
      e.tabs = e.tabs.filter((tb) => tb !== t);
    } else if (act === "claim") {
      // giveaway kiosk: a resident types their apartment (floors 22–33) and takes one free item
      const g = e.give;
      if (e.mode !== "giveaway" || !g) return [400, { error: "no_giveaway" }];
      const apt = String(data.apt || "").replace(/\D/g, "");
      if (!/^(2[2-9]|3[0-3])\d{2}$/.test(apt) || Number(apt.slice(2)) < 1 || Number(apt.slice(2)) > 22) return [400, { error: "bad_apt" }];
      if (g.claims.length >= g.total) return [409, { error: "sold_out", event: e }];
      if (g.onePerApt && g.claims.some((c) => c.apt === apt)) return [409, { error: "already", event: e }];
      g.claims.push({ id: crypto.randomUUID().slice(0, 8), apt, at: nowIso() });
    } else if (act === "unclaim") {
      const g = e.give;
      if (!g) return [400, { error: "no_giveaway" }];
      g.claims = g.claims.filter((c) => c.id !== id);
    } else if (act === "giveSetup") {
      const total = Math.max(1, Math.min(999, parseInt(data.total, 10) || 24));
      const prev = e.give || { claims: [] };
      e.mode = "giveaway";
      e.give = {
        title: str(data.title, 40) || prev.title || "Posada",
        total,
        onePerApt: data.onePerApt === undefined ? prev.onePerApt !== false : !!data.onePerApt,
        claims: data.resetClaims ? [] : prev.claims || [],
      };
    } else if (act === "modeNormal") {
      delete e.mode;
    } else if (act === "reset") {
      // counters back to zero, same items as the current event
      for (const x of [...e.kitchen, ...e.bar]) {
        x.used = 0;
        x.extra = 0;
        delete x.applied;
      }
      if (e.tabsOn) e.tabs = [];
      for (const b of e.beer.brands || []) b.count = 0;
      e.updatedAt = nowIso();
      this.kvSet("event", e);
      return [200, { ok: true, event: this.eventOut(e) }];
    } else return [400, { error: "bad_action" }];
    e.updatedAt = nowIso();
    this.kvSet("event", e);
    return [200, { ok: true, event: this.eventOut(e) }];
  }
  /** Magnet tracker (Mario 2026-11-19): which apartments already got a "Room service" magnet. Own record, separate from the Tower tab. apts[key] = ISO date placed. */
  magnetsAdmin(data) {
    const m = this.kvGet("magnets", { apts: {} });
    if (!m.apts || typeof m.apts !== "object") m.apts = {};
    delete m.apts["3312"];
    const valid = (apt) => {
      const floor = Number(apt.slice(0, 2));
      const unit = Number(apt.slice(2));
      return /^\d{4}$/.test(apt) && floor >= 22 && floor <= 33 && unit >= 1 && unit <= 22 && unit !== 13 && apt !== "3312";
    };
    const act = str(data.action, 20);
    const apt = str(data.apt, 4);
    const placedAt = () => {
      if (data.at) {
        const ms = Date.parse(String(data.at));
        if (!Number.isFinite(ms) || ms < Date.parse("2020-01-01") || ms > Date.now() + 86400000) return null;
        return new Date(ms).toISOString();
      }
      return nowIso();
    };
    if (act === "toggle" || act === "set") {
      if (!valid(apt)) return [400, { error: "bad_apartment" }];
      const want = act === "toggle" ? !m.apts[apt] : !!data.placed;
      if (want) {
        const at = placedAt();
        if (!at) return [400, { error: "bad_date" }];
        if (!m.apts[apt]) m.apts[apt] = at;
      } else delete m.apts[apt];
    } else if (act === "bulk") {
      const list = Array.isArray(data.apts) ? data.apts.map((a) => str(a, 4)).filter(valid).slice(0, 400) : [];
      const at = placedAt();
      if (!at) return [400, { error: "bad_date" }];
      for (const a of list) {
        if (data.placed) {
          if (!m.apts[a]) m.apts[a] = at;
        } else delete m.apts[a];
      }
    } else return [400, { error: "bad_action" }];
    this.kvSet("magnets", m);
    return [200, { ok: true, magnets: m }];
  }
  towerAdmin(data) {
    const act = String(data.action || "").toLowerCase();
    const apt = String(data.apt || "").replace(/\D/g, "");
    const floor = Number(apt.slice(0, 2));
    const unit = Number(apt.slice(2));
    if (apt.length !== 4 || floor < 22 || floor > 33 || unit < 1 || unit > 22 || unit === 13 || apt === "3312") {
      return [400, { error: "bad_apartment" }];
    }
    const t = this.towerRead();
    const rec = t.apts[apt] || { name: "", visits: [] };
    if (!Array.isArray(rec.visits)) rec.visits = [];
    if (act === "set_name") {
      rec.name = str(data.name, 60).replace(/\s+/g, " ").trim();
    } else if (act === "add_visit") {
      const n = Math.max(1, Math.min(20, parseInt(data.count, 10) || 1));
      let at = nowIso();
      if (data.at) {
        const ms = Date.parse(String(data.at));
        if (!Number.isFinite(ms) || ms < Date.parse("2020-01-01") || ms > Date.now() + 86400000) {
          return [400, { error: "bad_date" }];
        }
        at = new Date(ms).toISOString();
      }
      for (let i = 0; i < n; i++) rec.visits.push(at);
      rec.visits.sort();
      if (rec.visits.length > 1000) rec.visits = rec.visits.slice(-1000);
    } else if (act === "remove_visit") {
      rec.visits.sort();
      rec.visits.pop();
    } else if (act === "set_vacant") {
      if (!t.vacant || typeof t.vacant !== "object") t.vacant = {};
      if (data.vacant === false || data.vacant === "0" || data.vacant === 0) delete t.vacant[apt];
      else t.vacant[apt] = true;
    } else if (act === "clear_history") {
      // Apartment just emptied (Mario 2026-12-13): Torre starts it from zero. Orders are NOT touched (sales reports keep them);
      // Torre ignores the ones before this date. Name and salon visits are kept aside so "restore_history" can undo it.
      if (!t.cleared || typeof t.cleared !== "object") t.cleared = {};
      const prev = t.cleared[apt];
      t.cleared[apt] = {
        at: nowIso(),
        name: rec.name || (prev && prev.name) || "",
        visits: [...((prev && prev.visits) || []), ...rec.visits].sort(),
      };
      rec.name = "";
      rec.visits = [];
      if (!t.vacant || typeof t.vacant !== "object") t.vacant = {};
      if (data.vacant !== false) t.vacant[apt] = true;
    } else if (act === "restore_history") {
      const c = t.cleared && t.cleared[apt];
      if (!c) return [400, { error: "nothing_to_restore" }];
      if (!rec.name) rec.name = c.name || "";
      rec.visits = [...(c.visits || []), ...rec.visits].sort();
      delete t.cleared[apt];
    } else if (act === "move_history") {
      // Resident moved to another apartment (Mario 2026-11-12): carry the whole history over. Orders keep a "movedFrom" mark so it can be moved back.
      const to = String(data.to || "").replace(/\D/g, "");
      const tf = Number(to.slice(0, 2));
      const tu = Number(to.slice(2));
      if (to.length !== 4 || tf < 22 || tf > 33 || tu < 1 || tu > 22 || tu === 13 || to === apt) return [400, { error: "bad_target_apartment" }];
      let moved = 0;
      this.ctx.storage.transactionSync(() => {
        for (const o of this.listOrders()) {
          if (String(o.apartment || "").replace(/\D/g, "") !== apt) continue;
          if (o.orderType !== "apartment" && o.orderType !== "dinein") continue;
          o.movedFrom = o.movedFrom || String(o.apartment);
          o.apartment = to;
          this.saveOrder(o);
          moved++;
        }
      });
      const dest = t.apts[to] || { name: "", visits: [] };
      if (!Array.isArray(dest.visits)) dest.visits = [];
      const visitsMoved = rec.visits.length;
      dest.visits = [...dest.visits, ...rec.visits].sort();
      if (!dest.name && rec.name) dest.name = rec.name;
      rec.visits = [];
      rec.name = "";
      if (t.vacant) delete t.vacant[to];
      t.apts[to] = dest;
      this.kvSet("tower", t);
      delete t.apts[apt];
      this.kvSet("tower", t);
      return [200, { ok: true, tower: t, moved: { orders: moved, visits: visitsMoved, from: apt, to } }];
    } else {
      return [400, { error: "bad_action" }];
    }
    if (!rec.name && !rec.visits.length) delete t.apts[apt];
    else t.apts[apt] = rec;
    this.kvSet("tower", t);
    return [200, { ok: true, tower: t }];
  }
  orderAdmin(data) {
    const act = String(data.action || "update").toLowerCase();
    if (act === "delete_completed" || act === "purge_completed") {
      const before = this.sql.exec("SELECT COUNT(*) AS c FROM orders").one().c;
      const kept = this.listOrders().filter((o) => String(o.status || "open") === "open");
      this.ctx.storage.transactionSync(() => {
        this.sql.exec("DELETE FROM orders");
        for (const o of [...kept].reverse()) {
          this.sql.exec("INSERT INTO orders (id, json) VALUES (?, ?)", String(o.id), JSON.stringify(o));
        }
        this.ordersChanged();
      });
      return [200, { ok: true, deleted: before - kept.length, orders: kept }];
    }
    if (act === "delete") {
      const id = String(data.orderId || data.id || "").trim();
      if (!id) return [400, { error: "order_id_required" }];
      const gone = this.getOrder(id);
      if (gone && String(gone.status || "open") === "open") this.invRelease(gone);
      const res = this.sql.exec("DELETE FROM orders WHERE id = ?", id);
      this.ordersChanged();
      if (!res.rowsWritten) return [404, { error: "not_found" }];
      return [200, { ok: true, deleted: 1, orderId: id, orders: this.listOrders() }];
    }
    if (act === "items" || act === "set_items" || act === "update_items") {
      const id = String(data.orderId || data.id || "").trim();
      if (!id) return [400, { error: "order_id_required" }];
      if (!Array.isArray(data.items)) return [400, { error: "items_required" }];
      const items = data.items.slice(0, 40).map((r) => this.sanitizeOrderItem(r)).filter(Boolean);
      const o = this.getOrder(id);
      if (!o) return [404, { error: "not_found" }];
      const now = nowIso();
      this.invRelease(o);
      o.items = items;
      o.updatedAt = now;
      o.editedAt = now;
      const inventoryAlerts = String(o.status || "open") === "dismissed" ? [] : this.invApply(o);
      this.saveOrder(o);
      return [200, { ok: true, order: o, inventoryAlerts }];
    }
    // status update
    const id = String(data.orderId || data.id || "").trim();
    const status = String(data.status || "").trim().toLowerCase();
    if (!["open", "completed", "dismissed"].includes(status)) return [400, { error: "bad_status" }];
    const o = this.getOrder(id);
    if (!o) return [404, { error: "not_found" }];
    const prev = String(o.status || "open");
    let inventoryAlerts = [];
    if (status === "dismissed" && prev !== "dismissed") this.invRelease(o);
    else if (prev === "dismissed" && status !== "dismissed" && !o.inv) inventoryAlerts = this.invApply(o);
    o.status = status;
    o.updatedAt = nowIso();
    this.saveOrder(o);
    return [200, { ok: true, order: o, inventoryAlerts }];
  }

  // ---- analytics
  trackAnalytics(events, ip) {
    if (!Array.isArray(events) || !events.length) return [400, { error: "events_required" }];
    let added = 0;
    this.ctx.storage.transactionSync(() => {
      for (const raw of events.slice(0, 40)) {
        if (!raw || typeof raw !== "object") continue;
        let kind = String(raw.type || "pageview").toLowerCase().slice(0, 20);
        if (!["pageview", "click", "section", "order"].includes(kind)) kind = "pageview";
        const ev = {
          id: hex(10),
          t: raw.t && !Number.isNaN(Date.parse(raw.t)) ? String(raw.t).slice(0, 40) : nowIso(),
          type: kind,
          path: str(raw.path || "/", 120),
          label: str(raw.label, 180),
          visitor: str(raw.visitor, 40),
          ip: str(raw.ip || ip, 80),
          ref: str(raw.ref, 180),
          lang: str(raw.lang, 12),
          ua: str(raw.ua, 180),
        };
        this.sql.exec("INSERT INTO analytics (json) VALUES (?)", JSON.stringify(ev));
        added++;
      }
      this.sql.exec(
        "DELETE FROM analytics WHERE seq <= (SELECT MAX(seq) FROM analytics) - ?",
        MAX_ANALYTICS
      );
    });
    return [200, { ok: true, added }];
  }
  listAnalytics() {
    return this.sql
      .exec("SELECT json FROM analytics ORDER BY seq ASC")
      .toArray()
      .map((r) => JSON.parse(r.json));
  }

  // ---- one-time import of the old JSONBin document
  importDoc(data) {
    const doc = data.data && typeof data.data === "object" ? data.data : {};
    const hasOrders = this.sql.exec("SELECT COUNT(*) AS c FROM orders").one().c > 0;
    const hasMenu = !!this.kvGet("menu", null);
    if ((hasOrders || hasMenu) && !data.force) {
      return [409, { error: "already_imported", message: "Data exists. Send force:true to overwrite." }];
    }
    const menu = doc.menu && typeof doc.menu === "object" ? doc.menu : null;
    if (!menu) return [400, { error: "menu_required" }];

    // Re-apply live admin changes (hidden / weekly specials / quantities)
    const ops = doc.menuOps && typeof doc.menuOps === "object" ? doc.menuOps : {};
    for (const section of Object.values(menu)) {
      for (const sub of Object.values((section && section.subcategories) || {})) {
        for (const item of (sub && sub.items) || []) {
          const o = ops[item.id];
          if (!o) continue;
          if (o.isHidden != null) item.isHidden = !!o.isHidden;
          if (o.isWeeklySpecial != null) item.isWeeklySpecial = !!o.isWeeklySpecial;
          if (o.weeklyQty != null) {
            const n = parseInt(o.weeklyQty, 10);
            item.weeklyQty = Number.isFinite(n) && n >= 0 ? n : 0;
          }
        }
      }
    }
    const orders = Array.isArray(doc.orders) ? doc.orders : [];
    const events = Array.isArray(doc.analytics) ? doc.analytics : [];

    this.ctx.storage.transactionSync(() => {
      this.kvSet("menu", menu);
      this.writeStock((doc.stock && doc.stock.outOfStock) || []);
      this.kvSet("hours", this.normalizeHours(doc.hours));
      this.kvSet("announcement", this.normalizeAnnouncement(doc.announcement));
      if (doc.barInventory && typeof doc.barInventory === "object") this.kvSet("barInventory", doc.barInventory);
      this.sql.exec("DELETE FROM orders");
      this.sql.exec("DELETE FROM analytics");
      // docs list newest first; insert oldest first so ordering is preserved
      for (const o of orders.slice(0, MAX_ORDERS).reverse()) {
        if (!o || !o.id) continue;
        this.sql.exec(
          "INSERT OR REPLACE INTO orders (id, json) VALUES (?, ?)",
          String(o.id),
          JSON.stringify(o)
        );
      }
      for (const e of events.slice(-MAX_ANALYTICS)) {
        this.sql.exec("INSERT INTO analytics (json) VALUES (?)", JSON.stringify(e));
      }
      this.ordersChanged();
    });
    return [
      200,
      { ok: true, imported: { menu: true, orders: orders.length, analytics: events.length } },
    ];
  }

  // ---- router
  async op(path, mode, data, ip) {
    if (mode === "CREATE") {
      if (!this.throttle("order", ip, 60)) return [429, { error: "too_many_requests" }];
      return this.createOrder(data);
    }
    if (mode === "TRACK") {
      if (!this.throttle("track", ip, 300)) return [429, { error: "too_many_requests" }];
      return this.trackAnalytics(data.events, ip);
    }

    if (mode === "GET") {
      switch (path) {
        case "/api/stock":
          return [200, this.readStock()];
        case "/api/kitchen-shopping-list":
          return [200, { ...this.shoppingList(), notifPaused: this.notifPaused() }];
        case "/api/hours": {
          const h = this.normalizeHours(this.kvGet("hours", null));
          // Temporary (Mario 2026-12-10): stay closed until 2:15 pm Guadalajara today; nothing is stored, it ends by itself.
          if (Date.now() < Date.parse("2026-12-10T20:15:00Z")) return [200, { ...h, forceClosed: true, forceOpen: false }];
          // Posada (Mario 2026-12-10): no more orders from 6:05 pm until the end of today (Guadalajara); ends by itself.
          if (Date.now() >= Date.parse("2026-12-11T00:05:00Z") && Date.now() < Date.parse("2026-12-11T06:00:00Z"))
            return [200, { ...h, forceClosed: true, forceOpen: false }];
          return [200, h];
        }
        case "/api/menu": {
          const menu = this.kvGet("menu", null);
          if (!menu || !Object.keys(menu).length) return [404, { error: "menu_missing" }];
          this.seedMealPrep(menu);
          this.seedBeerNA(menu);
          this.seedRemoveRamen(menu);
          this.seedRenameSirloin(menu);
          this.seedRenameRibEye(menu);
          this.seedRibEyeWeight(menu);
          this.seedMealPrep269(menu);
          this.seedAtun179(menu);
          this.seedSaladNoProtein(menu);
          this.seedCheeseFries(menu);
          this.seedPhotos2610(menu);
          this.seedUnNew1104(menu);
          this.seedNewFries1104(menu);
          this.seedEdamames1105(menu);
          this.seedEdamamesPhoto1105(menu);
          this.seedBonelessPrice1105(menu);
          this.seedWinePrice1107(menu);
          this.seedPaletasOne(menu);
          this.seedMealPrepSidesOnly(menu);
          this.seedSidesOnlyChoice(menu);
          this.seedMergeChicken(menu);
          this.seedChickenDefault200(menu);
          this.seedBolognesa1115(menu);
          this.seedLasagna1118(menu);
          this.seedLasagnaPhoto1118(menu);
          this.seedLasagnaPhoto1118b(menu);
          this.seedPastaNames1118(menu);
          this.seedPomodoroName1118(menu);
          this.seedStroopwafel1118(menu);
          this.seedBurrito1118(menu);
          this.seedBurritoName1118(menu);
          this.seedBurritoSides1118(menu);
          this.seedStroopwafelPhoto1118(menu);
          this.seedStroopwafelNew1118(menu);
          this.seedMozzaExtra1122(menu);
          this.seedDrinks1125(menu);
          this.seedPulledPork1127(menu);
          this.seedPulledPorkSides1127(menu);
          this.seedCochinita1204(menu);
          this.seedHideWaffles1209(menu);
          this.seedHideLasagna1210(menu);
          this.seedMenuCut1216(menu);
          return [200, { menu }];
        }
        case "/api/announcement":
          return [200, this.readAnnouncement()];
        case "/api/orders": {
          const rev = this.ordersRev();
          if (data && data.since && data.since === rev) return [200, { unchanged: true, rev }];
          return [200, { orders: this.listOrders(), rev }];
        }
        case "/api/analytics":
          return [200, { events: this.listAnalytics() }];
        case "/api/bar-inventory":
          return [200, { inventory: this.kvGet("barInventory", {}), bar: this.barView(), autoOut: this.invAutoOut() }];
        case "/api/kitchen-inventory":
          return [200, { inventory: this.invRead(), autoOut: this.invAutoOut(), notifPaused: this.notifPaused() }];
        case "/api/tower":
          return [200, { tower: this.towerRead() }];
        case "/api/magnets":
          return [200, { magnets: this.kvGet("magnets", { apts: {} }) }];
        case "/api/attention":
          return [200, { attention: this.attentionView() }];
        case "/api/event":
          return [200, { event: this.eventOut(this.eventRead()) }];
      }
      return [404, { error: "not_found" }];
    }

    // admin POST
    switch (path) {
      case "/api/stock": {
        if (!Array.isArray(data.outOfStock)) return [400, { error: "outOfStock must be a list" }];
        return [200, this.writeStock(data.outOfStock)];
      }
      case "/api/hours": {
        const raw = data.hours && typeof data.hours === "object" ? data.hours : data;
        return [200, this.kvSet("hours", this.normalizeHours(raw))];
      }
      case "/api/bar-inventory": {
        if (data.action) return this.barAdmin(data);
        let inv = data.inventory && typeof data.inventory === "object" ? data.inventory : data;
        if (inv === data) {
          inv = { ...data };
          delete inv.action;
        }
        this.kvSet("barInventory", inv);
        return [200, { ok: true, inventory: inv }];
      }
      case "/api/kitchen-inventory":
        return this.invAdmin(data);
      case "/api/tower":
        return this.towerAdmin(data);
      case "/api/magnets":
        return this.magnetsAdmin(data);
      case "/api/attention":
        return this.attentionAdmin(data);
      case "/api/event":
        return this.eventAdmin(data);
      case "/api/announcement": {
        const a = this.normalizeAnnouncement(data);
        a.updatedAt = nowIso();
        return [200, this.kvSet("announcement", a)];
      }
      case "/api/menu/item":
        return this.menuItem(data);
      case "/api/menu/image":
        return [
          501,
          {
            error: "not_supported",
            message: "Upload product photos by adding them to assets/products/ in the repo.",
          },
        ];
      case "/api/orders":
        return this.orderAdmin(data);
      case "/api/analytics":
        this.sql.exec("DELETE FROM analytics");
        return [200, { ok: true, events: [] }];
      case "/api/admin/import":
        return this.importDoc(data);
    }
    return [404, { error: "not_found" }];
  }
}
