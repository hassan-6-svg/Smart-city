/*!
 * SmartCity Budget AI — app.js
 * A fully offline-first personal budgeting app for renters in a new city.
 * No build step, no external runtime dependencies. Vanilla JS + Canvas 2D.
 *
 * Sections:
 *   1. Constants & small helpers
 *   2. State / storage
 *   3. Budget engine (allocation, daily safe-to-spend, ratios)
 *   4. Rule-based smart advisor
 *   5. Essentials checklist generator
 *   6. Rendering: dashboard / log / checklist / AI plan
 *   7. Charts (canvas)
 *   8. Wizard (onboarding + edit budget)
 *   9. Settings, bills, transactions, checklist, backup — event wiring
 *  10. AI Deep Advice (Gemini API)
 *  11. Theme, install prompt, service worker, boot
 */
(function () {
  "use strict";

  /* ======================= 1. CONSTANTS & HELPERS ======================= */

  const STORAGE_KEY = "scba_state_v1";
  const AI_KEY_STORAGE = "scba_gemini_key";
  const GEMINI_MODEL = "gemini-2.0-flash";

  const CURRENCY_SYMBOLS = { PKR: "Rs", USD: "$", INR: "₹", AED: "AED", EUR: "€" };

  const CATEGORY_META = {
    groceries: { label: "Groceries & Kitchen", icon: "icon-cart", group: "variable" },
    commute: { label: "Commute & Fuel", icon: "icon-bus", group: "variable" },
    household: { label: "Household & Toiletries", icon: "icon-wallet", group: "variable" },
    health: { label: "Health, Buffer & Misc", icon: "icon-shield", group: "variable" },
    rent: { label: "Rent & Maintenance", icon: "icon-home-key", group: "fixed" },
    utilities: { label: "Utility Bills", icon: "icon-plug", group: "fixed" },
    education: { label: "Education", icon: "icon-book", group: "fixed" },
    savings: { label: "Savings Contribution", icon: "icon-shield", group: "fixed" },
    other: { label: "Other", icon: "icon-wallet", group: "other" },
  };
  const VARIABLE_KEYS = ["groceries", "commute", "household", "health"];
  const FIXED_KEYS = ["rent", "utilities", "education", "savings"];
  const ALL_CATEGORY_KEYS = [...FIXED_KEYS, ...VARIABLE_KEYS, "other"];
  const CHART_SHORT_LABEL = {
    rent: "Rent", utilities: "Utility", education: "Education", savings: "Savings",
    groceries: "Groceries", commute: "Commute", household: "Household", health: "Health", other: "Other",
  };

  const CHECKLIST_CATEGORIES = [
    "Kitchen & Pantry",
    "Cleaning & Toiletries",
    "Health & First-Aid",
    "Household Essentials",
  ];

  const PRESETS = {
    milk: { item: "Milk & bread", category: "groceries" },
    transit: { item: "Transit fare", category: "commute" },
    veg: { item: "Vegetables", category: "groceries" },
    utility: { item: "Utility bill payment", category: "utilities" },
  };

  function uid() {
    return "id-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 9);
  }
  function pad2(n) {
    return String(n).padStart(2, "0");
  }
  function toISODate(d) {
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }
  function todayISO() {
    return toISODate(new Date());
  }
  function parseISO(s) {
    const parts = String(s).split("-").map(Number);
    return new Date(parts[0], (parts[1] || 1) - 1, parts[2] || 1);
  }
  function daysInMonth(year, monthIndex) {
    return new Date(year, monthIndex + 1, 0).getDate();
  }
  function monthKey(d) {
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1);
  }
  function daysLeftInMonth(d) {
    const dim = daysInMonth(d.getFullYear(), d.getMonth());
    return dim - d.getDate() + 1; // inclusive of today
  }
  function monthLabel(d) {
    return d.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  }
  function sameDay(a, b) {
    return (
      a.getFullYear() === b.getFullYear() &&
      a.getMonth() === b.getMonth() &&
      a.getDate() === b.getDate()
    );
  }
  function dayGroupLabel(dateStr) {
    const d = parseISO(dateStr);
    const today = new Date();
    const yest = new Date();
    yest.setDate(today.getDate() - 1);
    if (sameDay(d, today)) return "Today";
    if (sameDay(d, yest)) return "Yesterday";
    return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  }
  function clamp(n, min, max) {
    return Math.max(min, Math.min(max, n));
  }
  function capitalize(s) {
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  }
  function escapeHTML(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
  }
  function debounce(fn, ms) {
    let t;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), ms);
    };
  }
  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }
  function fmtMoney(amount, currency, opts) {
    opts = opts || {};
    const value = Number(amount) || 0;
    const intlOpts = { style: "currency", currency: currency || "PKR" };
    if (opts.compact) intlOpts.maximumFractionDigits = 0;
    try {
      return new Intl.NumberFormat(undefined, intlOpts).format(value);
    } catch (e) {
      const sym = CURRENCY_SYMBOLS[currency] || currency || "";
      const val = opts.compact
        ? Math.round(value).toLocaleString()
        : value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      return sym + " " + val;
    }
  }

  /* ======================= 2. STATE / STORAGE ======================= */

  function defaultBills() {
    return [
      { id: uid(), name: "Rent", category: "rent", dueDay: 1, paidMonth: null, custom: false },
      { id: uid(), name: "Electricity", category: "utilities", dueDay: 5, paidMonth: null, custom: false },
      { id: uid(), name: "Gas", category: "utilities", dueDay: 7, paidMonth: null, custom: false },
      { id: uid(), name: "Internet", category: "utilities", dueDay: 10, paidMonth: null, custom: false },
      { id: uid(), name: "School Fees", category: "education", dueDay: 5, paidMonth: null, custom: false },
    ];
  }

  function defaultState() {
    const now = new Date().toISOString();
    return {
      version: 1,
      onboarded: false,
      profile: {
        currency: "PKR",
        salary: 0,
        situation: "single",
        cityTier: "medium",
        rent: 0,
        utilities: 0,
        education: 0,
        savings: 0,
      },
      transactions: [],
      bills: defaultBills(),
      checklist: [],
      checklistGeneratedFor: null,
      aiLastResult: null,
      settings: { theme: "system" },
      meta: { createdAt: now, updatedAt: now },
    };
  }

  function migrateState(raw) {
    const d = defaultState();
    const merged = Object.assign({}, d, raw || {});
    merged.profile = Object.assign({}, d.profile, (raw && raw.profile) || {});
    merged.settings = Object.assign({}, d.settings, (raw && raw.settings) || {});
    merged.meta = Object.assign({}, d.meta, (raw && raw.meta) || {});
    merged.transactions = Array.isArray(raw && raw.transactions) ? raw.transactions : [];
    merged.bills = Array.isArray(raw && raw.bills) && raw.bills.length ? raw.bills : d.bills;
    merged.checklist = Array.isArray(raw && raw.checklist) ? raw.checklist : [];
    merged.onboarded = !!(raw && raw.onboarded);
    merged.checklistGeneratedFor = (raw && raw.checklistGeneratedFor) || null;
    merged.aiLastResult = (raw && raw.aiLastResult) || null;
    return merged;
  }

  function loadState() {
    try {
      const rawText = localStorage.getItem(STORAGE_KEY);
      if (!rawText) return defaultState();
      return migrateState(JSON.parse(rawText));
    } catch (e) {
      console.error("SmartCity Budget AI: failed to load saved data, starting fresh.", e);
      return defaultState();
    }
  }

  let state = loadState();

  function saveState() {
    state.meta.updatedAt = new Date().toISOString();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      console.error(e);
      toast("Could not save — your browser storage may be full.");
    }
  }

  /* ======================= 3. BUDGET ENGINE ======================= */

  function getVariableWeights(situation) {
    if (situation === "family") return { groceries: 0.48, commute: 0.17, household: 0.15, health: 0.20 };
    if (situation === "couple") return { groceries: 0.42, commute: 0.22, household: 0.16, health: 0.20 };
    return { groceries: 0.40, commute: 0.25, household: 0.15, health: 0.20 }; // single
  }

  function smartAllocate(salary, situation, cityTier) {
    const tierMult = { low: 0.85, medium: 1.0, high: 1.2 }[cityTier] || 1;
    const rentPct = { low: 0.22, medium: 0.30, high: 0.35 }[cityTier] || 0.30;

    const utilBase = { single: 0.05, couple: 0.065, family: 0.08 }[situation] || 0.05;
    const utilitiesPct = clamp(utilBase * tierMult, 0.04, 0.12);

    let educationPct;
    if (situation === "family") {
      educationPct = { low: 0.08, medium: 0.10, high: 0.13 }[cityTier] || 0.10;
    } else if (situation === "couple") {
      educationPct = 0.03;
    } else {
      educationPct = 0.02;
    }

    const savingsPct = { single: 0.20, couple: 0.18, family: 0.15 }[situation] || 0.18;

    return {
      rent: Math.round(salary * rentPct),
      utilities: Math.round(salary * utilitiesPct),
      education: Math.round(salary * educationPct),
      savings: Math.round(salary * savingsPct),
    };
  }

  function computeBudget(s) {
    const p = s.profile;
    const salary = Number(p.salary) || 0;
    const rent = Number(p.rent) || 0;
    const utilities = Number(p.utilities) || 0;
    const education = Number(p.education) || 0;
    const savings = Number(p.savings) || 0;
    const fixedTotal = rent + utilities + education + savings;
    const disposablePool = salary - fixedTotal;
    const variablePool = Math.max(0, disposablePool);

    const weights = getVariableWeights(p.situation);
    const categoryBudgets = {};
    VARIABLE_KEYS.forEach((k) => (categoryBudgets[k] = Math.round(variablePool * weights[k])));

    const now = new Date();
    const curMonthKey = monthKey(now);
    const monthTxns = s.transactions.filter((t) => t.date && t.date.slice(0, 7) === curMonthKey);

    const spentByCategory = {};
    ALL_CATEGORY_KEYS.forEach((k) => (spentByCategory[k] = 0));
    monthTxns.forEach((t) => {
      const key = spentByCategory.hasOwnProperty(t.category) ? t.category : "other";
      spentByCategory[key] += Number(t.amount) || 0;
    });

    const variableSpent = VARIABLE_KEYS.reduce((sum, k) => sum + (spentByCategory[k] || 0), 0);
    const remainingVariableBudget = variablePool - variableSpent;

    const daysLeft = daysLeftInMonth(now);
    const daysLeftTomorrow = daysLeft - 1;
    const dailySafeToSpend = daysLeft > 0 ? remainingVariableBudget / daysLeft : remainingVariableBudget;
    const tomorrowSafeToSpend = daysLeftTomorrow > 0 ? remainingVariableBudget / daysLeftTomorrow : null;

    const rentRatio = salary > 0 ? rent / salary : 0;

    return {
      salary, rent, utilities, education, savings, fixedTotal,
      disposablePool, variablePool, categoryBudgets, spentByCategory,
      variableSpent, remainingVariableBudget, daysLeft, daysLeftTomorrow,
      dailySafeToSpend, tomorrowSafeToSpend, rentRatio, curMonthKey, monthTxns,
    };
  }

  /* ======================= 4. RULE-BASED SMART ADVISOR ======================= */

  function getBillsWithStatus(s) {
    const now = new Date();
    const curKey = monthKey(now);
    const todayDay = now.getDate();
    const dim = daysInMonth(now.getFullYear(), now.getMonth());
    return s.bills.map((b) => {
      const paid = b.paidMonth === curKey;
      let status;
      if (paid) {
        status = "paid";
      } else {
        const dueDay = Math.min(b.dueDay, dim);
        const diff = dueDay - todayDay;
        if (diff < 0) status = "overdue";
        else if (diff <= 5) status = "due-soon";
        else status = "upcoming";
      }
      return Object.assign({}, b, { status, paid });
    });
  }

  function detectUtilitySpike(s) {
    const now = new Date();
    const curKey = monthKey(now);
    const prevDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const prevKey = monthKey(prevDate);
    const sumFor = (key) =>
      s.transactions
        .filter((t) => t.category === "utilities" && t.date && t.date.slice(0, 7) === key)
        .reduce((a, t) => a + (Number(t.amount) || 0), 0);
    const current = sumFor(curKey);
    const prev = sumFor(prevKey);
    if (prev <= 0 || current <= 0) return null;
    const pctChange = ((current - prev) / prev) * 100;
    if (pctChange > 20) return { pct: pctChange, prev, current };
    return null;
  }

  function buildInsights(s, budget) {
    const insights = [];
    if (!s.onboarded) return insights;
    const p = s.profile;

    if (budget.rentRatio > 0.35) {
      insights.push({
        tone: "bad", icon: "icon-alert", title: "Rent is above the 35% guideline",
        body: `Rent is ${(budget.rentRatio * 100).toFixed(0)}% of your salary. Renter budgets tend to stay healthiest under 35%. A cheaper area, a roommate, or renegotiating at renewal could ease this.`,
      });
    } else if (budget.rentRatio > 0.28) {
      insights.push({
        tone: "caution", icon: "icon-info", title: "Rent is on the higher side",
        body: `Rent is ${(budget.rentRatio * 100).toFixed(0)}% of your salary — workable, but it leaves less room for the unexpected.`,
      });
    } else if (p.rent > 0) {
      insights.push({
        tone: "good", icon: "icon-check-circle", title: "Rent-to-income ratio looks healthy",
        body: `Rent is ${(budget.rentRatio * 100).toFixed(0)}% of your salary, comfortably under the 35% guideline.`,
      });
    }

    if (budget.disposablePool < 0) {
      insights.push({
        tone: "bad", icon: "icon-alert", title: "Fixed commitments exceed your salary",
        body: `Rent, utilities, education and savings add up to more than you bring home. Revisit these in Settings → Edit budget setup.`,
      });
    }

    if (budget.variablePool > 0 && budget.variableSpent > budget.variablePool) {
      const over = budget.variableSpent - budget.variablePool;
      insights.push({
        tone: "bad", icon: "icon-alert", title: "Variable spending is over budget",
        body: `You've spent ${fmtMoney(over, p.currency, { compact: true })} more than this month's variable budget. Today's safe-to-spend is at zero.`,
      });
    }

    const spike = detectUtilitySpike(s);
    if (spike) {
      insights.push({
        tone: "caution", icon: "icon-alert", title: "Utility bills jumped vs. last month",
        body: `Utility spending is up ${spike.pct.toFixed(0)}% versus last month (${fmtMoney(spike.prev, p.currency, { compact: true })} → ${fmtMoney(spike.current, p.currency, { compact: true })}). Worth checking for leaks, tariff changes, or heavier usage.`,
      });
    }

    const savingsRate = budget.salary > 0 ? (Number(p.savings) || 0) / budget.salary : 0;
    if (budget.salary > 0 && savingsRate < 0.10) {
      insights.push({
        tone: "caution", icon: "icon-info", title: "Savings target is thin",
        body: `You're setting aside ${(savingsRate * 100).toFixed(0)}% of salary. Even 10–15% builds a real cushion for a new city over time.`,
      });
    } else if (budget.salary > 0 && savingsRate >= 0.15) {
      insights.push({
        tone: "good", icon: "icon-check-circle", title: "Solid savings habit",
        body: `You're setting aside ${(savingsRate * 100).toFixed(0)}% of salary every month — a strong buffer in the making.`,
      });
    }

    const overdue = getBillsWithStatus(s).filter((b) => b.status === "overdue");
    if (overdue.length) {
      insights.push({
        tone: "bad", icon: "icon-alert",
        title: overdue.length === 1 ? `${overdue[0].name} is overdue` : `${overdue.length} bills are overdue`,
        body: `Mark them paid once settled from Bills so your tracker stays accurate.`,
      });
    }

    if (budget.variablePool > 0 && budget.dailySafeToSpend <= 0 && budget.variableSpent <= budget.variablePool) {
      insights.push({
        tone: "caution", icon: "icon-info", title: "Today's safe-to-spend is running low",
        body: `There's very little variable budget left for the rest of the month. Consider sticking to true essentials.`,
      });
    }

    if (insights.length === 0) {
      insights.push({
        tone: "good", icon: "icon-check-circle", title: "Everything looks on track",
        body: `No warnings right now — keep logging your daily spend to stay ahead of the month.`,
      });
    }
    return insights;
  }

  function computeHealth(s, budget) {
    if (!s.onboarded) return { score: 0, label: "Not set up", cls: "" };
    let score = 100;
    if (budget.disposablePool < 0) score -= 40;
    if (budget.rentRatio > 0.35) score -= 20;
    else if (budget.rentRatio > 0.28) score -= 8;
    if (budget.variablePool > 0 && budget.variableSpent > budget.variablePool) score -= 20;
    const savingsRate = budget.salary > 0 ? (Number(s.profile.savings) || 0) / budget.salary : 0;
    if (budget.salary > 0 && savingsRate < 0.10) score -= 12;
    const overdueCount = getBillsWithStatus(s).filter((b) => b.status === "overdue").length;
    score -= Math.min(20, overdueCount * 10);
    score = clamp(score, 0, 100);

    let label, cls;
    if (score >= 80) { label = "Great"; cls = "good"; }
    else if (score >= 55) { label = "On track"; cls = "good"; }
    else if (score >= 30) { label = "Tight"; cls = "caution"; }
    else { label = "Needs attention"; cls = "bad"; }
    return { score, label, cls };
  }

  function summarizeHealth(budget, health) {
    if (health.score >= 80)
      return `Strong position this month — about ${fmtMoney(Math.max(0, budget.remainingVariableBudget), state.profile.currency, { compact: true })} of flexible budget is still available.`;
    if (health.score >= 55) return `Broadly on track — keep an eye on anything flagged below.`;
    if (health.score >= 30) return `Budget is tight this month. A few adjustments below could help.`;
    return `Your budget needs attention this month — see what's flagged below.`;
  }

  /* ======================= 5. ESSENTIALS CHECKLIST GENERATOR ======================= */

  function buildEssentialChecklist(situation, cityTier) {
    const items = [];
    const add = (name, category) => items.push({ name, category });

    add("Cooking oil", "Kitchen & Pantry");
    add("Flour / rice (staple grain)", "Kitchen & Pantry");
    add("Pulses & lentils", "Kitchen & Pantry");
    add("Salt, spices & masala box", "Kitchen & Pantry");
    add("Tea / coffee", "Kitchen & Pantry");
    add("Sugar", "Kitchen & Pantry");
    if (situation === "family") add("Milk powder / kids' cereal", "Kitchen & Pantry");

    add("Laundry detergent", "Cleaning & Toiletries");
    add("Dish soap", "Cleaning & Toiletries");
    add("Toilet cleaner & disinfectant", "Cleaning & Toiletries");
    add("Toothpaste & toothbrushes", "Cleaning & Toiletries");
    add("Soap / bodywash", "Cleaning & Toiletries");
    if (situation !== "single") add("Shampoo (household pack)", "Cleaning & Toiletries");
    if (situation === "family") add("Kids' hygiene items (as needed)", "Cleaning & Toiletries");

    add("Basic first-aid kit (bandages, antiseptic)", "Health & First-Aid");
    add("Paracetamol / fever reducer", "Health & First-Aid");
    add("ORS sachets", "Health & First-Aid");
    if (situation === "family") {
      add("Kids' multivitamins", "Health & First-Aid");
      add("Thermometer", "Health & First-Aid");
    }

    add("Light bulbs / electrical spares", "Household Essentials");
    add("Drinking water (bottles or filter cartridges)", "Household Essentials");
    add("Gas cylinder / LPG refill", "Household Essentials");
    add("Mosquito repellent / pest control", "Household Essentials");
    if (situation === "family") add("School stationery top-up", "Household Essentials");
    if (cityTier === "high") add("Parking / toll card top-up", "Household Essentials");

    return items;
  }

  function regenerateChecklist(preserveExisting) {
    const situation = state.profile.situation;
    const cityTier = state.profile.cityTier;
    const fresh = buildEssentialChecklist(situation, cityTier);
    const existingByName = new Map(state.checklist.map((it) => [it.name.toLowerCase(), it]));
    const next = fresh.map((f) => {
      const ex = existingByName.get(f.name.toLowerCase());
      return { id: ex ? ex.id : uid(), name: f.name, category: f.category, checked: ex ? ex.checked : false, custom: false };
    });
    if (preserveExisting) {
      state.checklist.filter((it) => it.custom).forEach((it) => next.push(it));
    }
    state.checklist = next;
    state.checklistGeneratedFor = `${situation}-${cityTier}`;
    saveState();
  }

  /* ======================= DOM REFERENCES ======================= */

  const $ = (id) => document.getElementById(id);
  let el = {}; // populated in init()
  let currentView = "dashboard";
  let logMonthCursor = new Date();
  let logCategoryFilter = "all";
  let toastTimer = null;
  let deferredInstallPrompt = null;

  /* ======================= 6. RENDERING ======================= */

  function renderAll() {
    renderDashboard();
    renderLog();
    renderChecklist();
    renderAIPlan();
    updateQACurrencySymbol();
  }

  function renderViewByName(view) {
    if (view === "dashboard") renderDashboard();
    else if (view === "log") renderLog();
    else if (view === "checklist") renderChecklist();
    else if (view === "aiplan") renderAIPlan();
  }

  function switchView(view) {
    document.querySelectorAll(".view").forEach((v) => (v.hidden = v.dataset.view !== view));
    document.querySelectorAll(".nav-btn").forEach((b) => {
      const active = b.dataset.view === view;
      b.classList.toggle("active", active);
      b.setAttribute("aria-current", active ? "page" : "false");
    });
    currentView = view;
    renderViewByName(view);
  }

  function updateQACurrencySymbol() {
    el.qaCurrencySymbol.textContent = CURRENCY_SYMBOLS[state.profile.currency] || state.profile.currency;
  }

  function renderDashboard() {
    const budget = computeBudget(state);
    const currency = state.profile.currency;

    el.heroAmount.textContent = state.onboarded ? fmtMoney(Math.max(0, budget.dailySafeToSpend), currency, { compact: true }) : "—";
    el.heroSub.textContent = state.onboarded
      ? `${budget.daysLeft} day${budget.daysLeft === 1 ? "" : "s"} left in ${monthLabel(new Date())}`
      : "Finish setup to see your daily limit";
    el.heroTomorrowAmount.textContent = state.onboarded
      ? (budget.tomorrowSafeToSpend != null ? fmtMoney(Math.max(0, budget.tomorrowSafeToSpend), currency, { compact: true }) : "New month ahead")
      : "—";

    const now = new Date();
    const dim = daysInMonth(now.getFullYear(), now.getMonth());
    el.monthProgressLabel.textContent = `Day ${now.getDate()} of ${dim} · ${monthLabel(now)}`;
    el.monthProgressFill.style.width = clamp((now.getDate() / dim) * 100, 0, 100) + "%";

    el.variablePoolTotal.textContent = state.onboarded ? `Pool: ${fmtMoney(budget.variablePool, currency, { compact: true })}` : "";

    el.skylineBars.innerHTML = "";
    VARIABLE_KEYS.forEach((k) => {
      const meta = CATEGORY_META[k];
      const budgeted = budget.categoryBudgets[k] || 0;
      const spent = budget.spentByCategory[k] || 0;
      const pct = budgeted > 0 ? clamp((spent / budgeted) * 100, 0, 100) : (spent > 0 ? 100 : 0);
      const over = budgeted > 0 && spent > budgeted;
      const group = document.createElement("div");
      group.className = "skyline-bar-group";
      group.setAttribute("role", "listitem");
      group.innerHTML = `
        <div class="skyline-bar-amount">${fmtMoney(spent, currency, { compact: true })}</div>
        <div class="skyline-bar-track"><div class="skyline-bar-fill${over ? " over" : ""}" style="height:${pct}%"></div></div>
        <div class="skyline-bar-label">${meta.label.split(" ").slice(0, 2).join(" ")}<br><span class="muted">of ${fmtMoney(budgeted, currency, { compact: true })}</span></div>
      `;
      el.skylineBars.appendChild(group);
    });

    const ratioPct = clamp(budget.rentRatio * 100, 0, 100);
    el.ratioFill.style.left = ratioPct + "%";
    if (!state.onboarded) {
      el.ratioText.textContent = "Finish setup to see this";
    } else if (budget.rentRatio > 0.35) {
      el.ratioText.textContent = `Rent is ${ratioPct.toFixed(0)}% of salary — above the 35% guideline for renters.`;
    } else if (budget.rentRatio > 0.28) {
      el.ratioText.textContent = `Rent is ${ratioPct.toFixed(0)}% of salary — workable, but on the higher side.`;
    } else {
      el.ratioText.textContent = `Rent is ${ratioPct.toFixed(0)}% of salary — a healthy margin under the 35% guideline.`;
    }

    renderBillStrip();
    drawBudgetActualChart();
    drawDistributionChart();

    el.fixedList.innerHTML = FIXED_KEYS.map((k) => {
      const meta = CATEGORY_META[k];
      const amount = Number(state.profile[k]) || 0;
      return `
        <div class="ledger-row">
          <div class="ledger-icon gold"><svg width="18" height="18"><use href="#${meta.icon}"/></svg></div>
          <div class="ledger-main"><div class="ledger-title">${escapeHTML(meta.label)}</div></div>
          <div class="ledger-amount">${fmtMoney(amount, currency, { compact: true })}</div>
        </div>`;
    }).join("");
  }

  function renderBillStrip() {
    const list = getBillsWithStatus(state);
    const order = { overdue: 0, "due-soon": 1, upcoming: 2, paid: 3 };
    list.sort((a, b) => (order[a.status] - order[b.status]) || (a.dueDay - b.dueDay));
    el.billStrip.innerHTML = list.map((b) => `
      <button type="button" class="bill-chip" data-bill-chip="${b.id}">
        <div class="bill-chip-name">${escapeHTML(b.name)}</div>
        <div class="bill-chip-day">Due day ${b.dueDay}</div>
        <span class="badge badge-${b.status}">${statusLabel(b.status)}</span>
      </button>
    `).join("");
    el.billStrip.querySelectorAll("[data-bill-chip]").forEach((btn) => {
      btn.addEventListener("click", () => openBillsModal());
    });
  }

  function statusLabel(s) {
    return { paid: "Paid", "due-soon": "Due soon", overdue: "Overdue", upcoming: "Upcoming" }[s] || s;
  }
  function statusIconClass(s) {
    return { paid: "green", "due-soon": "gold", overdue: "coral", upcoming: "" }[s] || "";
  }

  function renderLog() {
    const currency = state.profile.currency;
    el.logMonthLabel.textContent = monthLabel(logMonthCursor);
    const mk = monthKey(logMonthCursor);

    const filtered = state.transactions
      .filter((t) => t.date && t.date.slice(0, 7) === mk)
      .filter((t) => logCategoryFilter === "all" || t.category === logCategoryFilter)
      .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));

    const total = filtered.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
    el.logSummary.innerHTML = `<span>Logged: <strong>${fmtMoney(total, currency, { compact: true })}</strong></span><span>${filtered.length} ${filtered.length === 1 ? "entry" : "entries"}</span>`;

    if (filtered.length === 0) {
      el.txnList.innerHTML = "";
      el.txnEmpty.hidden = false;
      return;
    }
    el.txnEmpty.hidden = true;

    let html = "";
    let lastDate = null;
    filtered.forEach((t) => {
      if (t.date !== lastDate) {
        html += `<div class="ledger-group-header">${dayGroupLabel(t.date)}</div>`;
        lastDate = t.date;
      }
      const meta = CATEGORY_META[t.category] || CATEGORY_META.other;
      html += `
        <div class="ledger-row clickable" data-txn-id="${t.id}">
          <div class="ledger-icon${meta.group === "fixed" ? " gold" : ""}"><svg width="18" height="18"><use href="#${meta.icon}"/></svg></div>
          <div class="ledger-main">
            <div class="ledger-title">${escapeHTML(t.item)}</div>
            <div class="ledger-subtitle">${escapeHTML(meta.label)}</div>
          </div>
          <div class="ledger-amount negative">-${fmtMoney(t.amount, currency, { compact: true })}</div>
        </div>`;
    });
    el.txnList.innerHTML = html;
  }

  function renderChecklist() {
    const situationLabel = { single: "a single person", couple: "a couple", family: "a family with kids" }[state.profile.situation] || "your household";
    const tierLabel = { low: "low-cost", medium: "medium-cost", high: "high-cost" }[state.profile.cityTier] || "your";
    el.checklistSub.textContent = state.onboarded
      ? `Tailored for ${situationLabel} in a ${tierLabel} city`
      : "Finish setup to get a tailored list";

    const groups = {};
    CHECKLIST_CATEGORIES.forEach((c) => (groups[c] = []));
    state.checklist.forEach((item) => {
      if (!groups[item.category]) groups[item.category] = [];
      groups[item.category].push(item);
    });

    const colorCycle = ["--indigo", "--teal", "--gold-fill", "--coral-fill"];
    let html = "";
    Object.keys(groups).forEach((cat, i) => {
      const items = groups[cat];
      if (items.length === 0) return;
      html += `<div class="checklist-group">
        <div class="checklist-group-head" style="border-left-color:${cssVar(colorCycle[i % colorCycle.length])}">${escapeHTML(cat)} <span class="muted small">(${items.filter((it) => it.checked).length}/${items.length})</span></div>`;
      items.forEach((it) => {
        html += `
          <div class="checklist-item${it.checked ? " checked" : ""}">
            <input type="checkbox" data-check-id="${it.id}" ${it.checked ? "checked" : ""} id="chk-${it.id}">
            <label class="checklist-item-name" for="chk-${it.id}">${escapeHTML(it.name)}</label>
            ${it.custom ? `<button type="button" class="checklist-item-del" data-del-id="${it.id}" aria-label="Remove ${escapeHTML(it.name)}"><svg width="16" height="16"><use href="#icon-trash"/></svg></button>` : ""}
          </div>`;
      });
      html += `</div>`;
    });
    if (!html) html = `<p class="empty-state">No checklist yet — finish setup or tap the sparkle icon above to generate one.</p>`;
    el.checklistGroups.innerHTML = html;

    el.checklistGroups.querySelectorAll("[data-check-id]").forEach((cb) => {
      cb.addEventListener("change", () => {
        const item = state.checklist.find((x) => x.id === cb.dataset.checkId);
        if (item) {
          item.checked = cb.checked;
          saveState();
          renderChecklist();
        }
      });
    });
    el.checklistGroups.querySelectorAll("[data-del-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.checklist = state.checklist.filter((x) => x.id !== btn.dataset.delId);
        saveState();
        renderChecklist();
      });
    });
  }

  function renderAIPlan() {
    const budget = computeBudget(state);
    const health = computeHealth(state, budget);
    el.healthBadge.textContent = state.onboarded ? `${health.label} · ${health.score}` : "Not set up";
    el.healthBadge.className = "health-badge " + (health.cls || "");
    el.healthSummary.textContent = state.onboarded ? summarizeHealth(budget, health) : "Finish setup in Settings to get your first read-out.";

    const insights = buildInsights(state, budget);
    if (!state.onboarded) {
      el.insightList.innerHTML = `<div class="ledger-empty">Finish setup to get personalized insights.</div>`;
    } else {
      el.insightList.innerHTML = insights.map((ins) => `
        <div class="ledger-row">
          <div class="ledger-icon ${ins.tone === "bad" ? "coral" : ins.tone === "caution" ? "gold" : "green"}"><svg width="18" height="18"><use href="#${ins.icon}"/></svg></div>
          <div class="ledger-main"><div class="ledger-title">${escapeHTML(ins.title)}</div><div class="ledger-subtitle">${escapeHTML(ins.body)}</div></div>
        </div>`).join("");
    }

    if (state.aiLastResult && state.aiLastResult.text) {
      el.aiPlanOutput.hidden = false;
      el.aiPlanOutput.textContent = state.aiLastResult.text;
    } else {
      el.aiPlanOutput.hidden = true;
    }
  }

  /* ======================= 7. CHARTS ======================= */

  function setupCanvas(canvas, cssHeight) {
    const dpr = window.devicePixelRatio || 1;
    const cssWidth = canvas.parentElement.clientWidth || canvas.clientWidth || 300;
    canvas.width = Math.round(cssWidth * dpr);
    canvas.height = Math.round(cssHeight * dpr);
    canvas.style.width = cssWidth + "px";
    canvas.style.height = cssHeight + "px";
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, width: cssWidth, height: cssHeight };
  }

  function drawBudgetActualChart() {
    const canvas = el.chartBudgetActual;
    if (!canvas || canvas.closest(".view").hidden) return;
    const { ctx, width, height } = setupCanvas(canvas, 220);
    ctx.clearRect(0, 0, width, height);

    const budget = computeBudget(state);
    const keys = [...FIXED_KEYS, ...VARIABLE_KEYS];
    const budgetVals = keys.map((k) => (FIXED_KEYS.includes(k) ? Number(state.profile[k]) || 0 : budget.categoryBudgets[k] || 0));
    const actualVals = keys.map((k) => budget.spentByCategory[k] || 0);
    const maxVal = Math.max(1, ...budgetVals, ...actualVals);

    const padding = { top: 22, right: 8, bottom: 44, left: 8 };
    const chartW = width - padding.left - padding.right;
    const chartH = height - padding.top - padding.bottom;
    const groupW = chartW / keys.length;
    const barW = Math.min(14, groupW * 0.26);

    const ink = cssVar("--ink-soft");
    const teal = cssVar("--teal");
    const coral = cssVar("--coral-fill");
    const hairline = cssVar("--hairline");
    const fontFamily = getComputedStyle(document.body).fontFamily;

    ctx.strokeStyle = hairline;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padding.left, padding.top + chartH + 0.5);
    ctx.lineTo(padding.left + chartW, padding.top + chartH + 0.5);
    ctx.stroke();

    keys.forEach((k, i) => {
      const cx = padding.left + groupW * i + groupW / 2;
      const bH = (budgetVals[i] / maxVal) * chartH;
      const aH = (actualVals[i] / maxVal) * chartH;

      ctx.strokeStyle = teal;
      ctx.lineWidth = 1.4;
      ctx.strokeRect(cx - barW - 2, padding.top + chartH - bH + 0.5, barW, Math.max(0, bH - 1));

      ctx.fillStyle = actualVals[i] > budgetVals[i] && budgetVals[i] > 0 ? coral : teal;
      ctx.globalAlpha = 0.9;
      ctx.fillRect(cx + 2, padding.top + chartH - aH, barW, aH);
      ctx.globalAlpha = 1;

      // Rotated labels: with up to 8 categories on a narrow mobile canvas,
      // horizontal centered labels collide with their neighbors. Angling
      // them gives each one its own lane regardless of word length.
      ctx.save();
      ctx.translate(cx, padding.top + chartH + 6);
      ctx.rotate(-Math.PI / 4);
      ctx.fillStyle = ink;
      ctx.font = "10px " + fontFamily;
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText(CHART_SHORT_LABEL[k] || capitalize(k), 0, 0);
      ctx.restore();
    });

    // Legend swatches (outline = budget, filled = actual) so the stroke vs.
    // fill convention above reads clearly without repeating it per group.
    const legendY = 12;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = "10px " + fontFamily;
    ctx.strokeStyle = teal;
    ctx.lineWidth = 1.4;
    ctx.strokeRect(padding.left, legendY - 5, 10, 10);
    ctx.fillStyle = ink;
    ctx.fillText("Budget", padding.left + 15, legendY);
    const actualLegendX = padding.left + 70;
    ctx.fillStyle = teal;
    ctx.fillRect(actualLegendX, legendY - 5, 10, 10);
    ctx.fillStyle = ink;
    ctx.fillText("Actual", actualLegendX + 15, legendY);
  }

  function drawDistributionChart() {
    const canvas = el.chartDistribution;
    if (!canvas || canvas.closest(".view").hidden) return;
    const size = 140;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    canvas.style.width = size + "px";
    canvas.style.height = size + "px";
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);

    const budget = computeBudget(state);
    const data = ALL_CATEGORY_KEYS.map((k) => ({ key: k, val: budget.spentByCategory[k] || 0 })).filter((d) => d.val > 0);
    el.chartDistributionLegend.innerHTML = "";

    if (data.length === 0) {
      ctx.fillStyle = cssVar("--surface-sunken");
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size / 2 - 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = cssVar("--ink-soft");
      ctx.font = "12px " + getComputedStyle(document.body).fontFamily;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("No spending yet", size / 2, size / 2);
      return;
    }

    const colorVarMap = {
      groceries: "--teal", commute: "--indigo", household: "--gold-fill", health: "--coral-fill",
      rent: "--indigo-strong", utilities: "--gold-text", education: "--green-fill", savings: "--green-text", other: "--ink-soft",
    };
    const colors = {};
    data.forEach((d) => (colors[d.key] = cssVar(colorVarMap[d.key] || "--ink-soft")));

    const total = data.reduce((a, d) => a + d.val, 0);
    const r = size / 2 - 4;
    const inner = r * 0.56;
    let angle = -Math.PI / 2;
    data.forEach((d) => {
      const slice = (d.val / total) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(size / 2, size / 2);
      ctx.arc(size / 2, size / 2, r, angle, angle + slice);
      ctx.closePath();
      ctx.fillStyle = colors[d.key];
      ctx.fill();
      angle += slice;
    });
    ctx.globalCompositeOperation = "destination-out";
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, inner, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = "source-over";

    data.sort((a, b) => b.val - a.val).forEach((d) => {
      const li = document.createElement("li");
      const dot = document.createElement("span");
      dot.className = "legend-dot";
      dot.style.background = colors[d.key];
      const label = document.createElement("span");
      label.textContent = CATEGORY_META[d.key].label;
      const amt = document.createElement("span");
      amt.className = "legend-amount";
      amt.textContent = fmtMoney(d.val, state.profile.currency, { compact: true });
      li.append(dot, label, amt);
      el.chartDistributionLegend.appendChild(li);
    });
  }

  /* ======================= 8. WIZARD ======================= */

  let wizardStep = 1;
  const TOTAL_WIZARD_STEPS = 4;

  function openWizard() {
    wizardStep = 1;
    prefillWizardFromProfile();
    updateWizardStepUI();
    el.wizardCloseBtn.hidden = !state.onboarded;
    showOverlay(el.wizard);
  }

  function prefillWizardFromProfile() {
    const p = state.profile;
    el.wCurrency.value = p.currency;
    el.wSalary.value = p.salary || "";
    document.querySelectorAll('input[name="w-situation"]').forEach((r) => (r.checked = r.value === p.situation));
    document.querySelectorAll('input[name="w-citytier"]').forEach((r) => (r.checked = r.value === p.cityTier));
    el.wRent.value = p.rent || "";
    el.wUtilities.value = p.utilities || "";
    el.wEducation.value = p.education || "";
    el.wSavings.value = p.savings || "";
  }

  function updateWizardStepUI() {
    document.querySelectorAll(".wizard-step").forEach((step) => (step.hidden = Number(step.dataset.step) !== wizardStep));
    document.querySelectorAll("#wizard-dots .dot").forEach((d, i) => d.classList.toggle("active", i === wizardStep - 1));
    el.wizardBackBtn.hidden = wizardStep === 1;
    el.wizardNextBtn.hidden = wizardStep === TOTAL_WIZARD_STEPS;
    el.wizardFinishBtn.hidden = wizardStep !== TOTAL_WIZARD_STEPS;
    clearWizardError();
    if (wizardStep === TOTAL_WIZARD_STEPS) renderWizardReview();
  }

  function clearWizardError() {
    document.querySelectorAll(".field-error").forEach((e) => {
      e.hidden = true;
      e.textContent = "";
    });
  }
  function showWizardError(errId, msg) {
    const e = $(errId);
    e.textContent = msg;
    e.hidden = false;
  }

  function validateWizardStep(step) {
    clearWizardError();
    if (step === 1) {
      const salary = Number(el.wSalary.value);
      if (!el.wSalary.value || isNaN(salary) || salary <= 0) {
        showWizardError("err-step1", "Enter your monthly net salary.");
        return false;
      }
    }
    if (step === 2) {
      const situation = document.querySelector('input[name="w-situation"]:checked');
      const tier = document.querySelector('input[name="w-citytier"]:checked');
      if (!situation || !tier) {
        showWizardError("err-step2", "Pick both your living situation and city cost tier.");
        return false;
      }
    }
    if (step === 3) {
      const vals = [el.wRent.value, el.wUtilities.value, el.wEducation.value, el.wSavings.value];
      if (vals.some((v) => v !== "" && Number(v) < 0)) {
        showWizardError("err-step3", "Amounts can't be negative.");
        return false;
      }
    }
    return true;
  }

  function renderWizardReview() {
    const salary = Number(el.wSalary.value) || 0;
    const rent = Number(el.wRent.value) || 0;
    const utilities = Number(el.wUtilities.value) || 0;
    const education = Number(el.wEducation.value) || 0;
    const savings = Number(el.wSavings.value) || 0;
    const currency = el.wCurrency.value;
    const fixedTotal = rent + utilities + education + savings;
    const disposable = salary - fixedTotal;

    const rows = [
      ["Monthly salary", salary],
      ["Rent & maintenance", -rent],
      ["Utility bills", -utilities],
      ["Education", -education],
      ["Savings", -savings],
    ];
    let html = rows.map(([label, val]) => `
      <div class="ledger-row">
        <div class="ledger-main"><div class="ledger-title">${escapeHTML(label)}</div></div>
        <div class="ledger-amount ${val < 0 ? "negative" : "positive"}">${val < 0 ? "-" : ""}${fmtMoney(Math.abs(val), currency, { compact: true })}</div>
      </div>`).join("");
    html += `
      <div class="ledger-row">
        <div class="ledger-main"><div class="ledger-title">Remaining disposable pool</div><div class="ledger-subtitle">Split across groceries, commute, household &amp; health/buffer</div></div>
        <div class="ledger-amount ${disposable < 0 ? "negative" : "positive"}">${fmtMoney(disposable, currency, { compact: true })}</div>
      </div>`;
    if (disposable < 0) {
      html += `<div class="ledger-row"><div class="ledger-main"><div class="ledger-subtitle" style="color:var(--coral-text)">Fixed commitments exceed your salary. Consider lowering savings or revisiting rent before finishing.</div></div></div>`;
    }
    const rentRatio = salary > 0 ? rent / salary : 0;
    if (rentRatio > 0.35) {
      html += `<div class="ledger-row"><div class="ledger-main"><div class="ledger-subtitle" style="color:var(--coral-text)">Rent is ${(rentRatio * 100).toFixed(0)}% of salary — above the recommended 35%.</div></div></div>`;
    }
    el.wizardReview.innerHTML = html;
  }

  function finishWizard() {
    if (!validateWizardStep(3)) {
      wizardStep = 3;
      updateWizardStepUI();
      return;
    }
    state.profile.currency = el.wCurrency.value;
    state.profile.salary = Number(el.wSalary.value) || 0;
    state.profile.situation = (document.querySelector('input[name="w-situation"]:checked') || {}).value || "single";
    state.profile.cityTier = (document.querySelector('input[name="w-citytier"]:checked') || {}).value || "medium";
    state.profile.rent = Number(el.wRent.value) || 0;
    state.profile.utilities = Number(el.wUtilities.value) || 0;
    state.profile.education = Number(el.wEducation.value) || 0;
    state.profile.savings = Number(el.wSavings.value) || 0;

    const wasOnboarded = state.onboarded;
    state.onboarded = true;

    const newChecklistKey = `${state.profile.situation}-${state.profile.cityTier}`;
    if (state.checklistGeneratedFor !== newChecklistKey) regenerateChecklist(true);

    saveState();
    hideOverlay(el.wizard);
    renderAll();
    toast(wasOnboarded ? "Budget setup updated." : "You're all set! Welcome to your dashboard.");
  }

  /* ======================= 9. EVENT WIRING ======================= */

  function showOverlay(overlay) {
    overlay.hidden = false;
  }
  function hideOverlay(overlay) {
    overlay.hidden = true;
  }

  function toast(msg, ms) {
    el.toast.textContent = msg;
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.hidden = true;
    }, ms || 2600);
  }

  function confirmDialog(title, body) {
    return new Promise((resolve) => {
      el.confirmTitle.textContent = title;
      el.confirmBody.textContent = body;
      showOverlay(el.modalConfirm);
      function cleanup() {
        hideOverlay(el.modalConfirm);
        el.confirmOk.removeEventListener("click", onOk);
        el.confirmCancel.removeEventListener("click", onCancel);
      }
      function onOk() { cleanup(); resolve(true); }
      function onCancel() { cleanup(); resolve(false); }
      el.confirmOk.addEventListener("click", onOk);
      el.confirmCancel.addEventListener("click", onCancel);
    });
  }

  function populateCategorySelect(selectEl, includeAll) {
    selectEl.innerHTML = "";
    if (includeAll) {
      const o = document.createElement("option");
      o.value = "all";
      o.textContent = "All categories";
      selectEl.appendChild(o);
    }
    ALL_CATEGORY_KEYS.forEach((k) => {
      const o = document.createElement("option");
      o.value = k;
      o.textContent = CATEGORY_META[k].label;
      selectEl.appendChild(o);
    });
  }

  function populateChecklistCategorySelect(selectEl) {
    selectEl.innerHTML = "";
    CHECKLIST_CATEGORIES.forEach((c) => {
      const o = document.createElement("option");
      o.value = c;
      o.textContent = c;
      selectEl.appendChild(o);
    });
  }

  function openBillsModal() {
    renderBillsEditList();
    showOverlay(el.modalBills);
  }

  function renderBillsEditList() {
    const list = getBillsWithStatus(state);
    el.billsEditList.innerHTML = list.map((b) => `
      <div class="ledger-row">
        <div class="ledger-icon ${statusIconClass(b.status)}"><svg width="18" height="18"><use href="#${(CATEGORY_META[b.category] || CATEGORY_META.other).icon}"/></svg></div>
        <div class="ledger-main">
          <div class="ledger-title">${escapeHTML(b.name)}</div>
          <div class="ledger-subtitle">Due day ${b.dueDay} · <span class="badge badge-${b.status}">${statusLabel(b.status)}</span></div>
        </div>
        <div style="display:flex;flex-direction:column;gap:.35rem;align-items:flex-end;">
          <input type="number" min="1" max="31" value="${b.dueDay}" data-bill-day="${b.id}" style="width:4.2rem;padding:.35rem;border-radius:8px;border:1px solid var(--hairline);background:var(--bg);color:var(--ink);text-align:center;">
          <button type="button" class="link-btn" data-bill-toggle="${b.id}">${b.paid ? "Mark unpaid" : "Mark paid"}</button>
        </div>
      </div>`).join("");

    el.billsEditList.querySelectorAll("[data-bill-day]").forEach((inp) => {
      inp.addEventListener("change", () => {
        const bill = state.bills.find((x) => x.id === inp.dataset.billDay);
        if (bill) {
          bill.dueDay = clamp(Number(inp.value) || 1, 1, 31);
          saveState();
          renderDashboard();
        }
      });
    });
    el.billsEditList.querySelectorAll("[data-bill-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const bill = state.bills.find((x) => x.id === btn.dataset.billToggle);
        if (!bill) return;
        const curKey = monthKey(new Date());
        bill.paidMonth = bill.paidMonth === curKey ? null : curKey;
        saveState();
        renderBillsEditList();
        renderDashboard();
        renderAIPlan();
      });
    });
  }

  function openTxnEdit(id) {
    const t = state.transactions.find((x) => x.id === id);
    if (!t) return;
    el.teId.value = t.id;
    el.teItem.value = t.item;
    el.teAmount.value = t.amount;
    el.teCategory.value = t.category;
    el.teDate.value = t.date;
    showOverlay(el.modalTxn);
  }

  function exportJSONBackup() {
    const data = JSON.stringify(state, null, 2);
    downloadBlob(data, `smartcity-budget-backup-${todayISO()}.json`, "application/json");
  }
  function csvEscape(s) {
    const str = String(s);
    if (/[",\n]/.test(str)) return '"' + str.replace(/"/g, '""') + '"';
    return str;
  }
  function exportCSVTransactions() {
    const header = ["Date", "Item", "Category", "Amount", "Currency"];
    const rows = state.transactions
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((t) => [t.date, csvEscape(t.item), (CATEGORY_META[t.category] || CATEGORY_META.other).label, t.amount, state.profile.currency]);
    const csv = [header, ...rows].map((r) => r.join(",")).join("\n");
    downloadBlob(csv, `smartcity-transactions-${todayISO()}.csv`, "text/csv");
  }
  function downloadBlob(content, filename, type) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function wireEvents() {
    // Navigation
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    // Top bar
    el.btnTheme.addEventListener("click", toggleThemeQuick);
    el.btnSettings.addEventListener("click", () => {
      syncSettingsPanel();
      showOverlay(el.sheetSettings);
    });
    el.btnInstall.addEventListener("click", async () => {
      if (!deferredInstallPrompt) return;
      el.btnInstall.hidden = true;
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
    });

    // Wizard
    el.wizardNextBtn.addEventListener("click", () => {
      if (!validateWizardStep(wizardStep)) return;
      wizardStep = Math.min(TOTAL_WIZARD_STEPS, wizardStep + 1);
      updateWizardStepUI();
    });
    el.wizardBackBtn.addEventListener("click", () => {
      wizardStep = Math.max(1, wizardStep - 1);
      updateWizardStepUI();
    });
    el.wizardFinishBtn.addEventListener("click", finishWizard);
    el.wizardCloseBtn.addEventListener("click", () => {
      if (state.onboarded) hideOverlay(el.wizard);
    });
    el.btnSmartAllocate.addEventListener("click", () => {
      const salary = Number(el.wSalary.value) || 0;
      if (salary <= 0) {
        toast("Enter your salary first.");
        return;
      }
      const situation = (document.querySelector('input[name="w-situation"]:checked') || {}).value || "single";
      const tier = (document.querySelector('input[name="w-citytier"]:checked') || {}).value || "medium";
      const sugg = smartAllocate(salary, situation, tier);
      el.wRent.value = sugg.rent;
      el.wUtilities.value = sugg.utilities;
      el.wEducation.value = sugg.education;
      el.wSavings.value = sugg.savings;
      toast("Suggested split applied — feel free to adjust.");
    });
    el.wizardForm.addEventListener("submit", (e) => e.preventDefault());

    // Settings sheet
    el.settingsCloseBtn.addEventListener("click", () => hideOverlay(el.sheetSettings));
    el.themeSelect.addEventListener("change", () => {
      state.settings.theme = el.themeSelect.value;
      saveState();
      applyTheme();
    });
    el.btnEditBudget.addEventListener("click", () => {
      hideOverlay(el.sheetSettings);
      openWizard();
    });
    el.btnOpenBackup.addEventListener("click", () => {
      hideOverlay(el.sheetSettings);
      showOverlay(el.modalBackup);
    });
    el.btnResetApp.addEventListener("click", async () => {
      const ok = await confirmDialog("Reset all app data?", "This deletes your budget profile, transactions, bills and checklist from this device. This can't be undone.");
      if (!ok) return;
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(AI_KEY_STORAGE);
      state = defaultState();
      hideOverlay(el.sheetSettings);
      renderAll();
      toast("App data reset.");
      openWizard();
    });

    // Bills modal
    el.btnManageBills.addEventListener("click", openBillsModal);
    el.billsCloseBtn.addEventListener("click", () => hideOverlay(el.modalBills));
    el.billAddForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const name = el.billAddName.value.trim();
      const day = clamp(Number(el.billAddDay.value) || 1, 1, 31);
      if (!name) return;
      state.bills.push({ id: uid(), name, category: "other", dueDay: day, paidMonth: null, custom: true });
      saveState();
      el.billAddName.value = "";
      el.billAddDay.value = "";
      renderBillsEditList();
      renderDashboard();
      toast("Bill added.");
    });

    // Quick add / presets
    el.quickAddForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const item = el.qaItem.value.trim();
      const amount = Number(el.qaAmount.value);
      if (!item || !amount || amount <= 0) {
        toast("Enter an item and an amount greater than zero.");
        return;
      }
      const date = el.qaDate.value || todayISO();
      state.transactions.push({ id: uid(), date, item, amount, category: el.qaCategory.value });
      saveState();
      el.qaItem.value = "";
      el.qaAmount.value = "";
      el.qaItem.focus();
      renderDashboard();
      renderLog();
      renderAIPlan();
      toast("Added to today's log.");
    });
    el.presetRow.querySelectorAll(".preset-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        const preset = PRESETS[chip.dataset.preset];
        if (!preset) return;
        el.qaItem.value = preset.item;
        el.qaCategory.value = preset.category;
        el.qaAmount.focus();
      });
    });

    // Log filters
    el.logPrevMonth.addEventListener("click", () => {
      logMonthCursor = new Date(logMonthCursor.getFullYear(), logMonthCursor.getMonth() - 1, 1);
      renderLog();
    });
    el.logNextMonth.addEventListener("click", () => {
      logMonthCursor = new Date(logMonthCursor.getFullYear(), logMonthCursor.getMonth() + 1, 1);
      renderLog();
    });
    el.logCategoryFilter.addEventListener("change", () => {
      logCategoryFilter = el.logCategoryFilter.value;
      renderLog();
    });
    el.txnList.addEventListener("click", (e) => {
      const row = e.target.closest("[data-txn-id]");
      if (row) openTxnEdit(row.dataset.txnId);
    });

    // Transaction edit modal
    el.txnModalCloseBtn.addEventListener("click", () => hideOverlay(el.modalTxn));
    el.txnEditForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const t = state.transactions.find((x) => x.id === el.teId.value);
      if (!t) return;
      t.item = el.teItem.value.trim() || t.item;
      t.amount = Number(el.teAmount.value) || t.amount;
      t.category = el.teCategory.value;
      t.date = el.teDate.value || t.date;
      saveState();
      hideOverlay(el.modalTxn);
      renderDashboard();
      renderLog();
      renderAIPlan();
      toast("Entry updated.");
    });
    el.teDelete.addEventListener("click", async () => {
      const ok = await confirmDialog("Delete this entry?", "This can't be undone.");
      if (!ok) return;
      state.transactions = state.transactions.filter((x) => x.id !== el.teId.value);
      saveState();
      hideOverlay(el.modalTxn);
      renderDashboard();
      renderLog();
      renderAIPlan();
      toast("Entry deleted.");
    });

    // Checklist
    el.btnRegenerateChecklist.addEventListener("click", async () => {
      const ok = await confirmDialog("Refresh suggested items?", "This updates the tailored list for your household and city tier. Checked items and custom entries are kept.");
      if (!ok) return;
      regenerateChecklist(true);
      renderChecklist();
      toast("Checklist refreshed.");
    });
    el.btnResetChecks.addEventListener("click", async () => {
      const ok = await confirmDialog("Uncheck everything?", "Use this at the start of a new month to start fresh.");
      if (!ok) return;
      state.checklist.forEach((i) => (i.checked = false));
      saveState();
      renderChecklist();
      toast("Checklist reset for the new month.");
    });
    el.checklistAddForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const name = el.ciName.value.trim();
      if (!name) return;
      state.checklist.push({ id: uid(), name, category: el.ciCategory.value, checked: false, custom: true });
      saveState();
      el.ciName.value = "";
      renderChecklist();
    });

    // AI Deep Advice
    el.btnOpenAI.addEventListener("click", () => {
      el.aiKey.value = localStorage.getItem(AI_KEY_STORAGE) || "";
      el.aiFocus.value = "";
      el.aiModalOutput.hidden = true;
      el.aiModalOutput.className = "ai-result";
      showOverlay(el.modalAI);
    });
    el.aiModalCloseBtn.addEventListener("click", () => hideOverlay(el.modalAI));
    el.btnGenerateAI.addEventListener("click", generateAIAdvice);

    // Backup / restore
    el.btnExportJson.addEventListener("click", () => {
      exportJSONBackup();
      toast("Backup downloaded.");
    });
    el.btnExportCsv.addEventListener("click", () => {
      if (state.transactions.length === 0) {
        toast("No transactions to export yet.");
        return;
      }
      exportCSVTransactions();
      toast("CSV downloaded.");
    });
    el.backupCloseBtn.addEventListener("click", () => hideOverlay(el.modalBackup));
    el.importFile.addEventListener("change", async () => {
      const file = el.importFile.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== "object" || !parsed.profile || !Array.isArray(parsed.transactions)) {
          throw new Error("That file doesn't look like a SmartCity Budget AI backup.");
        }
        const ok = await confirmDialog("Import this backup?", "This replaces all current data on this device. This can't be undone.");
        if (!ok) {
          el.importFile.value = "";
          return;
        }
        state = migrateState(parsed);
        saveState();
        renderAll();
        hideOverlay(el.modalBackup);
        toast("Backup imported.");
      } catch (err) {
        toast("Could not import that file: " + err.message);
      }
      el.importFile.value = "";
    });

    // Generic overlay dismissal (backdrop click + Escape)
    document.querySelectorAll(".overlay").forEach((overlay) => {
      overlay.addEventListener("click", (e) => {
        if (e.target !== overlay) return;
        if (overlay.id === "wizard" && !state.onboarded) return;
        if (overlay.id === "modal-confirm") {
          el.confirmCancel.click();
          return;
        }
        hideOverlay(overlay);
      });
    });
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      const open = document.querySelector(".overlay:not([hidden])");
      if (!open) return;
      if (open.id === "wizard" && !state.onboarded) return;
      if (open.id === "modal-confirm") {
        el.confirmCancel.click();
        return;
      }
      hideOverlay(open);
    });

    // Resize -> redraw charts
    window.addEventListener("resize", debounce(() => {
      if (currentView === "dashboard") {
        drawBudgetActualChart();
        drawDistributionChart();
      }
    }, 200));
  }

  /* ======================= 10. AI DEEP ADVICE ======================= */

  function buildAIPrompt() {
    const p = state.profile;
    const budget = computeBudget(state);
    const focus = el.aiFocus.value.trim();
    const parts = [
      `I live as a ${p.situation} household renting in a ${p.cityTier}-cost city. My monthly net salary is ${fmtMoney(p.salary, p.currency)}.`,
      `Fixed monthly commitments: rent ${fmtMoney(p.rent, p.currency)}, utilities ${fmtMoney(p.utilities, p.currency)}, education ${fmtMoney(p.education, p.currency)}, savings ${fmtMoney(p.savings, p.currency)}.`,
      `That leaves roughly ${fmtMoney(budget.variablePool, p.currency)} per month for groceries, commute, household items, and health/buffer spending.`,
      focus ? `Please pay special attention to: ${focus}.` : "",
      `Write a practical, encouraging monthly plan in plain text with no markdown symbols, in two clearly labeled sections: "Meal-Prep Plan" with simple, budget-friendly meal ideas and a rough weekly grocery approach that fits this budget, and "City-Specific Saving Tips" with concrete ways to save money living as a renter in a ${p.cityTier}-cost city as a ${p.situation}. Keep the whole reply under 350 words.`,
    ];
    return parts.filter(Boolean).join(" ");
  }

  async function callGemini(apiKey, promptText) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [{ text: promptText }] }] }),
    });
    if (!res.ok) {
      let msg = `Request failed (${res.status})`;
      try {
        const errJson = await res.json();
        if (errJson && errJson.error && errJson.error.message) msg = errJson.error.message;
      } catch (e) { /* ignore parse failure, use default msg */ }
      throw new Error(msg);
    }
    const data = await res.json();
    const candidate = data && data.candidates && data.candidates[0];
    const text = candidate && candidate.content && candidate.content.parts
      ? candidate.content.parts.map((part) => part.text || "").join("")
      : "";
    if (!text) throw new Error("The API returned an empty response.");
    return text;
  }

  async function generateAIAdvice() {
    const key = el.aiKey.value.trim();
    if (!key) {
      toast("Paste your Gemini API key first.");
      return;
    }
    localStorage.setItem(AI_KEY_STORAGE, key);
    if (!navigator.onLine) {
      toast("You're offline — AI deep advice needs an internet connection.");
      return;
    }
    el.aiModalOutput.hidden = false;
    el.aiModalOutput.className = "ai-result loading";
    el.aiModalOutput.innerHTML = '<span class="spinner"></span><span>Thinking through your budget…</span>';
    el.btnGenerateAI.disabled = true;
    try {
      const prompt = buildAIPrompt();
      const text = await callGemini(key, prompt);
      el.aiModalOutput.className = "ai-result";
      el.aiModalOutput.textContent = text;
      state.aiLastResult = { text, generatedAt: new Date().toISOString() };
      saveState();
      renderAIPlan();
    } catch (err) {
      el.aiModalOutput.className = "ai-result";
      el.aiModalOutput.textContent = "Could not generate a plan: " + (err.message || "Something went wrong talking to the API. Double-check your key and try again.");
    } finally {
      el.btnGenerateAI.disabled = false;
    }
  }

  /* ======================= 11. THEME / INSTALL / SERVICE WORKER / BOOT ======================= */

  function resolveTheme() {
    const t = state.settings.theme;
    if (t === "light" || t === "dark") return t;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function applyTheme() {
    const resolved = resolveTheme();
    document.documentElement.setAttribute("data-theme", resolved);
    el.themeIconUse.setAttribute("href", resolved === "dark" ? "#icon-moon" : "#icon-sun");
    const metaTheme = document.querySelector(`meta[name="theme-color"]:not([media])`);
    if (metaTheme) metaTheme.setAttribute("content", resolved === "dark" ? "#0b1220" : "#4338CA");
    if (currentView === "dashboard") {
      drawBudgetActualChart();
      drawDistributionChart();
    }
  }

  function toggleThemeQuick() {
    const current = document.documentElement.getAttribute("data-theme");
    state.settings.theme = current === "dark" ? "light" : "dark";
    saveState();
    applyTheme();
  }

  function syncSettingsPanel() {
    el.themeSelect.value = state.settings.theme;
    el.settingsProfileSummary.textContent = state.onboarded
      ? `${fmtMoney(state.profile.salary, state.profile.currency, { compact: true })}/mo · ${capitalize(state.profile.situation)} · ${capitalize(state.profile.cityTier)} cost`
      : "Not set up yet";
  }

  function setupInstallPrompt() {
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      el.btnInstall.hidden = false;
    });
    window.addEventListener("appinstalled", () => {
      el.btnInstall.hidden = true;
      deferredInstallPrompt = null;
      toast("App installed.");
    });
  }

  function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("sw.js").catch((err) => {
        console.error("Service worker registration failed:", err);
      });
    });
  }

  function cacheDomRefs() {
    el = {
      btnInstall: $("btn-install"), btnTheme: $("btn-theme"), themeIconUse: $("theme-icon-use"), btnSettings: $("btn-settings"),

      heroAmount: $("hero-amount"), heroSub: $("hero-sub"), heroTomorrowAmount: $("hero-tomorrow-amount"),
      monthProgressLabel: $("month-progress-label"), monthProgressFill: $("month-progress-fill"),
      variablePoolTotal: $("variable-pool-total"), skylineBars: $("skyline-bars"),
      ratioFill: $("ratio-fill"), ratioText: $("ratio-text"),
      billStrip: $("bill-strip"), btnManageBills: $("btn-manage-bills"),
      chartBudgetActual: $("chart-budget-actual"), chartDistribution: $("chart-distribution"), chartDistributionLegend: $("chart-distribution-legend"),
      fixedList: $("fixed-list"),

      quickAddForm: $("quick-add-form"), qaItem: $("qa-item"), qaAmount: $("qa-amount"), qaCurrencySymbol: $("qa-currency-symbol"),
      qaCategory: $("qa-category"), qaDate: $("qa-date"), presetRow: $("preset-row"),
      logPrevMonth: $("log-prev-month"), logMonthLabel: $("log-month-label"), logNextMonth: $("log-next-month"),
      logCategoryFilter: $("log-category-filter"), logSummary: $("log-summary"),
      txnList: $("txn-list"), txnEmpty: $("txn-empty"),

      checklistSub: $("checklist-sub"), btnRegenerateChecklist: $("btn-regenerate-checklist"), btnResetChecks: $("btn-reset-checks"),
      checklistAddForm: $("checklist-add-form"), ciName: $("ci-name"), ciCategory: $("ci-category"), checklistGroups: $("checklist-groups"),

      healthBadge: $("health-badge"), healthSummary: $("health-summary"), insightList: $("insight-list"),
      btnOpenAI: $("btn-open-ai"), aiPlanOutput: $("ai-plan-output"),

      wizard: $("wizard"), wizardCloseBtn: $("wizard-close"), wizardForm: $("wizard-form"),
      wCurrency: $("w-currency"), wSalary: $("w-salary"), wRent: $("w-rent"), wUtilities: $("w-utilities"),
      wEducation: $("w-education"), wSavings: $("w-savings"), btnSmartAllocate: $("btn-smart-allocate"),
      wizardReview: $("wizard-review"), wizardBackBtn: $("wizard-back"), wizardNextBtn: $("wizard-next"), wizardFinishBtn: $("wizard-finish"),

      sheetSettings: $("sheet-settings"), settingsCloseBtn: $("settings-close"), themeSelect: $("theme-select"),
      settingsProfileSummary: $("settings-profile-summary"), btnEditBudget: $("btn-edit-budget"),
      btnOpenBackup: $("btn-open-backup"), btnResetApp: $("btn-reset-app"),

      modalBills: $("modal-bills"), billsCloseBtn: $("bills-close"), billsEditList: $("bills-edit-list"),
      billAddForm: $("bill-add-form"), billAddName: $("bill-add-name"), billAddDay: $("bill-add-day"),

      modalTxn: $("modal-txn"), txnModalCloseBtn: $("txn-modal-close"), txnEditForm: $("txn-edit-form"),
      teId: $("te-id"), teItem: $("te-item"), teAmount: $("te-amount"), teCategory: $("te-category"), teDate: $("te-date"), teDelete: $("te-delete"),

      modalAI: $("modal-ai"), aiModalCloseBtn: $("ai-modal-close"), aiKey: $("ai-key"), aiFocus: $("ai-focus"),
      btnGenerateAI: $("btn-generate-ai"), aiModalOutput: $("ai-modal-output"),

      modalBackup: $("modal-backup"), backupCloseBtn: $("backup-close"), btnExportJson: $("btn-export-json"),
      btnExportCsv: $("btn-export-csv"), importFile: $("import-file"),

      modalConfirm: $("modal-confirm"), confirmTitle: $("confirm-title"), confirmBody: $("confirm-body"),
      confirmCancel: $("confirm-cancel"), confirmOk: $("confirm-ok"),

      toast: $("toast"),
    };
  }

  function init() {
    cacheDomRefs();
    populateCategorySelect(el.qaCategory, false);
    populateCategorySelect(el.logCategoryFilter, true);
    populateCategorySelect(el.teCategory, false);
    populateChecklistCategorySelect(el.ciCategory);
    el.qaDate.value = todayISO();

    wireEvents();
    applyTheme();

    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    const onSchemeChange = () => {
      if (state.settings.theme === "system") applyTheme();
    };
    if (mql.addEventListener) mql.addEventListener("change", onSchemeChange);
    else if (mql.addListener) mql.addListener(onSchemeChange);

    renderAll();

    const params = new URLSearchParams(location.search);
    const requestedView = params.get("view");
    const validViews = ["dashboard", "log", "checklist", "aiplan"];
    switchView(validViews.includes(requestedView) ? requestedView : "dashboard");

    if (!state.onboarded) openWizard();

    registerServiceWorker();
    setupInstallPrompt();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
