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
 * Budget-overzicht (v17): inkomen/uitgave/saldo, cirkels, categorieen en
 * grafiek volgen de gekozen maand; vergelijking met vorige maand.
 * Backup als bestand, snel invoeren met + en verwijderen met Ongedaan maken.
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
    if (!Array.isArray(state.recurring)) state.recurring = [];
    if (!state.catBudgets || typeof state.catBudgets !== "object" || Array.isArray(state.catBudgets)) state.catBudgets = {};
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

  /* ---------- gekozen maand (v17) ---------- */
  var MONTH_NAMES = ["januari","februari","maart","april","mei","juni","juli","augustus","september","oktober","november","december"];
  function monthKeyOf(d) { return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0"); }
  var selectedMonth = monthKeyOf(new Date());
  function shiftMonth(key, delta) {
    var y = +key.slice(0, 4), m = +key.slice(5, 7) - 1 + delta;
    var d = new Date(y, m, 1);
    return monthKeyOf(d);
  }
  function monthLabel(key) { return MONTH_NAMES[+key.slice(5, 7) - 1] + " " + key.slice(0, 4); }
  function inMonth(r, key) { return String(r.date || "").slice(0, 7) === key; }
  function monthTotals(key) {
    ensure(); var inc = 0, exp = 0;
    state.budget.forEach(function (r) { if (inMonth(r, key)) { inc += num(r.income); exp += num(r.expense); } });
    return { income: round2(inc), expense: round2(exp), saldo: round2(inc - exp) };
  }


  /* ---------- v22: vaste kosten, categoriebudget, zoeken/filteren, maandbalken ---------- */
  function ensureV22() {
    ensure();
    if (!Array.isArray(state.recurring)) state.recurring = [];
    if (!state.catBudgets || typeof state.catBudgets !== "object" || Array.isArray(state.catBudgets)) state.catBudgets = {};
  }
  function catSpent(cat, month) {
    ensureV22(); var sum = 0;
    state.budget.forEach(function (r) {
      if (inMonth(r, month || selectedMonth) && String(r.cat || "").trim().toLowerCase() === String(cat || "").trim().toLowerCase()) sum += num(r.expense);
    });
    return round2(sum);
  }
  function recurringDue(month) {
    ensureV22(); month = month || selectedMonth;
    return state.recurring.filter(function (rec) {
      if (!rec || rec.active === false) return false;
      return !state.budget.some(function (r) {
        if (!inMonth(r, month)) return false;
        if (r.recurringId && rec.id && r.recurringId === rec.id) return true;
        var amt = rec.type === "income" ? num(r.income) : num(r.expense);
        return String(r.cat || "").trim().toLowerCase() === String(rec.cat || "").trim().toLowerCase() &&
          String(r.desc || "").trim().toLowerCase() === String(rec.desc || "").trim().toLowerCase() &&
          Math.abs(amt - Math.abs(num(rec.amount))) < 0.005;
      });
    });
  }
  function applyRecurring(month, confirmed) {
    ensureV22(); month = month || selectedMonth;
    var due = recurringDue(month);
    if (!due.length) { if (typeof toast === "function") toast("Geen vaste kosten klaar te zetten voor " + monthLabel(month) + " (al aanwezig of nog niets ingesteld)."); return 0; }
    if (!confirmed) {
      var lines = due.map(function (r) { return "• " + (r.desc || r.cat) + " — € " + fmt(Math.abs(num(r.amount))) + " (" + (r.type === "income" ? "inkomen" : "uitgave") + ")"; }).join("\n");
      if (!confirm("Deze vaste kosten klaarzetten voor " + monthLabel(month) + "?\n\n" + lines)) return 0;
    }
    var y = +month.slice(0, 4), m = +month.slice(5, 7);
    var lastDay = new Date(y, m, 0).getDate();
    due.forEach(function (rec) {
      var day = Math.max(1, Math.min(lastDay, parseInt(rec.day, 10) || 1));
      state.budget.push({
        date: month + "-" + String(day).padStart(2, "0"),
        cat: String(rec.cat || "Overig"), desc: String(rec.desc || ""),
        income: rec.type === "income" ? round2(Math.abs(num(rec.amount))) : 0,
        expense: rec.type === "income" ? 0 : round2(Math.abs(num(rec.amount))),
        recurringId: rec.id || ""
      });
    });
    saveAndRefresh();
    if (typeof toast === "function") toast(due.length + " vaste kost(en) klaargezet voor " + monthLabel(month) + " ✅");
    return due.length;
  }
  function monthBarsData(endMonth, count) {
    var labels = [], inc = [], exp = [];
    for (var i = (count || 6) - 1; i >= 0; i--) {
      var key = shiftMonth(endMonth || selectedMonth, -i);
      var t = monthTotals(key);
      labels.push(monthLabel(key)); inc.push(t.income); exp.push(t.expense);
    }
    return { labels: labels, income: inc, expense: exp };
  }
  function applyFilters() {
    ensureV22();
    var qEl = document.getElementById("budgetSearch"), mEl = document.getElementById("budgetMonthFilter"), cEl = document.getElementById("budgetCatFilter");
    var q = qEl ? qEl.value.trim().toLowerCase() : "", mf = mEl ? mEl.value : "", cf = cEl ? cEl.value : "";
    document.querySelectorAll("#tblBudget tbody tr").forEach(function (tr) {
      var inp = tr.querySelector("input[data-i]"); if (!inp) return;
      var r = state.budget[+inp.getAttribute("data-i")]; if (!r) return;
      var hay = [r.date, r.cat, r.desc, r.income, r.expense].join(" ").toLowerCase();
      var show = (!q || hay.indexOf(q) !== -1) && (!mf || inMonth(r, selectedMonth)) && (!cf || String(r.cat || "") === cf);
      tr.style.display = show ? "" : "none";
    });
    [["investSearch", "#tblInvest", state.investments, "name"], ["cryptoSearch", "#tblCrypto", state.crypto, "token"]].forEach(function (cfg) {
      var el = document.getElementById(cfg[0]); if (!el || !Array.isArray(cfg[2])) return;
      var query = el.value.trim().toLowerCase();
      document.querySelectorAll(cfg[1] + " tbody tr").forEach(function (tr) {
        var inp = tr.querySelector("input[data-i]"); if (!inp) return;
        var r = cfg[2][+inp.getAttribute("data-i")]; if (!r) return;
        var hay = [r.date, r[cfg[3]], r.qty, r.buy, r.sell].join(" ").toLowerCase();
        tr.style.display = (!query || hay.indexOf(query) !== -1) ? "" : "none";
      });
    });
  }
  var v22Bound = false;
  function bindV22() {
    if (v22Bound) return; v22Bound = true;
    var rf = document.getElementById("addRecurring");
    if (rf) rf.addEventListener("submit", function (e) {
      e.preventDefault(); ensureV22();
      var cat = document.getElementById("r_cat").value.trim();
      var amount = Math.abs(num(document.getElementById("r_amount").value));
      if (!cat || !amount) { alert("Vul categorie en bedrag in."); return; }
      state.recurring.push({ id: "rec-" + Date.now() + "-" + Math.floor(Math.random() * 9999), cat: cat,
        desc: document.getElementById("r_desc").value.trim(), amount: round2(amount),
        type: document.getElementById("r_type").value, day: Math.max(1, Math.min(31, parseInt(document.getElementById("r_day").value, 10) || 1)), active: true });
      rf.reset(); document.getElementById("r_day").value = "1"; saveAndRefresh();
      if (typeof toast === "function") toast("Vaste kost bewaard 🔁");
    });
    var applyBtn = document.getElementById("applyRecurring");
    if (applyBtn) applyBtn.addEventListener("click", function () { applyRecurring(selectedMonth, false); });
    var cf = document.getElementById("addCatBudget");
    if (cf) cf.addEventListener("submit", function (e) {
      e.preventDefault(); ensureV22();
      var cat = document.getElementById("cb_cat").value.trim();
      var amount = Math.abs(num(document.getElementById("cb_amount").value));
      if (!cat || !amount) { alert("Vul categorie en budget in."); return; }
      state.catBudgets[cat] = round2(amount); cf.reset(); saveAndRefresh();
      if (typeof toast === "function") toast("Budget voor " + cat + " bewaard 🎯");
    });
    ["budgetSearch", "budgetMonthFilter", "budgetCatFilter", "investSearch", "cryptoSearch"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) { el.addEventListener("input", applyFilters); el.addEventListener("change", applyFilters); }
    });
    document.addEventListener("click", function (e) {
      var delRec = e.target.closest ? e.target.closest("[data-rec-del]") : null;
      var delCb = e.target.closest ? e.target.closest("[data-cb-del]") : null;
      if (delRec) { ensureV22(); state.recurring.splice(+delRec.getAttribute("data-rec-del"), 1); saveAndRefresh(); }
      if (delCb) { ensureV22(); delete state.catBudgets[delCb.getAttribute("data-cb-del")]; saveAndRefresh(); }
    });
  }
  function renderV22() {
    ensureV22(); bindV22();
    var rl = document.getElementById("recurringList");
    if (rl) {
      rl.innerHTML = state.recurring.length ? state.recurring.map(function (r, i) {
        return '<div class="v22row"><span><strong>' + esc(r.desc || r.cat) + '</strong> · ' + esc(r.cat) + ' · € ' + fmt(Math.abs(num(r.amount))) +
          ' (' + (r.type === "income" ? "inkomen" : "uitgave") + ', dag ' + (parseInt(r.day, 10) || 1) + ')</span>' +
          '<button type="button" data-rec-del="' + i + '" title="Verwijderen" style="border:0;background:none;font-size:18px;cursor:pointer">🗑️</button></div>';
      }).join("") : '<p style="color:var(--muted)">Nog geen vaste kosten ingesteld.</p>';
    }
    var cl = document.getElementById("catBudgetList");
    if (cl) {
      var cats = Object.keys(state.catBudgets);
      cl.innerHTML = cats.length ? cats.map(function (cat) {
        var limit = num(state.catBudgets[cat]), spent = catSpent(cat, selectedMonth);
        var pct = limit ? Math.round(spent / limit * 100) : 0;
        var color = pct > 100 ? "#dc2626" : pct >= 80 ? "#f59e0b" : "#22c55e";
        var cls = pct > 100 ? "warn100" : pct >= 80 ? "warn80" : "";
        var note = pct > 100 ? "⚠️ € " + fmt(spent - limit) + " over budget" : pct >= 80 ? "⚠️ bijna op: nog € " + fmt(limit - spent) : "nog € " + fmt(limit - spent) + " over";
        return '<div style="padding:9px 0;border-bottom:1px solid var(--bil-line)"><div class="v22row" style="border:0;padding:0"><span><strong>' + esc(cat) + '</strong> · € ' + fmt(spent) + ' van € ' + fmt(limit) + ' (' + pct + '%)</span>' +
          '<button type="button" data-cb-del="' + esc(cat) + '" title="Verwijderen" style="border:0;background:none;font-size:18px;cursor:pointer">🗑️</button></div>' +
          '<div class="catBudgetBar"><i style="width:' + Math.min(100, pct) + '%;background:' + color + '"></i></div><span class="' + cls + '">' + note + '</span></div>';
      }).join("") : '<p style="color:var(--muted)">Nog geen categoriebudget ingesteld, bv. Eten €400.</p>';
    }
    var sel = document.getElementById("budgetCatFilter");
    if (sel) {
      var cur = sel.value, seen = {}, opts = ['<option value="">Alle categorieën</option>'];
      state.budget.forEach(function (r) { var c = String(r.cat || "").trim(); if (c && !seen[c]) { seen[c] = 1; opts.push('<option value="' + esc(c) + '">' + esc(c) + '</option>'); } });
      sel.innerHTML = opts.join(""); sel.value = seen[cur] ? cur : "";
    }
    applyFilters();
  }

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
    var buy = num(r.buy), sell = num(r.sell), div = num(r.div), qty = num(r.qty), costs = num(r.costs);
    var net = (mode || calcMode) === "per"
      ? (sell - buy) * qty + div - costs
      : sell + div - buy - costs;
    return round2(net);
  }

  function cryptoNet(r, mode) {
    var buy = num(r.buy), sell = num(r.sell), qty = num(r.qty), costs = num(r.costs);
    var net = (mode || calcMode) === "per"
      ? (sell - buy) * qty - costs
      : sell - buy - costs;
    return round2(net);
  }

  function profitPct(r, net) {
    var basis = calcMode === "per" ? num(r.buy) * num(r.qty) : num(r.buy);
    if (!basis) return null;
    return round2(net / Math.abs(basis) * 100);
  }
  function pctCell(r) {
    var net = (r.profit || 0) - (r.loss || 0);
    var pct = profitPct(r, net);
    return '<td data-cell="pct">' + (pct === null ? "—" : fmt(pct) + " %") + "</td>";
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
    var mt = monthTotals(selectedMonth);
    var inc = mt.income, exp = mt.expense, inv = 0, cr = 0;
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


  /* Grafiekkleuren v21: Uitgegeven en Verdiend apart, per app onthouden. */
  var CHART_COLOR_KEY = "kgb_finance_chart_colors_v1";
  var chartColors = { expense: "#e53935", income: "#1e88e5" };
  try {
    var savedChartColors = JSON.parse(localStorage.getItem(CHART_COLOR_KEY) || "{}");
    if (/^#[0-9a-f]{6}$/i.test(savedChartColors.expense || "")) chartColors.expense = savedChartColors.expense;
    if (/^#[0-9a-f]{6}$/i.test(savedChartColors.income || "")) chartColors.income = savedChartColors.income;
  } catch (e) { /* standaard rood/blauw */ }
  var CHART_PALETTE = ["#e53935","#1e88e5","#7c3aed","#0f766e","#f59e0b","#111827",
    "#f9a8d4","#93c5fd","#c4b5fd","#6ee7b7","#fcd34d","#fca5a5"];
  function chartAlpha(hex, a) {
    var n = parseInt(hex.slice(1), 16);
    return "rgba(" + (n >> 16 & 255) + "," + (n >> 8 & 255) + "," + (n & 255) + "," + a + ")";
  }
  function saveChartColors() {
    try { localStorage.setItem(CHART_COLOR_KEY, JSON.stringify(chartColors)); } catch (e) { /* negeren */ }
  }
  function applyChartColors() {
    document.documentElement.style.setProperty("--chart-expense", chartColors.expense);
    document.documentElement.style.setProperty("--chart-income", chartColors.income);
  }
  function syncChartColorUI() {
    document.querySelectorAll("[data-chart-color-row]").forEach(function (row) {
      var kind = row.getAttribute("data-chart-color-row");
      row.querySelectorAll(".chartSwatch").forEach(function (b) {
        b.classList.toggle("active", b.getAttribute("data-color").toLowerCase() === chartColors[kind].toLowerCase());
      });
      var picker = row.querySelector('input[type="color"]');
      if (picker) picker.value = chartColors[kind];
    });
  }
  function initChartColors() {
    var btn = document.getElementById("chartColorsBtn");
    var panel = document.getElementById("chartColorsPanel");
    if (!btn || !panel || panel.getAttribute("data-ready")) return;
    panel.setAttribute("data-ready", "1");
    btn.addEventListener("click", function () {
      panel.hidden = !panel.hidden;
      btn.setAttribute("aria-expanded", panel.hidden ? "false" : "true");
    });
    panel.querySelectorAll("[data-chart-color-row]").forEach(function (row) {
      var kind = row.getAttribute("data-chart-color-row");
      CHART_PALETTE.forEach(function (color) {
        var b = document.createElement("button");
        b.type = "button"; b.className = "chartSwatch"; b.style.background = color;
        b.setAttribute("data-color", color); b.title = color; b.setAttribute("aria-label", "Kleur " + color);
        b.addEventListener("click", function () {
          chartColors[kind] = color; saveChartColors(); applyChartColors(); syncChartColorUI(); renderDashboard();
        });
        row.appendChild(b);
      });
      var picker = document.createElement("input");
      picker.type = "color"; picker.value = chartColors[kind];
      picker.title = "Eigen kleur kiezen"; picker.setAttribute("aria-label", "Eigen kleur kiezen");
      picker.addEventListener("input", function () {
        chartColors[kind] = picker.value; saveChartColors(); applyChartColors(); syncChartColorUI(); renderDashboard();
      });
      row.appendChild(picker);
    });
    applyChartColors();
    syncChartColorUI();
  }

  function renderTotals() {
    var t = totals();
    var map = { totIncome: t.income, totExpense: t.expense, totSaldo: t.saldo, totInvest: t.invest, totCrypto: t.crypto };
    Object.keys(map).forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.textContent = fmt(map[id]);
    });
    syncMonthUI(t);
    return t;
  }

  function syncMonthUI(t) {
    var lab = document.getElementById("monthLabel");
    if (lab) lab.textContent = monthLabel(selectedMonth);
    var cmp = document.getElementById("monthCompare");
    if (cmp) {
      var prev = monthTotals(shiftMonth(selectedMonth, -1));
      var dExp = round2(t.expense - prev.expense), dSaldo = round2(t.saldo - prev.saldo);
      function diff(v, invert) {
        if (!v) return "evenveel";
        var good = invert ? v < 0 : v > 0;
        return (v > 0 ? "+" : "−") + "€ " + fmt(Math.abs(v)) + (good ? " 👍" : "");
      }
      cmp.textContent = "Vorige maand (" + monthLabel(shiftMonth(selectedMonth, -1)) + "): uitgegeven € " + fmt(prev.expense) +
        " (" + diff(dExp, true) + "), saldo € " + fmt(prev.saldo) + " (" + diff(dSaldo, false) + ")";
    }
    var sub = document.getElementById("monthSub");
    if (sub) sub.textContent = "Uitgegeven en verdiend in " + monthLabel(selectedMonth);
  }

  function renderChart(t) {
    var canvas = $("#saldoChart");
    if (!canvas || !window.Chart) return;
    if (chart) chart.destroy();
    var ctx = canvas.getContext("2d");
    if (chartType === "pie") {
      chart = new window.Chart(ctx, {
        type: "pie",
        data: { labels: ["Verdiend", "Uitgegeven"], datasets: [{ data: [t.income, t.expense], backgroundColor: [chartColors.income, chartColors.expense], borderColor: "#ffffff", borderWidth: 2 }] },
        options: { plugins: { legend: { position: "bottom" } } }
      });
    } else {
      var labels = [], incData = [], expData = [], runInc = 0, runExp = 0;
      if (chartType === "bar") {
        var bars = monthBarsData(selectedMonth, 6);
        labels = bars.labels; incData = bars.income; expData = bars.expense;
      } else {
      state.budget.filter(function (r) { return inMonth(r, selectedMonth); }).slice()
        .sort(function (a, b) { return String(a.date || "") < String(b.date || "") ? -1 : 1; })
        .forEach(function (r) {
          runInc = round2(runInc + num(r.income));
          runExp = round2(runExp + num(r.expense));
          labels.push(r.date || "");
          incData.push(runInc);
          expData.push(runExp);
        });
      }
      chart = new window.Chart(ctx, {
        type: chartType === "bar" ? "bar" : "line",
        data: { labels: labels, datasets: [
          { label: "Verdiend", data: incData, tension: 0.25, borderColor: chartColors.income, backgroundColor: chartAlpha(chartColors.income, chartType === "bar" ? 0.85 : 0.18), fill: chartType !== "bar", pointBackgroundColor: chartColors.income },
          { label: "Uitgegeven", data: expData, tension: 0.25, borderColor: chartColors.expense, backgroundColor: chartAlpha(chartColors.expense, chartType === "bar" ? 0.85 : 0.18), fill: chartType !== "bar", pointBackgroundColor: chartColors.expense }
        ] },
        options: { plugins: { legend: { position: "bottom" } }, scales: { y: { beginAtZero: true } } }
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
        inputCell("number", r.costs === undefined ? "" : r.costs, "costs", i, "0.01") +
        '<td data-cell="profit">' + fmt(r.profit || 0) + "</td>" +
        '<td data-cell="loss">' + fmt(r.loss || 0) + "</td>" + pctCell(r) +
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
        inputCell("number", r.costs === undefined ? "" : r.costs, "costs", i, "0.01") +
        '<td data-cell="profit">' + fmt(r.profit || 0) + "</td>" +
        '<td data-cell="loss">' + fmt(r.loss || 0) + "</td>" + pctCell(r) +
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
    renderV22();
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

  var NUM_KEYS = ["income", "expense", "qty", "buy", "sell", "div", "costs"];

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
      var pc = tr.querySelector('[data-cell="pct"]');
      if (pc) { var pct = profitPct(row, net); pc.textContent = pct === null ? "—" : fmt(pct) + " %"; }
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
        var removed = list.splice(i, 1)[0];
        saveAndRefresh();
        showUndo(listName, i, removed);
        return;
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


  /* ---------- v17: backup, snel invoeren, ongedaan maken ---------- */

  var BACKUP_KEY = "kgb_finance_last_backup_v1";
  var LIST_LABEL = { budget: "budgetrij", investments: "belegging", crypto: "cryptorij", agenda: "agendarij" };

  function toast(msg, actionLabel, actionFn) {
    var old = document.getElementById("kgb-toast"); if (old) old.remove();
    var bar = document.createElement("div");
    bar.id = "kgb-toast"; bar.setAttribute("role", "status");
    bar.style.cssText = "position:fixed;left:12px;right:12px;bottom:calc(84px + env(safe-area-inset-bottom));z-index:2147483646;display:flex;align-items:center;gap:12px;justify-content:space-between;background:#263238;color:#fff;padding:12px 14px;border-radius:14px;box-shadow:0 6px 24px rgba(0,0,0,.35);font:600 15px system-ui,sans-serif";
    var txt = document.createElement("span"); txt.textContent = msg; bar.appendChild(txt);
    if (actionLabel && actionFn) {
      var btn = document.createElement("button"); btn.type = "button"; btn.textContent = actionLabel;
      btn.style.cssText = "flex:0 0 auto;background:#a78bfa;color:#1e1b4b;border:0;border-radius:10px;padding:9px 14px;font:800 15px system-ui,sans-serif;cursor:pointer";
      btn.addEventListener("click", function () { bar.remove(); actionFn(); });
      bar.appendChild(btn);
    }
    document.body.appendChild(bar);
    setTimeout(function () { if (bar.parentNode) bar.remove(); }, 9000);
  }

  function showUndo(listName, index, row) {
    toast((LIST_LABEL[listName] || "Rij") + " verwijderd.", "Ongedaan maken", function () {
      ensure();
      var list = state[listName];
      list.splice(Math.min(index, list.length), 0, row);
      saveAndRefresh();
      toast("Teruggezet ✅");
    });
  }

  function exportData() {
    ensure(); recalcAll();
    return {
      app: "KGB Finance", kind: "kgb-finance-backup", version: 22,
      exportedAt: new Date().toISOString(),
      data: JSON.parse(JSON.stringify(state)),
      theme: safeParse(localStorage.getItem(THEME_KEY)),
      pref: safeParse(localStorage.getItem(PREF_KEY)),
      calcMode: calcMode
    };
  }
  function safeParse(s) { try { return s ? JSON.parse(s) : null; } catch (e) { return null; } }

  function downloadBackup() {
    var payload = exportData();
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "kgb-finance-backup-" + today() + ".json";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    try { localStorage.setItem(BACKUP_KEY, new Date().toISOString()); } catch (e) { /* negeren */ }
    syncBackupUI();
    toast("Backup bewaard 💾 Bewaar het bestand op een veilige plek.");
  }

  function normalizeImported(raw) {
    if (!raw || typeof raw !== "object") return null;
    var d = (raw.data && typeof raw.data === "object") ? raw.data : raw;
    var out = { budget: [], investments: [], crypto: [], agenda: [], recurring: [], catBudgets: {} };
    var any = false;
    ["budget","investments","crypto","agenda","recurring"].forEach(function (k) {
      if (Array.isArray(d[k])) { out[k] = d[k].filter(function (r) { return r && typeof r === "object"; }); any = true; }
    });
    if (d.catBudgets && typeof d.catBudgets === "object" && !Array.isArray(d.catBudgets)) out.catBudgets = d.catBudgets;
    return any ? out : null;
  }

  function importData(raw, mode) {
    var incoming = normalizeImported(raw);
    if (!incoming) throw new Error("Geen herkenbare KGB Finance-gegevens in dit bestand.");
    ensure();
    var added = 0;
    if (mode === "replace") {
      state = incoming;
      added = incoming.budget.length + incoming.investments.length + incoming.crypto.length + incoming.agenda.length;
    } else {
      ["budget", "investments", "crypto", "agenda", "recurring"].forEach(function (k) {
        var seen = {};
        state[k].forEach(function (r) { seen[JSON.stringify(r)] = true; });
        incoming[k].forEach(function (r) {
          var key = JSON.stringify(r);
          if (!seen[key]) { state[k].push(r); seen[key] = true; added++; }
        });
      });
    }
    if (incoming.catBudgets) { ensureV22(); Object.assign(state.catBudgets, incoming.catBudgets); }
    if (raw && raw.theme && typeof raw.theme === "object") {
      try { localStorage.setItem(THEME_KEY, JSON.stringify(raw.theme)); } catch (e) { /* negeren */ }
      theme = Object.assign({}, defaultTheme, raw.theme); applyTheme(); buildSwatches();
    }
    if (raw && (raw.calcMode === "per" || raw.calcMode === "total")) {
      calcMode = raw.calcMode;
      try { localStorage.setItem(MODE_KEY, calcMode); } catch (e) { /* negeren */ }
    }
    saveAndRefresh();
    return added;
  }

  function countsText(d) {
    return d.budget.length + " budgetrijen, " + d.investments.length + " beleggingen, " +
      d.crypto.length + " cryptorijen, " + d.agenda.length + " agendarijen";
  }

  function askImport(raw) {
    var incoming = normalizeImported(raw);
    if (!incoming) { alert("Dit bestand bevat geen herkenbare KGB Finance-gegevens. Er is niets veranderd."); return; }
    ensure();
    var current = countsText(state);
    var modal = buildModal("Backup terugzetten",
      "In het bestand: " + countsText(incoming) + ".\nNu in de app: " + current + ".\n\n" +
      "Samenvoegen is het veiligst: bestaande rijen blijven staan en alleen nieuwe komen erbij (exacte dubbels worden overgeslagen).");
    var merge = modalBtn("Samenvoegen (aanbevolen)", true, function () {
      modal.remove();
      var n = importData(raw, "merge");
      toast("Backup samengevoegd ✅ " + n + " nieuwe rijen toegevoegd.");
    });
    var replace = modalBtn("Alles vervangen", false, function () {
      if (!confirm("Zeker? Alles vervangen wist de huidige gegevens in de app en zet alleen de backup terug.")) return;
      modal.remove();
      importData(raw, "replace");
      toast("Backup teruggezet ✅");
    });
    var cancel = modalBtn("Annuleren", false, function () { modal.remove(); });
    modal.box.appendChild(merge); modal.box.appendChild(replace); modal.box.appendChild(cancel);
    document.body.appendChild(modal.wrap);
  }

  function modalBtn(label, primary, fn) {
    var b = document.createElement("button"); b.type = "button"; b.textContent = label;
    b.style.cssText = "display:block;width:100%;margin:8px 0;padding:13px;border-radius:14px;font:800 16px system-ui,sans-serif;cursor:pointer;" +
      (primary ? "background:linear-gradient(135deg,#7c3aed,#9333ea);color:#fff;border:0" : "background:#fff;color:#4c1d95;border:1px solid #ddd6fe");
    b.addEventListener("click", fn);
    return b;
  }

  function buildModal(title, text) {
    var wrap = document.createElement("div");
    wrap.style.cssText = "position:fixed;inset:0;z-index:2147483645;background:rgba(30,27,75,.45);display:flex;align-items:flex-end;justify-content:center;padding:12px";
    var box = document.createElement("div");
    box.style.cssText = "background:#fff;color:#1e1b4b;border-radius:22px;padding:18px;width:100%;max-width:520px;max-height:92vh;overflow:auto;font:400 15px system-ui,sans-serif;box-shadow:0 18px 50px rgba(0,0,0,.3)";
    var h = document.createElement("h3"); h.textContent = title; h.style.cssText = "margin:0 0 8px;font-size:19px";
    box.appendChild(h);
    if (text) {
      var p = document.createElement("p"); p.textContent = text;
      p.style.cssText = "white-space:pre-line;margin:0 0 10px;line-height:1.45";
      box.appendChild(p);
    }
    wrap.appendChild(box);
    wrap.addEventListener("click", function (e) { if (e.target === wrap) wrap.remove(); });
    return { wrap: wrap, box: box, remove: function () { wrap.remove(); } };
  }

  function syncBackupUI() {
    var el = document.getElementById("backupStatus");
    if (!el) return;
    var last = null;
    try { last = localStorage.getItem(BACKUP_KEY); } catch (e) { /* negeren */ }
    if (!last) {
      el.textContent = "⚠️ Nog geen backup gemaakt. Je gegevens staan alleen op dit toestel.";
      el.style.color = "#b45309"; return;
    }
    var days = Math.floor((Date.now() - new Date(last).getTime()) / 86400000);
    var when = new Date(last).toLocaleDateString("nl-BE");
    if (days > 30) {
      el.textContent = "⚠️ Laatste backup was " + when + " (" + days + " dagen geleden). Maak een nieuwe.";
      el.style.color = "#b45309";
    } else {
      el.textContent = "Laatste backup: " + when + (days === 0 ? " (vandaag) ✅" : " (" + days + " dagen geleden) ✅");
      el.style.color = "#15803d";
    }
  }

  var CATS = [["🍎", "Eten"], ["🏠", "Huis"], ["🚗", "Auto"], ["❤️", "Gezondheid"],
    ["👕", "Kleding"], ["✈️", "Vakantie"], ["📱", "Abonnement"], ["🧾", "Verzekering"],
    ["🎁", "Cadeau"], ["💶", "Loon"], ["💜", "Overig"]];

  function addQuick(amount, type, cat, date, desc) {
    ensure();
    var row = {
      date: date || today(), cat: String(cat || "").trim() || "Overig",
      desc: String(desc || "").trim(),
      income: type === "income" ? round2(Math.abs(num(amount))) : 0,
      expense: type === "income" ? 0 : round2(Math.abs(num(amount)))
    };
    state.budget.push(row);
    selectedMonth = String(row.date).slice(0, 7);
    saveAndRefresh();
    return row;
  }

  function openQuickAdd() {
    ensure();
    var type = "expense", chosenCat = "";
    var modal = buildModal("Snel toevoegen", "");
    var box = modal.box;

    var amt = document.createElement("input");
    amt.type = "text"; amt.inputMode = "decimal"; amt.autocomplete = "off";
    amt.placeholder = "Bedrag, bv. 12,50"; amt.setAttribute("aria-label", "Bedrag");
    amt.style.cssText = "width:100%;box-sizing:border-box;font-size:28px;font-weight:800;text-align:center;padding:14px;border:2px solid #ddd6fe;border-radius:16px;margin:4px 0 12px";
    box.appendChild(amt);

    var toggle = document.createElement("div");
    toggle.style.cssText = "display:flex;gap:8px;margin-bottom:12px";
    var btnExp = modalBtn("− Uitgave", true, function () { type = "expense"; paintToggle(); });
    var btnInc = modalBtn("+ Inkomen", false, function () { type = "income"; paintToggle(); });
    btnExp.style.flex = "1"; btnInc.style.flex = "1";
    toggle.appendChild(btnExp); toggle.appendChild(btnInc); box.appendChild(toggle);
    function paintToggle() {
      btnExp.style.background = type === "expense" ? "linear-gradient(135deg,#7c3aed,#9333ea)" : "#fff";
      btnExp.style.color = type === "expense" ? "#fff" : "#4c1d95";
      btnInc.style.background = type === "income" ? "linear-gradient(135deg,#16a34a,#22c55e)" : "#fff";
      btnInc.style.color = type === "income" ? "#fff" : "#166534";
    }
    paintToggle();

    var chips = document.createElement("div");
    chips.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px";
    var names = CATS.map(function (c) { return c[1]; });
    state.budget.forEach(function (r) {
      var n = String(r.cat || "").trim();
      if (n && names.indexOf(n) === -1) names.push(n);
    });
    var chipBtns = [];
    names.forEach(function (name) {
      var icon = "💜";
      CATS.forEach(function (c) { if (c[1] === name) icon = c[0]; });
      var chip = document.createElement("button");
      chip.type = "button"; chip.textContent = icon + " " + name;
      chip.style.cssText = "padding:10px 14px;border-radius:999px;border:1px solid #ddd6fe;background:#f5f3ff;color:#4c1d95;font:700 15px system-ui,sans-serif;cursor:pointer";
      chip.addEventListener("click", function () {
        chosenCat = name; ownCat.value = "";
        chipBtns.forEach(function (b) { b.style.background = "#f5f3ff"; b.style.color = "#4c1d95"; });
        chip.style.background = "#7c3aed"; chip.style.color = "#fff";
      });
      chipBtns.push(chip); chips.appendChild(chip);
    });
    box.appendChild(chips);

    var ownCat = document.createElement("input");
    ownCat.type = "text"; ownCat.placeholder = "Of eigen categorie…"; ownCat.setAttribute("aria-label", "Eigen categorie");
    ownCat.style.cssText = "width:100%;box-sizing:border-box;padding:12px;border:1px solid #ddd6fe;border-radius:14px;margin-bottom:10px;font-size:16px";
    ownCat.addEventListener("input", function () { if (ownCat.value.trim()) chosenCat = ""; });
    box.appendChild(ownCat);

    var date = document.createElement("input");
    date.type = "date"; date.value = today(); date.setAttribute("aria-label", "Datum");
    date.style.cssText = "width:100%;box-sizing:border-box;padding:12px;border:1px solid #ddd6fe;border-radius:14px;margin-bottom:10px;font-size:16px";
    box.appendChild(date);

    var desc = document.createElement("input");
    desc.type = "text"; desc.placeholder = "Omschrijving (mag leeg)"; desc.setAttribute("aria-label", "Omschrijving");
    desc.style.cssText = date.style.cssText;
    box.appendChild(desc);

    box.appendChild(modalBtn("Bewaren", true, function () {
      var amount = num(amt.value);
      var cat = ownCat.value.trim() || chosenCat;
      if (!amount || amount <= 0) { alert("Vul een bedrag in, bijvoorbeeld 12,50."); amt.focus(); return; }
      if (!cat) { alert("Kies een categorie of typ er zelf een."); return; }
      addQuick(amount, type, cat, date.value || today(), desc.value);
      modal.remove();
      toast((type === "income" ? "Inkomen" : "Uitgave") + " van € " + fmt(amount) + " toegevoegd ✅");
    }));
    box.appendChild(modalBtn("Annuleren", false, function () { modal.remove(); }));
    document.body.appendChild(modal.wrap);
    setTimeout(function () { try { amt.focus(); } catch (e) { /* negeren */ } }, 60);
  }

  function buildV17UI() {
    var prev = document.getElementById("monthPrev"), next = document.getElementById("monthNext");
    if (prev) prev.addEventListener("click", function () { selectedMonth = shiftMonth(selectedMonth, -1); refresh(); });
    if (next) next.addEventListener("click", function () { selectedMonth = shiftMonth(selectedMonth, 1); refresh(); });
    var todayBtn = document.getElementById("monthToday");
    if (todayBtn) todayBtn.addEventListener("click", function () { selectedMonth = monthKeyOf(new Date()); refresh(); });

    var dl = document.getElementById("backupDownload");
    if (dl) dl.addEventListener("click", downloadBackup);
    var file = document.getElementById("backupFile");
    var up = document.getElementById("backupRestore");
    if (up && file) up.addEventListener("click", function () { file.click(); });
    if (file) file.addEventListener("change", function () {
      var f = file.files && file.files[0];
      file.value = "";
      if (!f) return;
      f.text().then(function (txt) {
        var raw;
        try { raw = JSON.parse(txt); } catch (e) { alert("Dit is geen geldig backupbestand. Er is niets veranderd."); return; }
        askImport(raw);
      }).catch(function () { alert("Het bestand kon niet gelezen worden. Er is niets veranderd."); });
    });
    syncBackupUI();

    if (!document.getElementById("quickAddFab")) {
      var fab = document.createElement("button");
      fab.id = "quickAddFab"; fab.type = "button"; fab.textContent = "+";
      fab.setAttribute("aria-label", "Snel uitgave of inkomen toevoegen");
      fab.style.cssText = "position:fixed;right:18px;bottom:calc(18px + env(safe-area-inset-bottom));z-index:2147483644;width:64px;height:64px;border-radius:50%;border:0;background:linear-gradient(135deg,#7c3aed,#9333ea);color:#fff;font-size:36px;font-weight:800;line-height:1;box-shadow:0 12px 30px rgba(124,58,237,.45);cursor:pointer";
      fab.addEventListener("click", openQuickAdd);
      document.body.appendChild(fab);
    }
  }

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

  /* Schakelaar Professioneel/Pastel v21: keuze per app onthouden.
     Eigen kleuren via 🎨 Kleuren blijven per stand bewaard (slot per look);
     gegevens/berekeningen ongemoeid. */
  var LOOK_KEY = "kgb_finance_look_v1";
  var proPreset = { bg: "#f5f3ff", bg2: "#ede9fe", card: "#ffffff", acc: "#7c3aed", accStrong: "#4c1d95", bar: "#ede9fe", txt: "#2e1065", grid: "#ddd6fe", intensity: 100, gridIntensity: 100 };
  var look = "professioneel";
  try { if (localStorage.getItem(LOOK_KEY) === "pastel") look = "pastel"; } catch (e) { /* negeren */ }
  function lookSlotKey(l) { return "kgb_finance_look_theme_" + l + "_v1"; }
  try { var _slot = JSON.parse(localStorage.getItem(lookSlotKey(look)) || "null"); theme = Object.assign({}, look === "pastel" ? pastelPreset : proPreset, (_slot && typeof _slot === "object") ? _slot : {}); if(look==="professioneel"){theme.bg=proPreset.bg;theme.bg2=proPreset.bg2;theme.bar=proPreset.bar;} } catch (e) { theme = Object.assign({}, look === "pastel" ? pastelPreset : proPreset); }
  function updateLookButtons() {
    document.documentElement.setAttribute("data-look", look);
    $$("[data-look-btn]").forEach(function (btn) {
      var active = btn.getAttribute("data-look-btn") === look;
      btn.setAttribute("aria-pressed", active ? "true" : "false");
      btn.classList.toggle("active", active);
    });
  }
  function setLook(next) {
    if (next !== "pastel" && next !== "professioneel") return;
    try { localStorage.setItem(lookSlotKey(look), JSON.stringify(theme)); } catch (e) { /* negeren */ }
    var explicit = false;
    try { explicit = localStorage.getItem(LOOK_KEY) === next; } catch (e) { /* negeren */ }
    look = next;
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(lookSlotKey(look)) || "null"); } catch (e) { saved = null; }
    theme = Object.assign({}, look === "pastel" ? pastelPreset : proPreset, saved || {}); if(look==="professioneel"){theme.bg=proPreset.bg;theme.bg2=proPreset.bg2;theme.bar=proPreset.bar;}
    applyTheme(); buildSwatches(); updateLookButtons();
    try {
      localStorage.setItem(LOOK_KEY, look);
      localStorage.setItem(THEME_KEY, JSON.stringify(theme));
      localStorage.setItem(lookSlotKey(look), JSON.stringify(theme));
    } catch (e) { /* negeren */ }
  }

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
        buy: num(val("i_buy")), sell: num(val("i_sell")), div: num(val("i_div")), costs: num(val("i_costs"))
      });
    });
    bindForm("addCrypto", "c_date", function () {
      state.crypto.push({
        date: val("c_date") || today(), token: val("c_token").trim(), qty: num(val("c_qty")),
        buy: num(val("c_buy")), sell: num(val("c_sell")), costs: num(val("c_costs"))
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

    initChartColors();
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
    $$("[data-look-btn]").forEach(function (btn) {
      btn.addEventListener("click", function () { setLook(btn.getAttribute("data-look-btn")); });
    });
    updateLookButtons();
    var themePastel = $("#themePastel");
    if (themePastel) themePastel.addEventListener("click", function () {
      setLook("pastel");
      alert("Pastelthema aangezet en opgeslagen.");
    });
    var themeReset = $("#themeReset");
    if (themeReset) themeReset.addEventListener("click", function () {
      try { localStorage.removeItem(lookSlotKey("professioneel")); } catch (e) { /* negeren */ }
      setLook("professioneel");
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
      try {
        localStorage.setItem(THEME_KEY, JSON.stringify(theme));
        localStorage.setItem(lookSlotKey(look), JSON.stringify(theme));
      } catch (e) { /* negeren */ }
      alert("Thema opgeslagen.");
    });

    applyTheme();
    buildSwatches();
    initYearSelect();
    buildV17UI();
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
    _setActiveYear: function (y) { activeYear = y; window.activeYear = y; },
    monthTotals: monthTotals, shiftMonth: shiftMonth, monthLabel: monthLabel,
    getSelectedMonth: function () { return selectedMonth; },
    getLook: function () { return look; }, setLook: setLook,
    setSelectedMonth: function (m) { selectedMonth = m; refresh(); },
    exportData: exportData, importData: importData, addQuick: addQuick,
    normalizeImported: normalizeImported, recurringDue: recurringDue, applyRecurring: applyRecurring, catSpent: catSpent, monthBarsData: monthBarsData, profitPct: profitPct
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
