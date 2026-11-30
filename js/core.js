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

function fetchAllDataFromGoogleSheet() {
  // 🔐 من غير session token صحيح، الـ Apps Script بقى بيرفض الطلب ومبيرجعش
  // أي داتا حقيقية (شوف الشرح في Code.gs's doGet) - التوكن ده هو نفسه اللي
  // بيترجع من اللوجن ومتخزن في localStorage. لو لسه مسجلش دخول (أو التوكن
  // فاضي)، الطلب هيرجع رد error بسيط وكل الحقول (towers/roster/...) هتفضل
  // فاضية زي ما هي - الصفحة مش هتتكسر، بس مش هتشوف أي داتا لحد ما يسجل دخول
  const sessionToken = localStorage.getItem("sessionToken") || "";
  const nocacheUrl = GOOGLE_SHEET_API_URL + "?t=" + new Date().getTime() + "&token=" + encodeURIComponent(sessionToken);

  return fetch(nocacheUrl, { 
    method: 'GET',
    redirect: 'follow',
    headers: {
      'Accept': 'application/json'
    }
  })
    .then(response => response.json())
    .then(data => {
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

      console.log("✅ Google Sheet Live Synchronization Complete!");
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
    renderSystemHealthBanner(!info.apps_script_ok && info.failing_minutes >= 5 ? info : null);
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
