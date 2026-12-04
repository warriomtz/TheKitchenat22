/* Event tab (Mario 2026-12-03): pre-paid items for a private event.
   Two views: Cocina (iPad mini, portrait) and Barra (iPad 14", landscape).
   Kitchen/bar items count down to 0 with "−"; kitchen can add extras (charged at the end);
   national beer is a pooled counter that counts UP against the pre-paid total. State lives in /api/event,
   shared by both devices (polled every few seconds). */
(function () {
  "use strict";
  const VIEW_KEY = "k22.eventView";
  const ui = { code: "", ev: null, ok: true, view: "kitchen", inflight: 0, timer: null, bound: false, msg: "" };
  try {
    const v = localStorage.getItem(VIEW_KEY);
    if (v === "bar" || v === "kitchen") ui.view = v;
  } catch {
    /* storage unavailable: default view */
  }
  const root = () => document.getElementById("eventRoot");
  /* always use the code of the current login (it can change after a re-login) */
  const adminCode = () => {
    try {
      return sessionStorage.getItem("kitchen-admin-code") || ui.code;
    } catch {
      return ui.code;
    }
  };
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const pending = (x) => x.total + (x.extra || 0) - x.used;
  const beerUsed = (ev) => ev.beer.brands.reduce((n, b) => n + b.count, 0);

  function tile(side, x) {
    const p = pending(x);
    const all = x.total + (x.extra || 0);
    const done = p <= 0;
    const low = !done && p <= Math.max(1, Math.ceil(all * 0.2));
    const extra = x.extra ? `<span class="ev-tile__extra">+${x.extra} extra</span>` : "";
    return `<div class="ev-tile${done ? " is-done" : low ? " is-low" : ""}">
      <div class="ev-tile__name">${esc(x.name)}${extra}</div>
      <div class="ev-tile__num">${done ? "✓" : p}</div>
      <div class="ev-tile__of">${done ? `Listo · ${all} de ${all}` : `pendientes de ${all}`}</div>
      <button type="button" class="ev-tile__minus" data-ev="use" data-side="${side}" data-id="${esc(x.id)}"${done ? " disabled" : ""} aria-label="Sacar 1 ${esc(x.name)}">−</button>
      <button type="button" class="ev-tile__undo" data-ev="unuse" data-side="${side}" data-id="${esc(x.id)}"${x.used ? "" : " disabled"} aria-label="Deshacer 1 ${esc(x.name)}" title="Deshacer">↺</button>
      ${x.group ? `<span class="ev-tile__tag">${esc(x.group)}</span>` : ""}
    </div>`;
  }

  function extrasLine(ev) {
    const list = ev.kitchen.filter((x) => x.extra).map((x) => `${esc(x.name)} ×${x.extra}`);
    return list.length ? list.join(" · ") : "";
  }

  function beerBanner(ev) {
    const used = beerUsed(ev);
    const over = used - ev.beer.prepaid;
    if (over <= 0) return "";
    return `<div class="ev-alert">⚠️ Cerveza nacional: se pasaron por <strong>${over}</strong> ${over === 1 ? "cerveza" : "cervezas"} (${used} de ${ev.beer.prepaid} pre-pagadas) — cobrar al final</div>`;
  }

  function chargeSummary(ev) {
    const x = extrasLine(ev);
    const over = beerUsed(ev) - ev.beer.prepaid;
    const parts = [];
    if (x) parts.push(`Extras de cocina: ${x}`);
    if (over > 0) parts.push(`Cerveza nacional: ${over} de más`);
    return parts.length ? `<div class="ev-charge"><strong>Por cobrar al final</strong><span>${parts.join("<br>")}</span></div>` : "";
  }

  function kitchenView(ev) {
    const extras = ev.kitchen.filter((x) => x.extraOk);
    return `${beerBanner(ev)}
      <div class="ev-grid ev-grid--kitchen">${ev.kitchen.map((x) => tile("kitchen", x)).join("")}</div>
      <div class="ev-extras">
        <div class="ev-extras__head">Pedido extra <small>se suma a lo pendiente y se cobra al final</small></div>
        <div class="ev-extras__row">${extras
          .map(
            (x) => `<div class="ev-extra">
          <button type="button" class="ev-extra__add" data-ev="extra" data-id="${esc(x.id)}">+1 ${esc(x.name)}</button>
          <button type="button" class="ev-extra__undo" data-ev="unextra" data-id="${esc(x.id)}"${x.extra && pending(x) > 0 ? "" : " disabled"} aria-label="Quitar 1 extra de ${esc(x.name)}">−1</button>
          <span class="ev-extra__n">${x.extra ? `${x.extra} extra` : ""}</span>
        </div>`
          )
          .join("")}</div>
      </div>
      ${chargeSummary(ev)}`;
  }

  function barView(ev) {
    const used = beerUsed(ev);
    const pre = ev.beer.prepaid;
    const over = used - pre;
    const pct = Math.min(100, Math.round((used / pre) * 100));
    const beer = `<section class="ev-beer${over > 0 ? " is-over" : ""}">
      <div class="ev-beer__head">
        <div><h3>Cerveza nacional</h3><small>Suma cada cerveza que salga · ${pre} pre-pagadas entre todas las marcas</small></div>
        <div class="ev-beer__total"><span>${used}</span> / ${pre}${over > 0 ? `<em>+${over} por cobrar</em>` : `<em>quedan ${pre - used}</em>`}</div>
      </div>
      <div class="ev-beer__bar"><i style="width:${pct}%"></i></div>
      <div class="ev-beer__brands">${ev.beer.brands
        .map(
          (b) => `<div class="ev-brand">
          <div class="ev-brand__name">${esc(b.name)}</div>
          <div class="ev-brand__n">${b.count}</div>
          <button type="button" class="ev-brand__plus" data-ev="beer" data-id="${esc(b.id)}" aria-label="Sumar 1 ${esc(b.name)}">+</button>
          <button type="button" class="ev-tile__undo" data-ev="unbeer" data-id="${esc(b.id)}"${b.count ? "" : " disabled"} aria-label="Deshacer 1 ${esc(b.name)}" title="Deshacer">↺</button>
        </div>`
        )
        .join("")}</div>
    </section>`;
    return `${beerBanner(ev)}
      <div class="ev-bar-layout">
        <div class="ev-grid ev-grid--bar">${ev.bar.map((x) => tile("bar", x)).join("")}</div>
        ${beer}
      </div>
      ${chargeSummary(ev)}`;
  }

  function render() {
    const el = root();
    if (!el) return;
    bind(el);
    const ev = ui.ev;
    const switcher = `<div class="ev-switch" role="tablist">
      <button type="button" class="ev-switch__btn${ui.view === "kitchen" ? " is-on" : ""}" data-ev-view="kitchen">🍳 Cocina</button>
      <button type="button" class="ev-switch__btn${ui.view === "bar" ? " is-on" : ""}" data-ev-view="bar">🍸 Barra</button>
      <span class="ev-status">${ui.ok ? "" : `⚠️ Sin conexión, reintentando… <small>(${esc(ui.err || "")})</small> <button type="button" class="ev-retry" data-ev-retry>Reintentar</button>`}</span>
    </div>`;
    if (!ev) {
      el.innerHTML = switcher + `<p class="ev-empty">${ui.ok ? "Cargando…" : "No se pudo cargar el evento."}</p>`;
      return;
    }
    el.className = `ev-root ev-root--${ui.view}`;
    el.innerHTML =
      switcher +
      (ui.view === "bar" ? barView(ev) : kitchenView(ev)) +
      `<div class="ev-foot"><button type="button" class="ev-reset" data-ev="reset">Reiniciar evento (todo a cero)</button></div>`;
  }

  function bind(el) {
    if (ui.bound) return;
    ui.bound = true;
    el.addEventListener("click", (e) => {
      if (e.target.closest("[data-ev-retry]")) {
        load();
        return;
      }
      const v = e.target.closest("[data-ev-view]");
      if (v) {
        ui.view = v.dataset.evView;
        try {
          localStorage.setItem(VIEW_KEY, ui.view);
        } catch {
          /* ignore */
        }
        render();
        return;
      }
      const b = e.target.closest("[data-ev]");
      if (!b || b.disabled) return;
      const action = b.dataset.ev;
      if (action === "reset" && !window.confirm("¿Reiniciar el evento? Todos los contadores regresan a su cantidad inicial (cocina, barra y cerveza nacional).")) return;
      act({ action, id: b.dataset.id, side: b.dataset.side });
    });
  }

  /* optimistic: apply locally, then let the server answer win */
  function applyLocal(p) {
    const ev = ui.ev;
    if (!ev) return;
    const list = p.side === "bar" ? ev.bar : ev.kitchen;
    const x = list.find((y) => y.id === p.id);
    const b = ev.beer.brands.find((y) => y.id === p.id);
    if (p.action === "use" && x && pending(x) > 0) x.used++;
    else if (p.action === "unuse" && x && x.used > 0) x.used--;
    else if (p.action === "extra" && x) x.extra = (x.extra || 0) + 1;
    else if (p.action === "unextra" && x && x.extra > 0 && pending(x) > 0) x.extra--;
    else if (p.action === "beer" && b) b.count++;
    else if (p.action === "unbeer" && b && b.count > 0) b.count--;
  }

  async function act(p) {
    applyLocal(p);
    render();
    ui.inflight++;
    try {
      const d = await KitchenStore.eventAction(p, adminCode());
      ui.ok = true;
      if (--ui.inflight === 0 && d && d.event) ui.ev = d.event;
    } catch {
      ui.inflight--;
      ui.ok = false;
      await load();
    }
    render();
  }

  async function load(code) {
    if (code) ui.code = code;
    if (!window.KitchenStore || !KitchenStore.eventView) return;
    if (ui.inflight) return;
    try {
      const d = await KitchenStore.eventView(adminCode());
      if (ui.inflight) return;
      ui.ev = d && d.event;
      ui.ok = true;
      ui.err = "";
    } catch (err) {
      ui.ok = false;
      ui.err = (err && err.message) || "";
    }
    render();
  }

  function start(code) {
    load(code);
    stop();
    ui.timer = setInterval(() => {
      const panel = document.getElementById("tab-event");
      if (!panel || panel.hidden || document.hidden) return;
      load();
    }, 4000);
  }
  function stop() {
    if (ui.timer) clearInterval(ui.timer);
    ui.timer = null;
  }

  window.EventBoard = { load: start, stop, render };
})();
