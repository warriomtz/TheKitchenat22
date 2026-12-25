/**
 * The Kitchen at 22 — dedicated admin dashboard
 * Auth: sessionStorage kitchen-admin + long staff code
 */
(function () {
  "use strict";

  let ADMIN_CODE = sessionStorage.getItem("kitchen-admin-code") || ""; // typed at login, kept for this tab only
  const ADMIN_KEY = "kitchen-admin";
  const DAY_LABELS = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
  const DEFAULT_HOURS = {
    closedDays: [2],
    open: "14:00",
    close: "21:00",
    deliveryClose: "20:30",
    forceClosed: false,
    forceOpen: false,
  };

  let MENU = window.KITCHEN_MENU || {};
  let FLAT = window.KITCHEN_FLAT || [];
  const ITEM_I18N = window.KITCHEN_ITEM_I18N || { es: {}, en: {} };

  const state = {
    authed: sessionStorage.getItem(ADMIN_KEY) === "1" && !!ADMIN_CODE,
    outOfStock: new Set(),
    hours: { ...DEFAULT_HOURS },
    orders: [],
    tab: "kitchen",
    kitchenPoll: null,
    seenOrderIds: null,
    alertsOn: false,
    showDone: false,
    addToOrderId: null,
    orderEditBusy: false,
    editingOrderId: null,
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  function toast(msg) {
    const el = $("#toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("is-show");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove("is-show"), 2400);
  }

  function escapeHtml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function nameFor(id, fallback) {
    const es = ITEM_I18N.es && ITEM_I18N.es[id];
    if (es) return es;
    if (fallback) return fallback;
    const it = FLAT.find((x) => x.id === id);
    return (it && it.name) || id;
  }

  function rebuildFlat(menu) {
    const out = [];
    Object.values(menu || {}).forEach((section) => {
      const secId = section.id || "";
      Object.entries(section.subcategories || {}).forEach(([subKey, sub]) => {
        (sub.items || []).forEach((item) => {
          out.push({
            ...item,
            sectionId: secId,
            section: secId,
            sectionTitle: section.title || "",
            subKey,
            subLabel: sub.label || subKey,
          });
        });
      });
    });
    FLAT = out;
    window.KITCHEN_FLAT = out;
  }

  function applyMenu(menu) {
    if (!menu || typeof menu !== "object") return;
    MENU = menu;
    window.KITCHEN_MENU = menu;
    rebuildFlat(menu);
  }

  /* —— Variant defs (mirror public app) —— */
  function beerBrandDefs() {
    return [
      { k: "corona", stockId: "b-beer-corona", label: "Corona" },
      { k: "pacifico", stockId: "b-beer-pacifico", label: "Pacífico" },
      { k: "negra_modelo", stockId: "b-beer-negra-modelo", label: "Negra Modelo" },
      { k: "modelo", stockId: "b-beer-modelo", label: "Modelo" },
      { k: "victoria", stockId: "b-beer-victoria", label: "Victoria" },
      { k: "amstel", stockId: "b-beer-amstel", label: "Amstel" },
      { k: "stella", stockId: "b-beer-stella", label: "Stella Gold" },
    ];
  }
  function sodaOptionDefs() {
    return [
      { k: "coke", stockId: "d-soda-coke", label: "Coke Regular" },
      { k: "coke_zero", stockId: "d-soda-coke-zero", label: "Coke Zero" },
      { k: "coke_light", stockId: "d-soda-coke-light", label: "Coke Light" },
      { k: "sprite", stockId: "d-soda-sprite", label: "Sprite" },
      { k: "sprite_zero", stockId: "d-soda-sprite-zero", label: "Sprite Zero" },
      { k: "ginger_ale", stockId: "d-soda-ginger-ale", label: "Ginger Ale" },
    ];
  }
  function boingOptionDefs() {
    return [
      { k: "grape", stockId: "d-boing-grape", label: "Uva" },
      { k: "mango", stockId: "d-boing-mango", label: "Mango" },
      { k: "strawberry", stockId: "d-boing-strawberry", label: "Fresa" },
      { k: "guava", stockId: "d-boing-guava", label: "Guayaba" },
    ];
  }
  function tacoOptionDefs() {
    return [
      { k: "steak", stockId: "f-taco-steak", label: "Bistec" },
      { k: "pastor", stockId: "f-taco-pastor", label: "Pastor" },
    ];
  }
  function burgerOptionDefs() {
    return [
      { k: "beef", stockId: "f-burger-beef", label: "Res" },
    ];
  }
  function spiritOptionDefs() {
    return [
      { k: "cognac", stockId: "b-spirit-cognac", label: "Cognac (Martell)" },
      { k: "gin_bombay", stockId: "b-spirit-gin-bombay", label: "Gin (Bombay)" },
      { k: "mezcal", stockId: "b-spirit-mezcal", label: "Mezcal (400 Conejos)" },
      { k: "rum", stockId: "b-spirit-rum", label: "Ron (Matusalem)" },
    ];
  }
  function fineSpiritOptionDefs() {
    return [
      { k: "tequila", stockId: "b-fine-tequila", label: "Tequila (Don Julio 70)" },
      { k: "vodka", stockId: "b-fine-vodka", label: "Vodka (Haku)" },
      { k: "whiskey", stockId: "b-fine-whiskey", label: "Whiskey (Woodford)" },
      { k: "gin_monkey", stockId: "b-fine-gin-monkey", label: "Gin (Monkey 47)" },
    ];
  }

  function variantOpts(item) {
    const flags = item.flags || [];
    const id = item.id;
    if (flags.includes("beer") || id === "b-cerveza") return beerBrandDefs();
    if (flags.includes("beerNA") || id === "b-cerveza-na")
      return [
        { k: "modelo_0", stockId: "b-cerveza-na", label: "Modelo 0.0%" },
        { k: "heineken_0", stockId: "b-beer-heineken", label: "Heineken 0.0%" },
      ];
    if (flags.includes("soda") || id === "d-refresco") return sodaOptionDefs();
    if (flags.includes("boing") || id === "d-boing") return boingOptionDefs();
    if (flags.includes("tacos") || id === "f-tacos") return tacoOptionDefs();
    if (flags.includes("burger") || id === "f-burger") return burgerOptionDefs();
    if (flags.includes("spirits") || id === "b-spirits") return spiritOptionDefs();
    if (flags.includes("fineSpirits") || id === "b-fine-spirits") return fineSpiritOptionDefs();
    return null;
  }

  const MEALPREP_SIDES = [
    { k: "rollosPrimavera", stockId: "mp-side-rollosPrimavera", label: "Rollos primavera" },
    { k: "mozzarellaSticks", stockId: "mp-side-mozzarellaSticks", label: "Palitos de mozzarella" },
    { k: "edamames", stockId: "mp-side-edamames", label: "Edamames preparados" },
    { k: "ensalada", stockId: "mp-side-ensalada", label: "Ensalada" },
    { k: "arroz", stockId: "mp-side-arroz", label: "Arroz" },
    { k: "frijol", stockId: "mp-side-frijol", label: "Frijol" },
    { k: "quinoa", stockId: "mp-side-quinoa", label: "Quinoa" },
    { k: "sopaCebolla", stockId: "mp-side-sopaCebolla", label: "Sopa de cebolla" },
    { k: "vegetales", stockId: "mp-side-vegetales", label: "Vegetales salteados" },
  ];

  function isOut(id) {
    return state.outOfStock.has(String(id));
  }

  /* —— Auth —— */
  function showGate(show) {
    $("#adminGate")?.classList.toggle("is-hidden", !show);
    $("#adminShell")?.classList.toggle("is-hidden", show);
  }

  async function loginWithCode(code) {
    // Strip spaces/newlines (paste / autocomplete glitches)
    const entered = String(code || "").replace(/\s+/g, "").trim();
    let res = { ok: false };
    try {
      res = entered ? await KitchenStore.adminLogin(entered) : res;
    } catch (_) {}
    if (!res.ok) {
      $("#gateError")?.classList.remove("is-hidden");
      toast(
        res.status === 429
          ? "Demasiados intentos. Espera unos minutos."
          : res.error === "no_server"
            ? "No hay conexión con el servidor"
            : "Código incorrecto"
      );
      return false;
    }
    ADMIN_CODE = entered;
    state.authed = true;
    sessionStorage.setItem(ADMIN_KEY, "1");
    $("#gateError")?.classList.add("is-hidden");
    showGate(false);
    bootDashboard();
    return true;
  }

  function logout() {
    state.authed = false;
    ADMIN_CODE = "";
    window.KitchenStore?.adminLogout?.();
    sessionStorage.removeItem(ADMIN_KEY);
    stopKitchenPoll();
    showGate(true);
    toast("Sesión cerrada");
  }

  /* —— Persistence helpers —— */
  async function loadStock() {
    try {
      const data = window.KitchenStore
        ? await KitchenStore.getStock()
        : await (await fetch("/api/stock", { cache: "no-store" })).json();
      const ids = data.outOfStock || [];
      state.outOfStock = new Set(ids.map(String));
    } catch {
      state.outOfStock = new Set();
    }
  }

  async function saveStock(opts) {
    const silent = !!(opts && opts.silent);
    const ids = [...state.outOfStock];
    try {
      if (window.KitchenStore) {
        await KitchenStore.setStock(ids, ADMIN_CODE);
      } else {
        await fetch("/api/stock", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ outOfStock: ids, code: ADMIN_CODE }),
        });
      }
      if (!silent) toast("Stock guardado");
    } catch {
      if (!silent) toast("No se pudo guardar stock");
    }
  }

  async function toggleStockId(id) {
    id = String(id);
    if (state.outOfStock.has(id)) state.outOfStock.delete(id);
    else state.outOfStock.add(id);
    renderStock();
    renderCatalog();
    await saveStock();
  }

  async function loadHours() {
    try {
      const data = window.KitchenStore
        ? await KitchenStore.getHours()
        : await (await fetch("/api/hours", { cache: "no-store" })).json();
      state.hours = { ...DEFAULT_HOURS, ...data };
    } catch {
      state.hours = { ...DEFAULT_HOURS };
    }
    fillHoursForm();
  }

  function fillHoursForm() {
    const h = state.hours;
    const set = (id, v) => {
      const el = $(id);
      if (el) el.value = v || "";
    };
    set("#hoursOpen", h.open);
    set("#hoursClose", h.close);
    set("#hoursDelivery", h.deliveryClose);
    $("#hoursForceClosed").checked = !!h.forceClosed;
    $("#hoursForceOpen").checked = !!h.forceOpen;
    const host = $("#hoursDays");
    if (!host) return;
    host.innerHTML = DAY_LABELS.map(
      (label, i) =>
        `<button type="button" class="adm-day${(h.closedDays || []).includes(i) ? " is-on" : ""}" data-day="${i}">${label}</button>`
    ).join("");
    $$(".adm-day", host).forEach((btn) => {
      btn.addEventListener("click", () => {
        btn.classList.toggle("is-on");
      });
    });
  }

  async function saveHours() {
    const closedDays = $$(".adm-day.is-on").map((b) => parseInt(b.dataset.day, 10));
    const payload = {
      open: $("#hoursOpen")?.value || "14:00",
      close: $("#hoursClose")?.value || "21:00",
      deliveryClose: $("#hoursDelivery")?.value || "20:30",
      closedDays,
      forceClosed: !!$("#hoursForceClosed")?.checked,
      forceOpen: !!$("#hoursForceOpen")?.checked,
    };
    if (payload.forceClosed && payload.forceOpen) payload.forceOpen = false;
    try {
      if (window.KitchenStore) {
        state.hours = await KitchenStore.setHours(payload, ADMIN_CODE);
      } else {
        const res = await fetch("/api/hours", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...payload, code: ADMIN_CODE }),
        });
        state.hours = await res.json();
      }
      fillHoursForm();
      toast("Horarios guardados");
    } catch {
      toast("Error al guardar horarios");
    }
  }

  async function loadMenu() {
    try {
      if (window.KitchenStore) {
        const menu = await KitchenStore.getMenu();
        if (menu) applyMenu(menu);
      } else {
        const res = await fetch("/api/menu", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (data.menu) applyMenu(data.menu);
        }
      }
    } catch (_) {
      /* keep bundled menu-data */
    }
  }

  async function loadAnnouncementForm() {
    try {
      const a = window.KitchenStore
        ? await KitchenStore.getAnnouncement()
        : await (await fetch("/api/announcement", { cache: "no-store" })).json();
      $("#announceEnabled").checked = !!a.enabled;
      $("#announceEs").value = a.messageEs || "";
      $("#announceEn").value = a.messageEn || "";
    } catch {
      /* ignore */
    }
  }

  async function saveAnnouncement() {
    const payload = {
      enabled: !!$("#announceEnabled")?.checked,
      messageEs: ($("#announceEs")?.value || "").trim(),
      messageEn: ($("#announceEn")?.value || "").trim(),
    };
    try {
      const saved = window.KitchenStore
        ? await KitchenStore.setAnnouncement(payload, ADMIN_CODE)
        : await (
            await fetch("/api/announcement", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ...payload, code: ADMIN_CODE }),
            })
          ).json();
      $("#announceSaved").textContent = saved.enabled
        ? "Aviso activo en el menú público."
        : "Aviso guardado (oculto).";
      toast("Aviso guardado");
    } catch {
      toast("No se pudo guardar el aviso");
    }
  }

  /** Free MyMemory API — Spanish → English */
  async function translateEsToEn() {
    const es = ($("#announceEs")?.value || "").trim();
    const status = $("#announceTranslateStatus");
    if (!es) {
      toast("Escribe el mensaje en español primero");
      return;
    }
    if (status) status.textContent = "Traduciendo…";
    try {
      const url =
        "https://api.mymemory.translated.net/get?q=" +
        encodeURIComponent(es.slice(0, 500)) +
        "&langpair=es|en";
      const res = await fetch(url);
      const data = await res.json();
      const en =
        data?.responseData?.translatedText ||
        (data?.matches && data.matches[0] && data.matches[0].translation) ||
        "";
      if (!en || /INVALID|QUERY LENGTH/i.test(en)) throw new Error("bad_translate");
      $("#announceEn").value = en;
      if (status) status.textContent = "Listo — revisa y guarda";
      toast("Traducción lista");
    } catch {
      // Offline fallback: copy Spanish so staff can edit
      if (!$("#announceEn").value.trim()) $("#announceEn").value = es;
      if (status) status.textContent = "Traducción automática no disponible — edita EN a mano";
      toast("No se pudo traducir automáticamente");
    }
  }

  /* —— Kitchen —— */
  const SNACK_IDS = new Set(["f-galletas", "f-stroopwafel", "f-paletas", "f-bolsa"]);

  /**
   * Beverages + snacks/sweets: still shown, but de-emphasized.
   * Kitchen does not prepare these — food & cooked items stay primary.
   */
  function isSecondaryKitchenItem(it) {
    if (!it) return false;
    const id = String(it.id || "");
    // Waffle dulce is cooked in the kitchen (Mario 2026-11-08): always primary, even though it sits under "Dulces".
    if (id === "f-waffle-d") return false;
    const section = String(it.sectionId || it.section || "").toLowerCase();
    const sub = String(it.subKey || it.subLabel || "").toLowerCase();
    if (section === "drinks" || section === "bar") return true;
    if (id.startsWith("d-") || id.startsWith("b-")) return true;
    if (SNACK_IDS.has(id)) return true;
    if (sub === "dulces" || sub.includes("dulce") || sub.includes("snack")) return true;
    // Resolve from live menu when order item lacks section
    const flat = FLAT.find((x) => x.id === id);
    if (flat) {
      const sid = String(flat.sectionId || flat.section || "").toLowerCase();
      const sk = String(flat.subKey || "").toLowerCase();
      if (sid === "drinks" || sid === "bar") return true;
      if (sk === "dulces") return true;
      if (String(flat.id || "").startsWith("d-") || String(flat.id || "").startsWith("b-")) return true;
      if (SNACK_IDS.has(String(flat.id))) return true;
    }
    return false;
  }

  /** Meal Prep tag: scheduled date/time, or "para ahora". */
  function mealPrepBadge(o) {
    if (!o || !o.mealPrep) return "";
    if (o.scheduledFor) {
      const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(o.scheduledFor));
      let label = String(o.scheduledFor).replace("T", " ");
      if (m) {
        const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
        label = d.toLocaleString("es-MX", {
          weekday: "long",
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
        });
      }
      return `<div class="k-ticket__mp k-ticket__mp--scheduled">📅 MEAL PREP PROGRAMADO · ${escapeHtml(label)}</div>`;
    }
    return `<div class="k-ticket__mp">🥗 MEAL PREP · para ahora</div>`;
  }

  function orderTypeLabel(o) {
    if (o.orderType === "dinein")
      return { text: o.apartment ? `Comer aquí · Depto ${o.apartment}` : "Comer aquí", cls: "k-ticket__where--dinein", ico: "🍽️", togo: false };
    if (o.orderType === "apartment")
      return { text: `Depto ${o.apartment || "—"}`, cls: "k-ticket__where--togo", ico: "🏠", togo: true };
    if (o.orderType === "amenity") {
      const AMENITY_ES = {
        grill_terrace: "Terraza Grill",
        tasting_room: "Sala de catas",
        reading_room: "Sala de lectura",
        kids_room: "Sala de niños",
        coworking: "Coworking",
        pool: "Alberca",
        hot_tub: "Jacuzzi",
      };
      const label = o.amenity || AMENITY_ES[o.amenityId] || "Amenidad";
      return { text: label, cls: "k-ticket__where--togo", ico: "🏊", togo: true };
    }
    return { text: o.orderType || "—", cls: "k-ticket__where--togo", ico: "📦", togo: true };
  }

  function parseOrderDate(iso) {
    if (!iso) return null;
    try {
      const d = new Date(String(iso).includes("T") ? iso : String(iso).replace(" ", "T"));
      return Number.isNaN(d.getTime()) ? null : d;
    } catch {
      return null;
    }
  }

  function formatTime(iso) {
    const d = parseOrderDate(iso);
    if (!d) return iso || "—";
    return d.toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit" });
  }

  function formatDateTime(iso) {
    const d = parseOrderDate(iso);
    if (!d) return iso || "—";
    return d.toLocaleString("es-MX", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  /** Age styling: yellow ≥15 min, red ≥20 min (open tickets only) */
  function orderAgeClass(iso, isOpen) {
    if (!isOpen) return "";
    const d = parseOrderDate(iso);
    if (!d) return "";
    const mins = (Date.now() - d.getTime()) / 60000;
    if (mins >= 20) return "k-ticket__time--late";
    if (mins >= 15) return "k-ticket__time--warn";
    return "";
  }

  function orderAgeMinutes(iso) {
    const d = parseOrderDate(iso);
    if (!d) return null;
    return Math.floor((Date.now() - d.getTime()) / 60000);
  }

  /** Split customizations string into chef-friendly bullet lines */
  function splitModLines(text) {
    return String(text || "")
      .split(/[·|,;/]+|\n+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  function renderItemModsAndNotes(it) {
    const modLines = splitModLines(it.customizations);
    const noteLines = splitModLines(it.notes);
    if (!modLines.length && !noteLines.length) return "";
    let html = `<ul class="k-item__detail-list">`;
    modLines.forEach((line) => {
      html += `<li class="k-item__mod"><span class="k-item__detail-tag">Mod</span>${escapeHtml(line)}</li>`;
    });
    noteLines.forEach((line) => {
      html += `<li class="k-item__note"><span class="k-item__detail-tag">Nota</span>${escapeHtml(line)}</li>`;
    });
    html += `</ul>`;
    return html;
  }

  function renderKitchen() {
    const board = $("#kitchenBoard");
    const stats = $("#kitchenStats");
    if (!board) return;
    const showDone = !!$("#kitchenShowDone")?.checked;
    state.showDone = showDone;
    const open = state.orders.filter((o) => o.status === "open");
    const list = showDone ? state.orders : open;

    if (stats) {
      const last = state.lastKitchenRefresh
        ? state.lastKitchenRefresh.toLocaleTimeString("es-MX", {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          })
        : "—";
      stats.innerHTML = `
        <span class="kitchen-stat">Abiertos <strong>${open.length}</strong></span>
        <span class="kitchen-stat">Completados hoy <strong>${countCompletedToday()}</strong></span>
        <span class="kitchen-stat">Total histórico <strong>${state.orders.length}</strong></span>
        <span class="kitchen-stat kitchen-stat--live">Auto · <strong>${escapeHtml(last)}</strong></span>
      `;
    }

    if (!list.length) {
      board.innerHTML = `<p class="admin-empty">${
        showDone ? "Sin pedidos en el historial." : "Sin pedidos abiertos. Se registran al enviar por WhatsApp."
      }</p>`;
      return;
    }

    // Food first, then secondary (drinks / snacks) — secondary still listed but gray
    board.innerHTML = list
      .map((o) => {
        const where = orderTypeLabel(o);
        const packCls = where.togo ? "k-ticket--togo" : "k-ticket--dinein";
        const packTitle = where.togo ? "Para llevar · envolver" : "En casa · plato";
        const isDone = o.status !== "open";
        const isOpen = o.status === "open";
        const ageCls = orderAgeClass(o.createdAt, isOpen);
        const ageMin = orderAgeMinutes(o.createdAt);
        const ageLabel =
          isOpen && ageMin != null && ageMin >= 0
            ? `<span class="k-ticket__age ${ageCls}">${ageMin} min</span>`
            : "";

        const rawItems = Array.isArray(o.items) ? o.items : [];
        const sorted = rawItems
          .map((it, idx) => ({ it, idx }))
          .sort((a, b) => {
            const sa = isSecondaryKitchenItem(a.it) ? 1 : 0;
            const sb = isSecondaryKitchenItem(b.it) ? 1 : 0;
            return sa - sb;
          });

        const items = sorted
          .map(({ it, idx }) => {
            const secondary = isSecondaryKitchenItem(it);
            const qty = Math.max(1, parseInt(it.qty, 10) || 1);
            const multi = qty >= 2;
            const editing = isOpen && String(state.editingOrderId) === String(o.id);
            const edit = editing
              ? `<div class="k-item__edit">
                  <button type="button" class="k-item__qty-btn" data-qty-delta="-1" data-order-id="${escapeHtml(o.id)}" data-item-idx="${idx}" aria-label="Menos">−</button>
                  <button type="button" class="k-item__qty-btn" data-qty-delta="1" data-order-id="${escapeHtml(o.id)}" data-item-idx="${idx}" aria-label="Más">+</button>
                  <button type="button" class="k-item__qty-btn k-item__qty-btn--remove" data-remove-item="${idx}" data-order-id="${escapeHtml(o.id)}" aria-label="Quitar platillo">✕</button>
                </div>`
              : "";
            return `<li class="k-item${secondary ? " k-item--secondary" : ""}${multi ? " k-item--multi" : ""}">
              <div class="k-item__name">
                <span class="k-item__qty${multi ? " k-item__qty--multi" : ""}" title="${qty} ${qty === 1 ? "pieza" : "piezas"}"><span class="k-item__qty-num">${qty}</span></span>
                <span class="k-item__title">${escapeHtml(it.name)}</span>
                ${secondary ? `<span class="k-item__sec-tag">Bar / dulce</span>` : ""}
              </div>
              ${edit}
              ${renderItemModsAndNotes(it)}
              ${it.dineInOnly ? `<span class="k-item__badge">Solo en restaurante</span>` : ""}
            </li>`;
          })
          .join("");
        const empty = !rawItems.length
          ? `<p class="k-ticket__empty">${
              String(state.editingOrderId) === String(o.id)
                ? "Sin platillos. Agrega uno o descarta el pedido."
                : "Sin platillos."
            }</p>`
          : "";
        return `
        <article class="k-ticket ${packCls}${isDone ? " is-done" : ""}${String(state.editingOrderId) === String(o.id) ? " is-editing" : ""}${ageCls === "k-ticket__time--late" ? " k-ticket--late" : ageCls === "k-ticket__time--warn" ? " k-ticket--warn" : ""}" data-order-id="${escapeHtml(o.id)}" data-created="${escapeHtml(o.createdAt || "")}" title="${escapeHtml(packTitle)}">
          <div class="k-ticket__head">
            <div class="k-ticket__time-wrap">
              <div class="k-ticket__time ${ageCls}">
                <span class="k-pack-dot${where.togo ? " is-togo" : " is-dinein"}" title="${escapeHtml(packTitle)}" aria-label="${escapeHtml(packTitle)}"></span>${escapeHtml(formatTime(o.createdAt))}
              </div>
              ${ageLabel}
            </div>
            <div class="k-ticket__meta">
              ${escapeHtml(formatDateTime(o.createdAt))}<br />
              #${escapeHtml(String(o.id).slice(0, 8))}
              ${isDone ? `<br />${escapeHtml(o.status)}` : ""}
              ${o.editedAt ? `<br /><span class="k-ticket__edited">Editado</span>` : ""}
            </div>
          </div>
          <div class="k-ticket__where ${where.cls}">${where.ico} ${escapeHtml(where.text)}</div>
          ${mealPrepBadge(o)}
          <ul class="k-ticket__items">${items}</ul>
          ${empty}
          ${
            o.status === "open"
              ? `<div class="k-ticket__actions">
            ${
              String(state.editingOrderId) === String(o.id)
                ? `<button type="button" class="btn btn--ghost" data-stop-edit="${escapeHtml(o.id)}">Cerrar</button>
            <button type="button" class="btn btn--ghost" data-add-item="${escapeHtml(o.id)}">+ Platillo</button>`
                : `<button type="button" class="btn btn--ghost" data-start-edit="${escapeHtml(o.id)}">Editar</button>`
            }
            <button type="button" class="btn btn--primary" data-complete="${escapeHtml(o.id)}">Listo</button>
            <button type="button" class="btn btn--ghost" data-dismiss="${escapeHtml(o.id)}">Descartar</button>
          </div>`
              : o.status === "completed" || o.status === "dismissed"
                ? `<div class="k-ticket__actions">
            <button type="button" class="btn btn--ghost" data-reopen="${escapeHtml(o.id)}">Reabrir</button>
            <button type="button" class="btn btn--ghost k-btn-danger" data-delete="${escapeHtml(o.id)}">Eliminar</button>
          </div>`
                : ""
          }
        </article>`;
      })
      .join("");

    $$("[data-complete]", board).forEach((btn) => {
      btn.addEventListener("click", () => setOrderStatus(btn.dataset.complete, "completed"));
    });
    $$("[data-dismiss]", board).forEach((btn) => {
      btn.addEventListener("click", () => setOrderStatus(btn.dataset.dismiss, "dismissed"));
    });
    $$("[data-reopen]", board).forEach((btn) => {
      btn.addEventListener("click", () => setOrderStatus(btn.dataset.reopen, "open"));
    });
    $$("[data-delete]", board).forEach((btn) => {
      btn.addEventListener("click", () => deleteOrder(btn.dataset.delete));
    });
    $$("[data-qty-delta]", board).forEach((btn) => {
      btn.addEventListener("click", () =>
        changeOrderItemQty(btn.dataset.orderId, btn.dataset.itemIdx, parseInt(btn.dataset.qtyDelta, 10))
      );
    });
    $$("[data-remove-item]", board).forEach((btn) => {
      btn.addEventListener("click", () => removeOrderItem(btn.dataset.orderId, btn.dataset.removeItem));
    });
    $$("[data-add-item]", board).forEach((btn) => {
      btn.addEventListener("click", () => openKitchenAddItem(btn.dataset.addItem));
    });
    $$("[data-start-edit]", board).forEach((btn) => {
      btn.addEventListener("click", () => startKitchenEdit(btn.dataset.startEdit));
    });
    $$("[data-stop-edit]", board).forEach((btn) => {
      btn.addEventListener("click", () => stopKitchenEdit());
    });
  }

  function countCompletedToday() {
    const today = new Date().toISOString().slice(0, 10);
    return state.orders.filter((o) => {
      if (o.status !== "completed") return false;
      const d = String(o.updatedAt || o.createdAt || "").slice(0, 10);
      return d === today || d.replace("T", " ").slice(0, 10) === today;
    }).length;
  }

  /** Recetas tab: shows what the open orders are preparing (falls back to every recipe when nothing is open). */
  let recipesSig = "";
  const openOrdersSig = () =>
    (state.orders || [])
      .filter((o) => o && o.status === "open")
      .map((o) => `${o.id}:${(o.items || []).length}:${o.editedAt || ""}`)
      .join("|");
  function renderRecipesTab(silent) {
    if (!window.KitchenRecipes) return;
    recipesSig = openOrdersSig();
    KitchenRecipes.renderRecipes(ADMIN_CODE, (state.orders || []).filter((o) => o && o.status === "open"), silent);
  }

  async function loadOrders(silent) {
    try {
      const prev = Array.isArray(state.orders) ? state.orders : [];
      state.orders = window.KitchenStore
        ? await KitchenStore.getOrders(ADMIN_CODE)
        : (
            await (
              await fetch(`/api/orders?code=${encodeURIComponent(ADMIN_CODE)}`, {
                cache: "no-store",
              })
            ).json()
          ).orders || [];
      if (!Array.isArray(state.orders)) state.orders = [];
      if (state.editingOrderId) {
        const stillOpen = state.orders.some(
          (o) => String(o.id) === String(state.editingOrderId) && o.status === "open"
        );
        if (!stillOpen) state.editingOrderId = null;
      }
      state.lastKitchenRefresh = new Date();
      noticeNewKitchenOrders(prev, state.orders);
    } catch {
      if (!silent) state.orders = state.orders || [];
    }
    if (state.tab === "kitchen" || !state.tab) renderKitchen();
    if (state.tab === "report") renderReport();
    if (state.tab === "tower" && window.TowerMap) TowerMap.tick(state.orders);
    if (state.tab === "recipes" && openOrdersSig() !== recipesSig && !(document.activeElement && document.activeElement.id === "kRecSearch")) renderRecipesTab(true);
    if (window.BarInventory) BarInventory.tick(state.orders);
  }

  function noticeNewKitchenOrders(prev, next) {
    const incoming = (next || []).filter((o) => o && o.status === "open");
    const ids = incoming.map((o) => String(o.id));
    if (!state.seenOrderIds) {
      state.seenOrderIds = new Set(ids);
      return;
    }
    const fresh = incoming.filter((o) => !state.seenOrderIds.has(String(o.id)));
    ids.forEach((id) => state.seenOrderIds.add(id));
    if (!fresh.length) return;
    fresh.forEach((o) => alertNewOrder(o));
    scheduleInventoryRefresh();
  }

  /** The order has already deducted stock on the server; repaint the Inventario tab 30 s after it arrives. */
  let invRefreshTimer = null;
  function scheduleInventoryRefresh(delay) {
    clearTimeout(invRefreshTimer);
    invRefreshTimer = setTimeout(() => {
      if (state.tab === "bar" && window.BarInventory) {
        BarInventory.refresh(); // skips itself while a field is being edited
        return;
      }
      if (state.tab !== "inventory" || !window.KitchenInventory) return; // opening the tab always loads fresh data
      const active = document.activeElement;
      if (active && active.closest && active.closest("#kInvRoot") && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) {
        scheduleInventoryRefresh(10000); // don't wipe a field being edited
        return;
      }
      KitchenInventory.render(ADMIN_CODE);
    }, typeof delay === "number" ? delay : 30000);
  }

  function orderAlertBody(o) {
    const where = orderTypeLabel(o);
    const items = (o.items || [])
      .slice(0, 3)
      .map((it) => `×${it.qty || 1} ${it.name || it.id}`)
      .join(", ");
    const mp = o.mealPrep
      ? o.scheduledFor
        ? `Meal Prep ${String(o.scheduledFor).replace("T", " ")} · `
        : "Meal Prep ahora · "
      : "";
    return `${mp}${where.text}${items ? " · " + items : ""}`;
  }

  function playKitchenBeep() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.3);
    } catch (_) {}
  }

  function flashKitchenTitle() {
    const orig = document.title;
    let n = 0;
    const tmr = setInterval(() => {
      document.title = n % 2 === 0 ? "● Nuevo pedido" : orig;
      n += 1;
      if (n > 8) {
        clearInterval(tmr);
        document.title = orig;
      }
    }, 700);
  }

  function alertNewOrder(order) {
    playKitchenBeep();
    flashKitchenTitle();
    toast("Nuevo pedido");
    if (!state.alertsOn || typeof Notification === "undefined") return;
    if (Notification.permission !== "granted") return;
    try {
      const n = new Notification("The Kitchen · nuevo pedido", {
        body: orderAlertBody(order),
        tag: "kitchen-order-" + String(order.id || Date.now()),
        silent: false,
      });
      n.onclick = () => {
        window.focus();
        n.close();
      };
    } catch (_) {}
  }

  async function enableKitchenAlerts() {
    if (typeof Notification === "undefined") {
      toast("Este navegador no permite notificaciones web");
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      state.alertsOn = perm === "granted";
      toast(
        state.alertsOn
          ? "Alertas activas. Deja esta pestaña abierta (incluso en segundo plano en escritorio)."
          : "Permiso denegado. Puedes reintentar en Ajustes del navegador."
      );
      const btn = $("#kitchenAlerts");
      if (btn && state.alertsOn) btn.textContent = "Alertas ON";
    } catch {
      toast("No se pudieron activar las alertas");
    }
  }

  function startKitchenEdit(orderId) {
    const order = findOrder(orderId);
    if (!order || order.status !== "open") return;
    state.editingOrderId = String(orderId);
    renderKitchen();
  }

  function stopKitchenEdit() {
    state.editingOrderId = null;
    closeKitchenAddItem();
    renderKitchen();
  }

  function findOrder(orderId) {
    return (state.orders || []).find((o) => String(o.id) === String(orderId)) || null;
  }

  async function saveOrderItems(orderId, items) {
    if (state.orderEditBusy) return false;
    state.orderEditBusy = true;
    try {
      if (window.KitchenStore?.setOrderItems) {
        const updated = await KitchenStore.setOrderItems(orderId, items, ADMIN_CODE);
        const idx = state.orders.findIndex((o) => String(o.id) === String(orderId));
        if (idx >= 0 && updated) state.orders[idx] = updated;
        else await loadOrders(true);
      } else {
        const res = await fetch("/api/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "items",
            orderId,
            items,
            code: ADMIN_CODE,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "items");
        const idx = state.orders.findIndex((o) => String(o.id) === String(orderId));
        if (idx >= 0 && data.order) state.orders[idx] = data.order;
      }
      if (state.tab === "kitchen" || !state.tab) renderKitchen();
      if (window.BarInventory) BarInventory.tick(state.orders);
      return true;
    } catch {
      toast("No se pudo editar el pedido");
      return false;
    } finally {
      state.orderEditBusy = false;
    }
  }

  async function changeOrderItemQty(orderId, itemIdx, delta) {
    const order = findOrder(orderId);
    if (!order || order.status !== "open") return;
    const idx = parseInt(itemIdx, 10);
    const items = [...(order.items || [])];
    if (!items[idx]) return;
    const cur = Math.max(1, parseInt(items[idx].qty, 10) || 1);
    const next = Math.min(99, Math.max(1, cur + (parseInt(delta, 10) || 0)));
    if (next === cur) return;
    items[idx] = { ...items[idx], qty: next };
    const ok = await saveOrderItems(orderId, items);
    if (ok) toast(`Ahora ×${next}`);
  }

  async function removeOrderItem(orderId, itemIdx) {
    const order = findOrder(orderId);
    if (!order || order.status !== "open") return;
    const idx = parseInt(itemIdx, 10);
    const items = [...(order.items || [])];
    if (!items[idx]) return;
    const name = items[idx].name || "platillo";
    if (!confirm(`¿Quitar “${name}” de este pedido?`)) return;
    items.splice(idx, 1);
    const ok = await saveOrderItems(orderId, items);
    if (ok) toast("Platillo quitado");
  }

  function isHiddenMenuItem(item) {
    return !!(item && (item.isHidden === true || item.isHidden === "true" || item.isHidden === 1));
  }

  function openKitchenAddItem(orderId) {
    const order = findOrder(orderId);
    if (!order || order.status !== "open") return;
    state.addToOrderId = String(orderId);
    const overlay = $("#kitchenAddOverlay");
    const search = $("#kitchenAddSearch");
    if (search) search.value = "";
    renderKitchenAddList("");
    overlay?.classList.add("is-open");
    overlay?.setAttribute("aria-hidden", "false");
    setTimeout(() => search?.focus(), 80);
  }

  function closeKitchenAddItem() {
    state.addToOrderId = null;
    const overlay = $("#kitchenAddOverlay");
    overlay?.classList.remove("is-open");
    overlay?.setAttribute("aria-hidden", "true");
  }

  function renderKitchenAddList(query) {
    const host = $("#kitchenAddList");
    if (!host) return;
    const q = String(query || "").trim().toLowerCase();
    const rows = (FLAT || []).filter((item) => {
      if (!item || !item.id) return false;
      if (isHiddenMenuItem(item)) return false;
      if (!q) return true;
      const n = nameFor(item.id, item.name).toLowerCase();
      return n.includes(q) || String(item.id).toLowerCase().includes(q) || String(item.subLabel || "").toLowerCase().includes(q);
    });
    if (!rows.length) {
      host.innerHTML = `<p class="admin-empty">Nada coincide.</p>`;
      return;
    }
    host.innerHTML = rows
      .map((item) => {
        const sec = item.sectionTitle || item.sectionId || "";
        const sub = item.subLabel || item.subKey || "";
        return `<button type="button" class="k-add-row" data-add-menu-id="${escapeHtml(item.id)}">
          <strong>${escapeHtml(nameFor(item.id, item.name))}</strong>
          <span>${escapeHtml([sec, sub].filter(Boolean).join(" · "))}</span>
        </button>`;
      })
      .join("");
    $$("[data-add-menu-id]", host).forEach((btn) => {
      btn.addEventListener("click", () => addMenuItemToOrder(btn.dataset.addMenuId));
    });
  }

  async function addMenuItemToOrder(menuId) {
    const orderId = state.addToOrderId;
    const order = findOrder(orderId);
    if (!order || order.status !== "open") return;
    const item = (FLAT || []).find((x) => String(x.id) === String(menuId));
    if (!item) {
      toast("No se encontró el platillo");
      return;
    }
    const note = ($("#kitchenAddNote")?.value || "").trim().slice(0, 160);
    const line = {
      id: item.id,
      name: nameFor(item.id, item.name),
      qty: 1,
      customizations: "",
      notes: note,
      dineInOnly: !!(item.dineInOnly || (item.flags || []).includes("dineInOnly")),
      sectionId: item.sectionId || item.section || "",
      subKey: item.subKey || "",
    };
    const items = [...(order.items || []), line];
    const ok = await saveOrderItems(orderId, items);
    if (ok) {
      if ($("#kitchenAddNote")) $("#kitchenAddNote").value = "";
      closeKitchenAddItem();
      toast(`Agregado: ${line.name}`);
    }
  }

  async function setOrderStatus(id, status) {
    if (String(state.editingOrderId) === String(id) && status !== "open") {
      state.editingOrderId = null;
      closeKitchenAddItem();
    }
    try {
      if (window.KitchenStore) {
        await KitchenStore.setOrderStatus(id, status, ADMIN_CODE);
      } else {
        await fetch("/api/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderId: id, status, code: ADMIN_CODE }),
        });
      }
      await loadOrders();
      toast(status === "completed" ? "Pedido listo" : status === "dismissed" ? "Descartado" : "Reabierto");
    } catch {
      toast("No se pudo actualizar el pedido");
    }
  }

  async function deleteOrder(id) {
    if (!confirm("¿Eliminar este pedido de la base de datos? No se puede deshacer.")) return;
    try {
      if (window.KitchenStore) {
        const data = await KitchenStore.deleteOrders({ action: "delete", orderId: id }, ADMIN_CODE);
        if (Array.isArray(data.orders)) state.orders = data.orders;
      } else {
        const res = await fetch("/api/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "delete", orderId: id, code: ADMIN_CODE }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "delete");
        if (Array.isArray(data.orders)) state.orders = data.orders;
      }
      await loadOrders();
      toast("Pedido eliminado");
    } catch {
      toast("No se pudo eliminar");
    }
  }

  async function purgeCompletedOrders() {
    const n = state.orders.filter((o) => o.status === "completed" || o.status === "dismissed").length;
    if (!n) {
      toast("No hay completados/descartados para borrar");
      return;
    }
    if (
      !confirm(
        `¿Eliminar ${n} pedido(s) completado(s) o descartado(s) de la base de datos?\nLos abiertos se conservan. No se puede deshacer.\n\nOjo: Reportes y Torre se calculan con los pedidos que existen; al borrarlos se pierde ese historial.`
      )
    ) {
      return;
    }
    try {
      if (window.KitchenStore) {
        const data = await KitchenStore.deleteOrders({ action: "delete_completed" }, ADMIN_CODE);
        if (Array.isArray(data.orders)) state.orders = data.orders;
        toast(`Eliminados: ${data.deleted || n}`);
      } else {
        const res = await fetch("/api/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "delete_completed", code: ADMIN_CODE }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "purge");
        if (Array.isArray(data.orders)) state.orders = data.orders;
        toast(`Eliminados: ${data.deleted || n}`);
      }
      await loadOrders();
      if (state.tab === "report") renderReport();
    } catch {
      toast("No se pudo borrar el historial");
    }
  }

  /** "Atención": shared flashing bar between the tab strip and the content. Polled every 3s (cheap read), independent of the 30s orders poll. */
  const attn = { active: false, timer: null, busy: false };
  function paintAttention() {
    const bar = $("#attnBar");
    const btn = $("#attnBtn");
    if (bar) bar.hidden = !attn.active;
    if (btn) btn.classList.toggle("is-on", attn.active);
  }
  async function pollAttention() {
    if (document.hidden) return;
    if (!state.authed || !window.KitchenStore || !KitchenStore.attentionView) return;
    try {
      const d = await KitchenStore.attentionView(ADMIN_CODE);
      attn.active = !!(d && d.attention && d.attention.active);
      paintAttention();
    } catch (_) {
      /* keep last known state on a failed poll */
    }
  }
  async function sendAttention(action) {
    if (attn.busy) return;
    attn.busy = true;
    attn.active = action === "raise"; // optimistic
    paintAttention();
    try {
      const d = await KitchenStore.attentionAction(action, ADMIN_CODE);
      attn.active = !!(d && d.attention && d.attention.active);
    } catch (_) {
      toast("No se pudo enviar el aviso");
      await pollAttention();
    }
    attn.busy = false;
    paintAttention();
  }
  function startAttentionPoll() {
    if (attn.timer) return;
    $("#attnBtn")?.addEventListener("click", () => sendAttention(attn.active ? "clear" : "raise"));
    $("#attnStop")?.addEventListener("click", () => sendAttention("clear"));
    pollAttention();
    attn.timer = setInterval(pollAttention, 3000);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") pollAttention();
    });
  }

  function startKitchenPoll() {
    stopKitchenPoll();
    // JSONBin GET is the costly call — 30s is enough for kitchen, much cheaper than 4s
    state.kitchenPoll = setInterval(() => {
      if (document.hidden) return; // screen off / other app: no reads; visibilitychange reloads on return
      loadOrders(true);
    }, 30000);
    // Re-paint age colors locally (no API)
    state.kitchenAgeTimer = setInterval(() => {
      if (state.tab === "kitchen") renderKitchen();
    }, 30000);
    // Refresh when tab becomes visible again (iPad lock / switch apps)
    if (!state.visibilityBound) {
      state.visibilityBound = true;
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible" && state.authed) {
          loadOrders(true);
        }
      });
    }
  }

  function stopKitchenPoll() {
    if (state.kitchenPoll) clearInterval(state.kitchenPoll);
    state.kitchenPoll = null;
    if (state.kitchenAgeTimer) clearInterval(state.kitchenAgeTimer);
    state.kitchenAgeTimer = null;
  }

  /* —— Stock UI —— */
  function renderStock() {
    const host = $("#stockList");
    if (!host) return;
    const q = ($("#stockFilter")?.value || "").trim().toLowerCase();
    const rows = FLAT.filter((item) => {
      if (!q) return true;
      const n = nameFor(item.id, item.name).toLowerCase();
      return n.includes(q) || String(item.id).toLowerCase().includes(q);
    });
    const sidesRow = MEALPREP_SIDES.filter(
      (sd) => !q || sd.label.toLowerCase().includes(q) || "complementos meal prep".includes(q)
    );
    const sidesHtml = sidesRow.length
      ? `<div class="stock-row">
          <div class="stock-row__name">Complementos Meal Prep
            <div class="stock-row__id">Aplica a todos los platillos de Meal Prep</div>
          </div>
          <div class="stock-row__opts">${sidesRow
            .map((sd) => {
              const bad = isOut(sd.stockId);
              return `<button type="button" class="btn-stock-pill${bad ? " is-oos" : ""}" data-stock="${escapeHtml(
                sd.stockId
              )}">${escapeHtml(sd.label)}${bad ? " ✕" : ""}</button>`;
            })
            .join("")}</div>
        </div>`
      : "";
    host.innerHTML = sidesHtml + rows
      .map((item) => {
        const opts = variantOpts(item);
        const oos = isOut(item.id);
        let optsHtml = "";
        if (opts) {
          optsHtml = `<div class="stock-row__opts">${opts
            .map((o) => {
              const bad = isOut(o.stockId);
              return `<button type="button" class="btn-stock-pill${bad ? " is-oos" : ""}" data-stock="${escapeHtml(
                o.stockId
              )}">${escapeHtml(o.label)}${bad ? " ✕" : ""}</button>`;
            })
            .join("")}</div>`;
        }
        return `<div class="stock-row">
          <div class="stock-row__name">${escapeHtml(nameFor(item.id, item.name))}
            <div class="stock-row__id">${escapeHtml(item.id)} · ${escapeHtml(item.subLabel || "")}</div>
          </div>
          ${
            opts
              ? ""
              : `<button type="button" class="btn btn--ghost btn--sm btn-stock-pill${oos ? " is-oos" : ""}" data-stock="${escapeHtml(
                  item.id
                )}">${oos ? "Agotado" : "En stock"}</button>`
          }
          ${optsHtml}
        </div>`;
      })
      .join("");
    $$("[data-stock]", host).forEach((btn) => {
      btn.addEventListener("click", () => toggleStockId(btn.dataset.stock));
    });
  }

  /* —— Catalog (light) —— */
  function renderCatalog() {
    const host = $("#catalogListAdm");
    if (!host) return;
    const q = ($("#catalogFilterAdm")?.value || "").trim().toLowerCase();
    const rows = FLAT.filter((item) => {
      if (!q) return true;
      const n = nameFor(item.id, item.name).toLowerCase();
      return n.includes(q) || String(item.id).toLowerCase().includes(q);
    });
    host.innerHTML = rows
      .map((item) => {
        const isNew = !!item.isNew;
        const weekly = !!item.isWeeklySpecial;
        const hidden = !!(item.isHidden === true || item.isHidden === "true" || item.isHidden === 1);
        const qty = parseInt(item.weeklyQty, 10) || 0;
        return `<div class="cat-row${hidden ? " is-hidden-item" : ""}" data-id="${escapeHtml(item.id)}">
          <div class="cat-row__name">${escapeHtml(nameFor(item.id, item.name))}
            <div class="stock-row__id">${escapeHtml(item.id)} · $${item.price || 0}${
          weekly ? ` · Especial (${qty})` : ""
        }${isNew ? " · NUEVO" : ""}${hidden ? " · OCULTO" : ""}</div>
          </div>
          <div class="cat-row__actions">
            <button type="button" class="btn btn--ghost btn--sm" data-toggle-hidden="${escapeHtml(item.id)}">${
              hidden ? "Mostrar" : "Ocultar"
            }</button>
            <button type="button" class="btn btn--ghost btn--sm" data-toggle-new="${escapeHtml(item.id)}">${
              isNew ? "Quitar nuevo" : "Marcar nuevo"
            }</button>
            <button type="button" class="btn btn--ghost btn--sm" data-toggle-weekly="${escapeHtml(item.id)}">${
              weekly ? "Quitar especial" : "Especial semanal"
            }</button>
            ${
              weekly
                ? `<button type="button" class="btn btn--ghost btn--sm" data-edit-qty="${escapeHtml(
                    item.id
                  )}">Cantidad (${qty})</button>`
                : ""
            }
            <button type="button" class="btn btn--ghost btn--sm" data-edit-price="${escapeHtml(item.id)}">Precio</button>
          </div>
        </div>`;
      })
      .join("");

    $$("[data-toggle-hidden]", host).forEach((btn) => {
      btn.addEventListener("click", () => toggleHidden(btn.dataset.toggleHidden));
    });
    $$("[data-toggle-new]", host).forEach((btn) => {
      btn.addEventListener("click", () => toggleNew(btn.dataset.toggleNew));
    });
    $$("[data-toggle-weekly]", host).forEach((btn) => {
      btn.addEventListener("click", () => toggleWeekly(btn.dataset.toggleWeekly));
    });
    $$("[data-edit-qty]", host).forEach((btn) => {
      btn.addEventListener("click", () => editWeeklyQty(btn.dataset.editQty));
    });
    $$("[data-edit-price]", host).forEach((btn) => {
      btn.addEventListener("click", () => editPrice(btn.dataset.editPrice));
    });
  }

  async function menuUpdate(itemId, fields) {
    try {
      const data = window.KitchenStore
        ? await KitchenStore.menuItem({ action: "update", itemId, ...fields }, ADMIN_CODE)
        : await (
            await fetch("/api/menu/item", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ code: ADMIN_CODE, action: "update", itemId, ...fields }),
            })
          ).json();
      if (data.menu) applyMenu(data.menu);
      else {
        // patch local
        const it = FLAT.find((x) => x.id === itemId);
        if (it) Object.assign(it, fields);
      }
      renderCatalog();
      renderStock();
      toast("Menú actualizado");
    } catch {
      toast("Error al actualizar menú (¿servidor / JSONBin?)");
    }
  }

  async function toggleHidden(id) {
    const it = FLAT.find((x) => x.id === id);
    const on = !(it && (it.isHidden === true || it.isHidden === "true" || it.isHidden === 1));
    await menuUpdate(id, { isHidden: on });
  }

  async function toggleNew(id) {
    const it = FLAT.find((x) => x.id === id);
    await menuUpdate(id, { isNew: !(it && it.isNew) });
  }

  async function toggleWeekly(id) {
    const it = FLAT.find((x) => x.id === id);
    const on = !(it && it.isWeeklySpecial);
    const fields = { isWeeklySpecial: on };
    if (on && !(it && it.weeklyQty > 0)) fields.weeklyQty = 10;
    await menuUpdate(id, fields);
  }

  async function editWeeklyQty(id) {
    const it = FLAT.find((x) => x.id === id);
    const cur = (it && it.weeklyQty) || 0;
    const v = prompt("Cantidad disponible del especial", String(cur));
    if (v == null) return;
    const n = parseInt(v, 10);
    if (!Number.isFinite(n) || n < 0) {
      toast("Cantidad inválida");
      return;
    }
    await menuUpdate(id, { weeklyQty: n, isWeeklySpecial: true });
  }

  async function editPrice(id) {
    const it = FLAT.find((x) => x.id === id);
    const cur = (it && it.price) || 0;
    const v = prompt("Nuevo precio (MXN)", String(cur));
    if (v == null) return;
    const n = parseInt(v, 10);
    if (!Number.isFinite(n) || n < 0) {
      toast("Precio inválido");
      return;
    }
    await menuUpdate(id, { price: n });
  }

  /* —— Reporting (no money) —— */
  // reportPeriod: "day" | "week" | "month"
  if (!state.reportPeriod) state.reportPeriod = "week";

  function localDayKey(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function orderDateObj(o) {
    return parseOrderDate(o.createdAt);
  }

  function ordersInPeriod(orders, period) {
    const now = new Date();
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    if (period === "week") {
      start.setDate(start.getDate() - 6);
    } else if (period === "month") {
      start.setDate(start.getDate() - 29);
    }
    // day = today only
    return (orders || []).filter((o) => {
      const d = orderDateObj(o);
      if (!d) return false;
      return d >= start && d <= now;
    });
  }

  function periodLabel(period) {
    if (period === "day") return "Hoy";
    if (period === "week") return "Últimos 7 días";
    return "Últimos 30 días";
  }

  /** Simple CSS bar chart */
  function barChartHtml(rows, { valueKey = "v", labelKey = "l", maxBars = 31 } = {}) {
    const data = rows.slice(0, maxBars);
    const max = Math.max(1, ...data.map((r) => r[valueKey] || 0));
    if (!data.length) {
      return `<p class="adm-muted">Sin datos en este periodo</p>`;
    }
    return `<div class="r-chart" role="img" aria-label="Gráfico">
      ${data
        .map((r) => {
          const v = r[valueKey] || 0;
          const pct = Math.round((v / max) * 100);
          return `<div class="r-chart__row">
            <span class="r-chart__label">${escapeHtml(r[labelKey])}</span>
            <div class="r-chart__track"><div class="r-chart__bar" style="width:${pct}%"></div></div>
            <span class="r-chart__val">${v}</span>
          </div>`;
        })
        .join("")}
    </div>`;
  }

  function hourChartHtml(byHour) {
    // Only the service window (open → close) plus one hour either side; anything outside is summed in the hint.
    const h = state.hours || DEFAULT_HOURS;
    const startOf = (hhmm, fallback) => {
      const n = parseInt(String(hhmm || "").slice(0, 2), 10);
      return Number.isFinite(n) ? n : fallback;
    };
    const from = Math.max(0, startOf(h.open, 14) - 1);
    const to = Math.min(23, startOf(h.close, 21) + 1);
    const shown = byHour.slice(from, to + 1);
    const outside = byHour.reduce((a, v) => a + v, 0) - shown.reduce((a, v) => a + v, 0);
    const max = Math.max(1, ...shown);
    const cells = shown
      .map((v, k) => {
        const hr = from + k;
        const pct = Math.round((v / max) * 100);
        const hh = String(hr).padStart(2, "0");
        return `<div class="r-hour__cell" title="${hh}:00 — ${v} pedidos">
          <div class="r-hour__bar" style="height:${Math.max(v ? 8 : 2, pct)}%"></div>
          <span class="r-hour__h">${hh}</span>
        </div>`;
      })
      .join("");
    return `<div class="r-hour" style="grid-template-columns:repeat(${shown.length},1fr)">${cells}</div>
      <p class="adm-muted r-hour__hint">Pedidos por hora (${String(from).padStart(2, "0")}:00–${String(to).padStart(2, "0")}:59) en el periodo${outside ? ` · ${outside} fuera de este rango` : ""}</p>`;
  }

  /** Delivery to an apartment, or dine in with the (optional) apartment filled in. */
  function hasAptOrder(o) {
    return !!o && String(o.apartment || "").trim() !== "" && (o.orderType === "apartment" || o.orderType === "dinein");
  }

  function fillApartmentSelect(orders) {
    const sel = $("#reportAptSelect");
    if (!sel) return;
    const prev = sel.value;
    const apts = new Set();
    (orders || []).forEach((o) => {
      if (hasAptOrder(o)) apts.add(String(o.apartment).trim());
    });
    const list = [...apts].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    sel.innerHTML =
      `<option value="">— Selecciona —</option>` +
      list.map((a) => `<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`).join("");
    if (prev && list.includes(prev)) sel.value = prev;
  }

  function renderApartmentDetail() {
    const host = $("#reportAptDetail");
    const sel = $("#reportAptSelect");
    if (!host || !sel) return;
    const apt = (sel.value || "").trim();
    if (!apt) {
      host.innerHTML = `<p class="adm-muted">Selecciona un departamento.</p>`;
      return;
    }
    const orders = (state.orders || [])
      .filter((o) => hasAptOrder(o) && String(o.apartment || "").trim() === apt)
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));

    const itemCount = {};
    let totalPieces = 0;
    const byDay = {};
    const hour = Array.from({ length: 24 }, () => 0);
    orders.forEach((o) => {
      const day = String(o.createdAt || "").slice(0, 10);
      if (day) byDay[day] = (byDay[day] || 0) + 1;
      const d = orderDateObj(o);
      if (d) hour[d.getHours()] += 1;
      (o.items || []).forEach((it) => {
        const key = it.name || it.id || "?";
        const q = it.qty || 1;
        itemCount[key] = (itemCount[key] || 0) + q;
        totalPieces += q;
      });
    });
    const topItems = Object.entries(itemCount)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12);
    const dayRows = Object.entries(byDay)
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, 20);

    const recent = orders.slice(0, 12);

    host.innerHTML = `
      <div class="report-apt-stats">
        <span class="kitchen-stat">Pedidos <strong>${orders.length}</strong></span>
        <span class="kitchen-stat">Piezas <strong>${totalPieces}</strong></span>
        <span class="kitchen-stat">Días con pedido <strong>${Object.keys(byDay).length}</strong></span>
      </div>
      <div class="report-grid" style="margin-top:0.85rem">
        <div class="report-card">
          <h3>Productos favoritos · Depto ${escapeHtml(apt)}</h3>
          <table>
            <tr><th>Producto</th><th>Cant.</th></tr>
            ${
              topItems.length
                ? topItems.map(([n, c]) => `<tr><td>${escapeHtml(n)}</td><td>${c}</td></tr>`).join("")
                : `<tr><td colspan="2">Sin datos</td></tr>`
            }
          </table>
        </div>
        <div class="report-card">
          <h3>Actividad por día</h3>
          ${barChartHtml(
            dayRows.map(([d, v]) => ({ l: d.slice(5), v })),
            { maxBars: 20 }
          )}
        </div>
        <div class="report-card report-card--wide">
          <h3>Horas habituales</h3>
          ${hourChartHtml(hour)}
        </div>
        <div class="report-card report-card--wide">
          <h3>Últimos pedidos</h3>
          <table>
            <tr><th>Fecha</th><th>Estado</th><th>Items</th></tr>
            ${
              recent.length
                ? recent
                    .map((o) => {
                      const names = (o.items || [])
                        .map((it) => `×${it.qty || 1} ${it.name || it.id}`)
                        .join(", ");
                      return `<tr>
                        <td>${escapeHtml(formatDateTime(o.createdAt))}</td>
                        <td>${escapeHtml(o.status || "")}</td>
                        <td>${escapeHtml(names)}</td>
                      </tr>`;
                    })
                    .join("")
                : `<tr><td colspan="3">Sin pedidos</td></tr>`
            }
          </table>
        </div>
      </div>
    `;
  }

  function renderReport() {
    const host = $("#reportGrid");
    if (!host) return;
    const period = state.reportPeriod || "week";
    const all = state.orders || [];
    const orders = ordersInPeriod(all, period);
    const totalOrders = orders.length;
    const openN = orders.filter((o) => o.status === "open").length;
    const completedN = orders.filter((o) => o.status === "completed").length;

    // By day in period (chronological for chart)
    const byDay = {};
    orders.forEach((o) => {
      const d = orderDateObj(o);
      if (!d) return;
      const day = localDayKey(d);
      if (!byDay[day]) byDay[day] = { orders: 0, items: 0 };
      byDay[day].orders += 1;
      (o.items || []).forEach((it) => {
        byDay[day].items += it.qty || 1;
      });
    });
    // Fill empty days in range for continuous chart
    const now = new Date();
    now.setHours(12, 0, 0, 0);
    const span = period === "day" ? 1 : period === "week" ? 7 : 30;
    const daySeries = [];
    for (let i = span - 1; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      const key = localDayKey(d);
      const label =
        period === "month"
          ? `${d.getDate()}/${d.getMonth() + 1}`
          : period === "day"
            ? "Hoy"
            : `${d.getDate()}/${d.getMonth() + 1}`;
      daySeries.push({
        l: label,
        v: (byDay[key] && byDay[key].orders) || 0,
        items: (byDay[key] && byDay[key].items) || 0,
        key,
      });
    }
    const dayRowsTable = Object.entries(byDay)
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, 31);

    // By hour
    const byHour = Array.from({ length: 24 }, () => 0);
    const byHourItems = Array.from({ length: 24 }, () => 0);
    orders.forEach((o) => {
      const d = orderDateObj(o);
      if (!d) return;
      const h = d.getHours();
      byHour[h] += 1;
      (o.items || []).forEach((it) => {
        byHourItems[h] += it.qty || 1;
      });
    });

    // By apartment (all-time for list, still useful)
    const byApt = {};
    all.forEach((o) => {
      if (o.orderType !== "apartment" && !hasAptOrder(o)) return;
      const apt = String(o.apartment || "—").trim() || "—";
      if (!byApt[apt]) byApt[apt] = { orders: 0, items: 0 };
      byApt[apt].orders += 1;
      (o.items || []).forEach((it) => {
        byApt[apt].items += it.qty || 1;
      });
    });
    const aptRows = Object.entries(byApt).sort((a, b) => b[1].orders - a[1].orders);

    const byType = { dinein: 0, apartment: 0, amenity: 0 };
    orders.forEach((o) => {
      if (byType[o.orderType] != null) byType[o.orderType] += 1;
    });

    const itemCount = {};
    orders.forEach((o) => {
      (o.items || []).forEach((it) => {
        const key = it.name || it.id || "?";
        itemCount[key] = (itemCount[key] || 0) + (it.qty || 1);
      });
    });
    const topItems = Object.entries(itemCount)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15);

    const modCount = {};
    orders.forEach((o) => {
      (o.items || []).forEach((it) => {
        const c = String(it.customizations || "").trim();
        if (!c) return;
        c.split(/[·|,;]/).forEach((part) => {
          const p = part.trim();
          if (!p) return;
          modCount[p] = (modCount[p] || 0) + 1;
        });
      });
    });
    const topMods = Object.entries(modCount)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12);

    // Peak hour
    let peakH = 0;
    let peakV = 0;
    byHour.forEach((v, h) => {
      if (v > peakV) {
        peakV = v;
        peakH = h;
      }
    });

    host.innerHTML = `
      <div class="report-card">
        <h3>Resumen · ${escapeHtml(periodLabel(period))}</h3>
        <p class="report-big">${totalOrders}</p>
        <p class="adm-muted">pedidos en el periodo</p>
        <table>
          <tr><td>Abiertos</td><td>${openN}</td></tr>
          <tr><td>Completados</td><td>${completedN}</td></tr>
          <tr><td>Descartados</td><td>${orders.filter((o) => o.status === "dismissed").length}</td></tr>
          <tr><td>Histórico total</td><td>${all.length}</td></tr>
          <tr><td>Hora pico</td><td>${peakV ? String(peakH).padStart(2, "0") + ":00 (" + peakV + ")" : "—"}</td></tr>
        </table>
      </div>
      <div class="report-card">
        <h3>Tipo de servicio</h3>
        <table>
          <tr><th>Tipo</th><th>Pedidos</th></tr>
          <tr><td>Comer aquí</td><td>${byType.dinein}</td></tr>
          <tr><td>Departamento</td><td>${byType.apartment}</td></tr>
          <tr><td>Amenidad</td><td>${byType.amenity}</td></tr>
        </table>
      </div>
      <div class="report-card report-card--wide">
        <h3>Pedidos por día</h3>
        ${barChartHtml(daySeries)}
      </div>
      <div class="report-card report-card--wide">
        <h3>Patrón por hora</h3>
        ${hourChartHtml(byHour)}
      </div>
      <div class="report-card">
        <h3>Tabla por día</h3>
        <table>
          <tr><th>Día</th><th>Pedidos</th><th>Piezas</th></tr>
          ${
            dayRowsTable.length
              ? dayRowsTable
                  .map(
                    ([d, v]) =>
                      `<tr><td>${escapeHtml(d)}</td><td>${v.orders}</td><td>${v.items}</td></tr>`
                  )
                  .join("")
              : `<tr><td colspan="3">Sin datos</td></tr>`
          }
        </table>
      </div>
      <div class="report-card">
        <h3>Por departamento (histórico)</h3>
        <table>
          <tr><th>Depto</th><th>Pedidos</th><th>Piezas</th></tr>
          ${
            aptRows.length
              ? aptRows
                  .map(
                    ([a, v]) =>
                      `<tr><td><button type="button" class="linkish" data-jump-apt="${escapeHtml(
                        a
                      )}">${escapeHtml(a)}</button></td><td>${v.orders}</td><td>${v.items}</td></tr>`
                  )
                  .join("")
              : `<tr><td colspan="3">Sin entregas a depto</td></tr>`
          }
        </table>
      </div>
      <div class="report-card">
        <h3>Productos más pedidos</h3>
        <table>
          <tr><th>Producto</th><th>Cant.</th></tr>
          ${
            topItems.length
              ? topItems
                  .map(([n, c]) => `<tr><td>${escapeHtml(n)}</td><td>${c}</td></tr>`)
                  .join("")
              : `<tr><td colspan="2">Sin datos</td></tr>`
          }
        </table>
      </div>
      <div class="report-card">
        <h3>Modificaciones frecuentes</h3>
        <table>
          <tr><th>Mod</th><th>Veces</th></tr>
          ${
            topMods.length
              ? topMods
                  .map(([n, c]) => `<tr><td>${escapeHtml(n)}</td><td>${c}</td></tr>`)
                  .join("")
              : `<tr><td colspan="2">Sin modificaciones registradas</td></tr>`
          }
        </table>
      </div>
    `;

    $$("[data-jump-apt]", host).forEach((btn) => {
      btn.addEventListener("click", () => {
        const sel = $("#reportAptSelect");
        if (sel) {
          sel.value = btn.dataset.jumpApt;
          renderApartmentDetail();
          $("#reportAptDetail")?.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });
    });

    fillApartmentSelect(all);
    renderApartmentDetail();

    // Period buttons active state
    $$("[data-period]").forEach((b) => {
      b.classList.toggle("is-period-on", b.dataset.period === period);
    });
  }

  /* —— Traffic (public menu visits) —— */
  async function loadTraffic() {
    try {
      state.traffic = window.KitchenStore
        ? await KitchenStore.getAnalytics(ADMIN_CODE)
        : (
            await (
              await fetch(`/api/analytics?code=${encodeURIComponent(ADMIN_CODE)}`, {
                cache: "no-store",
              })
            ).json()
          ).events || [];
      if (!Array.isArray(state.traffic)) state.traffic = [];
    } catch {
      state.traffic = [];
    }
    renderTraffic();
  }

  async function clearTraffic() {
    if (!confirm("¿Borrar todo el historial de tráfico?")) return;
    try {
      if (window.KitchenStore) await KitchenStore.clearAnalytics(ADMIN_CODE);
      else {
        await fetch("/api/analytics", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "purge", code: ADMIN_CODE }),
        });
      }
      state.traffic = [];
      renderTraffic();
      toast("Historial de tráfico borrado");
    } catch {
      toast("No se pudo borrar");
    }
  }

  function renderTraffic() {
    const host = $("#trafficGrid");
    const recent = $("#trafficRecent");
    if (!host) return;
    const evs = state.traffic || [];
    const views = evs.filter((e) => e.type === "pageview");
    const clicks = evs.filter((e) => e.type === "click");
    const ips = new Set(evs.map((e) => e.ip).filter(Boolean));
    const visitors = new Set(evs.map((e) => e.visitor).filter(Boolean));

    const byDay = {};
    evs.forEach((e) => {
      const day = String(e.t || "").slice(0, 10);
      if (!day) return;
      if (!byDay[day]) byDay[day] = 0;
      if (e.type === "pageview") byDay[day] += 1;
    });
    const daySeries = Object.entries(byDay)
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(-14)
      .map(([d, v]) => ({ l: d.slice(5), v }));

    const byHour = Array.from({ length: 24 }, () => 0);
    evs.forEach((e) => {
      const raw = e.t || "";
      const d = parseOrderDate(raw);
      if (d) byHour[d.getHours()] += 1;
    });

    const ipCount = {};
    evs.forEach((e) => {
      const ip = e.ip || "—";
      if (e.type !== "pageview") return;
      ipCount[ip] = (ipCount[ip] || 0) + 1;
    });
    const topIps = Object.entries(ipCount)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15);

    const clickCount = {};
    clicks.forEach((e) => {
      const k = e.label || e.path || "?";
      clickCount[k] = (clickCount[k] || 0) + 1;
    });
    const topClicks = Object.entries(clickCount)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15);

    const secCount = {};
    evs
      .filter((e) => e.type === "section")
      .forEach((e) => {
        const k = e.label || e.path || "?";
        secCount[k] = (secCount[k] || 0) + 1;
      });
    const topSec = Object.entries(secCount)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10);

    host.innerHTML = `
      <div class="report-card">
        <h3>Resumen</h3>
        <p class="report-big">${views.length}</p>
        <p class="adm-muted">visitas a la página</p>
        <table>
          <tr><td>Visitantes (sesión)</td><td>${visitors.size}</td></tr>
          <tr><td>IPs distintas</td><td>${ips.size}</td></tr>
          <tr><td>Clics registrados</td><td>${clicks.length}</td></tr>
          <tr><td>Eventos totales</td><td>${evs.length}</td></tr>
        </table>
      </div>
      <div class="report-card">
        <h3>IPs</h3>
        <table>
          <tr><th>IP</th><th>Visitas</th></tr>
          ${
            topIps.length
              ? topIps.map(([n, c]) => `<tr><td>${escapeHtml(n)}</td><td>${c}</td></tr>`).join("")
              : `<tr><td colspan="2">Aún no hay IPs. Abre el menú público una vez.</td></tr>`
          }
        </table>
      </div>
      <div class="report-card report-card--wide">
        <h3>Visitas por día</h3>
        ${barChartHtml(daySeries)}
      </div>
      <div class="report-card report-card--wide">
        <h3>Actividad por hora</h3>
        ${hourChartHtml(byHour)}
      </div>
      <div class="report-card">
        <h3>Qué tocan</h3>
        <table>
          <tr><th>Clic</th><th>Veces</th></tr>
          ${
            topClicks.length
              ? topClicks.map(([n, c]) => `<tr><td>${escapeHtml(n)}</td><td>${c}</td></tr>`).join("")
              : `<tr><td colspan="2">Sin clics aún</td></tr>`
          }
        </table>
      </div>
      <div class="report-card">
        <h3>Secciones</h3>
        <table>
          <tr><th>Sección</th><th>Veces</th></tr>
          ${
            topSec.length
              ? topSec.map(([n, c]) => `<tr><td>${escapeHtml(n)}</td><td>${c}</td></tr>`).join("")
              : `<tr><td colspan="2">Sin saltos de sección</td></tr>`
          }
        </table>
      </div>
    `;

    if (recent) {
      const last = [...evs].reverse().slice(0, 40);
      recent.innerHTML = last.length
        ? `<table>
            <tr><th>Cuándo</th><th>Tipo</th><th>IP</th><th>Detalle</th></tr>
            ${last
              .map(
                (e) => `<tr>
                <td>${escapeHtml(formatDateTime(e.t))}</td>
                <td>${escapeHtml(e.type || "")}</td>
                <td>${escapeHtml(e.ip || "—")}</td>
                <td>${escapeHtml(e.label || e.path || "")}</td>
              </tr>`
              )
              .join("")}
          </table>`
        : `<p class="adm-muted">Sin eventos. Entra al menú público (no admin) para generar la primera visita.</p>`;
    }
  }

  /* —— Surveys (customer survey answers, read from the surveys Worker) —— */
  const SURVEY_SRC_NAMES = { elev1: "Elevador 1", elev2: "Elevador 2", qr: "QR anterior", direct: "Directo" };
  const surveyState = { list: [], id: "", data: null, error: "" };

  function surveysApiBase() {
    return String((window.KITCHEN_CONFIG && KITCHEN_CONFIG.surveysApi) || "").replace(/\/$/, "");
  }

  async function surveysFetch(path) {
    const base = surveysApiBase();
    if (!base) throw new Error("not_configured");
    const res = await fetch(base + path, { cache: "no-store", headers: { "X-Admin-Code": ADMIN_CODE } });
    if (res.status === 403) throw new Error("forbidden");
    if (!res.ok) throw new Error("http_" + res.status);
    return res;
  }

  async function loadSurveys() {
    surveyState.error = "";
    try {
      if (!surveyState.list.length) {
        surveyState.list = await (await surveysFetch("/api/surveys")).json();
      }
      if (!surveyState.id || !surveyState.list.some((x) => x.id === surveyState.id)) {
        surveyState.id = (surveyState.list[surveyState.list.length - 1] || {}).id || "";
      }
      surveyState.data = surveyState.id
        ? await (await surveysFetch(`/api/surveys/${encodeURIComponent(surveyState.id)}/responses.json`)).json()
        : null;
    } catch (e) {
      surveyState.data = null;
      surveyState.error = e.message === "forbidden" ? "forbidden" : e.message === "not_configured" ? "not_configured" : "network";
    }
    renderSurveys();
  }

  async function downloadSurveyCsv() {
    if (!surveyState.id) return;
    try {
      const res = await surveysFetch(`/api/surveys/${encodeURIComponent(surveyState.id)}/export.csv`);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `${surveyState.id}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch {
      toast("No se pudo descargar el CSV");
    }
  }

  function renderSurveys() {
    const host = $("#surveyGrid");
    const answers = $("#surveyAnswers");
    const sel = $("#surveySelect");
    if (!host) return;
    if (sel) {
      sel.hidden = surveyState.list.length < 2;
      sel.innerHTML = surveyState.list
        .map((x) => `<option value="${escapeHtml(x.id)}"${x.id === surveyState.id ? " selected" : ""}>${escapeHtml(x.title)}</option>`)
        .join("");
    }
    if (surveyState.error) {
      const msg = {
        forbidden: "El Worker de encuestas no aceptó el código de admin. Hay que desplegarlo con ADMIN_CODE (ver instrucciones) y volver a actualizar.",
        not_configured: "Falta configurar surveysApi en js/config.js.",
        network: "No se pudo conectar con el Worker de encuestas. Intenta de nuevo en un momento.",
      }[surveyState.error];
      host.innerHTML = `<p class="admin-empty">${escapeHtml(msg)}</p>`;
      if (answers) answers.innerHTML = "";
      return;
    }
    const d = surveyState.data;
    if (!d) {
      host.innerHTML = `<p class="admin-empty">No hay encuestas registradas.</p>`;
      if (answers) answers.innerHTML = "";
      return;
    }
    const nameOf = (k) => SURVEY_SRC_NAMES[k] || k;
    const rowsHtml = (obj) => {
      const e = Object.entries(obj || {}).sort((a, b) => b[1] - a[1]);
      return e.length ? e.map(([k, v]) => `<tr><td>${escapeHtml(nameOf(k))}</td><td>${v}</td></tr>`).join("") : `<tr><td colspan="2">Sin respuestas aún</td></tr>`;
    };
    const langName = { es: "Español", en: "English" };
    const choiceCards = d.fields
      .filter((f) => f.type === "choice" || f.type === "multi")
      .map((f) => {
        const counts = (d.choices && d.choices[f.label]) || {};
        const label = (f.q || f.key);
        const tr = Object.entries(counts)
          .sort((a, b) => b[1] - a[1])
          .map(([k, v]) => `<tr><td>${escapeHtml((f.names && f.names[k]) || k)}</td><td>${v}</td></tr>`)
          .join("");
        return `<div class="report-card"><h3>${escapeHtml(label)}</h3><table>${tr || `<tr><td colspan="2">Sin respuestas aún</td></tr>`}</table></div>`;
      })
      .join("");
    host.innerHTML = `
      <div class="report-card">
        <h3>Resumen</h3>
        <p class="report-big">${d.total}</p>
        <p class="adm-muted">respuestas</p>
        <table>
          <tr><th>Elevador / origen</th><th>Respuestas</th></tr>
          ${rowsHtml(d.by_src)}
        </table>
      </div>
      <div class="report-card">
        <h3>Idioma</h3>
        <table>
          <tr><th>Idioma</th><th>Respuestas</th></tr>
          ${Object.entries(d.by_lang || {}).map(([k, v]) => `<tr><td>${escapeHtml(langName[k] || k)}</td><td>${v}</td></tr>`).join("") || `<tr><td colspan="2">Sin respuestas aún</td></tr>`}
        </table>
      </div>
      ${choiceCards}`;
    if (!answers) return;
    const textFields = d.fields.filter((f) => f.type === "text");
    answers.innerHTML = d.rows.length
      ? d.rows
          .map((r) => {
            const lines = textFields
              .filter((f) => r.data[f.key])
              .map((f) => `<p class="survey-a"><span class="survey-q">${escapeHtml(f.q || f.key)}</span> ${escapeHtml(r.data[f.key])}</p>`)
              .join("");
            const ch = d.fields
              .filter((f) => f.type === "choice" && r.data[f.key])
              .map((f) => `<span class="survey-chip">${escapeHtml((f.names && f.names[r.data[f.key]]) || r.data[f.key])}</span>`)
              .join("");
            return `<div class="survey-resp">
              <div class="survey-meta"><b>${escapeHtml(nameOf(r.src))}</b> · ${escapeHtml(langName[r.lang] || r.lang)} · ${escapeHtml(formatDateTime(r.ts))} ${ch}</div>
              ${lines || `<p class="adm-muted">Sin texto</p>`}
            </div>`;
          })
          .join("")
      : `<p class="adm-muted">Aún no hay respuestas. Escanea el QR de un elevador para probar.</p>`;
  }

  /* —— Quotations (The Experience) —— */
  const quoteState = {
    current: null,
    numberEdited: false,
  };

  function quoteQ() {
    return window.KitchenQuote;
  }

  function ensureQuote() {
    const Q = quoteQ();
    if (!Q) return null;
    if (!quoteState.current) quoteState.current = Q.emptyQuote();
    return quoteState.current;
  }

  function markQuoteChips(sel, value) {
    $$(`${sel} .quote-chip`).forEach((btn) => {
      btn.classList.toggle("is-on", btn.dataset.value === String(value || ""));
    });
  }

  function fillQuoteForm() {
    const Q = quoteQ();
    if (!Q) return;
    const q = ensureQuote();
    refreshQuoteChrome();
    markQuoteChips("#quoteLang", q.lang === "en" ? "en" : "es");
    const setVal = (id, v) => {
      const el = $(id);
      if (el) el.value = v == null ? "" : String(v);
    };
    setVal("#quoteNumber", q.number || "");
    setVal("#quoteDate", q.quoteDate || "");
    setVal("#quoteValidity", q.validity || Q.emptyQuote().validity);
    markQuoteChips("#quoteEventTypes", q.eventType || "Cumpleaños");
    setVal("#quoteHostName", q.hostName || q.eventName || "");
    setVal("#quoteApartment", q.apartment || "");
    const rent = q.rent || {};
    setVal("#quoteRentName", rent.name || "");
    setVal("#quoteRentAmount", rent.amount == null ? "" : rent.amount);
    markQuoteChips("#quoteRentPresets", rent.kind || "parcial-3300");
    setVal("#quoteEventDate", q.eventDate || "");
    setVal("#quoteGuests", q.guests || "");
    setVal("#quoteTimeFrom", q.timeFrom || "");
    setVal("#quoteTimeTo", q.timeTo || "");
    setVal("#quoteNote", q.note || "");
    setVal("#quoteExclude", q.excludeText || "");
    renderQuoteLines();
    renderQuoteVars();
    renderQuoteSaved();
    updateQuoteTotal();
  }

  function collectQuoteForm() {
    const Q = quoteQ();
    if (!Q) return null;
    const q = ensureQuote();
    q.lang = $("#quoteLang .quote-chip.is-on")?.dataset.quoteLang || q.lang || "es";
    q.number = $("#quoteNumber")?.value.trim() || q.number;
    q.quoteDate = $("#quoteDate")?.value || q.quoteDate;
    q.validity = $("#quoteValidity")?.value || q.validity;
    q.eventType =
      $("#quoteEventTypes .quote-chip.is-on")?.dataset.value || q.eventType || "";
    q.hostName = $("#quoteHostName")?.value.trim() || "";
    q.apartment = $("#quoteApartment")?.value.trim() || "";
    q.rent = {
      kind: $("#quoteRentPresets .quote-chip.is-on")?.dataset.value || q.rent?.kind || "custom",
      name: $("#quoteRentName")?.value.trim() || "",
      amount: parseFloat($("#quoteRentAmount")?.value) || 0,
    };
    q.eventDate = $("#quoteEventDate")?.value || "";
    q.guests = parseInt($("#quoteGuests")?.value, 10) || 0;
    q.timeFrom = $("#quoteTimeFrom")?.value || "";
    q.timeTo = $("#quoteTimeTo")?.value || "";
    q.note = $("#quoteNote")?.value.trim() || "";
    q.excludeText = $("#quoteExclude")?.value.trim() || "";
    q.items = collectQuoteLines();
    q.variables = collectQuoteVars();
    quoteState.current = q;
    return q;
  }

  function collectQuoteLines() {
    const Q = quoteQ();
    return $$("#quoteLines .quote-line").map((row) => ({
      id: row.dataset.id || Q.uid(),
      qty: parseFloat(row.querySelector("[data-q='qty']")?.value) || 0,
      name: row.querySelector("[data-q='name']")?.value.trim() || "",
      unitPrice: parseFloat(row.querySelector("[data-q='price']")?.value) || 0,
      unit: row.querySelector("[data-q='unit']")?.value || "fijo",
    }));
  }

  function collectQuoteVars() {
    const Q = quoteQ();
    return $$("#quoteVars .quote-var").map((row) => ({
      id: row.dataset.id || Q.uid(),
      on: !!row.querySelector("[data-q='on']")?.checked,
      name: row.querySelector("[data-q='name']")?.value.trim() || "",
      detail: row.querySelector("[data-q='detail']")?.value.trim() || "",
    }));
  }

  function quoteLineRowHtml(item) {
    const Q = quoteQ();
    const it = item || { id: Q.uid(), qty: 1, name: "", unitPrice: 0, unit: "fijo" };
    const units = Q.pack(Q.langOf(ensureQuote())).units.map(
      (u) =>
        `<option value="${escapeHtml(u.id)}"${u.id === it.unit ? " selected" : ""}>${escapeHtml(u.label)}</option>`
    ).join("");
    return `<div class="quote-line" data-id="${escapeHtml(it.id)}">
      <input type="number" data-q="qty" min="0" step="1" value="${escapeHtml(it.qty)}" title="Cantidad" />
      <input type="text" data-q="name" maxlength="160" value="${escapeHtml(it.name || "")}" placeholder="Concepto" />
      <input type="number" data-q="price" min="0" step="1" value="${escapeHtml(it.unitPrice)}" title="Precio" />
      <select data-q="unit">${units}</select>
      <span class="quote-line__total">${escapeHtml(Q.money(Q.itemTotal(it)))}</span>
      <button type="button" class="quote-line__del" data-q-del title="Quitar">✕</button>
    </div>`;
  }

  function renderQuoteLines() {
    const Q = quoteQ();
    const box = $("#quoteLines");
    if (!box || !Q) return;
    const q = ensureQuote();
    if (!Array.isArray(q.items)) q.items = [];
    if (!q.items.length) {
      box.innerHTML = `<p class="adm-muted">Aún no hay conceptos. Agrégalos del menú o con precio propio.</p>`;
      return;
    }
    box.innerHTML = q.items.map(quoteLineRowHtml).join("");
    bindQuoteLineEvents(box);
  }

  function bindQuoteLineEvents(box) {
    box.querySelectorAll(".quote-line").forEach((row) => {
      row.querySelectorAll("input, select").forEach((el) => {
        el.addEventListener("input", () => {
          const items = collectQuoteLines();
          ensureQuote().items = items;
          const it = items.find((x) => x.id === row.dataset.id);
          const tot = row.querySelector(".quote-line__total");
          if (tot && it) tot.textContent = quoteQ().money(quoteQ().itemTotal(it));
          updateQuoteTotal();
        });
      });
      row.querySelector("[data-q-del]")?.addEventListener("click", () => {
        ensureQuote().items = collectQuoteLines().filter((x) => x.id !== row.dataset.id);
        renderQuoteLines();
        updateQuoteTotal();
      });
    });
  }

  function renderQuoteVars() {
    const Q = quoteQ();
    const box = $("#quoteVars");
    if (!box || !Q) return;
    const q = ensureQuote();
    if (!Array.isArray(q.variables)) q.variables = Q.VARIABLE_PRESETS.map((v) => ({ ...v }));
    box.innerHTML = q.variables
      .map(
        (v) => `<label class="quote-var" data-id="${escapeHtml(v.id)}">
        <input type="checkbox" data-q="on"${v.on ? " checked" : ""} />
        <input type="text" data-q="name" maxlength="160" value="${escapeHtml(v.name || "")}" placeholder="Variable" />
        <input type="text" data-q="detail" maxlength="200" value="${escapeHtml(v.detail || "")}" placeholder="Ej. $180 por botella…" />
        <button type="button" class="quote-var__del" data-q-del title="Quitar">✕</button>
      </label>`
      )
      .join("");
    box.querySelectorAll("[data-q-del]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        const id = btn.closest(".quote-var")?.dataset.id;
        ensureQuote().variables = collectQuoteVars().filter((x) => x.id !== id);
        renderQuoteVars();
      });
    });
  }

  function renderQuoteSaved() {
    const Q = quoteQ();
    const box = $("#quoteSavedList");
    if (!box || !Q) return;
    const list = Q.loadAll();
    $("#quoteSavedHint") && ($("#quoteSavedHint").textContent = list.length ? `${list.length}` : "ninguna aún");
    if (!list.length) {
      box.innerHTML = `<p class="adm-muted">Las cotizaciones se quedan en esta tablet/computadora.</p>`;
      return;
    }
    box.innerHTML = list
      .map((q) => {
        const when = Q.formatDateEs(q.quoteDate, false, Q.langOf(q)) || "";
        const title = Q.eventLabel(q);
        return `<div class="quote-saved-row" data-id="${escapeHtml(q.id)}">
          <span>#${escapeHtml(q.number || "—")} · ${escapeHtml(title)} · ${escapeHtml(when)} · ${escapeHtml(Q.money(Q.quoteTotal(q)))}</span>
          <button type="button" class="btn btn--ghost btn--sm" data-q-load>Abrir</button>
          <button type="button" class="btn btn--ghost btn--sm" data-q-forget>Borrar</button>
        </div>`;
      })
      .join("");
    box.querySelectorAll("[data-q-load]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.closest("[data-id]")?.dataset.id;
        const found = Q.loadAll().find((x) => x.id === id);
        if (!found) return;
        quoteState.current = Q.normalizeQuote(found);
        quoteState.numberEdited = true;
        fillQuoteForm();
        toast("Cotización abierta");
      });
    });
    box.querySelectorAll("[data-q-forget]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.closest("[data-id]")?.dataset.id;
        if (!id) return;
        if (!confirm("¿Borrar esta cotización guardada?")) return;
        Q.remove(id);
        renderQuoteSaved();
        toast("Borrada");
      });
    });
  }

  function updateQuoteTotal() {
    const Q = quoteQ();
    const el = $("#quoteTotalLive");
    if (!el || !Q) return;
    const q = collectQuoteForm();
    el.textContent = Q.money(Q.quoteTotal(q));
  }

  function addQuoteLine(preset) {
    const Q = quoteQ();
    const q = ensureQuote();
    q.items = collectQuoteLines();
    q.items.push({
      id: Q.uid(),
      qty: preset?.qty ?? 1,
      name: preset?.name || "",
      unitPrice: preset?.unitPrice ?? 0,
      unit: preset?.unit || "fijo",
    });
    renderQuoteLines();
    updateQuoteTotal();
  }

  function refreshQuoteChrome() {
    const Q = quoteQ();
    if (!Q) return;
    const lang = Q.langOf(ensureQuote());
    const p = Q.pack(lang);
    const types = $("#quoteEventTypes");
    if (types) {
      types.innerHTML = p.events
        .map(
          (t) =>
            `<button type="button" class="quote-chip" data-value="${escapeHtml(t)}">${escapeHtml(t)}</button>`
        )
        .join("");
      types.querySelectorAll(".quote-chip").forEach((btn) => {
        btn.addEventListener("click", () => markQuoteChips("#quoteEventTypes", btn.dataset.value));
      });
    }
    const notes = $("#quoteNotePresets");
    if (notes) {
      notes.innerHTML = p.notes
        .map(
          (n) =>
            `<button type="button" class="quote-chip" data-note="${escapeHtml(n.id)}">${escapeHtml(n.label)}</button>`
        )
        .join("");
      notes.querySelectorAll("[data-note]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const preset = p.notes.find((x) => x.id === btn.dataset.note);
          const el = $("#quoteNote");
          if (!preset || !el) return;
          const cur = el.value.trim();
          if (cur.includes(preset.text)) return;
          el.value = cur ? `${cur} ${preset.text}` : preset.text;
        });
      });
    }
    const rents = $("#quoteRentPresets");
    if (rents) {
      rents.innerHTML = p.rents
        .map(
          (r) =>
            `<button type="button" class="quote-chip" data-value="${escapeHtml(r.id)}">${escapeHtml(r.label)}</button>`
        )
        .join("");
      rents.querySelectorAll(".quote-chip").forEach((btn) => {
        btn.addEventListener("click", () => {
          const preset = p.rents.find((x) => x.id === btn.dataset.value);
          if (!preset) return;
          markQuoteChips("#quoteRentPresets", preset.id);
          if ($("#quoteRentName")) $("#quoteRentName").value = preset.name || "";
          if ($("#quoteRentAmount")) {
            $("#quoteRentAmount").value = preset.amount == null ? "" : String(preset.amount);
            if (preset.amount == null) $("#quoteRentAmount").focus();
          }
          updateQuoteTotal();
        });
      });
    }
    const validity = $("#quoteValidity");
    if (validity) {
      const current = validity.value;
      const translated = Q.translateText(current, lang);
      validity.innerHTML = p.validity
        .map(([value, label]) => `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`)
        .join("");
      if (translated && ![...validity.options].some((o) => o.value === translated)) {
        validity.insertAdjacentHTML(
          "beforeend",
          `<option value="${escapeHtml(translated)}">${escapeHtml(translated)}</option>`
        );
      }
      validity.value = translated || p.defaultValidity;
    }
    const customUnit = $("#quoteCustomUnit");
    if (customUnit) {
      const keep = customUnit.value || "fijo";
      customUnit.innerHTML = p.units
        .map((u) => `<option value="${escapeHtml(u.id)}">${escapeHtml(u.label)}</option>`)
        .join("");
      customUnit.value = keep;
    }
  }

  function setupQuoteStatic() {
    const Q = quoteQ();
    if (!Q) return;
    refreshQuoteChrome();
    const menuPick = $("#quoteMenuPick");
    if (menuPick && !menuPick.dataset.ready && FLAT.length) {
      menuPick.dataset.ready = "1";
      const groups = {};
      FLAT.forEach((it) => {
        const g = it.subLabel || it.sectionTitle || "Menú";
        if (!groups[g]) groups[g] = [];
        groups[g].push(it);
      });
      const html = ['<option value="">— producto del menú —</option>'];
      Object.entries(groups).forEach(([g, items]) => {
        html.push(`<optgroup label="${escapeHtml(g)}">`);
        items.forEach((it) => {
          html.push(
            `<option value="${escapeHtml(it.id)}">${escapeHtml(it.name)} · ${escapeHtml(Q.money(it.price))}</option>`
          );
        });
        html.push("</optgroup>");
      });
      menuPick.innerHTML = html.join("");
    }
  }

  function saveCurrentQuote() {
    const Q = quoteQ();
    if (!Q) return;
    const q = collectQuoteForm();
    quoteState.current = Q.upsert(q);
    renderQuoteSaved();
    toast("Cotización guardada en este dispositivo");
  }

  function openQuotePrint() {
    const Q = quoteQ();
    if (!Q) return;
    const q = collectQuoteForm();
    try {
      const raw = JSON.stringify(q);
      sessionStorage.setItem(Q.PRINT_KEY, raw);
      localStorage.setItem(Q.PRINT_KEY, raw);
    } catch {
      toast("No se pudo abrir la vista previa");
      return;
    }
    window.open("quote.html", "_blank", "noopener");
  }

  function bindQuoteTab() {
    const Q = quoteQ();
    if (!Q || $("#quoteForm")?.dataset.bound) return;
    if ($("#quoteForm")) $("#quoteForm").dataset.bound = "1";
    setupQuoteStatic();
    $("#quoteNew")?.addEventListener("click", () => {
      quoteState.current = Q.emptyQuote();
      quoteState.numberEdited = false;
      fillQuoteForm();
      toast("Nueva cotización");
    });
    $("#quoteSave")?.addEventListener("click", saveCurrentQuote);
    $("#quoteSave2")?.addEventListener("click", saveCurrentQuote);
    $("#quotePrint")?.addEventListener("click", openQuotePrint);
    $("#quotePrint2")?.addEventListener("click", openQuotePrint);
    $("#quoteAddCustom")?.addEventListener("click", () => {
      const name = $("#quoteCustomName")?.value.trim();
      if (!name) {
        toast("Escribe el nombre del concepto");
        return;
      }
      addQuoteLine({
        name,
        qty: parseFloat($("#quoteCustomQty")?.value) || 1,
        unitPrice: parseFloat($("#quoteCustomPrice")?.value) || 0,
        unit: $("#quoteCustomUnit")?.value || "fijo",
      });
      if ($("#quoteCustomName")) $("#quoteCustomName").value = "";
      if ($("#quoteCustomPrice")) $("#quoteCustomPrice").value = "";
      if ($("#quoteCustomQty")) $("#quoteCustomQty").value = "1";
      toast("Concepto agregado");
    });
    $("#quoteRentAmount")?.addEventListener("input", updateQuoteTotal);
    $("#quoteCustomName")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        $("#quoteAddCustom")?.click();
      }
    });
    $("#quoteDate")?.addEventListener("change", () => {
      if (quoteState.numberEdited) return;
      const iso = $("#quoteDate").value;
      if ($("#quoteNumber")) $("#quoteNumber").value = Q.quoteNumberFromDate(iso);
    });
    $("#quoteNumber")?.addEventListener("input", () => {
      quoteState.numberEdited = true;
    });
    $$("[data-quote-lang]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const lang = btn.dataset.quoteLang === "en" ? "en" : "es";
        collectQuoteForm();
        quoteState.current = Q.applyLanguage(quoteState.current, lang);
        fillQuoteForm();
        toast(lang === "en" ? "Quote in English" : "Cotización en español");
      });
    });
    $$("[data-quote-tpl]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const fn = Q.TEMPLATES[btn.dataset.quoteTpl];
        if (!fn) return;
        const lang = Q.langOf(ensureQuote());
        quoteState.current = Q.applyLanguage(fn(), lang);
        quoteState.numberEdited = false;
        fillQuoteForm();
        toast("Plantilla cargada — ajusta fechas y cantidades");
      });
    });
    $("#quoteMenuPick")?.addEventListener("change", () => {
      const id = $("#quoteMenuPick").value;
      if (!id) return;
      const it = FLAT.find((x) => x.id === id);
      $("#quoteMenuPick").value = "";
      if (!it) return;
      addQuoteLine({
        qty: 1,
        name: it.name,
        unitPrice: it.price || 0,
        unit: "fijo",
      });
    });
    ["#quoteGuests", "#quoteExclude"].forEach((sel) => {
      $(sel)?.addEventListener("input", updateQuoteTotal);
    });
  }

  /* —— Tabs —— */
  function setTab(tab) {
    state.tab = tab;
    $$(".admin-nav__btn").forEach((b) => {
      const on = b.dataset.tab === tab;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    $$(".admin-panel").forEach((p) => {
      const on = p.id === `tab-${tab}`;
      p.classList.toggle("is-active", on);
      p.hidden = !on;
    });
    if (tab === "kitchen") loadOrders();
    if (tab === "stock") renderStock();
    if (tab === "catalog") renderCatalog();
    if (tab === "report") {
      loadOrders().then(() => {
        renderReport();
        fillApartmentSelect(state.orders);
        renderApartmentDetail();
      });
    }
    if (tab === "tower") {
      if (window.TowerMap) {
        TowerMap.render(state.orders);
        TowerMap.load(ADMIN_CODE);
      }
      loadOrders(true);
    }
    if (tab === "magnets" && window.MagnetsMap) MagnetsMap.load(ADMIN_CODE);
    document.body.classList.toggle("is-event-tab", tab === "event");
    if (window.EventBoard) {
      if (tab === "event") EventBoard.load(ADMIN_CODE);
      else EventBoard.stop();
    }
    if (tab === "sports" && window.SportsCal) SportsCal.render();
    if (tab === "traffic") loadTraffic();
    if (tab === "surveys") loadSurveys();
    if (tab === "announce") loadAnnouncementForm();
    if (tab === "hours") fillHoursForm();
    if (tab === "quote") {
      bindQuoteTab();
      setupQuoteStatic();
      if (!quoteState.current) quoteState.current = quoteQ()?.emptyQuote();
      fillQuoteForm();
    }
    if (tab === "inventory" && window.KitchenInventory) KitchenInventory.render(ADMIN_CODE);
    if (tab === "inventory" && window.__k22NotifRefresh) window.__k22NotifRefresh();
    if (tab === "recipes" && window.KitchenRecipes) renderRecipesTab();
    if (tab === "costing" && window.KitchenRecipes) KitchenRecipes.renderCosting(ADMIN_CODE);
    if (tab === "simulator" && window.KitchenRecipes) KitchenRecipes.renderSimulator(ADMIN_CODE);
    if (tab === "bar") {
      loadOrders(true).then(() => {
        if (window.BarInventory) BarInventory.render();
      });
    }
  }

  function updateSyncLabel() {
    const el = $("#adminSyncLabel");
    if (!el) return;
    const label = window.KitchenStore?.label?.() || "local";
    el.textContent =
      label === "local-server"
        ? "Servidor local"
        : label === "cloud-api"
          ? "Nube (servidor seguro)"
          : label === "cloud-jsonbin"
            ? "Nube (JSONBin)"
            : "Solo este dispositivo";
  }

  function bindDashboard() {
    $$(".admin-nav__btn").forEach((btn) => {
      btn.addEventListener("click", () => setTab(btn.dataset.tab));
    });
    $("#adminLogoutBtn")?.addEventListener("click", logout);
    $("#kitchenRefresh")?.addEventListener("click", () => loadOrders());
    $("#kitchenAlerts")?.addEventListener("click", () => enableKitchenAlerts());
    $("#kitchenShowDone")?.addEventListener("change", () => renderKitchen());
    $("#kitchenPurgeDone")?.addEventListener("click", () => purgeCompletedOrders());
    $("#kitchenAddClose")?.addEventListener("click", () => closeKitchenAddItem());
    $("#kitchenAddOverlay")?.addEventListener("click", (e) => {
      if (e.target === e.currentTarget) closeKitchenAddItem();
    });
    $("#kitchenAddSearch")?.addEventListener("input", (e) => renderKitchenAddList(e.target.value));
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && $("#kitchenAddOverlay")?.classList.contains("is-open")) {
        closeKitchenAddItem();
      }
    });
    $("#announceSave")?.addEventListener("click", saveAnnouncement);
    $$("[data-period]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.reportPeriod = btn.dataset.period || "week";
        $$("[data-period]").forEach((b) =>
          b.classList.toggle("is-period-on", b.dataset.period === state.reportPeriod)
        );
        renderReport();
      });
    });
    $("#reportAptSelect")?.addEventListener("change", () => renderApartmentDetail());
    $("#announceTranslate")?.addEventListener("click", translateEsToEn);
    $("#hoursSave")?.addEventListener("click", saveHours);
    $("#kInvRefresh")?.addEventListener("click", () => window.KitchenInventory?.render(ADMIN_CODE));
    $("#kRecRefresh")?.addEventListener("click", () => renderRecipesTab());
    $("#kRecSearch")?.addEventListener("input", () => renderRecipesTab());
    $("#kCostRefresh")?.addEventListener("click", () => window.KitchenRecipes?.renderCosting(ADMIN_CODE));
    $("#kInvRecvCheck")?.addEventListener("click", () => window.KitchenInventory?.receive(ADMIN_CODE, false));
    $("#kInvRecvApply")?.addEventListener("click", () => window.KitchenInventory?.receive(ADMIN_CODE, true));
    $("#kInvFeedUrl")?.addEventListener("click", async () => {
      try {
        const r = await KitchenStore.kitchenInventoryAction({ action: "feed_url" }, ADMIN_CODE);
        try { await navigator.clipboard.writeText(r.url); toast("Enlace copiado. Úsalo solo en tu Atajo."); } catch { window.prompt("Copia este enlace (solo para tu Atajo):", r.url); }
      } catch {
        toast("No se pudo generar el enlace");
      }
    });
    // vacations: pause / resume the nightly shopping list and the "barra por agotarse" alerts (Mario 2026-12-24)
    const paintNotif = (paused) => {
      const b = $("#kInvNotifPause");
      if (!b) return;
      b.hidden = false;
      b.dataset.paused = paused ? "1" : "";
      b.textContent = paused ? "🔕 Notificaciones en pausa · Reanudar" : "🔔 Pausar notificaciones (vacaciones)";
    };
    window.__k22NotifRefresh = () =>
      KitchenStore.kitchenInventory(ADMIN_CODE)
        .then((r) => r && paintNotif(!!r.notifPaused))
        .catch(() => {});
    $("#kInvNotifPause")?.addEventListener("click", async (e) => {
      const paused = !!e.currentTarget.dataset.paused;
      try {
        const r = await KitchenStore.kitchenInventoryAction({ action: "notif_pause", paused: !paused }, ADMIN_CODE);
        paintNotif(!!r.notifPaused);
        toast(r.notifPaused ? "Notificaciones de inventario en pausa" : "Notificaciones de inventario reanudadas");
      } catch {
        toast("No se pudo cambiar");
      }
    });
    $("#kInvSendList")?.addEventListener("click", async () => {
      try {
        const r = await KitchenStore.kitchenInventoryAction({ action: "send_list" }, ADMIN_CODE);
        toast(`Lista enviada (${r.count || 0} por resurtir)`);
      } catch {
        toast("No se pudo enviar la lista");
      }
    });
    $("#kInvAdd")?.addEventListener("submit", (e) => {
      e.preventDefault();
      window.KitchenInventory?.addFromForm(ADMIN_CODE);
    });
    $("#telegramTestBtn")?.addEventListener("click", async () => {
      const st = $("#telegramTestStatus");
      if (st) st.textContent = "Enviando…";
      const r = await KitchenStore.telegramTest();
      if (st) st.textContent = (r.ok ? "✅ Telegram enviado." : "❌ Telegram: " + (r.description || "No se pudo enviar.")) + (r.ntfy ? " · " + r.ntfy : "");
    });
    $("#hoursForceClosed")?.addEventListener("change", () => {
      if ($("#hoursForceClosed")?.checked) $("#hoursForceOpen").checked = false;
    });
    $("#hoursForceOpen")?.addEventListener("change", () => {
      if ($("#hoursForceOpen")?.checked) $("#hoursForceClosed").checked = false;
    });
    $("#stockFilter")?.addEventListener("input", () => renderStock());
    $("#barInvRefresh")?.addEventListener("click", () => {
      loadOrders(true).then(() => {
        if (window.BarInventory) BarInventory.render();
      });
    });
    $("#catalogFilterAdm")?.addEventListener("input", () => renderCatalog());
    $("#reportRefresh")?.addEventListener("click", () => loadOrders().then(renderReport));
    $("#towerRefresh")?.addEventListener("click", () =>
      loadOrders().then(() => {
        if (!window.TowerMap) return;
        TowerMap.render(state.orders);
        TowerMap.load(ADMIN_CODE);
      })
    );
    $("#trafficRefresh")?.addEventListener("click", () => loadTraffic());
    $("#surveyRefresh")?.addEventListener("click", () => loadSurveys());
    $("#surveyCsv")?.addEventListener("click", () => downloadSurveyCsv());
    $("#surveySelect")?.addEventListener("change", (e) => {
      surveyState.id = e.target.value;
      loadSurveys();
    });
    $("#trafficClear")?.addEventListener("click", () => clearTraffic());
    bindQuoteTab();
  }

  async function bootDashboard() {
    updateSyncLabel();
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      state.alertsOn = true;
      const btn = $("#kitchenAlerts");
      if (btn) btn.textContent = "Alertas ON";
    }
    await loadMenu();
    await Promise.all([loadStock(), loadHours(), loadAnnouncementForm(), loadOrders()]);
    if (window.BarInventory && BarInventory.hydrate) {
      try {
        await BarInventory.hydrate(ADMIN_CODE);
      } catch (_) {}
    }
    renderStock();
    renderCatalog();
    setTab(state.tab || "kitchen");
    startKitchenPoll();
    startAttentionPoll();
  }

  async function init() {
    if (window.KitchenStore) {
      await KitchenStore.init();
    }
    updateSyncLabel();

    $("#gateSubmit")?.addEventListener("click", () => loginWithCode($("#gateCode")?.value));
    $("#gateCode")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        loginWithCode($("#gateCode")?.value);
      }
    });

    bindDashboard();

    if (state.authed) {
      showGate(false);
      await bootDashboard();
    } else {
      showGate(true);
      setTimeout(() => $("#gateCode")?.focus(), 100);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
