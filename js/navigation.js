// ============================================================
// NAVIGATION between pages
// Split from the original script.js on 2026-09-06
// ============================================================

// ============================================================
// 🧭 NAVIGATION
// ============================================================
function navigateTo(pageId) {
  if (pageId === 'admin-page' && !isAdmin()) {
    alert("⛔ Access Denied! Admin privileges required.");
    return;
  }
  if (pageId === 'cc-pulse-page' && !isAdmin()) {
    alert("⛔ Access Denied! Admin privileges required.");
    return;
  }

  if (pageId === 'guide-page' && !guideAllowed()) {
    alert("⛔ The case guide is not open for your account yet.");
    return;
  }

  const pages = document.querySelectorAll('.page');
  pages.forEach(page => {
    page.classList.remove('active-page');
    page.classList.add('hidden-page');
  });

  stopCcPulsePolling();
  stopMyDayCardPolling();

  const targetPage = document.getElementById(pageId);
  if (targetPage) {
    targetPage.classList.remove('hidden-page');
    targetPage.classList.add('active-page');
    
    const bannerMap = {
      'home-page': { id: 'home-banner-container', feedback: true },
      'login-page': { id: 'login-banner-container', feedback: true },
      'towers-page': { id: 'towers-banner-container', feedback: false },
      'unit-mapping-page': { id: 'unit-mapping-banner-container', feedback: false },
      'calculator-page': { id: 'calculator-banner-container', feedback: false },
      'noc-page': { id: 'noc-banner-container', feedback: false },
      'tech-page': { id: 'tech-banner-container', feedback: false },
      'roster-page': { id: 'roster-banner-container', feedback: false },
      'notes-page': { id: 'notes-banner-container', feedback: false },
      'complaints-page': { id: 'complaints-banner-container', feedback: false },
      'hr-page': { id: 'hr-banner-container', feedback: false },
      'admin-page': { id: 'admin-banner-container', feedback: false }
    };

    if (bannerMap[pageId]) {
      createDevBanner(bannerMap[pageId].id, bannerMap[pageId].feedback);
    }
    
    if (pageId === 'home-page') {
      updateDashboardLiveWidget();
      updateUIForRole();
      loadMyDayCard();
      startMyDayCardPolling();
    } else if (pageId === 'towers-page') {
      updateUIForRole();
      handleSelection();
    } else if (pageId === 'unit-mapping-page') {
      resetUnitMappingPage();
    } else if (pageId === 'calculator-page') {
      initCalculatorPage();
    } else if (pageId === 'noc-page') {
      initNocPage();
    } else if (pageId === 'tech-page') {
      renderScheduleCards();
    } else if (pageId === 'roster-page') {
      initRosterPage();
      updateUIForRole();
    } else if (pageId === 'admin-page') {
      renderAdminTable();
      renderAdminAgentsTable();
      switchAdminTab('towers');
    } else if (pageId === 'cc-pulse-page') {
      initCcPulsePage();
    } else if (pageId === 'notes-page') {
      initNotesPage();
    } else if (pageId === 'complaints-page') {
      initComplaintsPage();
    } else if (pageId === 'guide-page') {
      initGuidePage();
    } else if (pageId === 'hr-page') {
      // 🧑‍💼 HR & Payroll: Leave / Sick Leave / Compensation + العدادات (js/leave.js)
      initHrPage();
    }

    // 🔔 الجرس موجود في هيدر كل صفحة - بنحدّث العداد بعد أي تنقل
    if (typeof notesUpdateBell === "function") notesUpdateBell();
  }
}

// ============================================================
// 🔎 (30 نوفمبر) بحث سريع: Ctrl+K (أو /) من أي مكان بعد اللوجن
// اكتب اسم صفحة أو برج -> Enter يوديك عليه على طول (البرج بيتفتح في صفحة Tower Info)
// ============================================================
const SPC_QS_PAGES = [
  { id: "home-page", label: "Home", icon: "fa-house" },
  { id: "towers-page", label: "Master Data & Tower Info", icon: "fa-database", keys: "towers lookup bank deposit" },
  { id: "unit-mapping-page", label: "Unit Mapping Tool", icon: "fa-arrow-right-arrow-left", keys: "units meters" },
  { id: "calculator-page", label: "Final Bill Calculator", icon: "fa-calculator", keys: "final bill" },
  { id: "noc-page", label: "NOC Generator", icon: "fa-file-signature", keys: "noc move in clearance pdf" },
  { id: "tech-page", label: "Technical Schedule & Tracker", icon: "fa-screwdriver-wrench", keys: "inspection technician" },
  { id: "roster-page", label: "Monthly Duty Roster", icon: "fa-calendar-days", keys: "shifts swap" },
  { id: "hr-page", label: "HR & Payroll", icon: "fa-user-tie", keys: "leave sick salary compensation payroll" },
  { id: "notes-page", label: "My Notes & Reminders", icon: "fa-note-sticky", keys: "notes reminders" },
  { id: "complaints-page", label: "Complaint Tracker", icon: "fa-bullhorn", keys: "complaints customer spc escalate" },
  { id: "cc-pulse-page", label: "CC Pulse", icon: "fa-wave-square", keys: "agents calls adherence report", admin: true },
  { id: "admin-page", label: "Admin Panel", icon: "fa-user-shield", admin: true }
];
let spcQsSelected = 0;
let spcQsResults = [];

function spcQsEnsureUi_() {
  if (document.getElementById("spcQsOverlay")) return;
  const style = document.createElement("style");
  style.textContent = `
    #spcQsOverlay{position:fixed;inset:0;z-index:100002;background:rgba(15,23,42,.35);backdrop-filter:blur(3px);display:none;align-items:flex-start;justify-content:center;padding:12vh 16px 16px}
    #spcQsOverlay.open{display:flex}
    .spc-qs-box{width:min(560px,100%);border-radius:18px;overflow:hidden;background:rgba(255,255,255,.92);backdrop-filter:blur(18px) saturate(160%);-webkit-backdrop-filter:blur(18px) saturate(160%);border:1px solid rgba(255,255,255,.8);box-shadow:0 24px 60px rgba(0,0,0,.25)}
    .spc-qs-input{width:100%;box-sizing:border-box;border:none;outline:none;background:transparent;padding:16px 18px;font-size:16px;border-bottom:1px solid rgba(100,116,139,.2)}
    .spc-qs-list{max-height:50vh;overflow-y:auto;padding:6px}
    .spc-qs-item{display:flex;gap:12px;align-items:center;padding:10px 12px;border-radius:10px;cursor:pointer;color:#1f2937;font-size:14px}
    .spc-qs-item i{width:18px;text-align:center;color:#64748b}
    .spc-qs-item .spc-qs-kind{margin-left:auto;font-size:11px;color:#94a3b8;text-transform:uppercase;letter-spacing:.04em}
    .spc-qs-item.active{background:rgba(37,99,235,.1)}
    .spc-qs-empty{padding:14px 16px;color:#64748b;font-size:14px}
    .spc-qs-hint{padding:8px 14px;font-size:11px;color:#94a3b8;border-top:1px solid rgba(100,116,139,.15)}
    #spcQsButton{position:fixed;right:18px;bottom:18px;z-index:9998;width:46px;height:46px;border-radius:50%;border:1px solid rgba(255,255,255,.8);background:rgba(255,255,255,.75);backdrop-filter:blur(12px);box-shadow:0 8px 20px rgba(0,0,0,.15);cursor:pointer;font-size:17px;color:#334155;display:none}
    body.spc-logged-in #spcQsButton{display:block}
  `;
  document.head.appendChild(style);

  const overlay = document.createElement("div");
  overlay.id = "spcQsOverlay";
  overlay.innerHTML = `<div class="spc-qs-box" role="dialog" aria-modal="true" aria-label="Quick search">
      <input id="spcQsInput" class="spc-qs-input" type="text" placeholder="Search pages or towers..." autocomplete="off">
      <div id="spcQsList" class="spc-qs-list"></div>
      <div class="spc-qs-hint">↑ ↓ to move · Enter to open · Esc to close · Ctrl+K anytime</div>
    </div>`;
  document.body.appendChild(overlay);
  overlay.addEventListener("click", e => { if (e.target === overlay) spcQsClose(); });
  const input = overlay.querySelector("#spcQsInput");
  input.addEventListener("input", () => { spcQsSelected = 0; spcQsRender_(input.value); });
  input.addEventListener("keydown", e => {
    if (e.key === "ArrowDown") { e.preventDefault(); spcQsSelected = Math.min(spcQsSelected + 1, spcQsResults.length - 1); spcQsRender_(input.value, true); }
    else if (e.key === "ArrowUp") { e.preventDefault(); spcQsSelected = Math.max(spcQsSelected - 1, 0); spcQsRender_(input.value, true); }
    else if (e.key === "Enter") { e.preventDefault(); spcQsOpenResult_(spcQsResults[spcQsSelected]); }
    else if (e.key === "Escape") { e.preventDefault(); spcQsClose(); }
  });

  const btn = document.createElement("button");
  btn.id = "spcQsButton"; btn.type = "button"; btn.title = "Quick search (Ctrl+K)"; btn.setAttribute("aria-label", "Quick search");
  btn.innerHTML = '<i class="fa-solid fa-magnifying-glass"></i>';
  btn.onclick = () => spcQsOpen();
  document.body.appendChild(btn);
}

function spcQsIsLoggedIn_() { return !!localStorage.getItem("sessionToken"); }

function spcQsSearch_(q) {
  const query = String(q || "").trim().toLowerCase();
  const admin = typeof isAdmin === "function" && isAdmin();
  const pages = SPC_QS_PAGES.filter(p => !p.admin || admin).map(p => ({ kind: "Page", label: p.label, icon: p.icon, pageId: p.id, hay: (p.label + " " + (p.keys || "")).toLowerCase() }));
  const towers = Object.keys(typeof towersData === "object" && towersData ? towersData : {}).sort().map(name => ({ kind: "Tower", label: name, icon: "fa-building", tower: name, hay: name.toLowerCase() }));
  if (!query) return pages;
  const words = query.split(/\s+/);
  const score = (it) => {
    if (!words.every(w => it.hay.includes(w))) return -1;
    return (it.hay.startsWith(query) ? 3 : 0) + (it.kind === "Page" ? 1 : 0);
  };
  return [...pages, ...towers].map(it => ({ it, s: score(it) })).filter(x => x.s >= 0).sort((a, b) => b.s - a.s).slice(0, 30).map(x => x.it);
}

function spcQsRender_(q, keepScroll) {
  spcQsResults = spcQsSearch_(q);
  const list = document.getElementById("spcQsList");
  list.textContent = "";
  if (!spcQsResults.length) {
    const empty = document.createElement("div"); empty.className = "spc-qs-empty"; empty.textContent = "No matches";
    list.appendChild(empty); return;
  }
  spcQsResults.forEach((r, i) => {
    const row = document.createElement("div");
    row.className = "spc-qs-item" + (i === spcQsSelected ? " active" : "");
    const ic = document.createElement("i"); ic.className = `fa-solid ${r.icon}`;
    const label = document.createElement("span"); label.textContent = r.label;
    const kind = document.createElement("span"); kind.className = "spc-qs-kind"; kind.textContent = r.kind;
    row.appendChild(ic); row.appendChild(label); row.appendChild(kind);
    row.onmouseenter = () => { spcQsSelected = i; list.querySelectorAll(".spc-qs-item").forEach((el, j) => el.classList.toggle("active", j === i)); };
    row.onclick = () => spcQsOpenResult_(r);
    list.appendChild(row);
    if (i === spcQsSelected && keepScroll) row.scrollIntoView({ block: "nearest" });
  });
}

function spcQsOpen() {
  if (!spcQsIsLoggedIn_()) return;
  spcQsEnsureUi_();
  const overlay = document.getElementById("spcQsOverlay");
  const input = document.getElementById("spcQsInput");
  overlay.classList.add("open");
  input.value = ""; spcQsSelected = 0; spcQsRender_("");
  setTimeout(() => input.focus(), 30);
}

function spcQsClose() {
  const overlay = document.getElementById("spcQsOverlay");
  if (overlay) overlay.classList.remove("open");
}

function spcQsOpenResult_(r) {
  if (!r) return;
  spcQsClose();
  if (r.pageId) { navigateTo(r.pageId); return; }
  if (r.tower) {
    navigateTo("towers-page");
    const input = document.getElementById("towerInput");
    if (input) { input.value = r.tower; if (typeof handleSelection === "function") handleSelection(); }
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("keydown", e => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || "") || (e.target && e.target.isContentEditable);
    if ((e.ctrlKey || e.metaKey) && (e.key === "k" || e.key === "K")) { e.preventDefault(); spcQsOpen(); }
    else if (e.key === "/" && !typing) { e.preventDefault(); spcQsOpen(); }
  });
  window.addEventListener("load", () => {
    spcQsEnsureUi_();
    const sync = () => document.body.classList.toggle("spc-logged-in", spcQsIsLoggedIn_() && !document.getElementById("login-page")?.classList.contains("active-page"));
    sync(); setInterval(sync, 1500);
  });
}
