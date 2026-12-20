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

  /* prep checklist item (event 18 dic): tap ✓ when it is ready; items with 2 (ensaladas, tablas) count down */
  function checkTile(x) {
    const p = pending(x);
    const done = p <= 0;
    const multi = x.total > 1;
    return `<div class="ev-tile ev-check${done ? " is-done" : ""}">
      <div class="ev-tile__name">${esc(x.name)}</div>
      ${x.detail ? `<div class="ev-check__detail">${esc(x.detail)}</div>` : ""}
      <div class="ev-tile__of">${done ? "✓ Listo" : multi ? `faltan ${p} de ${x.total}` : "Pendiente"}</div>
      <button type="button" class="ev-check__btn" data-ev="use" data-side="kitchen" data-id="${esc(x.id)}"${done ? " disabled" : ""}>${done ? "✓ Listo" : multi ? "✓ 1 lista" : "✓ Listo"}</button>
      <button type="button" class="ev-tile__undo" data-ev="unuse" data-side="kitchen" data-id="${esc(x.id)}"${x.used ? "" : " disabled"} aria-label="Deshacer ${esc(x.name)}" title="Deshacer">↺</button>
    </div>`;
  }

  function eventHead(ev, unit) {
    if (!ev.title && !ev.info) return "";
    const items = ev.kitchen || [];
    const ready = items.filter((x) => pending(x) <= 0).length;
    let left = "";
    const verb = ev.serveAt ? "se sirve" : "inicia";
    const at = Date.parse(ev.serveAt || ev.startAt || "");
    if (Number.isFinite(at)) {
      const m = Math.round((at - Date.now()) / 60000);
      const hhmm = new Date(at).toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit", timeZone: "America/Mexico_City" });
      left = m > 0 ? ` · ${verb} ${hhmm} · faltan ${m >= 60 ? `${Math.floor(m / 60)} h ` : ""}${m % 60} min` : ` · ${verb} ${hhmm}`;
    }
    const checklist = items.some((x) => x.check);
    const prog = checklist
      ? `${ready} de ${items.length} listos`
      : `${items.reduce((a, x) => a + Math.min(x.used, x.total + (x.extra || 0)), 0)} de ${items.reduce((a, x) => a + x.total + (x.extra || 0), 0)} ${unit || "porciones servidas"}`;
    return `<div class="ev-head"><strong>${esc(ev.title || "Evento")}</strong> <span>${esc(left ? `${ev.info || ""}${left}` : ev.info || "")}</span><em>${prog}</em></div>`;
  }

  /* counted up, no limit (Aperol, café — event 19 dic) */
  function openTile(side, x) {
    return `<div class="ev-tile ev-open">
      <div class="ev-tile__name">${esc(x.name)}</div>
      <div class="ev-tile__num">${x.used}</div>
      <div class="ev-tile__of">${x.used === 1 ? "servido" : "servidos"}</div>
      <button type="button" class="ev-open__plus" data-ev="use" data-side="${side}" data-id="${esc(x.id)}" aria-label="Sumar 1 ${esc(x.name)}">+1</button>
      <button type="button" class="ev-tile__undo" data-ev="unuse" data-side="${side}" data-id="${esc(x.id)}"${x.used ? "" : " disabled"} aria-label="Deshacer 1 ${esc(x.name)}" title="Deshacer">↺</button>
    </div>`;
  }

  function tile(side, x) {
    if (x.check) return checkTile(x);
    if (x.open) return openTile(side, x);
    if (x.sku) return stockTile(x);
    const p = pending(x);
    const all = x.total + (x.extra || 0);
    if (x.allowOver && p <= 0) {
      return `<div class="ev-tile is-over">
      <div class="ev-tile__name">${esc(x.name)}</div>
      <div class="ev-tile__num">${p < 0 ? `+${-p}` : "✓"}</div>
      <div class="ev-tile__of">${p < 0 ? `de más${x.overCharge ? " (por cobrar)" : ""} · ${x.used} servidas, ${all} pre-pagadas` : `Pre-pagadas completas · ${all} de ${all}`}</div>
      <button type="button" class="ev-tile__minus" data-ev="use" data-side="${side}" data-id="${esc(x.id)}" aria-label="Servir 1 más de ${esc(x.name)}">−</button>
      <button type="button" class="ev-tile__undo" data-ev="unuse" data-side="${side}" data-id="${esc(x.id)}" aria-label="Deshacer 1 ${esc(x.name)}" title="Deshacer">↺</button>
    </div>`;
    }
    const done = p <= 0;
    const low = !done && p <= Math.max(1, Math.ceil(all * 0.2));
    const extra = x.extra ? `<span class="ev-tile__extra">+${x.extra} extra</span>` : "";
    return `<div class="ev-tile${done ? " is-done" : low ? " is-low" : ""}${x.charge ? " is-stock" : ""}">
      <div class="ev-tile__name">${esc(x.name)}${extra}</div>
      <div class="ev-tile__num">${done ? "✓" : p}</div>
      <div class="ev-tile__of">${
        x.charge ? (done ? `Agotada · se vendieron ${all}` : `quedan de ${all}`) : done ? `Listo · ${all} de ${all}` : `pendientes de ${all}`
      }</div>
      <button type="button" class="ev-tile__minus" data-ev="use" data-side="${side}" data-id="${esc(x.id)}"${done ? " disabled" : ""} aria-label="Sacar 1 ${esc(x.name)}">−</button>
      <button type="button" class="ev-tile__undo" data-ev="unuse" data-side="${side}" data-id="${esc(x.id)}"${x.used ? "" : " disabled"} aria-label="Deshacer 1 ${esc(x.name)}" title="Deshacer">↺</button>
      ${x.group ? `<span class="ev-tile__tag">${esc(x.group)}</span>` : ""}
    </div>`;
  }

  /* bar item tied to the real bar inventory: shows what is left in stock right now */
  function stockTile(x) {
    const tracked = x.stock != null;
    const q = tracked ? Math.max(0, Math.floor(x.stock)) : null;
    const empty = tracked && q <= 0;
    const low = tracked && !empty && q <= 5;
    return `<div class="ev-tile is-stock${empty ? " is-empty" : low ? " is-low" : ""}">
      <div class="ev-tile__name">${esc(x.name)}</div>
      <div class="ev-tile__num">${tracked ? q : "—"}</div>
      <div class="ev-tile__of">${tracked ? (empty ? "Sin inventario" : "en inventario") : "sin conteo en Bar"}${x.used ? ` · vendidas ${x.used}` : ""}</div>
      <button type="button" class="ev-tile__minus" data-ev="use" data-side="bar" data-id="${esc(x.id)}"${empty ? " disabled" : ""} aria-label="Vender 1 ${esc(x.name)}">−</button>
      <button type="button" class="ev-tile__undo" data-ev="unuse" data-side="bar" data-id="${esc(x.id)}"${x.used ? "" : " disabled"} aria-label="Deshacer 1 ${esc(x.name)}" title="Deshacer">↺</button>
    </div>`;
  }

  function extrasLine(ev) {
    const list = ev.kitchen.filter((x) => x.extra).map((x) => `${esc(x.name)} ×${x.extra}`);
    return list.length ? list.join(" · ") : "";
  }

  function beerBanner(ev) {
    if (!ev.beer.brands.length) return "";
    const used = beerUsed(ev);
    const over = used - ev.beer.prepaid;
    if (over <= 0) return "";
    return `<div class="ev-alert">⚠️ Cerveza nacional: se pasaron por <strong>${over}</strong> ${over === 1 ? "cerveza" : "cervezas"} (${used} de ${ev.beer.prepaid} pre-pagadas) — cobrar al final</div>`;
  }

  /* ===================== Per-person tabs (each guest pays their own beers) ===================== */
  const money = (n) => "$" + Math.round(n).toLocaleString("es-MX");
  const tabTotal = (t) => t.lines.reduce((a, l) => a + (Number(l.price) || 0), 0);

  function tabLines(t) {
    const by = {};
    t.lines.forEach((l) => (by[l.name] = (by[l.name] || 0) + 1));
    return Object.entries(by)
      .map(([n, c]) => `${c} ${esc(n)}`)
      .join(" · ");
  }

  function tabsBox(ev) {
    const tabs = ev.tabs || [];
    const open = tabs.filter((t) => !t.paid);
    const paid = tabs.filter((t) => t.paid);
    const owed = open.reduce((a, t) => a + tabTotal(t), 0);
    const paidSum = paid.reduce((a, t) => a + tabTotal(t), 0);
    const row = (t) => `<li class="ev-tab${t.paid ? " is-paid" : ""}">
        <div class="ev-tab__top"><strong>${esc(t.name)}</strong><span class="ev-tab__amt">${money(tabTotal(t))}</span></div>
        <div class="ev-tab__detail">${t.lines.length ? `${t.lines.length} ${t.lines.length === 1 ? "cerveza" : "cervezas"} · ${tabLines(t)}` : "Sin consumo"}</div>
        <div class="ev-tab__btns">${
          t.paid
            ? `<button type="button" data-tab-act="unpay" data-id="${esc(t.id)}">Reabrir</button>`
            : `${t.lines.length ? `<button type="button" data-tab-act="undo" data-id="${esc(t.id)}" data-item="${esc(t.lines[t.lines.length - 1].item)}">↺ Quitar última</button>` : `<button type="button" data-tab-act="delete" data-id="${esc(t.id)}">Borrar</button>`}
               <button type="button" class="ev-tab__pay" data-tab-act="pay" data-id="${esc(t.id)}"${t.lines.length ? "" : " disabled"}>✓ Pagada</button>`
        }</div>
      </li>`;
    return `<section class="ev-tabs">
      <div class="ev-tabs__head">
        <div><h3>Cuentas</h3><small>Precio de menú · ${money(ev.beerPrice || 0)} cerveza · ${money(((ev.bar || []).find((b) => b.sku === "b-beer-heineken") || {}).price || 65)} Heineken 0.0%</small></div>
        <button type="button" class="ev-tabs__new" data-tab-act="new">+ Nueva cuenta</button>
      </div>
      <div class="ev-tabs__owed"><span>${money(owed)}</span>por cobrar · ${open.length} ${open.length === 1 ? "cuenta abierta" : "cuentas abiertas"}</div>
      <ul class="ev-tabs__list">${open.length ? open.map(row).join("") : `<li class="ev-empty">Abre una cuenta por persona con “+ Nueva cuenta”.</li>`}</ul>
      ${paid.length ? `<details class="ev-tabs__paid"><summary>Cobradas (${paid.length}) · ${money(paidSum)}</summary><ul class="ev-tabs__list">${paid.map(row).join("")}</ul></details>` : ""}
    </section>`;
  }

  /* picker: who is this beer for? (lives on <body> so polling re-renders don't close it) */
  function pickTab(itemId) {
    const ev = ui.ev;
    const x = ev.bar.find((b) => b.id === itemId);
    const open = (ev.tabs || []).filter((t) => !t.paid);
    const el = document.createElement("div");
    el.className = "ev-pick";
    el.innerHTML = `<div class="ev-pick__card">
      <h3>¿Para quién es la ${esc(x ? x.name : "cerveza")}?</h3>
      <div class="ev-pick__grid">
        ${open.map((t) => `<button type="button" data-pick="${esc(t.id)}"><strong>${esc(t.name)}</strong><small>${t.lines.length} · ${money(tabTotal(t))}</small></button>`).join("")}
        <button type="button" class="ev-pick__new" data-pick="__new">+ Nueva cuenta</button>
      </div>
      <button type="button" class="ev-pick__cancel" data-pick="__cancel">Cancelar</button>
    </div>`;
    document.body.appendChild(el);
    el.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-pick]");
      if (!b && e.target !== el) return;
      const v = b ? b.dataset.pick : "__cancel";
      if (v === "__cancel") return el.remove();
      let tabId = v;
      if (v === "__new") {
        const name = (window.prompt("Nombre de la persona (o depto):") || "").trim();
        if (!name) return;
        const before = new Set((ui.ev.tabs || []).map((t) => t.id));
        try {
          const d = await KitchenStore.eventAction({ action: "tabOpen", name }, adminCode());
          if (d && d.event) ui.ev = d.event;
        } catch {
          return;
        }
        const nt = (ui.ev.tabs || []).find((t) => !before.has(t.id));
        if (!nt) return;
        tabId = nt.id;
      }
      el.remove();
      act({ action: "use", side: "bar", id: itemId, tabId });
    });
  }

  async function tabAction(kind, id, item) {
    let p = null;
    if (kind === "new") {
      const name = (window.prompt("Nombre de la persona (o depto):") || "").trim();
      if (!name) return;
      p = { action: "tabOpen", name };
    } else if (kind === "pay") p = { action: "tabPaid", id, paid: true };
    else if (kind === "unpay") p = { action: "tabPaid", id, paid: false };
    else if (kind === "delete") p = { action: "tabDelete", id };
    else if (kind === "undo") return act({ action: "unuse", side: "bar", id: item, tabId: id });
    if (!p) return;
    try {
      const d = await KitchenStore.eventAction(p, adminCode());
      if (d && d.event) ui.ev = d.event;
      ui.ok = true;
    } catch (err) {
      ui.ok = false;
      ui.err = (err && err.message) || "";
    }
    render();
  }

  function soldBox(ev) {
    if (ev.barSummary === "consumo") {
      // beers, Aperol and coffee are charged apart at menu price; the wine glasses are included (event 19 dic)
      const over = (x) => Math.max(0, x.used - x.total - (x.extra || 0));
      const ch = ev.bar
        .filter((x) => (x.charge && x.used) || (x.overCharge && over(x)))
        .map((x) => (x.charge ? x : { ...x, used: over(x), name: `${x.name} de más` }));
      const total = ch.reduce((a, x) => a + x.used * (Number(x.price) || 0), 0);
      const wine = ev.bar.filter((x) => !x.charge && x.used).map((x) => (x.overCharge ? { ...x, used: Math.min(x.used, x.total + (x.extra || 0)) } : x));
      return `<section class="ev-sold">
      <div class="ev-sold__head">🧾 Por cobrar aparte</div>
      <div class="ev-sold__num">${money(total)}<small>precio de menú</small></div>
      <div class="ev-sold__list">${
        ch.length ? ch.map((x) => `<span><b>${x.used}</b> ${esc(x.name)} · ${money(x.used * (Number(x.price) || 0))}</span>`).join("") : `<span class="ev-sold__none">Aún no sale nada por cobrar</span>`
      }</div>
      ${wine.length ? `<div class="ev-sold__list ev-sold__incl"><small>Pre-pagado:</small>${wine.map((x) => `<span><b>${x.used}</b> ${esc(x.name)}</span>`).join("")}</div>` : ""}
    </section>`;
    }
    const sold = ev.bar.filter((x) => x.charge);
    if (!sold.length) return "";
    const n = sold.reduce((a, x) => a + x.used, 0);
    const parts = sold.filter((x) => x.used).map((x) => `<span><b>${x.used}</b> ${esc(x.name)}</span>`);
    return `<section class="ev-sold">
      <div class="ev-sold__head">🧾 Por cobrar al final</div>
      <div class="ev-sold__num">${n}<small>${n === 1 ? "cerveza" : "cervezas"}</small></div>
      <div class="ev-sold__list">${parts.length ? parts.join("") : `<span class="ev-sold__none">Aún no sale ninguna</span>`}</div>
    </section>`;
  }

  function chargeSummary(ev) {
    const x = extrasLine(ev);
    const over = ev.beer.brands.length ? beerUsed(ev) - ev.beer.prepaid : 0;
    const parts = [];
    if (x) parts.push(`Extras de cocina: ${x}`);
    if (over > 0) parts.push(`Cerveza nacional: ${over} de más`);
    return parts.length ? `<div class="ev-charge"><strong>Por cobrar al final</strong><span>${parts.join("<br>")}</span></div>` : "";
  }

  function kitchenView(ev) {
    const extras = ev.kitchen.filter((x) => x.extraOk);
    return `${eventHead(ev)}${beerBanner(ev)}
      <div class="ev-grid ev-grid--kitchen">${ev.kitchen.map((x) => tile("kitchen", x)).join("")}</div>
      ${extras.length ? `<div class="ev-extras">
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
      </div>` : ""}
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
    if (!ev.beer.brands.length) {
      // à la carte: stock per brand counting down + what to charge at the end
      return `${eventHead({ ...ev, kitchen: ev.bar.filter((x) => !x.sku && !x.open && x.total) }, "copas de vino servidas")}<div class="ev-bar-solo">
        <div class="ev-grid ev-grid--bar ev-grid--solo">${ev.bar.map((x) => tile("bar", x)).join("")}</div>
        ${ev.tabsOn ? tabsBox(ev) : soldBox(ev)}
      </div>`;
    }
    return `${beerBanner(ev)}
      <div class="ev-bar-layout">
        <div class="ev-grid ev-grid--bar">${ev.bar.map((x) => tile("bar", x)).join("")}</div>
        ${beer}
      </div>
      ${chargeSummary(ev)}`;
  }

  /* ===================== Giveaway (posada) ===================== */
  const giveLeft = (ev) => Math.max(0, ev.give.total - ev.give.claims.length);
  const fmtTime = (iso) => {
    try {
      return new Date(iso).toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" });
    } catch {
      return "";
    }
  };

  const fmtDay = (iso) => {
    try {
      return new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short" });
    } catch {
      return "";
    }
  };

  function giveAdminView(ev) {
    const g = ev.give;
    const left = giveLeft(ev);
    const rows = g.claims
      .slice()
      .reverse()
      .map((c) => {
        const h = c.hist || {};
        const n = (h.orders || 0) + (h.visits || 0);
        const tag = h.known
          ? `<span class="ev-give__tag is-client">Cliente · ${n} ${n === 1 ? "pedido" : "pedidos"}${h.last ? ` · último ${esc(fmtDay(h.last))}` : ""}</span>`
          : `<span class="ev-give__tag is-new">🆕 Primera vez · dale imán 🧲</span>`;
        const who = h.name ? `<em>${esc(h.name)}</em>` : "";
        const vac = h.vacant ? `<span class="ev-give__tag is-warn">marcado vacío en Torre</span>` : "";
        return `<li class="${h.known ? "is-client" : "is-new"}"><strong>${esc(c.apt)}</strong>
          <div class="ev-give__who">${tag}${vac}${who}</div>
          <span class="ev-give__time">${esc(fmtTime(c.at))}</span>
          <button type="button" class="ev-give__undo" data-give="unclaim" data-id="${esc(c.id)}">↺ quitar</button></li>`;
      })
      .join("");
    const sm = g.summary || { known: 0, fresh: 0 };
    return `<div class="ev-give">
      <div class="ev-give__top">
        <div><h3>🎄 ${esc(g.title || "Posada")} · cervezas de regalo</h3>
          <small>Cada residente escribe su departamento en el iPad${g.onePerApt ? " · una por departamento" : ""}</small></div>
        <button type="button" class="ev-give__open" data-kiosk-open>▶︎ Abrir pantalla para residentes</button>
      </div>
      <div class="ev-give__stats">
        <div><span>${left}</span>quedan</div>
        <div><span>${g.claims.length}</span>entregadas</div>
        <div><span>${g.total}</span>en total</div>
      </div>
      ${
        g.claims.length
          ? `<div class="ev-give__mix"><div class="is-client"><span>${sm.known}</span>ya eran clientes</div><div class="is-new"><span>${sm.fresh}</span>primera vez · imanes por dar 🧲</div></div>`
          : ""
      }
      <div class="ev-give__cols">
        <div class="ev-give__list"><h4>Entregadas</h4>${rows ? `<ol>${rows}</ol>` : `<p class="ev-empty">Aún nadie.</p>`}</div>
        <div class="ev-give__cfg"><h4>Ajustes</h4>
          <label>Cervezas en total <input type="number" min="1" max="999" id="evGiveTotal" value="${g.total}"></label>
          <label class="ev-give__chk"><input type="checkbox" id="evGiveOne"${g.onePerApt ? " checked" : ""}> Una por departamento</label>
          <button type="button" class="ev-retry" data-give="save">Guardar ajustes</button>
          <hr>
          <button type="button" class="ev-reset" data-give="restart">Reiniciar entregas (todo a ${g.total})</button>
          <button type="button" class="ev-reset" data-give="normal">Volver al evento de cocina/barra</button>
        </div>
      </div>
    </div>`;
  }

  async function giveAction(kind, id) {
    let p = null;
    if (kind === "unclaim") p = { action: "unclaim", id };
    else if (kind === "save")
      p = { action: "giveSetup", total: document.getElementById("evGiveTotal").value, onePerApt: document.getElementById("evGiveOne").checked };
    else if (kind === "restart") {
      if (!window.confirm("¿Reiniciar las entregas? Se borra la lista de departamentos y el contador regresa al total.")) return;
      p = { action: "giveSetup", resetClaims: true };
    } else if (kind === "normal") {
      if (!window.confirm("¿Regresar a la vista de evento de cocina y barra?")) return;
      p = { action: "modeNormal" };
    }
    if (!p) return;
    try {
      const d = await KitchenStore.eventAction(p, adminCode());
      if (d && d.event) ui.ev = d.event;
      ui.ok = true;
    } catch (err) {
      ui.ok = false;
      ui.err = (err && err.message) || "";
    }
    render();
  }

  /* —— Kiosk: full-screen page for residents (covers the whole admin) —— */
  const KIOSK_KEY = "k22.kiosk";
  const kiosk = { el: null, typed: "", busy: false, msgTimer: null, taps: [] };
  const BEER = "🍺";

  function kioskOpen() {
    if (kiosk.el) return;
    try {
      sessionStorage.setItem(KIOSK_KEY, "1");
    } catch {
      /* ignore */
    }
    const el = document.createElement("div");
    el.className = "kiosk";
    el.innerHTML = `
      <div class="kiosk__picado" aria-hidden="true">${Array.from({ length: 18 }, (_, i) => `<i style="--i:${i}"></i>`).join("")}</div>
      <div class="kiosk__lights" aria-hidden="true">${Array.from({ length: 22 }, (_, i) => `<b style="--i:${i}"></b>`).join("")}</div>
      <header class="kiosk__head">
        <img class="kiosk__logo" src="assets/logo-trim.png" alt="The Kitchen at 22" data-kiosk-logo>
        <p class="kiosk__tag">¡Feliz posada! · Gracias por su preferencia</p>
      </header>
      <main class="kiosk__main">
        <section class="kiosk__count">
          <div class="kiosk__label">Cervezas de regalo</div>
          <div class="kiosk__num" data-k="num">0</div>
          <div class="kiosk__sub" data-k="sub"></div>
          <div class="kiosk__mugs" data-k="mugs"></div>
        </section>
        <section class="kiosk__pad">
          <div class="kiosk__label">Escribe tu departamento</div>
          <div class="kiosk__display" data-k="display"><span class="kiosk__ph">Ej. 2504</span></div>
          <div class="kiosk__keys">
            ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button type="button" data-key="${n}">${n}</button>`).join("")}
            <button type="button" data-key="del" class="kiosk__key--alt" aria-label="Borrar">⌫</button>
            <button type="button" data-key="0">0</button>
            <button type="button" data-key="clr" class="kiosk__key--alt">Borrar</button>
          </div>
          <button type="button" class="kiosk__go" data-key="go">${BEER} ¡Quiero mi cerveza!</button>
        </section>
      </main>
      <div class="kiosk__msg" data-k="msg" hidden></div>`;
    document.body.appendChild(el);
    document.body.classList.add("is-kiosk");
    kiosk.el = el;
    kiosk.typed = "";
    el.addEventListener("click", kioskClick);
    const fs = el.requestFullscreen || el.webkitRequestFullscreen;
    if (fs) {
      try {
        const r = fs.call(document.documentElement);
        if (r && r.catch) r.catch(() => {});
      } catch {
        /* not allowed: stays as a full-window overlay */
      }
    }
    kioskUpdate();
  }

  function kioskClose() {
    if (!kiosk.el) return;
    kiosk.el.remove();
    kiosk.el = null;
    document.body.classList.remove("is-kiosk");
    try {
      sessionStorage.removeItem(KIOSK_KEY);
    } catch {
      /* ignore */
    }
    const ex = document.exitFullscreen || document.webkitExitFullscreen;
    if (ex && (document.fullscreenElement || document.webkitFullscreenElement)) {
      try {
        const r = ex.call(document);
        if (r && r.catch) r.catch(() => {});
      } catch {
        /* ignore */
      }
    }
    render();
  }

  function kioskUpdate() {
    if (!kiosk.el || !ui.ev || !ui.ev.give) return;
    const g = ui.ev.give;
    const left = giveLeft(ui.ev);
    const q = (k) => kiosk.el.querySelector(`[data-k="${k}"]`);
    q("num").textContent = left;
    q("sub").textContent = left === 0 ? "¡Se acabaron!" : `disponibles de ${g.total}`;
    q("mugs").innerHTML = Array.from({ length: g.total }, (_, i) => `<span class="${i < left ? "" : "is-gone"}">${BEER}</span>`).join("");
    kiosk.el.classList.toggle("is-soldout", left === 0);
    const d = q("display");
    d.innerHTML = kiosk.typed ? esc(kiosk.typed) : `<span class="kiosk__ph">Ej. 2504</span>`;
    kiosk.el.querySelector('[data-key="go"]').disabled = kiosk.busy || left === 0 || kiosk.typed.length !== 4;
  }

  function kioskMsg(html, kind, ms) {
    const m = kiosk.el && kiosk.el.querySelector('[data-k="msg"]');
    if (!m) return;
    m.className = `kiosk__msg kiosk__msg--${kind}`;
    m.innerHTML = html;
    m.hidden = false;
    clearTimeout(kiosk.msgTimer);
    kiosk.msgTimer = setTimeout(() => {
      m.hidden = true;
    }, ms || 3500);
  }

  async function kioskClick(e) {
    const m = e.target.closest('[data-k="msg"]');
    if (m) {
      m.hidden = true;
      return;
    }
    if (e.target.closest("[data-kiosk-logo]")) {
      // staff exit: tap the logo 5 times quickly, then enter the admin code
      const now = Date.now();
      kiosk.taps = kiosk.taps.filter((t) => now - t < 3000).concat(now);
      if (kiosk.taps.length >= 5) {
        kiosk.taps = [];
        const c = window.prompt("Código de staff para salir de la pantalla:");
        if (c != null && c.trim() && c.trim() === String(adminCode() || "").trim()) kioskClose();
      }
      return;
    }
    const k = e.target.closest("[data-key]");
    if (!k || k.disabled || kiosk.busy) return;
    const key = k.dataset.key;
    if (/^\d$/.test(key)) {
      if (kiosk.typed.length < 4) kiosk.typed += key;
    } else if (key === "del") kiosk.typed = kiosk.typed.slice(0, -1);
    else if (key === "clr") kiosk.typed = "";
    else if (key === "go") return kioskClaim();
    kioskUpdate();
  }

  async function kioskClaim() {
    const apt = kiosk.typed;
    if (window.TowerMap && TowerMap.parseApt && TowerMap.parseApt(apt) !== apt) {
      kioskMsg(`Mmm… el <strong>${esc(apt)}</strong> no es un departamento de la torre.<br><small>Revisa el número e inténtalo otra vez.</small>`, "warn");
      return;
    }
    kiosk.busy = true;
    kioskUpdate();
    try {
      const d = await KitchenStore.eventAction({ action: "claim", apt }, adminCode());
      if (d && d.event) ui.ev = d.event;
      kiosk.typed = "";
      kioskMsg(`<div class="kiosk__cheers">${BEER}</div>¡Salud, depto <strong>${esc(apt)}</strong>!<br><small>Pasa a la barra por tu cerveza</small>`, "ok", 4500);
    } catch (err) {
      const code = (err && err.message) || "";
      if (code === "already") kioskMsg(`El depto <strong>${esc(apt)}</strong> ya recibió su cerveza ${BEER}<br><small>¡Gracias por venir!</small>`, "warn");
      else if (code === "sold_out") kioskMsg(`¡Se acabaron las cervezas de regalo!<br><small>Gracias por su preferencia</small>`, "warn");
      else if (code === "bad_apt") kioskMsg(`Ese número no es un departamento válido.`, "warn");
      else kioskMsg(`Sin conexión, inténtalo otra vez en un momento.`, "warn");
      load();
    }
    kiosk.busy = false;
    kioskUpdate();
  }

  function render() {
    const el = root();
    if (!el) return;
    bind(el);
    const ev = ui.ev;
    const switcher = `<div class="ev-switch" role="tablist">
      <button type="button" class="ev-switch__btn${ui.view === "kitchen" ? " is-on" : ""}" data-ev-view="kitchen">🍳 Cocina</button>
      ${ev && ev.noBar ? "" : `<button type="button" class="ev-switch__btn${ui.view === "bar" ? " is-on" : ""}" data-ev-view="bar">🍸 Barra</button>`}
      <span class="ev-status">${ui.ok ? "" : `⚠️ Sin conexión, reintentando… <small>(${esc(ui.err || "")})</small> <button type="button" class="ev-retry" data-ev-retry>Reintentar</button>`}</span>
    </div>`;
    if (!ev) {
      el.innerHTML = switcher + `<p class="ev-empty">${ui.ok ? "Cargando…" : "No se pudo cargar el evento."}</p>`;
      return;
    }
    if (ev.mode === "giveaway" && ev.give) {
      el.className = "ev-root ev-root--give";
      el.innerHTML = giveAdminView(ev);
      kioskUpdate();
      return;
    }
    const view = ev.noBar ? "kitchen" : ui.view;
    el.className = `ev-root ev-root--${view}`;
    el.innerHTML =
      switcher +
      (view === "bar" ? barView(ev) : kitchenView(ev)) +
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
      if (e.target.closest("[data-kiosk-open]")) {
        kioskOpen();
        return;
      }
      const g = e.target.closest("[data-give]");
      if (g) {
        giveAction(g.dataset.give, g.dataset.id);
        return;
      }
      const ta = e.target.closest("[data-tab-act]");
      if (ta && !ta.disabled) {
        tabAction(ta.dataset.tabAct, ta.dataset.id, ta.dataset.item);
        return;
      }
      const b = e.target.closest("[data-ev]");
      if (!b || b.disabled) return;
      const action = b.dataset.ev;
      if (action === "use" && b.dataset.side === "bar" && ui.ev && ui.ev.tabsOn) {
        const bx = ui.ev.bar.find((y) => y.id === b.dataset.id);
        if (bx && bx.sku) {
          pickTab(b.dataset.id);
          return;
        }
      }
      if (action === "reset" && !window.confirm("¿Reiniciar el evento? Todos los contadores regresan a su cantidad inicial y se borran las cuentas de barra.")) return;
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
    if (p.action === "use" && x && x.sku) {
      x.used++;
      if (x.stock != null) x.stock = Math.max(0, x.stock - 1);
    } else if (p.action === "unuse" && x && x.sku && x.used > 0) {
      x.used--;
      if (x.stock != null) x.stock += 1;
    } else if (p.action === "use" && x && pending(x) > 0) x.used++;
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
      if (!kiosk.el && (!panel || panel.hidden)) return;
      if (document.hidden) return;
      load();
    }, 4000);
  }
  function stop() {
    if (ui.timer) clearInterval(ui.timer);
    ui.timer = null;
  }

  function stopUnlessKiosk() {
    if (!kiosk.el) stop();
  }

  /* an accidental reload keeps the residents' screen up (never shows the admin underneath) */
  try {
    if (sessionStorage.getItem(KIOSK_KEY) === "1" && sessionStorage.getItem("kitchen-admin-code")) {
      const reopen = () => {
        kioskOpen();
        start(sessionStorage.getItem("kitchen-admin-code"));
      };
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", reopen);
      else reopen();
    }
  } catch {
    /* ignore */
  }

  window.EventBoard = { load: start, stop: stopUnlessKiosk, render };
})();
