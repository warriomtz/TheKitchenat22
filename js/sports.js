/**
 * Deportes — calendario de eventos deportivos del mes (NFL, NBA, F1, Liga MX, béisbol).
 * Todos los horarios están en hora de Guadalajara (UTC-6, sin horario de verano).
 * Para actualizar o agregar eventos, edita la lista EVENTS de abajo.
 *   d      fecha "AAAA-MM-DD"            to     (opcional) último día si dura varios días
 *   t      hora "HH:MM" en 24 h o null    s      nfl | nba | f1 | mx | mlb
 *   approx true = hora convertida de otra zona o sin confirmar al 100 %
 */
(function () {
  "use strict";

  const MONTH = { y: 2026, m: 12 };

  const SPORTS = {
    nfl: { label: "NFL", icon: "🏈" },
    nba: { label: "NBA", icon: "🏀" },
    f1: { label: "F1", icon: "🏎" },
    mx: { label: "Futbol", icon: "⚽" },
    mlb: { label: "Béisbol", icon: "⚾" },
  };

  const EVENTS = [
    /* —— NFL (horario ET − 1 h) —— */
    { d: "2026-12-03", t: "19:15", s: "nfl", title: "Chiefs @ Rams", note: "Thursday Night · Prime · ganó KC 17-10" },
    { d: "2026-12-06", s: "nfl", title: "Domingo de 12 juegos", note: "Semana 13" },
    { d: "2026-12-07", t: "19:15", s: "nfl", title: "Cowboys @ Seahawks", note: "Monday Night · ESPN" },
    { d: "2026-12-10", t: "19:15", s: "nfl", title: "Vikings @ Patriots", note: "Thursday Night · Prime" },
    { d: "2026-12-13", t: "12:00", s: "nfl", title: "9 juegos de mediodía", note: "Semana 14 · Chiefs @ Bengals, Colts @ Eagles, Bucs @ Ravens…" },
    { d: "2026-12-13", t: "15:25", s: "nfl", title: "Rams @ 49ers · Giants @ Seahawks", note: "Chargers @ Raiders 3:05 pm" },
    { d: "2026-12-13", t: "19:20", s: "nfl", title: "Bills @ Packers", note: "Sunday Night · NBC" },
    { d: "2026-12-14", t: "19:15", s: "nfl", title: "Steelers @ Jaguars", note: "Monday Night · ESPN" },
    { d: "2026-12-17", t: "19:15", s: "nfl", title: "49ers @ Chargers", note: "Thursday Night · Prime" },
    { d: "2026-12-19", t: "16:00", s: "nfl", title: "Seahawks @ Eagles", note: "Sábado de NFL" },
    { d: "2026-12-19", t: "19:20", s: "nfl", title: "Bears @ Bills", note: "Sábado de NFL" },
    { d: "2026-12-20", t: "12:00", s: "nfl", title: "8 juegos de mediodía", note: "Semana 15 · Ravens @ Steelers, Dolphins @ Packers…" },
    { d: "2026-12-20", t: "15:25", s: "nfl", title: "Cowboys @ Rams · Broncos @ Raiders", note: "Jets @ Cardinals 3:05 pm" },
    { d: "2026-12-20", t: "19:20", s: "nfl", title: "Lions @ Vikings", note: "Sunday Night · NBC" },
    { d: "2026-12-21", t: "19:15", s: "nfl", title: "Patriots @ Chiefs", note: "Monday Night · ESPN" },
    { d: "2026-12-24", t: "19:15", s: "nfl", title: "Texans @ Eagles", note: "Nochebuena · Thursday Night" },
    { d: "2026-12-25", t: "12:00", s: "nfl", title: "Packers @ Bears", note: "Navidad" },
    { d: "2026-12-25", t: "15:30", s: "nfl", title: "Bills @ Broncos", note: "Navidad" },
    { d: "2026-12-25", t: "19:15", s: "nfl", title: "Rams @ Seahawks", note: "Navidad" },
    { d: "2026-12-26", s: "nfl", title: "Posibles juegos de sábado", note: "Bucs @ Falcons, Bengals @ Colts, Commanders @ Vikings, Panthers @ Steelers se reparten entre sábado 26 y domingo 27 (por confirmar)" },
    { d: "2026-12-27", t: "12:00", s: "nfl", title: "Juegos de mediodía", note: "Semana 16 · Chargers @ Dolphins, Browns @ Ravens…" },
    { d: "2026-12-27", t: "15:25", s: "nfl", title: "49ers @ Chiefs", note: "Titans @ Raiders 3:05 pm" },
    { d: "2026-12-27", t: "19:20", s: "nfl", title: "Jaguars @ Cowboys", note: "Sunday Night · NBC" },
    { d: "2026-12-28", t: "19:15", s: "nfl", title: "Giants @ Lions", note: "Monday Night · ESPN" },
    { d: "2026-12-31", t: "19:15", s: "nfl", title: "Ravens @ Bengals", note: "Fin de año · Thursday Night" },

    /* —— NBA —— */
    { d: "2026-12-04", to: "2026-12-05", s: "nba", title: "NBA Cup · cuartos de final", note: "Pasaron Hawks, Spurs y Celtics" },
    { d: "2026-12-08", s: "nba", title: "NBA Cup · semifinales", note: "Prime Video · hora por confirmar" },
    { d: "2026-12-11", t: "19:00", s: "nba", title: "NBA Cup · Final", where: "Hinkle Fieldhouse, Indianapolis", note: "Prime Video" },
    { d: "2026-12-25", t: "11:00", s: "nba", title: "Spurs @ Knicks", note: "Navidad · revancha de las Finales" },
    { d: "2026-12-25", t: "13:30", s: "nba", title: "Heat @ Celtics", note: "Navidad" },
    { d: "2026-12-25", t: "16:00", s: "nba", title: "76ers @ Lakers", note: "Navidad · LeBron regresa a L.A." },
    { d: "2026-12-25", t: "19:00", s: "nba", title: "Thunder @ Timberwolves", note: "Navidad" },
    { d: "2026-12-25", t: "21:30", s: "nba", title: "Nuggets @ Warriors", note: "Navidad" },

    /* —— F1 —— */
    { d: "2026-12-04", to: "2026-12-06", s: "f1", title: "GP de Abu Dabi (fin de semana)", where: "Yas Marina" },
    { d: "2026-12-06", t: "07:00", s: "f1", title: "Carrera · GP de Abu Dabi", note: "Última carrera de 2026 · regresa en marzo" },

    /* —— Futbol: Liga MX Apertura 2026 + Copa Intercontinental —— */
    { d: "2026-12-02", t: "20:00", s: "mx", title: "Toluca 2-1 Cruz Azul", note: "Semifinal ida" },
    { d: "2026-12-03", t: "21:00", s: "mx", title: "Monterrey 0-0 Chivas", note: "Semifinal ida" },
    { d: "2026-12-05", t: "21:00", s: "mx", title: "Cruz Azul 2-0 Toluca", note: "Semifinal vuelta · Cruz Azul a la final" },
    { d: "2026-12-06", t: "20:07", s: "mx", title: "Chivas 1-1 Monterrey", where: "Estadio Akron", note: "Semifinal vuelta · Chivas a la final" },
    { d: "2026-12-09", t: "11:00", s: "mx", title: "Toluca vs Palmeiras", where: "Doha, Qatar", note: "Copa Intercontinental · Derbi de las Américas" },
    { d: "2026-12-10", t: "20:00", s: "mx", title: "FINAL ida · Cruz Azul vs Chivas", where: "Estadio Banorte, CDMX" },
    { d: "2026-12-12", t: "11:00", s: "mx", title: "Copa Challenger (si gana Toluca)", where: "Doha", note: "vs Mamelodi Sundowns" },
    { d: "2026-12-13", t: "20:07", s: "mx", title: "FINAL vuelta · Chivas vs Cruz Azul", where: "Estadio Akron, Zapopan", note: "Se define el campeón" },
    { d: "2026-12-16", t: "10:00", s: "mx", title: "Final Copa Intercontinental", where: "Al Rayyan, Qatar", note: "PSG vs ganador de la Challenger" },

    /* —— Béisbol —— */
    { d: "2026-12-01", s: "mlb", title: "LMP · segunda vuelta en curso", note: "Charros de Jalisco van por el tricampeonato · sin MLB hasta marzo" },
    { d: "2026-12-30", s: "mlb", title: "Cierra la temporada regular de la LMP", note: "Se definen los 8 equipos de playoffs" },
  ];

  /* —— Después de diciembre (para ir planeando) —— */
  const NEXT = [
    "Enero — playoffs de la LMP; NFL cierra temporada regular y arrancan sus playoffs",
    "Enero — arranca el Clausura 2027 de la Liga MX",
    "Febrero — Serie del Caribe 2027 en Hermosillo",
    "Marzo — regresa la F1",
  ];

  const DOW = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
  const DOW_LONG = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
  const MONTH_NAME = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

  const ui = { view: "month", filter: new Set(Object.keys(SPORTS)), sel: "", bound: false };

  const pad2 = (n) => String(n).padStart(2, "0");
  const keyOf = (y, m, d) => `${y}-${pad2(m)}-${pad2(d)}`;
  const parse = (k) => {
    const [y, m, d] = k.split("-").map(Number);
    return new Date(y, m - 1, d);
  };
  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  function todayKey() {
    const n = new Date();
    return keyOf(n.getFullYear(), n.getMonth() + 1, n.getDate());
  }

  function fmtTime(t) {
    if (!t) return "";
    const [h, m] = t.split(":").map(Number);
    const ap = h >= 12 ? "pm" : "am";
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${h12}:${pad2(m)} ${ap}`;
  }

  /* Expande eventos de varios días a un evento por día. */
  function expand() {
    const by = {};
    EVENTS.forEach((ev) => {
      if (!ev.to) {
        (by[ev.d] = by[ev.d] || []).push({ ...ev, span: 0, spanOf: 1 });
        return;
      }
      const a = parse(ev.d);
      const b = parse(ev.to);
      const n = Math.round((b - a) / 86400000) + 1;
      for (let i = 0; i < n; i++) {
        const dt = new Date(a.getFullYear(), a.getMonth(), a.getDate() + i);
        const k = keyOf(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
        (by[k] = by[k] || []).push({ ...ev, span: i, spanOf: n });
      }
    });
    Object.values(by).forEach((list) =>
      list.sort((x, y) => {
        // con hora primero y en orden; sin hora después
        if (x.t && y.t) return x.t.localeCompare(y.t);
        if (x.t) return -1;
        if (y.t) return 1;
        return 0;
      })
    );
    return by;
  }

  function visible(list) {
    return (list || []).filter((e) => ui.filter.has(e.s));
  }

  function evLine(e, opts) {
    const sp = SPORTS[e.s];
    const time = e.t ? `${fmtTime(e.t)}${e.approx ? " ≈" : ""}` : "sin hora";
    const multi = e.spanOf > 1 ? ` <span class="sp-ev__multi">día ${e.span + 1} de ${e.spanOf}</span>` : "";
    const meta = [e.where, e.note].filter(Boolean).map(esc).join(" · ");
    return `<li class="sp-ev sp-ev--${e.s}">
      <span class="sp-ev__time">${esc(time)}</span>
      <span class="sp-ev__body">
        <strong>${sp.icon} ${esc(e.title)}</strong>${multi}
        ${meta ? `<small>${meta}</small>` : ""}
      </span>
      ${opts && opts.tag ? `<span class="sp-tag sp-tag--${e.s}">${esc(sp.label)}</span>` : ""}
    </li>`;
  }

  function renderFilters() {
    const all = Object.keys(SPORTS).every((k) => ui.filter.has(k));
    const chips = Object.entries(SPORTS)
      .map(
        ([k, v]) =>
          `<button type="button" class="sp-chip sp-chip--${k}${ui.filter.has(k) ? " is-on" : ""}" data-sp="${k}">${v.icon} ${esc(v.label)}</button>`
      )
      .join("");
    return `<div class="sp-controls">
      <div class="sp-chips">
        <button type="button" class="sp-chip${all ? " is-on" : ""}" data-sp="all">Todos</button>${chips}
      </div>
      <div class="sp-views">
        <button type="button" class="sp-chip${ui.view === "month" ? " is-on" : ""}" data-view="month">Calendario</button>
        <button type="button" class="sp-chip${ui.view === "agenda" ? " is-on" : ""}" data-view="agenda">Agenda</button>
      </div>
    </div>`;
  }

  function renderMonth(by, today) {
    const first = new Date(MONTH.y, MONTH.m - 1, 1);
    const daysIn = new Date(MONTH.y, MONTH.m, 0).getDate();
    const lead = (first.getDay() + 6) % 7; // semana empieza en lunes
    const heads = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"].map((d) => `<div class="sp-dow">${d}</div>`).join("");
    let cells = "";
    for (let i = 0; i < lead; i++) cells += `<div class="sp-day sp-day--off"></div>`;
    for (let d = 1; d <= daysIn; d++) {
      const k = keyOf(MONTH.y, MONTH.m, d);
      const evs = visible(by[k]);
      const chips = evs
        .slice(0, 3)
        .map((e) => `<span class="sp-mini sp-mini--${e.s}" title="${esc(e.title)}">${esc(e.title)}</span>`)
        .join("");
      const dots = evs.map((e) => `<i class="sp-dot sp-dot--${e.s}"></i>`).join("");
      const more = evs.length > 3 ? `<span class="sp-more">+${evs.length - 3}</span>` : "";
      const cls = ["sp-day", k === today ? "is-today" : "", k === ui.sel ? "is-sel" : "", evs.length ? "has-ev" : ""].filter(Boolean).join(" ");
      cells += `<button type="button" class="${cls}" data-day="${k}">
        <span class="sp-day__n">${d}</span>
        <span class="sp-day__chips">${chips}${more}</span>
        <span class="sp-day__dots">${dots}</span>
      </button>`;
    }
    const sel = ui.sel || (by[today] ? today : "");
    return `<div class="sp-grid">${heads}${cells}</div>${renderDetail(by, sel)}`;
  }

  function renderDetail(by, k) {
    if (!k) return `<p class="admin-empty sp-hint">Toca un día para ver sus eventos.</p>`;
    const dt = parse(k);
    const title = `${DOW_LONG[dt.getDay()]} ${dt.getDate()} de ${MONTH_NAME[dt.getMonth()]}`;
    const evs = visible(by[k]);
    return `<div class="adm-card sp-detail">
      <h3 class="report-apt-title">${esc(title)}</h3>
      ${evs.length ? `<ul class="sp-list">${evs.map((e) => evLine(e, { tag: true })).join("")}</ul>` : `<p class="admin-empty">Sin eventos con estos filtros.</p>`}
    </div>`;
  }

  function renderAgenda(by, today) {
    const days = Object.keys(by).filter((k) => visible(by[k]).length).sort();
    if (!days.length) return `<p class="admin-empty">Sin eventos con estos filtros.</p>`;
    return days
      .map((k) => {
        const dt = parse(k);
        const past = k < today;
        return `<div class="adm-card sp-agenda-day${k === today ? " is-today" : ""}${past ? " is-past" : ""}">
          <h3 class="report-apt-title">${DOW[dt.getDay()]} ${dt.getDate()} de ${MONTH_NAME[dt.getMonth()]}${k === today ? " · hoy" : ""}</h3>
          <ul class="sp-list">${visible(by[k]).map((e) => evLine(e, { tag: true })).join("")}</ul>
        </div>`;
      })
      .join("");
  }

  function render() {
    const root = document.getElementById("sportsRoot");
    if (!root) return;
    const by = expand();
    const today = todayKey();
    const body = ui.view === "agenda" ? renderAgenda(by, today) : renderMonth(by, today);
    root.innerHTML = `${renderFilters()}${body}
      <p class="sp-foot">Horarios en hora de Guadalajara. «≈» = hora convertida desde otra zona o por confirmar; revisa antes de apartar el salón o la cocina.</p>
      <div class="adm-card sp-next"><h3 class="report-apt-title">Después de diciembre</h3><ul class="sp-nextlist">${NEXT.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></div>`;
    bind(root);
  }

  function bind(root) {
    root.querySelectorAll("[data-sp]").forEach((b) =>
      b.addEventListener("click", () => {
        const k = b.dataset.sp;
        const keys = Object.keys(SPORTS);
        if (k === "all") {
          ui.filter = new Set(keys);
        } else if (keys.every((x) => ui.filter.has(x))) {
          ui.filter = new Set([k]); // desde "todos", un toque deja solo ese deporte
        } else if (ui.filter.has(k)) {
          ui.filter.delete(k);
          if (!ui.filter.size) ui.filter = new Set(keys);
        } else {
          ui.filter.add(k);
        }
        render();
      })
    );
    root.querySelectorAll("[data-view]").forEach((b) =>
      b.addEventListener("click", () => {
        ui.view = b.dataset.view;
        render();
      })
    );
    root.querySelectorAll("[data-day]").forEach((b) =>
      b.addEventListener("click", () => {
        ui.sel = b.dataset.day;
        render();
        document.querySelector(".sp-detail")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      })
    );
  }

  window.SportsCal = { render, events: EVENTS };
})();
