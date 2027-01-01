// ============================================================
// CORE: config, session/auto-logout, sheets logging, shared data, helpers, dev banner
// Split from the original script.js on 2026-09-06
// ============================================================

// ============================================================
// 🌐 GOOGLE SHEETS INTEGRATION URL & BACKEND API URL
// ============================================================
const GOOGLE_SHEET_API_URL = "https://script.google.com/macros/s/AKfycbzhjZ7HOUzKzcmCMrzsIUQMnX9dsbS3_qrEM0-v696OjjlMX3A5wSJUkbs5BDEH7UyM/exec";
// 🔐 (29 نوفمبر) أي طلب رايح لسيرفر Render بياخد معاه تذكرة الموظف (sessionToken)
// في Header اسمه X-Session-Token - السيرفر بقى بيرفض أي طلب من غيرها.
// متعمل هنا مرة واحدة بدل ما نعدّل كل fetch في كل ملف.
const PYTHON_BACKEND_ORIGIN = "https://help-spc-backup.onrender.com";
(function attachSessionTokenToBackendCalls() {
  if (typeof window === "undefined" || !window.fetch || window.__spcFetchPatched) return;
  window.__spcFetchPatched = true;
  const originalFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    try {
      const url = typeof input === "string" ? input : (input && input.url) || "";
      if (url.indexOf(PYTHON_BACKEND_ORIGIN) === 0) {
        const token = localStorage.getItem("sessionToken") || "";
        const opts = Object.assign({}, init || {});
        const headers = new Headers(opts.headers || (typeof input !== "string" && input.headers) || {});
        if (token) headers.set("X-Session-Token", token);
        opts.headers = headers;
        return originalFetch(input, opts);
      }
    } catch (e) {
      console.warn("session header attach failed:", e);
    }
    return originalFetch(input, init);
  };
})();

const PYTHON_BACKEND_NOC_URL = "https://help-spc-backup.onrender.com/generate-noc";
const PYTHON_BACKEND_OWNER_NOC_URL = "https://help-spc-backup.onrender.com/generate-owner-noc";
const PYTHON_BACKEND_RENT_NOC_URL = "https://help-spc-backup.onrender.com/generate-rent-noc";
const PYTHON_BACKEND_MOVE_IN_URL = "https://help-spc-backup.onrender.com/generate-move-in-clearance";
const PYTHON_BACKEND_AGENT_STATUS_URL = "https://help-spc-backup.onrender.com/api/agent-status";
const PYTHON_BACKEND_TOWERS_URL = "https://help-spc-backup.onrender.com/api/towers";
const PYTHON_BACKEND_CONTRACT_NUMBERS_URL = "https://help-spc-backup.onrender.com/api/contract-numbers";
const PYTHON_BACKEND_CONTRACT_DETAIL_URL = "https://help-spc-backup.onrender.com/api/contract-detail";
const PYTHON_BACKEND_BREAK_STATUS_URL = "https://help-spc-backup.onrender.com/api/break/status";
const PYTHON_BACKEND_BREAK_REQUEST_URL = "https://help-spc-backup.onrender.com/api/break/request";
const PYTHON_BACKEND_BREAK_CANCEL_URL = "https://help-spc-backup.onrender.com/api/break/cancel";
const PYTHON_BACKEND_BREAK_SET_CAP_URL = "https://help-spc-backup.onrender.com/api/break/admin/set-cap";

// ============================================================
// ⏱️ AUTO-LOGOUT ON INACTIVITY (20 MINUTES)
// ============================================================
let inactivityTimer;
const INACTIVITY_LIMIT = 20 * 60 * 1000; // 20 دقيقة بالمللي ثانية

function resetInactivityTimer() {
  clearTimeout(inactivityTimer);
  
  // التشغيل فقط إذا كان المستخدم مسجل دخول بالفعل
  if (localStorage.getItem("loggedInUser")) {
    inactivityTimer = setTimeout(autoLogoutUser, INACTIVITY_LIMIT);
  }
}

function autoLogoutUser() {
  // 1. مسح الجلسة وبيانات الدخول
  localStorage.removeItem("loggedInUser");
  localStorage.removeItem("userPassword");
  localStorage.removeItem("sessionToken");
  localStorage.removeItem("userRole");
  localStorage.removeItem("userFullName");
  localStorage.removeItem("userEmail");
  spcForgetCopy();
  
  // 2. تنظيف محركات البحث المفتوحة
  clearSearch();
  clearSchedSearch();
  clearMappingSearch();
  if (typeof stopBreakQueuePolling === "function") stopBreakQueuePolling();

  // 3. التوجيه الفوري لشاشة تسجيل الدخول
  navigateTo('login-page');
  
  // 4. إظهار رسالة تنبيه مخصصة
  alert("⚠️ Session expired due to 20 minutes of inactivity. Please log in again.");
}

// مراقبة أفعال المستخدم لإعادة ضبط المؤقت باستمرار عند التفاعل
['mousemove', 'keydown', 'click', 'scroll', 'touchstart'].forEach(event => {
  window.addEventListener(event, resetInactivityTimer);
});

// ============================================================
// 📝 LOGGING FUNCTION TO GOOGLE SHEETS (NOC & CLEARANCE LOGS)
// ============================================================
function sendLogToGoogleSheet(logPayload) {
  const currentUser = localStorage.getItem("userFullName") || localStorage.getItem("loggedInUser") || "Unknown User";

  // حساب وقت وتاريخ الإمارات (Asia/Dubai) دائماً بغض النظر عن موقع الموظف
  const now = new Date();
  const options = {
    timeZone: "Asia/Dubai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  };
  
  const formatter = new Intl.DateTimeFormat("en-CA", options);
  const uaeTimestamp = formatter.format(now).replace(",", "");

  const dataToSend = {
    action: "logNoc",
    token: localStorage.getItem("sessionToken") || "",
    user: currentUser,
    noc_type: logPayload.noc_type || "-",
    tenant_name: logPayload.tenant_name || "-",
    tenant_contract: logPayload.tenant_contract || "-",
    owner_name: logPayload.owner_name || "-",
    owner_contract: logPayload.owner_contract || "-",
    tower_name: logPayload.tower_name || "-",
    unit_no: logPayload.unit_no || "-",
    timestamp: uaeTimestamp
  };

  fetch(GOOGLE_SHEET_API_URL, {
    method: "POST",
    mode: "no-cors",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(dataToSend)
  }).catch(err => console.error("Error logging to Google Sheet:", err));
}

// ============================================================
// 🏢 DYNAMIC TOWERS, SYSTEM DATA, MAPPING DATA & USERS
// ============================================================
let towersData = {};
let scheduleData = [];
let rosterData = [];
let dynamicUnitMapping = [];
let dynamicUsers = {};

function parseMonthAndYear(val) {
  if (!val) return { month: 8, year: 2026 };
  let str = String(val).trim();
  
  if (str.includes("/") || str.includes("-")) {
    let parts = str.split(/[/|-]/);
    if (parts.length === 3) {
      return { month: parseInt(parts[1], 10), year: parseInt(parts[2], 10) };
    } else if (parts.length === 2) {
      return { month: parseInt(parts[0], 10), year: parseInt(parts[1], 10) };
    }
  }
  
  return { month: parseInt(str, 10) || 8, year: 2026 };
}

// ============================================================
// ⚡ (29 ديسمبر) آخر نسخة من بيانات الشيت محفوظة على الجهاز: البورتال بيفتح بيها فورًا
// والنسخة الجديدة بتتسحب في الخلفية. النسخة مربوطة باليوزر نفسه، وبتتمسح مع أي خروج
// (يدوي / خمول / تسجيل خروج للجميع)، ومن غير قايمة اليوزرز.
// ============================================================
const SPC_COPY_KEY = "spcSheetCopy";
let spcDataFresh = false;  // وصلت بيانات حقيقية من الشيت من ساعة فتح الصفحة / الدخول؟
let spcFirstLoadDone = false; // أول محاولة سحب خلصت (نجحت أو لأ)
let spcShownCopy = null;   // نص النسخة المحفوظة المعروضة دلوقتي (لحد ما الجديدة توصل)

const SPC_MYDAY_COPY_KEY = "spcMyDayCopy";
const SPC_HOURS_COPY_KEY = "spcHoursCopy";

function spcForgetCopy() {
  [SPC_COPY_KEY, SPC_MYDAY_COPY_KEY, SPC_HOURS_COPY_KEY].forEach(key => {
    try { localStorage.removeItem(key); } catch (e) { /* مش مهم */ }
  });
}

// نسخ صغيرة لتقرير واحد (My Day / الساعات): أرقام وقت بس. الشكاوى والإجازات مابتتخزنش على الجهاز أبدًا
function spcKeepReport(key, report) {
  try { localStorage.setItem(key, JSON.stringify(Object.assign({ user: localStorage.getItem("loggedInUser") }, report))); }
  catch (e) { try { localStorage.removeItem(key); } catch (e2) { /* مش مهم */ } }
}

function spcKeptReport(key) {
  try {
    const report = JSON.parse(localStorage.getItem(key) || "null");
    return report && report.user === localStorage.getItem("loggedInUser") && !spcSessionExpired() ? report : null;
  } catch (e) { return null; }
}

const SPC_UPDATING_NOTE = `<div style="font-size:12px;color:#92400e;margin:4px 0 10px;"><i class="fa-solid fa-spinner fa-spin"></i> Last saved numbers, updating now...</div>`;

// الإشارة (وقت آخر تغيير) أقدم بوضوح من بداية التحميل المسبق؟ يبقى التحميل ده شايف التغيير ومفيش داعي نعيده.
// 5 دقايق فرق احتياطي لاختلاف ساعة الجهاز عن السيرفر، وأي شك = نحمّل تاني
function spcPreloadCovers(signal, startedAt) {
  const changedAt = Number(signal);
  return startedAt > 0 && (changedAt === 0 || changedAt > 1e12) && changedAt < startedAt - 5 * 60000;
}

function spcSaveCopy(user, data) {
  const text = JSON.stringify(Object.assign({}, data, { users: undefined }));
  try { localStorage.setItem(SPC_COPY_KEY, JSON.stringify({ user, text })); }
  catch (e) { spcForgetCopy(); } // المساحة خلصت - البورتال يشتغل عادي من غير نسخة
  return text;
}

function spcSessionExpired() {
  try {
    const part = (localStorage.getItem("sessionToken") || "").split(".")[0].replace(/-/g, "+").replace(/_/g, "/");
    const exp = Number(JSON.parse(atob(part)).exp);
    return exp > 0 && exp < Date.now();
  } catch (e) { return false; } // مش مقروءة - السيرفر هو اللي بيحكم
}

function spcShowSavedCopy() {
  try {
    const copy = JSON.parse(localStorage.getItem(SPC_COPY_KEY) || "null");
    if (!copy) return false;
    if (copy.user !== localStorage.getItem("loggedInUser") || spcSessionExpired()) { spcForgetCopy(); return false; }
    spcApplyAllData(JSON.parse(copy.text));
    spcShownCopy = copy.text;
    return true;
  } catch (e) {
    spcForgetCopy();
    return false;
  }
}

// يوزر جديد بيدخل من غير ما الصفحة تتفتح من الأول: مفيش حاجة من اللي قبله تفضل ظاهرة
function spcClearShownData() {
  spcDataFresh = false;
  spcFirstLoadDone = false;
  spcShownCopy = null;
  leaveForgetUser();
  towersData = {}; scheduleData = []; rosterData = []; dynamicUnitMapping = []; dynamicUsers = {};
  populateDatalist();
  const myDay = document.getElementById("myDayCardContainer");
  if (myDay) myDay.innerHTML = "";
  myDayCardCurrentDate = null;
}

// بيفتح الهوم فورًا ويسحب بيانات الشيت وراه
function spcOpenHome() {
  resetInactivityTimer();
  navigateTo('home-page');
  initBreakQueueGlobal(); // ☕ يبدأ يشتغل في الخلفية طول ما هو مسجل دخول
  cmpPreload();   // الشكاوى والإجازات بتتجهز من دلوقتي، قبل ما اليوزر يفتح صفحتها
  leavePreload();
  return spcLoadFreshData();
}

function spcLoadFreshData(triesLeft = 4) {
  const user = localStorage.getItem("loggedInUser");
  return fetchAllDataFromGoogleSheet().then(changed => {
    if (localStorage.getItem("loggedInUser") !== user) return;
    spcFirstLoadDone = true;
    if (!spcDataFresh && triesLeft > 0) { // الشيت مردش: نحاول تاني بدل ما نسيب نسخة قديمة أو صفحة فاضية
      setTimeout(() => {
        if (user && !spcDataFresh && localStorage.getItem("loggedInUser") === user) spcLoadFreshData(triesLeft - 1);
      }, 15000);
      return;
    }
    if (changed) spcRefreshOpenPage();
  });
}

// الصفحات اللي بتترسم مرة واحدة وقت فتحها، لو اليوزر سبق البيانات ودخل عليها
function spcRefreshOpenPage() {
  const page = document.querySelector(".active-page");
  const id = page ? page.id : "";
  if (id === "home-page") {
    updateDashboardLiveWidget();
    loadMyDayCard(myDayCardCurrentDate);
  } else if (id === "admin-page") {
    renderAdminAgentsTable(document.getElementById("adminAgentSearchInput")?.value || "");
  } else if (id === "hr-page") {
    if (hrCurrentTab === "hours") hrHoursState.data = null; // الروستر اتغير، الحسبة تتعاد
    if (hrCurrentTab === "hours" || hrCurrentTab === "payroll") hrSwitchTab(hrCurrentTab);
    else leaveAfterRosterRefresh();
  } else if (id === "roster-page") {
    leaveAfterRosterRefresh();
  }
}

function spcApplyAllData(data) {
  if (data.users && typeof data.users === "object") {
    dynamicUsers = data.users;
  }

  if (data.towers && typeof data.towers === "object") {
    towersData = data.towers;
    populateDatalist();
    handleSelection();
    if (document.getElementById("admin-page") && !document.getElementById("admin-page").classList.contains("hidden-page")) {
      renderAdminTable();
    }
  }

  let rawRoster = data.roster || data.Roster || data.ROSTER || data.rosters;
  if (rawRoster) {
    if (!Array.isArray(rawRoster) && typeof rawRoster === "object") {
      rawRoster = Object.values(rawRoster);
    }

    if (Array.isArray(rawRoster) && rawRoster.length > 0) {
      rosterData = rawRoster.map(agent => {
        let parsedDate = parseMonthAndYear(agent.month);
        return {
          name: agent.name || agent.Name || agent.Agent || agent.agent || "Unknown",
          dept: agent.dept || agent.Dept || agent.Department || agent.department || "Calls",
          lang: agent.lang || agent.Lang || agent.Language || agent.language || "Ara",
          month: parsedDate.month,
          year: parsedDate.year,
          schedule: agent.schedule || agent.Schedule || agent.days || agent.Days || {}
        };
      });

      populateAgentDropdown();
      renderRosterView();
      renderFullMonthlyTable();
      updateDashboardLiveWidget();
    }
  }

  let rawSchedule = data.schedule || data.Schedule || data.SCHEDULE;
  if (rawSchedule && Array.isArray(rawSchedule)) {
    let parsedSchedule = [];

    if (rawSchedule.length > 0 && rawSchedule[0].day && Array.isArray(rawSchedule[0].buildings)) {
      parsedSchedule = rawSchedule;
    } else {
      const groupedMap = {};

      rawSchedule.forEach(row => {
        Object.keys(row).forEach(dayKey => {
          const cleanDay = String(dayKey).trim();
          const building = String(row[dayKey]).trim();

          if (building && building !== "null" && building !== "" && cleanDay && cleanDay.toLowerCase() !== "null") {
            if (!groupedMap[cleanDay]) {
              groupedMap[cleanDay] = [];
            }
            if (!groupedMap[cleanDay].includes(building)) {
              groupedMap[cleanDay].push(building);
            }
          }
        });
      });

      parsedSchedule = Object.keys(groupedMap).map(day => ({
        day: day,
        buildings: groupedMap[day]
      }));
    }

    scheduleData = parsedSchedule;
  }

  if (data.unitMapping && Array.isArray(data.unitMapping)) {
    dynamicUnitMapping = data.unitMapping;
    renderUnitMappingTable();
  }

  renderScheduleCards(document.getElementById("schedSearchInput")?.value || "");
}

// 📋 عقود تاور من السيرفر: القايمة الجاهزة بتوصل فورًا، ولو قديمة بنسأل عن الجديدة في
// الخلفية ونبلّغ onList تاني بس لو اتغيرت. onList(contracts, isUpdate)
function spcLoadContracts(propertyId, onList) {
  const url = `${PYTHON_BACKEND_CONTRACT_NUMBERS_URL}?property_id=${encodeURIComponent(propertyId)}`;
  const read = u => fetch(u).then(r => { if (!r.ok) throw new Error("contracts " + r.status); return r.json(); });
  return read(url).then(first => {
    const list = first.contracts || [];
    onList(list, false);
    if (!first.stale) return;
    read(url + "&fresh=1").then(second => {
      const fresh = second.contracts || [];
      if (fresh.length && JSON.stringify(fresh) !== JSON.stringify(list)) onList(fresh, true);
    }).catch(() => { /* القايمة الجاهزة لسه شغالة */ });
  });
}

function fetchAllDataFromGoogleSheet() {
  // 🔐 من غير session token صحيح، الـ Apps Script بقى بيرفض الطلب ومبيرجعش
  // أي داتا حقيقية (شوف الشرح في Code.gs's doGet) - التوكن ده هو نفسه اللي
  // بيترجع من اللوجن ومتخزن في localStorage. لو لسه مسجلش دخول (أو التوكن
  // فاضي)، الطلب هيرجع رد error بسيط وكل الحقول (towers/roster/...) هتفضل
  // فاضية زي ما هي - الصفحة مش هتتكسر، بس مش هتشوف أي داتا لحد ما يسجل دخول
  const sessionToken = localStorage.getItem("sessionToken") || "";
  const requestedBy = localStorage.getItem("loggedInUser") || "";
  const nocacheUrl = GOOGLE_SHEET_API_URL + "?t=" + new Date().getTime() + "&token=" + encodeURIComponent(sessionToken);

  return fetch(nocacheUrl, { 
    method: 'GET',
    redirect: 'follow',
    headers: {
      'Accept': 'application/json'
    }
  })
    .then(response => { if (!response.ok) throw new Error("sheet " + response.status); return response.json(); })
    .then(data => {
      // الرد وصل بعد ما اليوزر خرج أو يوزر تاني دخل - مش بتاعه، بنتجاهله
      if ((localStorage.getItem("loggedInUser") || "") !== requestedBy) return;

      const accepted = !!(data.towers && typeof data.towers === "object");
      if (requestedBy && accepted) {
        const text = spcSaveCopy(requestedBy, data);
        // نفس النسخة المعروضة بالظبط - مفيش داعي نعيد رسم الصفحة تحت إيد اليوزر
        const unchanged = !spcDataFresh && spcShownCopy === text;
        spcDataFresh = true;
        spcShownCopy = null;
        if (unchanged) return false;
      } else if (spcShownCopy !== null) {
        // السيرفر رفض الجلسة: النسخة المحفوظة ماينفعش تفضل معروضة
        spcForgetCopy();
        location.reload();
        return;
      }
      spcApplyAllData(data);
      console.log("✅ Google Sheet Live Synchronization Complete!");
      return true; // فيه جديد اترسم
    })
    .catch(err => {
      console.error("❌ Failed to fetch Google Sheet data:", err);
      renderScheduleCards(document.getElementById("schedSearchInput")?.value || "");
    });
}

// ============================================================
// 🗓 HELPER FUNCTIONS
// ============================================================
function getDayNameShort(dayNumber, customMonth, customYear) {
  const dateInput = document.getElementById("rosterDateInput");
  
  let targetYear = customYear || 2026;
  let targetMonth = customMonth || 8;

  if (!customMonth && dateInput && dateInput.value) {
    const parts = dateInput.value.split("-");
    targetYear = parseInt(parts[0], 10);
    targetMonth = parseInt(parts[1], 10);
  }

  const date = new Date(targetYear, targetMonth - 1, dayNumber);
  return date.toLocaleDateString('en-US', { weekday: 'short' });
}

function getDefaultDepositAmountText(towerName) {
  const lowerName = towerName.toLowerCase();
  if (lowerName.includes("centurion")) {
    return "4,000 AED (For Offices)";
  } else if (lowerName.includes("reem bay") || lowerName.includes("torino")) {
    return "No Security Deposit Required by SPC";
  } else if (
    lowerName.includes("gemini") || lowerName.includes("elz") || 
    lowerName.includes("glamz") || lowerName.includes("lawnz") || 
    lowerName.includes("miraclz") || lowerName.includes("resortz") || 
    lowerName.includes("starz")
  ) {
    return "Studio & 1BHK: 1,000 AED\n2BHK: 2,000 AED\n3BHK+: 3,000 AED";
  } else if (lowerName.includes("bali")) {
    return "Capacity charges * 8";
  } else if (lowerName.includes("maison")) {
    return "Unit Capacity * 62.5 * 8";
  } else {
    return "Check prior owner or tenant account";
  }
}

let liveClockInterval = null;

// ============================================================
// 💖 Dynamic Developer Banner
// ============================================================
function createDevBanner(containerId, showFeedback = true) {
    const container = document.getElementById(containerId);
    if (!container) return;

    if (container.querySelector('.dev-banner-card')) return;

    const bannerHTML = `
        <div class="dev-banner-card">
            <div class="dev-banner-header">
                <i class="fa-solid fa-heart"></i>
                <h3>Designed & Developed with Love</h3>
            </div>
            <p>
                Built to support our team's daily efficiency by 
                <span class="dev-name-badge"><i class="fa-solid fa-user-gear"></i> Fares Elmasry</span>
            </p>
            ${showFeedback ? `
            <p style="margin-top: 6px; font-size: 11.5px; color: #5a6a75; font-weight: 700;">
                <i class="fa-solid fa-comments"></i> For any feedback, updates, or feature requests, contact me directly!
            </p>` : ''}
        </div>
    `;

    container.insertAdjacentHTML('beforeend', bannerHTML);
}

// ============================================================
// 🚨 (30 نوفمبر) شريط أحمر للأدمن بس لو الـ Apps Script وقف (زي لما جوجل طلبت موافقة
// جديدة الساعة 3 الفجر وفضل واقف 10 ساعات ومحدش عرف). السيرفر بيحفظ أي حالة متسجلتش
// ويبعتها أول ما السكريبت يرجع - الشريط بس عشان تعرف بسرعة وتصلحه.
// ============================================================
const SYSTEM_HEALTH_URL = `${PYTHON_BACKEND_ORIGIN}/api/system-health`;
const APPS_SCRIPT_EDITOR_URL = "https://script.google.com/home/projects/1cTgnnry6NwxSMVlNcR7fnSLZvMJ4QPIHSVJ0STYoPGQOmBtA9kqdaKRB/edit";

function renderSystemHealthBanner(info) {
  let bar = document.getElementById("systemHealthBanner");
  if (!info) { if (bar) bar.remove(); return; }
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "systemHealthBanner";
    bar.style.cssText = "position:fixed;top:0;left:0;right:0;z-index:99999;background:#b91c1c;color:#fff;padding:10px 16px;font-weight:700;text-align:center;box-shadow:0 2px 8px rgba(0,0,0,.3);font-size:14px;";
    document.body.appendChild(bar);
  }
  if (info.officePcOff) {
    bar.textContent = "⚠️ The office computer that keeps the attachments is off or offline. Files can't be opened or added until it is back. Everything else works.";
    return;
  }
  const mins = info.failing_minutes || 0;
  const pending = info.pending_status_logs || 0;
  bar.textContent = "";
  bar.appendChild(document.createTextNode(
    `⚠️ Google Apps Script is not responding${mins ? ` (for ${mins} min)` : ""}. ` +
    (pending ? `${pending} status changes are saved on the server and will be logged automatically once it's fixed. ` : "") +
    "Open the script and click Run → Review permissions → Allow. "
  ));
  const link = document.createElement("a");
  link.href = APPS_SCRIPT_EDITOR_URL;
  link.target = "_blank";
  link.rel = "noopener";
  link.textContent = "Open Apps Script";
  link.style.cssText = "color:#fff;text-decoration:underline;";
  bar.appendChild(link);
}

async function checkSystemHealth() {
  try {
    if (typeof isAdmin !== "function" || !isAdmin() || !localStorage.getItem("sessionToken")) {
      renderSystemHealthBanner(null);
      return;
    }
    const res = await fetch(SYSTEM_HEALTH_URL);
    if (res.status === 503) { renderSystemHealthBanner({ failing_minutes: 0 }); return; } // مش قادر يتأكد من الجلسة = السكريبت واقف
    if (!res.ok) return;
    const info = await res.json();
    // خطأ واحد عابر مش بيطلّع الشريط - لازم يكون واقف 5 دقايق على الأقل
    // 📁 جهاز المكتب: بعد 3 دقايق من غير اتصال (والسيرفر نفسه مش لسه قايم)
    const pc = info.office_pc_files || {};
    const pcOff = pc.installed && !pc.online && info.up_seconds > 180 && (pc.last_seen_ago === null || pc.last_seen_ago > 180);
    renderSystemHealthBanner(!info.apps_script_ok && info.failing_minutes >= 5 ? info : (pcOff ? { officePcOff: true } : null));
  } catch (e) {
    // السيرفر نفسه مش بيرد - مش شغلة الشريط ده
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("load", () => {
    setTimeout(checkSystemHealth, 5000);
    setInterval(checkSystemHealth, 60000);
  });
}

// ============================================================
// 💬 (30 نوفمبر) رسايل وتأكيدات بشكل البورتال بدل نوافذ المتصفح الرمادية
// - spcToast(msg, type): رسالة صغيرة بتظهر تحت وتختفي لوحدها (success / error / warning / info)
// - spcConfirm(msg, {okText, danger}): نافذة تأكيد بترجع Promise<true/false>
// - alert() القديمة اتحولت لـ spcToast أوتوماتيك (بتختار اللون من أول الرسالة ✅ ❌ ⚠️)
// ============================================================
(function setupSpcDialogs() {
  if (typeof document === "undefined" || window.__spcDialogsReady) return;
  window.__spcDialogsReady = true;

  const style = document.createElement("style");
  style.textContent = `
    #spcToastStack{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:100000;display:flex;flex-direction:column;gap:8px;align-items:center;pointer-events:none;width:min(92vw,520px)}
    .spc-toast{pointer-events:auto;width:100%;box-sizing:border-box;padding:12px 16px;border-radius:14px;color:#1f2937;font-weight:600;font-size:14px;line-height:1.45;white-space:pre-line;
      background:rgba(255,255,255,.82);backdrop-filter:blur(14px) saturate(160%);-webkit-backdrop-filter:blur(14px) saturate(160%);
      border:1px solid rgba(255,255,255,.7);box-shadow:0 10px 30px rgba(0,0,0,.15);border-left:6px solid #64748b;
      opacity:0;transform:translateY(12px);transition:opacity .25s ease,transform .25s ease;display:flex;gap:10px;align-items:flex-start}
    .spc-toast.show{opacity:1;transform:translateY(0)}
    .spc-toast.success{border-left-color:#16a34a}.spc-toast.error{border-left-color:#dc2626}.spc-toast.warning{border-left-color:#d97706}.spc-toast.info{border-left-color:#2563eb}
    .spc-toast-x{margin-left:auto;background:none;border:none;font-size:18px;line-height:1;cursor:pointer;color:#6b7280;padding:0 2px}
    #spcConfirmOverlay{position:fixed;inset:0;z-index:100001;background:rgba(15,23,42,.35);backdrop-filter:blur(3px);display:flex;align-items:center;justify-content:center;padding:16px;opacity:0;transition:opacity .2s ease}
    #spcConfirmOverlay.show{opacity:1}
    .spc-confirm-box{width:min(460px,100%);border-radius:18px;padding:22px 22px 18px;background:rgba(255,255,255,.9);backdrop-filter:blur(18px) saturate(160%);-webkit-backdrop-filter:blur(18px) saturate(160%);
      border:1px solid rgba(255,255,255,.8);box-shadow:0 20px 50px rgba(0,0,0,.25);transform:scale(.96);transition:transform .2s ease}
    #spcConfirmOverlay.show .spc-confirm-box{transform:scale(1)}
    .spc-confirm-msg{white-space:pre-line;font-size:15px;line-height:1.55;color:#1f2937;margin-bottom:18px}
    .spc-confirm-actions{display:flex;gap:10px;justify-content:flex-end}
    .spc-confirm-actions button{border:none;border-radius:10px;padding:9px 18px;font-weight:700;font-size:14px;cursor:pointer}
    .spc-confirm-cancel{background:rgba(100,116,139,.15);color:#334155}
    .spc-confirm-ok{background:#2563eb;color:#fff}.spc-confirm-ok.danger{background:#dc2626}
  `;
  document.head.appendChild(style);

  window.spcToast = function (message, type) {
    const text = String(message == null ? "" : message);
    if (!type) {
      if (/^\s*(❌|⛔)/.test(text) || /fail|error|could not|couldn't/i.test(text)) type = "error";
      else if (/^\s*✅/.test(text)) type = "success";
      else if (/^\s*⚠️/.test(text)) type = "warning";
      else type = "info";
    }
    let stack = document.getElementById("spcToastStack");
    if (!stack) { stack = document.createElement("div"); stack.id = "spcToastStack"; document.body.appendChild(stack); }
    const el = document.createElement("div");
    el.className = `spc-toast ${type}`;
    el.setAttribute("role", type === "error" ? "alert" : "status");
    const span = document.createElement("span");
    span.textContent = text;
    const close = document.createElement("button");
    close.className = "spc-toast-x"; close.type = "button"; close.textContent = "×"; close.setAttribute("aria-label", "Close");
    el.appendChild(span); el.appendChild(close);
    stack.appendChild(el);
    requestAnimationFrame(() => el.classList.add("show"));
    const remove = () => { el.classList.remove("show"); setTimeout(() => el.remove(), 260); };
    close.onclick = remove;
    setTimeout(remove, type === "error" || type === "warning" ? 7000 : 4000);
  };

  window.spcConfirm = function (message, opts) {
    opts = opts || {};
    return new Promise(resolve => {
      const prev = document.getElementById("spcConfirmOverlay");
      if (prev) prev.remove();
      const overlay = document.createElement("div");
      overlay.id = "spcConfirmOverlay";
      const box = document.createElement("div");
      box.className = "spc-confirm-box"; box.setAttribute("role", "dialog"); box.setAttribute("aria-modal", "true");
      const msg = document.createElement("div");
      msg.className = "spc-confirm-msg"; msg.textContent = String(message == null ? "" : message);
      const actions = document.createElement("div"); actions.className = "spc-confirm-actions";
      const cancel = document.createElement("button"); cancel.type = "button"; cancel.className = "spc-confirm-cancel"; cancel.textContent = opts.cancelText || "Cancel";
      const ok = document.createElement("button"); ok.type = "button"; ok.className = "spc-confirm-ok" + (opts.danger ? " danger" : ""); ok.textContent = opts.okText || "OK";
      actions.appendChild(cancel); actions.appendChild(ok);
      box.appendChild(msg); box.appendChild(actions); overlay.appendChild(box);
      document.body.appendChild(overlay);
      requestAnimationFrame(() => overlay.classList.add("show"));
      const done = (val) => { document.removeEventListener("keydown", onKey, true); overlay.classList.remove("show"); setTimeout(() => overlay.remove(), 200); resolve(val); };
      const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); done(false); } else if (e.key === "Enter") { e.preventDefault(); done(true); } };
      document.addEventListener("keydown", onKey, true);
      cancel.onclick = () => done(false);
      ok.onclick = () => done(true);
      overlay.addEventListener("click", (e) => { if (e.target === overlay) done(false); });
      setTimeout(() => ok.focus(), 50);
    });
  };

  // أي alert() قديمة في الكود بقت رسالة بشكل البورتال
  window.alert = function (message) { window.spcToast(message); };
})();

// ✨ (30 نوفمبر) Skeleton loading: spcSkeleton(rows, {cards, label}) بيرجع HTML لأماكن بتلمع لحد ما البيانات توصل
function spcSkeleton(rows, opts) {
  opts = opts || {};
  const label = opts.label ? `<div class="spc-skel-label">${String(opts.label).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]))}</div>` : "";
  if (opts.cards) {
    return `<div class="spc-skel-cards" aria-busy="true">${Array.from({ length: opts.cards }, () => '<div class="spc-skel-card"></div>').join("")}</div>${label}`;
  }
  const widths = [92, 78, 85, 64, 88, 72, 80, 60];
  const n = rows || 5;
  return `<div class="spc-skel" aria-busy="true">${Array.from({ length: n }, (_, i) => `<div class="spc-skel-row${i === 0 ? " tall" : ""}" style="width:${i === 0 ? 100 : widths[i % widths.length]}%"></div>`).join("")}${label}</div>`;
}
