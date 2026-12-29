/* KGB Finance (Full) — schone implementatie, één berekening.
 *
 * Berekening (gedeelde instelling, standaard "totaal"):
 *   Totaalbedragen: beleggingen netto = verkoop + dividend - aankoop
 *                   crypto      netto = verkoop - aankoop
 *   Per stuk:       beleggingen netto = (verkoop - aankoop) x aantal + dividend
 *                   crypto      netto = (verkoop - aankoop) x aantal
 *   Dividend is altijd een totaalbedrag. Winst = max(netto,0),
 *   verlies = max(-netto,0), afgerond op centen.
 * Dashboard Beleggingen/Crypto = som van netto in het actieve jaar.
 * Budget: inkomen/uitgave/saldo over alle budgetrijen.
 */
(function () {
  "use strict";

  var KEY = "kgb_finance_data_v1";
  var THEME_KEY = "kgb_finance_theme_v1";
  var PREF_KEY = "kgb_finance_pref_v1";
  var MODE_KEY = "kgb_finance_calc_mode_v1"; // "total" | "per"
  var YEAR_KEYS = ["kgb_activeYear", "kgb_year", "activeYear", "kgb_finance_year"];

  function $(s, c) { return (c || document).querySelector(s); }
  function $$(s, c) { return Array.from((c || document).querySelectorAll(s)); }

  /* ---------- getallen ---------- */

  // Robuust Belgisch parsen: 1.234,56 / 1234,56 / 1234.56 / € 1 234,56 / -1.500,00
  function num(x) {
    if (x === undefined || x === null || x === "") return 0;
    if (typeof x === "number") return Number.isFinite(x) ? x : 0;
    var s = String(x).trim().replace(/[^0-9,.\-]/g, "");
    if (!s || s === "-" || s === "." || s === ",") return 0;
    var lastDot = s.lastIndexOf(".");
    var lastComma = s.lastIndexOf(",");
    if (lastDot !== -1 && lastComma !== -1) {
      if (lastComma > lastDot) s = s.replace(/\./g, "").replace(/,/g, ".");
      else s = s.replace(/,/g, "");
    } else if (lastComma !== -1) {
      s = s.replace(/,/g, ".");
    } else if (lastDot !== -1) {
      // Alleen punten: 1.234 = duizendtallen, 1234.56 = decimaal.
      var parts = s.split(".");
      var isThousands = parts.length > 1 && parts.slice(1).every(function (p) { return p.length === 3; })
        && parts[0].replace("-", "").length <= 3 && parts[0] !== "" && parts[0] !== "-";
      if (isThousands) s = parts.join("");
    }
    var n = Number(s);
    return Number.isFinite(n) ? n : 0;
  }

  function round2(n) {
    var r = Math.round((Math.abs(n) + Number.EPSILON) * 100) / 100;
    return n < 0 ? -r : r;
  }

  function fmt(n) {
    return num(n).toLocaleString("nl-BE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function esc(v) {
    return String(v === undefined || v === null ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function today() {
    var d = new Date();
    var m = String(d.getMonth() + 1).padStart(2, "0");
    var day = String(d.getDate()).padStart(2, "0");
    return d.getFullYear() + "-" + m + "-" + day;
  }

  function yearOf(dateLike) {
    if (!dateLike) return NaN;
    var m = String(dateLike).match(/^(\d{4})/);
    if (m) return parseInt(m[1], 10);
    var d = new Date(dateLike);
    return Number.isFinite(d.getFullYear()) ? d.getFullYear() : NaN;
  }

  /* ---------- staat ---------- */

  function loadState() {
    try {
      var s = JSON.parse(localStorage.getItem(KEY) || "{}");
      return (s && typeof s === "object") ? s : {};
    } catch (e) { return {}; }
  }

  var state = loadState();

  function ensure() {
    if (!Array.isArray(state.budget)) state.budget = [];
    if (!Array.isArray(state.investments)) state.investments = [];
    if (!Array.isArray(state.crypto)) state.crypto = [];
    if (!Array.isArray(state.agenda)) state.agenda = [];
  }

  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* opslag vol/onbeschikbaar */ }
  }

  /* ---------- actief jaar ---------- */

  function initialYear() {
    try {
      var y = new URLSearchParams(location.search).get("year");
      var n = y ? parseInt(y, 10) : NaN;
      if (Number.isFinite(n) && n >= 1900 && n <= 2200) return n;
    } catch (e) { /* geen URL */ }
    try {
      var stored = parseInt(localStorage.getItem("kgb_activeYear") || "", 10);
      if (Number.isFinite(stored) && stored >= 1900 && stored <= 2200) return stored;
    } catch (e) { /* geen opslag */ }
    return new Date().getFullYear();
  }

  var activeYear = initialYear();

  // Alle jaarsleutels gelijk zetten vóór ../common/kgb_year_dropdown.js draait,
  // zodat dat script geen ander jaar terugzet.
  function storeYear(y) {
    YEAR_KEYS.forEach(function (k) {
      try { localStorage.setItem(k, String(y)); } catch (e) { /* negeren */ }
    });
  }
  storeYear(activeYear);
  window.activeYear = activeYear;

  /* ---------- berekeningsstand ---------- */

  function getMode() {
    try {
      return localStorage.getItem(MODE_KEY) === "per" ? "per" : "total";
    } catch (e) { return "total"; }
  }

  var calcMode = getMode();

  function setMode(mode) {
    calcMode = mode === "per" ? "per" : "total";
    try { localStorage.setItem(MODE_KEY, calcMode); } catch (e) { /* negeren */ }
    refresh();
  }

  /* ---------- formules ---------- */

  function investNet(r, mode) {
    var buy = num(r.buy), sell = num(r.sell), div = num(r.div), qty = num(r.qty);
    var net = (mode || calcMode) === "per"
      ? (sell - buy) * qty + div
      : sell + div - buy;
    return round2(net);
  }

  function cryptoNet(r, mode) {
    var buy = num(r.buy), sell = num(r.sell), qty = num(r.qty);
    var net = (mode || calcMode) === "per"
      ? (sell - buy) * qty
      : sell - buy;
    return round2(net);
  }

  function applyProfitLoss(row, net) {
    row.profit = net > 0 ? net : 0;
    row.loss = net < 0 ? round2(-net) : 0;
  }

  function recalcAll() {
    ensure();
    state.investments.forEach(function (r) { applyProfitLoss(r, investNet(r)); });
    state.crypto.forEach(function (r) { applyProfitLoss(r, cryptoNet(r)); });
  }

  function totals() {
    ensure();
    var inc = 0, exp = 0, inv = 0, cr = 0;
    state.budget.forEach(function (r) { inc += num(r.income); exp += num(r.expense); });
    state.investments.forEach(function (r) {
      if (yearOf(r.date) === activeYear) inv += investNet(r);
    });
    state.crypto.forEach(function (r) {
      if (yearOf(r.date) === activeYear) cr += cryptoNet(r);
    });
    return {
      income: round2(inc), expense: round2(exp), saldo: round2(inc - exp),
      invest: round2(inv), crypto: round2(cr)
    };
  }

  /* ---------- dashboard + grafiek ---------- */

  var chart = null;
  var chartType = "line";
  try { chartType = JSON.parse(localStorage.getItem(PREF_KEY) || "{}").chartType || "line"; } catch (e) { /* standaard */ }

  function setPref(obj) {
    var cur = {};
    try { cur = JSON.parse(localStorage.getItem(PREF_KEY) || "{}"); } catch (e) { cur = {}; }
    try { localStorage.setItem(PREF_KEY, JSON.stringify(Object.assign(cur, obj))); } catch (e) { /* negeren */ }
  }

  function renderTotals() {
    var t = totals();
    var map = { totIncome: t.income, totExpense: t.expense, totSaldo: t.saldo, totInvest: t.invest, totCrypto: t.crypto };
    Object.keys(map).forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.textContent = fmt(map[id]);
    });
    return t;
  }

  function renderChart(t) {
    var canvas = $("#saldoChart");
    if (!canvas || !window.Chart) return;
    if (chart) chart.destroy();
    var ctx = canvas.getContext("2d");
    if (chartType === "pie") {
      chart = new window.Chart(ctx, {
        type: "pie",
        data: { labels: ["Inkomen", "Uitgave"], datasets: [{ data: [t.income, t.expense] }] },
        options: { plugins: { legend: { position: "bottom" } } }
      });
    } else {
      var labels = [], data = [], run = 0;
      state.budget.slice()
        .sort(function (a, b) { return String(a.date || "") < String(b.date || "") ? -1 : 1; })
        .forEach(function (r) {
          run = round2(run + num(r.income) - num(r.expense));
          labels.push(r.date || "");
          data.push(run);
        });
      chart = new window.Chart(ctx, {
        type: chartType === "bar" ? "bar" : "line",
        data: { labels: labels, datasets: [{ label: "Saldo", data: data, tension: 0.25 }] },
        options: { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } }
      });
    }
  }

  function renderDashboard() { renderChart(renderTotals()); }

  /* ---------- tabellen ---------- */

  function actionBtns(i) {
    return '<td class="actions">' +
      '<button type="button" data-a="up" data-i="' + i + '" title="Omhoog">⬆️</button>' +
      '<button type="button" data-a="down" data-i="' + i + '" title="Omlaag">⬇️</button>' +
      '<button type="button" data-a="del" data-i="' + i + '" title="Verwijderen">🗑️</button></td>';
  }

  function inputCell(type, value, k, i, step) {
    // Getallen als tekst met decimaal toetsenbord: type=number weigert een
    // komma (12,50) op veel telefoons, waardoor invullen stil mislukt.
    // num() parseert Belgische notatie (1.234,56) zelf.
    var attrs = type === "number"
      ? ' type="text" inputmode="decimal" autocomplete="off"'
      : ' type="' + type + '"';
    return '<td><input' + attrs +
      ' value="' + esc(value === undefined || value === null ? "" : value) +
      '" data-k="' + k + '" data-i="' + i + '"></td>';
  }

  function renderBudget() {
    var tb = $("#tblBudget tbody");
    if (!tb) return;
    var running = 0;
    tb.innerHTML = state.budget.map(function (r, i) {
      running = round2(running + num(r.income) - num(r.expense));
      return "<tr>" +
        inputCell("date", r.date || "", "date", i) +
        inputCell("text", r.cat || "", "cat", i) +
        inputCell("text", r.desc || "", "desc", i) +
        inputCell("number", r.income === undefined ? "" : r.income, "income", i, "0.01") +
        inputCell("number", r.expense === undefined ? "" : r.expense, "expense", i, "0.01") +
        '<td data-cell="saldo">' + fmt(running) + "</td>" +
        actionBtns(i) + "</tr>";
    }).join("");
  }

  // data-i is altijd de index in de volledige array, ook bij jaarfilter.
  function renderInvest() {
    var tb = $("#tblInvest tbody");
    if (!tb) return;
    tb.innerHTML = state.investments.map(function (r, i) {
      if (yearOf(r.date) !== activeYear) return "";
      return "<tr>" +
        inputCell("date", r.date || "", "date", i) +
        inputCell("text", r.name || "", "name", i) +
        inputCell("number", r.qty === undefined ? "" : r.qty, "qty", i, "0.0001") +
        inputCell("number", r.buy === undefined ? "" : r.buy, "buy", i, "0.01") +
        inputCell("number", r.sell === undefined ? "" : r.sell, "sell", i, "0.01") +
        inputCell("number", r.div === undefined ? "" : r.div, "div", i, "0.01") +
        '<td data-cell="profit">' + fmt(r.profit || 0) + "</td>" +
        '<td data-cell="loss">' + fmt(r.loss || 0) + "</td>" +
        actionBtns(i) + "</tr>";
    }).join("");
  }

  function renderCrypto() {
    var tb = $("#tblCrypto tbody");
    if (!tb) return;
    tb.innerHTML = state.crypto.map(function (r, i) {
      if (yearOf(r.date) !== activeYear) return "";
      return "<tr>" +
        inputCell("date", r.date || "", "date", i) +
        inputCell("text", r.token || "", "token", i) +
        inputCell("number", r.qty === undefined ? "" : r.qty, "qty", i, "0.0001") +
        inputCell("number", r.buy === undefined ? "" : r.buy, "buy", i, "0.01") +
        inputCell("number", r.sell === undefined ? "" : r.sell, "sell", i, "0.01") +
        '<td data-cell="profit">' + fmt(r.profit || 0) + "</td>" +
        '<td data-cell="loss">' + fmt(r.loss || 0) + "</td>" +
        actionBtns(i) + "</tr>";
    }).join("");
  }

  function renderAgenda() {
    var tb = $("#tblAgenda tbody");
    if (!tb) return;
    tb.innerHTML = state.agenda.map(function (r, i) {
      return "<tr>" +
        inputCell("date", r.date || "", "date", i) +
        inputCell("text", r.task || "", "task", i) +
        inputCell("text", r.status || "", "status", i) +
        inputCell("text", r.meet || "", "meet", i) +
        actionBtns(i) + "</tr>";
    }).join("");
  }

  /* ---------- schakelaar Totaalbedragen / Per stuk ---------- */

  var FORMULA_TEXT = {
    total: "Netto = verkoop + dividend − aankoop (totaalbedragen, aantal telt niet mee)",
    per: "Netto = (verkoop − aankoop) × aantal + dividend (dividend blijft totaal)"
  };

  function buildModeToggle(sectionId) {
    var section = document.getElementById(sectionId);
    if (!section || section.querySelector("[data-calc-mode]")) return;
    var wrap = document.createElement("div");
    wrap.setAttribute("data-calc-mode", "1");
    wrap.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:8px 0";
    wrap.innerHTML =
      "<strong>Berekening:</strong>" +
      '<button type="button" data-mode="total">Totaalbedragen</button>' +
      '<button type="button" data-mode="per">Per stuk</button>' +
      '<span data-mode-formula style="opacity:.75"></span>';
    $$("button[data-mode]", wrap).forEach(function (btn) {
      btn.addEventListener("click", function () { setMode(btn.getAttribute("data-mode")); });
    });
    var form = section.querySelector("form");
    if (form && form.parentNode === section) section.insertBefore(wrap, form);
    else section.appendChild(wrap);
  }

  function syncModeUI() {
    $$("[data-calc-mode]").forEach(function (wrap) {
      $$("button[data-mode]", wrap).forEach(function (btn) {
        var active = btn.getAttribute("data-mode") === calcMode;
        btn.setAttribute("aria-pressed", active ? "true" : "false");
        btn.style.fontWeight = active ? "700" : "400";
        btn.style.opacity = active ? "1" : ".55";
      });
      var f = wrap.querySelector("[data-mode-formula]");
      if (f) f.textContent = FORMULA_TEXT[calcMode];
    });
    var suffix = calcMode === "per" ? " (per stuk)" : " (totaal)";
    [["i_buy", "Aankoop"], ["i_sell", "Verkoop"], ["c_buy", "Aankoop"], ["c_sell", "Verkoop"]]
      .forEach(function (pair) {
        var el = document.getElementById(pair[0]);
        if (el) el.placeholder = pair[1] + suffix;
      });
    var div = document.getElementById("i_div");
    if (div) div.placeholder = "Dividend (totaal)";
    [["#tblInvest", 3, "Aankoop"], ["#tblInvest", 4, "Verkoop"],
     ["#tblCrypto", 3, "Aankoop"], ["#tblCrypto", 4, "Verkoop"]].forEach(function (h) {
      var th = $$(h[0] + " thead th")[h[1]];
      if (th) th.textContent = h[2] + suffix;
    });
  }

  /* ---------- verversen ---------- */

  function refresh() {
    ensure();
    recalcAll();
    renderDashboard();
    renderBudget();
    renderInvest();
    renderCrypto();
    renderAgenda();
    syncModeUI();
  }

  function saveAndRefresh() { persist(); refresh(); }

  // Voor ../common/kgb_year_dropdown.js, dat window.refresh() aanroept.
  window.refresh = refresh;
  window.addEventListener("kgb:year", function (e) {
    var y = e && e.detail ? parseInt(e.detail.year, 10) : NaN;
    if (Number.isFinite(y) && y !== activeYear) {
      activeYear = y;
      window.activeYear = y;
      storeYear(y);
      refresh();
    }
  });

  /* ---------- bewerken zonder focusverlies ---------- */

  var NUM_KEYS = ["income", "expense", "qty", "buy", "sell", "div"];

  function updateRowCells(tableId, list, netFn) {
    // Alleen winst/verlies- of saldocellen bijwerken; inputs blijven staan.
    var tb = $(tableId + " tbody");
    if (!tb) return;
    if (tableId === "#tblBudget") {
      var running = 0;
      var saldoByIndex = state.budget.map(function (r) {
        running = round2(running + num(r.income) - num(r.expense));
        return running;
      });
      $$("tr", tb).forEach(function (tr) {
        var inp = tr.querySelector("input[data-i]");
        var cell = tr.querySelector('[data-cell="saldo"]');
        if (inp && cell) cell.textContent = fmt(saldoByIndex[+inp.getAttribute("data-i")] || 0);
      });
      return;
    }
    $$("tr", tb).forEach(function (tr) {
      var inp = tr.querySelector("input[data-i]");
      if (!inp) return;
      var row = list[+inp.getAttribute("data-i")];
      if (!row) return;
      var net = netFn(row);
      applyProfitLoss(row, net);
      var p = tr.querySelector('[data-cell="profit"]');
      var l = tr.querySelector('[data-cell="loss"]');
      if (p) p.textContent = fmt(row.profit);
      if (l) l.textContent = fmt(row.loss);
    });
  }

  function bindTable(tableId, listName, netFn) {
    var tbl = $(tableId);
    if (!tbl) return;
    tbl.addEventListener("input", function (e) {
      var t = e.target;
      if (!t || t.tagName !== "INPUT") return;
      var i = +t.getAttribute("data-i"), k = t.getAttribute("data-k");
      var list = state[listName];
      if (!list || !list[i] || !k) return;
      list[i][k] = NUM_KEYS.indexOf(k) !== -1 ? num(t.value) : t.value;
      recalcAll();
      persist();
      renderTotals();
      if (netFn || tableId === "#tblBudget") updateRowCells(tableId, list, netFn);
    });
    // Pas bij verlaten van het veld volledig her-renderen (o.a. jaarfilter/grafiek).
    tbl.addEventListener("change", function () { saveAndRefresh(); });
    tbl.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("button[data-a]") : null;
      if (!b) return;
      var i = +b.getAttribute("data-i"), a = b.getAttribute("data-a");
      var list = state[listName];
      if (!list || !list[i]) return;
      if (a === "del") {
        list.splice(i, 1);
      } else if (a === "up" || a === "down") {
        // Wissel met de vorige/volgende zichtbare rij (zelfde jaarfilter).
        var yearFiltered = listName === "investments" || listName === "crypto";
        var visible = list.map(function (r, idx) { return idx; })
          .filter(function (idx) { return !yearFiltered || yearOf(list[idx].date) === activeYear; });
        var pos = visible.indexOf(i);
        var swapPos = a === "up" ? pos - 1 : pos + 1;
        if (pos === -1 || swapPos < 0 || swapPos >= visible.length) return;
        var j = visible[swapPos];
        var tmp = list[i]; list[i] = list[j]; list[j] = tmp;
      } else {
        return;
      }
      saveAndRefresh();
    });
  }

  /* ---------- formulieren ---------- */

  function bindForm(formId, dateId, build) {
    var form = document.getElementById(formId);
    if (!form) return;
    var dateEl = document.getElementById(dateId);
    if (dateEl && !dateEl.value) dateEl.value = today();
    // Eigen controle i.p.v. browservalidatie: die faalt op de telefoon
    // soms stil (bubbel buiten beeld), waardoor toevoegen niets lijkt te doen.
    form.setAttribute("novalidate", "");
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var missing = $$("[required]", form).filter(function (el) {
        return !String(el.value || "").trim();
      });
      if (missing.length) {
        alert("Vul eerst de verplichte velden in (datum, naam en aantal).");
        try { missing[0].focus(); } catch (err) { /* negeren */ }
        return;
      }
      build();
      form.reset();
      if (dateEl) dateEl.value = today();
      saveAndRefresh();
    });
  }

  function val(id) { var el = document.getElementById(id); return el ? el.value : ""; }

  /* ---------- thema ---------- */

  var pastel = ["#A0C4FF", "#BDB2FF", "#FFC6FF", "#9BF6FF", "#FDFFB6", "#CAFFBF", "#FFADAD", "#FFD6A5", "#E4C1F9", "#CDEAC0", "#B9FBC0", "#FFD5C2", "#F7DAD9", "#E2ECE9", "#E6CBA8", "#E4C6A1", "#E8AEB7", "#A0CED9", "#E8D7FF", "#A3D5D3", "#D9E8E3", "#FFF3B0", "#FFCFD2", "#F1E3FF", "#C8E7FF", "#E3F8FF", "#FFEEE8", "#FFE3E3", "#E5FFFB", "#F6E6FF", "#F9D8D6", "#D7F9F1", "#F8E8C6", "#FBE7E1", "#E0F7FA", "#E8F5E9", "#FFEBEE", "#FFFDE7", "#EDE7F6", "#E3F2FD", "#FCE4EC", "#F3E5F5", "#FFECB3", "#D1C4E9", "#BBDEFB", "#C8E6C9", "#F0F4C3", "#DCEDC8"];
  // Professionele standaard (2026-12-29): rustig groen/blauw financieel.
  // Alleen voor wie nog geen thema bewaarde; bestaande keuze blijft staan.
  var defaultTheme = { bg: "#e9f2ee", bg2: "#e0ebf5", card: "#ffffff", acc: "#2f9e7e", accStrong: "#147a5e", bar: "#d7ebdf", txt: "#10231c", grid: "#c9ddd2", intensity: 100, gridIntensity: 100 };
  // Pastel-preset (SmartShop): zachte roze achtergrond, roze balk/rand,
  // witte kaarten, turquoise accenten, donkere tekst. Alleen kleuren;
  // gegevens en berekeningen blijven ongemoeid.
  var pastelPreset = { bg: "#FCE4EC", bg2: "#FFF3F8", card: "#ffffff", acc: "#26C6DA", accStrong: "#00838F", bar: "#F48FB1", txt: "#263238", grid: "#F48FB1", intensity: 100, gridIntensity: 100 };
  var theme = defaultTheme;
  try { theme = Object.assign({}, defaultTheme, JSON.parse(localStorage.getItem(THEME_KEY) || "null") || {}); } catch (e) { theme = defaultTheme; }

  function adjust(hex, f) {
    var h = String(hex || "").replace("#", "");
    if (h.length === 3) h = h.split("").map(function (x) { return x + x; }).join("");
    var n = parseInt(h || "000000", 16);
    function adj(v) { return Math.max(0, Math.min(255, Math.round(v * (f / 100)))); }
    return "rgb(" + adj((n >> 16) & 255) + ", " + adj((n >> 8) & 255) + ", " + adj(n & 255) + ")";
  }

  function applyTheme() {
    var root = document.documentElement.style;
    root.setProperty("--bg", adjust(theme.bg, theme.intensity));
    root.setProperty("--bg2", adjust(theme.bg2 || theme.bg, theme.intensity));
    root.setProperty("--card", adjust(theme.card, theme.intensity));
    root.setProperty("--acc", adjust(theme.acc, theme.intensity));
    root.setProperty("--acc-strong", adjust(theme.accStrong || theme.acc, theme.intensity));
    root.setProperty("--txt", theme.txt);
    root.setProperty("--grid", adjust(theme.grid, theme.gridIntensity));
    var barEl = document.querySelector(".bar");
    if (barEl) {
      barEl.style.background = theme.bar ? adjust(theme.bar, theme.intensity) : "";
      barEl.style.borderBottom = theme.bar ? "2px solid " + adjust(theme.bar, theme.intensity) : "";
    }
    var metaColor = theme.bar || theme.acc || "#147a5e";
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta && meta.getAttribute("content") !== metaColor) {
      var fresh = document.createElement("meta");
      fresh.setAttribute("name", "theme-color");
      fresh.setAttribute("content", metaColor);
      meta.parentNode.replaceChild(fresh, meta);
    }
  }

  function buildSwatches() {
    var box = $("#swatches");
    if (!box) return;
    box.innerHTML = "";
    pastel.forEach(function (c) {
      var b = document.createElement("button");
      b.type = "button";
      b.style.background = c;
      b.title = c;
      b.addEventListener("click", function () {
        var tgt = $("#themeTarget");
        if (!tgt) return;
        theme[tgt.value] = c;
        if (tgt.value === "acc") theme.accStrong = c;
        applyTheme();
      });
      box.appendChild(b);
    });
    var intens = $("#intensity"); if (intens) intens.value = theme.intensity;
    var gridI = $("#gridIntensity"); if (gridI) gridI.value = theme.gridIntensity;
  }

  /* ---------- jaarselect ---------- */

  function initYearSelect() {
    var sel = document.getElementById("yearSelect");
    if (!sel) return;
    // ../common/kgb_year_dropdown.js vult dezelfde select opnieuw (2020-2050)
    // en voegt zijn eigen change-handler toe; die bewaart andere sleutels en
    // stuurt een kgb:year-event dat hierboven wordt verwerkt. Onze handler
    // bewaart alle sleutels en herlaadt met ?year=, zodat URL en opslag gelijk lopen.
    if (!sel.options.length) {
      for (var y = 2020; y <= 2050; y++) {
        var opt = document.createElement("option");
        opt.value = String(y);
        opt.textContent = String(y);
        sel.appendChild(opt);
      }
    }
    sel.value = String(activeYear);
    sel.addEventListener("change", function () {
      var y = parseInt(sel.value, 10);
      if (!Number.isFinite(y) || y === activeYear) return;
      activeYear = y;
      window.activeYear = y;
      storeYear(y);
      try {
        location.href = location.pathname + "?year=" + y;
      } catch (e) { refresh(); }
    });
  }

  /* ---------- init ---------- */

  function init() {
    ensure();
    buildModeToggle("invest");
    buildModeToggle("crypto");

    bindForm("addBudget", "b_date", function () {
      state.budget.push({
        date: val("b_date") || today(), cat: val("b_cat").trim(), desc: val("b_desc").trim(),
        income: num(val("b_inc")), expense: num(val("b_exp"))
      });
    });
    bindForm("addInvest", "i_date", function () {
      state.investments.push({
        date: val("i_date") || today(), name: val("i_name").trim(), qty: num(val("i_qty")),
        buy: num(val("i_buy")), sell: num(val("i_sell")), div: num(val("i_div"))
      });
    });
    bindForm("addCrypto", "c_date", function () {
      state.crypto.push({
        date: val("c_date") || today(), token: val("c_token").trim(), qty: num(val("c_qty")),
        buy: num(val("c_buy")), sell: num(val("c_sell"))
      });
    });
    bindForm("addAgenda", "a_date", function () {
      state.agenda.push({
        date: val("a_date") || today(), task: val("a_task").trim(),
        status: val("a_status").trim(), meet: val("a_meet").trim()
      });
    });

    bindTable("#tblBudget", "budget", null);
    bindTable("#tblInvest", "investments", investNet);
    bindTable("#tblCrypto", "crypto", cryptoNet);
    bindTable("#tblAgenda", "agenda", null);

    $$('input[name="ctype"]').forEach(function (r) {
      if (r.value === chartType) r.checked = true;
      r.addEventListener("change", function () {
        chartType = r.value;
        setPref({ chartType: chartType });
        renderDashboard();
      });
    });

    $$(".tab").forEach(function (b) {
      b.addEventListener("click", function () {
        $$(".tab").forEach(function (x) { x.classList.remove("active"); });
        b.classList.add("active");
        $$(".panel").forEach(function (p) { p.classList.remove("active"); });
        var panel = document.getElementById(b.getAttribute("data-tab"));
        if (panel) panel.classList.add("active");
      });
    });

    var intensity = $("#intensity");
    if (intensity) intensity.addEventListener("input", function (e) { theme.intensity = +e.target.value; applyTheme(); });
    var gridIntensity = $("#gridIntensity");
    if (gridIntensity) gridIntensity.addEventListener("input", function (e) { theme.gridIntensity = +e.target.value; applyTheme(); });
    var themePastel = $("#themePastel");
    if (themePastel) themePastel.addEventListener("click", function () {
      theme = Object.assign({}, pastelPreset); applyTheme(); buildSwatches();
      try { localStorage.setItem(THEME_KEY, JSON.stringify(theme)); } catch (e) { /* negeren */ }
      alert("Pastelthema aangezet en opgeslagen.");
    });
    var themeReset = $("#themeReset");
    if (themeReset) themeReset.addEventListener("click", function () {
      theme = Object.assign({}, defaultTheme); applyTheme(); buildSwatches();
    });
    var themeCustom = $("#themeCustom");
    if (themeCustom) themeCustom.addEventListener("input", function () {
      var tgt = $("#themeTarget");
      if (!tgt) return;
      theme[tgt.value] = themeCustom.value;
      if (tgt.value === "acc") theme.accStrong = themeCustom.value;
      applyTheme();
    });
    var themeSave = $("#themeSave");
    if (themeSave) themeSave.addEventListener("click", function () {
      try { localStorage.setItem(THEME_KEY, JSON.stringify(theme)); } catch (e) { /* negeren */ }
      alert("Thema opgeslagen.");
    });

    applyTheme();
    buildSwatches();
    initYearSelect();
    refresh();
    persist(); // herberekende profit/loss meteen bewaren
  }

  // Voor tests en eventuele andere scripts.
  window.KGBFinance = {
    num: num, fmt: fmt, round2: round2, yearOf: yearOf,
    investNet: investNet, cryptoNet: cryptoNet, totals: totals,
    getMode: function () { return calcMode; }, setMode: setMode,
    getActiveYear: function () { return activeYear; },
    _setState: function (s) { state = s; ensure(); recalcAll(); },
    _getState: function () { return state; },
    _setActiveYear: function (y) { activeYear = y; window.activeYear = y; }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
