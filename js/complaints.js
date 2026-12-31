// ============================================================
// 📣 COMPLAINT TRACKER (added 2026-12-28)
// - الإيجنت يقدّم شكوى (تاور + يونت + المتصل) ويطلعله رقم SPC-xxxx
// - Open / Under Progress / Closed - تغيير الحالة لليوزرز اللي السيرفر بيرجّعلهم canManage بس
// - الإيجنت بيبدأ من خانة واحدة (تليفون / إيميل / يونت / عقد / رقم شكوى)، والتلات مسؤولين بيبدأوا من قايمة "To do" مرتبة بالأهم
// - 🔔 تفضل في الجرس + نافذة تذكير كل ما البورتال يتفتح، لحد ما الشكوى تتقفل
// - بعد 48 ساعة (أو Escalate) بتنضم المسؤولة التانية - الحساب كله على السيرفر
// الداتا في شيت "Complaints" من خلال Apps Script (Complaints.gs، بيتنادى من Leave.gs)
// ============================================================

let cmpState = cmpEmptyState_();
let cmpLastSignal = null;
let cmpReminderToken = null;    // الجلسة اللي ظهرلها التذكير خلاص
let cmpTowersAt = 0;            // آخر مرة القايمة اتجابت
let cmpTowers = null;           // [{ id, name }]
let cmpTowerContracts = [];     // أرقام عقود التاور المختار في الفورم
let cmpTowerSeq = 0;
let cmpContractsNote = "Choose the tower first"; // اللي بيظهر في قايمة العقود وهي فاضية
let cmpFiles = { new: [], note: [] };
let cmpPendingRequest = { key: "", id: "" };
let cmpRequestIds = {};         // "ref|op|text" -> رقم الطلب: إعادة المحاولة بعد قطع النت مابتتسجلش مرتين
let cmpBox = null;              // الخانة المفتوحة { ref, op, where: "card" | "detail", error }
let cmpDrafts = {};             // "ref|op" -> كلام لسه ماتحفظش
let cmpUnitClosed = { key: "", items: [] }; // المقفول على اليونت اللي في الفورم
let cmpUnitTimer = 0;
let cmpDetail = null;           // آخر رد detail معروض
let cmpAuto = {};               // الاسم والتليفون اللي اتملوا من العقد (لو الإيجنت غيّرهم مابنلمسهمش)
let cmpWantContract = "";       // عقد اتكتب في خانة البحث - بيتختار لوحده أول ما عقود التاور توصل
let cmpWantUnit = "";           // يونت اتكتبت في خانة البحث - قايمة العقود بتفتح عليها
let cmpContractSeq = 0;
let cmpContractEmail = "";      // الإيميل المتسجل على العقد
let cmpSaved = null;            // { ref, name, old, failed }
let cmpOpenRef = "";
let cmpEscalateTo = [];         // إيميل التصعيد هيروح لمين لو اليوزر ده داس (فاضية = الزرار مش بيظهر)
let cmpFullText = "";           // الشكوى اللي نصها الطويل مفتوح كله
let cmpFileSeq = 0;
let cmpFileUrl = "";

// مصدر الشكوى. نفس القيم في COMPLAINT_SOURCES_ على السيرفر
const CMP_SOURCES = {
  Call: { icon: "fa-phone", label: "From a call" },
  Email: { icon: "fa-envelope", label: "From an email" },
  Office: { icon: "fa-building", label: "At the office" }
};
const CMP_AGAIN = /^Customer (called|emailed|came)/; // العميل رجع يتواصل، في الـ History

function cmpEmptyState_() {
  return { complaints: [], closedMine: [], canManage: false, loaded: false, owner: "", tab: "home", source: "", results: null, maxFileBytes: 10 * 1024 * 1024, maxFiles: 15 };
}

// ------------------------------------------------------------
// أدوات
// ------------------------------------------------------------
function cmpEl(id) { return document.getElementById(id); }
function cmpNewId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }
function cmpEsc(s) { return notesEsc(s); }
function cmpUser() { return localStorage.getItem("loggedInUser") || ""; }
function cmpToken() { return localStorage.getItem("sessionToken") || ""; }

// الشكاوى القديمة متسجلة باليوم بس (00:00:00) فمابنعرضش ساعة
function cmpStamp(at) {
  const s = String(at || "");
  return s.endsWith(" 00:00:00") ? notesNiceStamp(s).replace(/, 12:00 AM$/, "") : notesNiceStamp(s);
}

function cmpSourceText(c) { return c.source ? (CMP_SOURCES[c.source] || { label: c.source }).label : "Not recorded"; }

function cmpNewButtons() {
  return Object.keys(CMP_SOURCES).map(s => `<button type="button" class="cmp-new-btn" title="${CMP_SOURCES[s].label}" onclick="cmpNew('${s}')"><i class="fa-solid ${CMP_SOURCES[s].icon}"></i> ${s}</button>`).join("");
}

// السيرفر بيسجلها "Note"، وعلى الشاشة اسمها "Update" في كل حتة
function cmpLast(c) { return (c.lastUpdate || "").replace(/^([^:]*): Note(?= - |$)/, "$1: Update"); }

function cmpCaller(c) { return `${c.callerName || "Name not recorded"} (${c.callerType})`; }

// مقفولة واتفتحت لوحدها بمتابعة، ولسه ماتقفلتش تاني
function cmpReopened(c) { return !!c.recallAt && c.status !== "Closed"; }
// اللي اتفتحت تاني بمتابعة ملهاش عداد 48 ساعة: بتفضل مفتوحة لحد ما حد يقفلها
function cmpLate(c) { return !c.recallAt && c.dueAt <= Date.now(); }
function cmpRaised(c) { return !!c.escalatedAt || (c.escalated && !c.recallAt); }

// كام يوم محدش كتب عليها حاجة (0 لو أقل من 3 أيام أو مقفولة). تصليح البيانات مابيتحسبش
const CMP_QUIET_DAYS = 3;
function cmpQuiet(c) {
  const days = Math.floor((Date.now() - Date.parse((c.activeAt || c.updatedAt || "").replace(" ", "T") + "+04:00")) / 86400000);
  return c.status !== "Closed" && days >= CMP_QUIET_DAYS ? days : 0;
}

function cmpAge(c) {
  const hours = Math.floor((Date.now() - Date.parse(c.createdAt.replace(" ", "T") + "+04:00")) / 3600000);
  if (hours < 1) return "less than 1 hour";
  return hours < 48 ? `${hours} hour${hours === 1 ? "" : "s"}` : `${Math.floor(hours / 24)} days`;
}

function cmpGet(params) {
  const token = cmpToken();
  if (!token) return Promise.reject(new Error("Please log in again"));
  const qs = new URLSearchParams(Object.assign({ action: "compOptions", t: Date.now(), token }, params));
  return fetch(`${GOOGLE_SHEET_API_URL}?${qs.toString()}`, { method: "GET", redirect: "follow" })
    .then(r => r.json())
    .then(res => {
      if (!res || res.status !== "success") throw new Error((res && res.message) || "Could not load the complaints");
      return res;
    });
}

function cmpPost(payload) {
  return fetch(GOOGLE_SHEET_API_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(Object.assign({ action: "requestLeave", type: "Complaint", token: cmpToken() }, payload))
  }).then(r => r.json(), () => { throw new Error("No connection, nothing you wrote is lost. Please try again"); }).then(res => {
    if (!res || res.status !== "success") throw new Error((res && res.message) || "Something went wrong, please try again");
    return res;
  });
}

// ------------------------------------------------------------
// 🌐 القايمة + الإشارة (مفيش Polling جديد: نفس طلب checkForceLogout اللي auth.js بيعمله كل 15 ثانية)
// ------------------------------------------------------------
let cmpListAsked = 0, cmpListShown = 0; // رد قديم اتأخر مايمسحش قايمة أحدث منه (زي شكوى لسه متسجلة)
let cmpPreloadAt = 0;

function cmpFetchList() {
  const token = cmpToken(), asked = ++cmpListAsked;
  return cmpGet({ complaints: "list" }).then(res => {
    if (token !== cmpToken()) return; // خرج أو يوزر تاني دخل والطلب شغال
    if (asked < cmpListShown) return;
    if (!Array.isArray(res.complaints)) { const e = new Error("The complaint tracker is not set up on the server yet"); e.notReady = true; throw e; }
    cmpListShown = asked;
    const before = cmpState.loaded ? cmpState : null;
    const after = Object.assign({}, cmpState, {
      complaints: res.complaints, closedMine: res.closedMine || [], canManage: !!res.canManage,
      maxFileBytes: res.maxFileBytes || cmpState.maxFileBytes, maxFiles: res.maxFiles || cmpState.maxFiles, loaded: true, owner: cmpUser()
    });
    cmpState = after;
    if (before) cmpAnnounce(before, after);
    cmpShowReminder();
    cmpAfterChange();
    cmpRefreshResults();
    cmpRefreshDetail();
  });
}

function cmpAfterChange() {
  const count = cmpEl("cmpCountActive");
  if (count) count.textContent = String(cmpState.complaints.length);
  const report = cmpEl("cmpReportOpen");
  if (report) report.style.display = cmpState.canManage ? "" : "none";
  const all = document.querySelector('[data-cmp-tab="active"]');
  if (all) {
    all.style.display = cmpState.canManage ? "none" : ""; // عندهم في To do خلاص
    cmpEl("cmpHomeLabel").textContent = cmpState.canManage ? "To do" : "New / Search";
    cmpEl("cmpHomeIcon").className = "fa-solid " + (cmpState.canManage ? "fa-list-check" : "fa-magnifying-glass");
    if (cmpState.canManage && cmpState.tab === "active") { cmpSwitchTab("home"); return; }
    cmpFindTitle();
  }
  cmpRenderList();
  cmpCheckDuplicate();
  notesUpdateBell();
}

// أول ما البورتال يفتح، من غير ما نستنى الإشارة. في الذاكرة بس
function cmpPreload() {
  if (!cmpUser() || !cmpToken()) return;
  if (cmpState.owner && cmpState.owner !== cmpUser()) complaintsClearAll();
  cmpLastSignal = null;
  cmpPreloadAt = Date.now();
  cmpFetchList().catch(e => { cmpPreloadAt = 0; if (!e.notReady) cmpLastSignal = null; });
}

function complaintsOnServerSignal(value) {
  if (!cmpUser() || !cmpToken()) {
    if (cmpState.loaded || cmpLastSignal !== null) complaintsClearAll();
    return;
  }
  if (cmpState.owner && cmpState.owner !== cmpUser()) complaintsClearAll();
  const v = String(value === undefined || value === null ? "0" : value);
  if (v === cmpLastSignal) return;
  const covered = cmpLastSignal === null && spcPreloadCovers(v, cmpPreloadAt);
  cmpLastSignal = v;
  if (covered) return;
  cmpFetchList().catch(e => { if (!e.notReady) cmpLastSignal = null; }); // null = نحاول تاني مع الإشارة الجاية
}

function complaintsClearAll() {
  cmpState = cmpEmptyState_();
  cmpLastSignal = null;
  cmpBox = null;
  cmpDrafts = {};
  cmpSaved = null;
  cmpCloseDetail();
  cmpCloseReminder();
  cmpCloseReport();
  cmpResetForm();
  if (cmpEl("cmpSavedCard")) { cmpEl("cmpSavedCard").replaceChildren(); cmpEl("cmpSearchQ").value = ""; }
  cmpAfterChange();
}

let cmpQuietShown = 0;
// أول ما شكوى تعدّي 48 ساعة والبورتال مفتوح: نسحب القايمة من جديد (المسؤولة التانية بتنضم على السيرفر)
setInterval(() => {
  if (cmpToken() && cmpState.complaints.some(c => !c.overdue && cmpLate(c))) cmpFetchList().catch(() => {});
  const quiet = cmpState.complaints.filter(cmpQuiet).length; // علامة "No update" تظهر حتى لو الصفحة مفتوحة من بدري
  if (quiet !== cmpQuietShown && !cmpBox) { cmpQuietShown = quiet; cmpRenderList(); notesUpdateBell(); }
}, 60000);

// ⏳ العداد اللي على الشكاوى المفتوحة
function cmpCountdown(dueAt) {
  const left = dueAt - Date.now(), hours = Math.floor(Math.abs(left) / 3600000);
  const span = hours >= 48 ? `${Math.floor(hours / 24)} days` : hours >= 1 ? `${hours}h` : `${Math.max(1, Math.floor(Math.abs(left) / 60000))} min`;
  return { text: `${span} ${left > 0 ? "left" : "late"}`, cls: "cmp-due" + (left <= 0 ? " cmp-due-late" : left < 6 * 3600000 ? " cmp-due-soon" : "") };
}

function cmpDueHtml(c) {
  if (c.status === "Closed" || c.recallAt) return "";
  const d = cmpCountdown(c.dueAt);
  return `<span class="${d.cls}" data-cmp-due="${c.dueAt}">${d.text}</span>`;
}

setInterval(() => document.querySelectorAll("[data-cmp-due]").forEach(el => {
  const d = cmpCountdown(Number(el.dataset.cmpDue));
  el.textContent = d.text;
  el.className = d.cls;
}), 30000);

// ------------------------------------------------------------
// 🔔 الإشعارات
// ------------------------------------------------------------
function cmpSeenKey() { return "complaintsSeen:" + cmpUser().toLowerCase(); }

function cmpSeen() {
  try { const a = JSON.parse(localStorage.getItem(cmpSeenKey()) || "[]"); return Array.isArray(a) ? a : []; } catch (e) { return []; }
}

function cmpMarkClosedSeen(c) {
  const key = c.ref + "|" + c.closedAt;
  const seen = cmpSeen();
  if (c.status !== "Closed" || seen.includes(key)) return;
  try { localStorage.setItem(cmpSeenKey(), JSON.stringify(seen.concat(key).slice(-200))); } catch (e) { /* مش مهم */ }
  notesUpdateBell();
}

// بتتنادى من notesBellItems (js/notes.js). الشكوى المفتوحة بتفضل في الجرس لحد ما تتقفل - مفيش "اتشافت"
function complaintsBellItems() {
  if (!cmpState.loaded || cmpState.owner !== cmpUser()) return [];
  const seen = cmpSeen();
  const open = cmpState.complaints.filter(c => c.notify).map(c => ({
    id: c.ref, overdue: cmpRaised(c), title: `📣 ${c.ref} - ${c.tower} / ${c.unit}`,
    text: cmpReopened(c) ? "Was closed, open again because of a new update" + (cmpQuiet(c) ? `. No update for ${cmpQuiet(c)} days` : "") : `${c.status}${cmpRaised(c) ? " (escalated)" : ""}, submitted ${cmpAge(c)} ago` + (cmpQuiet(c) ? `. No update for ${cmpQuiet(c)} days` : ""),
    sort: cmpReopened(c) ? "0" + c.recallAt : (cmpRaised(c) ? "0" : "1") + c.createdAt
  }));
  const closed = cmpState.closedMine.filter(c => !seen.includes(c.ref + "|" + c.closedAt)).map(c => ({
    id: c.ref, overdue: false, title: `✅ ${c.ref} - ${c.tower} / ${c.unit}`, text: `Closed by ${c.closedBy}`, sort: "1" + c.closedAt
  }));
  return open.concat(closed);
}

function cmpAnnounce(before, after) {
  const me = localStorage.getItem("userFullName") || cmpUser();
  const old = {};
  before.complaints.forEach(c => { old[c.ref] = c; });
  after.complaints.filter(c => c.notify).forEach(c => {
    const prev = old[c.ref];
    const byMe = c.lastUpdate.startsWith(me + ":") || (!prev && c.mine);
    // اتنقلت لي: بيظهر حتى لو آخر تحديث كان مني
    if (prev && !prev.notify && c.assignedTo.length === 1) { cmpToast(`📣 ${c.ref} is assigned to you`, `${c.tower} / ${c.unit}`, c.ref); return; }
    if (byMe) return;
    if (cmpReopened(c) && (!prev || prev.recallAt !== c.recallAt)) cmpToast(`🔁 ${c.ref} was closed and is open again`, cmpLast(c), c.ref);
    else if (!prev) cmpToast(`📣 Complaint ${c.ref}`, `${c.tower} / ${c.unit}`, c.ref);
    else if (cmpRaised(c) && !cmpRaised(prev)) cmpToast(`🚨 ${c.ref} was escalated`, c.escalateReason || "48 hours passed and it is still not closed", c.ref);
    else if (!prev.notify) cmpToast(`📣 ${c.ref} is assigned to you`, `${c.tower} / ${c.unit}`, c.ref);
    else if ((c.activeAt || c.updatedAt) !== (prev.activeAt || prev.updatedAt)) cmpToast(`📣 Update on ${c.ref}`, cmpLast(c), c.ref);
  });
  after.closedMine.filter(c => old[c.ref] && c.closedBy !== me).forEach(c => cmpToast(`✅ ${c.ref} is closed`, c.resolution, c.ref));
}

function cmpToast(head, text, ref) {
  const stack = cmpEl("notesToastStack");
  if (!stack) return;
  const el = document.createElement("div");
  el.className = "notes-toast cmp-toast";
  text = String(text || "");
  if (text.length > 140) text = text.slice(0, 140) + "...";
  el.innerHTML = `<div><b>${cmpEsc(head)}</b>${cmpEsc(text)}</div><button type="button" class="notes-toast-x" aria-label="Close">&times;</button>`;
  el.onclick = e => { el.remove(); if (!e.target.closest(".notes-toast-x")) cmpOpen(ref); };
  stack.appendChild(el);
  setTimeout(() => el.remove(), 12000);
  notesDesktopNotify("complaint-" + ref + "-" + Date.now(), head, text, false, null);
}

// مرة مع كل فتح للبورتال / لوجن
function cmpShowReminder() {
  if (cmpReminderToken === cmpToken()) return;
  cmpReminderToken = cmpToken();
  if (cmpOpenRef) return; // فاتح شكوى بالفعل - مانغطيش عليها
  const items = cmpSort(cmpState.complaints.filter(c => c.notify));
  if (!items.length) return;
  cmpEl("cmpReminderTitle").textContent = `🔔 ${items.length} complaint${items.length === 1 ? " is" : "s are"} still open`;
  cmpEl("cmpReminderBody").innerHTML = items.map(c => cmpCardHtml(c, true)).join("");
  cmpEl("cmpReminderModal").style.display = "flex";
}

function cmpCloseReminder() {
  const m = cmpEl("cmpReminderModal");
  if (m) m.style.display = "none";
}

// ------------------------------------------------------------
// 📄 الصفحة والقايمة
// ------------------------------------------------------------
function initComplaintsPage() {
  cmpLoadTowers();
  cmpSwitchTab("home");
  cmpFetchList().catch(err => {
    if (!cmpState.loaded) cmpEl("cmpList").innerHTML = `<div class="notes-empty">${cmpEsc(err.message)}</div>`;
  });
}

// home = خانة البحث (أو To do للمسؤولين) | active = كل المفتوح | closed | new = الفورم | saved = بعد الحفظ
function cmpSwitchTab(tab) {
  cmpState.tab = tab;
  cmpState.source = "";
  if (cmpBox && cmpBox.where === "card") cmpBox = null;
  cmpResetSearch();
  const lit = tab === "new" || tab === "saved" ? "home" : tab;
  document.querySelectorAll("[data-cmp-tab]").forEach(b => b.classList.toggle("active", b.getAttribute("data-cmp-tab") === lit));
  cmpEl("cmpNewCard").style.display = tab === "new" ? "block" : "none";
  cmpEl("cmpSavedCard").style.display = tab === "saved" ? "block" : "none";
  cmpEl("cmpListCard").style.display = lit === "home" && tab !== "home" ? "none" : "block";
  cmpFindTitle();
  if (tab === "new") { cmpSetFormKind(); cmpLoadTowers(); }
  cmpRenderList();
}

function cmpFindTitle() {
  cmpEl("cmpFindTitle").textContent = cmpState.tab === "closed" ? "Search the closed complaints" : cmpState.canManage ? "Find a complaint" : "Who is the customer?";
  cmpEl("cmpFilterSource").value = cmpState.source;
  cmpEl("cmpFilterSource").style.display = cmpState.tab === "home" && !cmpState.canManage ? "none" : "";
  if (!cmpEl("cmpNewRow").children.length) cmpEl("cmpNewRow").innerHTML = `<b>${cmpState.canManage ? "New complaint" : "Not found? New complaint"}</b><div class="cmp-new-btns">${cmpNewButtons()}</div>`;
}

function cmpChipsHtml(c) {
  const cls = { "Open": "open", "Under Progress": "progress", "Closed": "closed" }[c.status] || "open";
  return `<span class="cmp-chip cmp-chip-${cls}">${cmpEsc(c.status)}</span>` +
    (cmpReopened(c) ? `<span class="cmp-chip cmp-chip-escalated">Reopened</span>` : "") +
    (c.old ? `<span class="cmp-chip cmp-chip-old">Old</span>` : "") +
    (CMP_SOURCES[c.source] ? `<span class="cmp-chip cmp-chip-old"><i class="fa-solid ${CMP_SOURCES[c.source].icon}"></i> ${c.source}</span>` : "") +
    (cmpRaised(c) && c.status !== "Closed" ? `<span class="cmp-chip cmp-chip-escalated">${c.escalatedAt ? "Escalated" : "Over 48 hours"}</span>` : "") +
    (cmpQuiet(c) ? `<span class="cmp-chip cmp-chip-escalated">No update for ${cmpQuiet(c)} days</span>` : "") +
    (c.calls ? `<span class="cmp-chip cmp-chip-escalated">Contacted again${c.calls > 1 ? ` ${c.calls} times` : ""}</span>` : "");
}

// الأهم فوق: اللي معمول لها Escalate، وبعدها اللي كانت مقفولة واتفتحت تاني، وبعدها الأقرب لـ 48 ساعة
function cmpSort(items) {
  const rank = c => (c.escalatedAt ? 2 : cmpReopened(c) ? 1 : 0) + (cmpQuiet(c) ? 0.5 : 0);
  return items.slice().sort((a, b) => rank(b) - rank(a) || a.dueAt - b.dueAt);
}

function cmpCardHtml(c, plain) {
  const last = c.lastUpdate && !/^(Submitted|Old complaint added) by /.test(c.lastUpdate) && c.status !== "Closed" ? cmpLast(c) : "";
  return `<div class="cmp-card${c.status === "Closed" ? " cmp-card-closed" : cmpRaised(c) ? " cmp-card-escalated" : ""}">
    <button type="button" class="cmp-card-main" data-cmp-open="${cmpEsc(c.ref)}">
      <span class="cmp-card-top"><b>${cmpEsc(c.ref)}</b>${cmpChipsHtml(c)}${cmpDueHtml(c)}</span>
      <span class="cmp-card-place">${cmpEsc(c.tower)} / ${cmpEsc(c.unit)}</span>
      <span class="cmp-card-text" dir="auto">${cmpEsc(c.text)}</span>
      <span class="cmp-card-meta">${cmpEsc([cmpCaller(c), c.phone, c.email].filter(Boolean).join(", "))}. ${c.old ? `Original date ${cmpEsc(cmpStamp(c.createdAt))}. ` : ""}Added by ${cmpEsc(c.createdByName)}, ${cmpEsc(cmpStamp(c.old ? c.enteredAt : c.createdAt))}${c.status === "Closed" ? `. Closed ${cmpEsc(cmpStamp(c.closedAt))}` : `. Assigned to ${cmpEsc(c.assignedTo.join(", "))}`}</span>
      ${cmpReopened(c) ? `<span class="cmp-card-last cmp-card-back">🔁 Was closed. Open again (${cmpEsc(cmpStamp(c.recallAt))}) because a new update came in, it is not resolved</span>` : ""}
      ${last ? `<span class="cmp-card-last"><span dir="auto">${cmpEsc(last)}</span></span>` : ""}
      <span class="cmp-card-foot">${c.attachments.length ? `<span><i class="fa-solid fa-paperclip"></i> ${c.attachments.length} file${c.attachments.length === 1 ? "" : "s"}</span>` : ""}<span class="cmp-card-view"><i class="fa-solid fa-eye"></i> View</span></span>
    </button>
    ${plain ? "" : cmpActionsHtml(c, "card")}
  </div>`;
}

const cmpEmpty = text => `<div class="notes-empty">${text}</div>`;

// بيعيد الرسم من غير ما اللي بيكتب يفقد مكانه
function cmpKeepFocus(draw) {
  const el = document.activeElement, id = el && el.id, from = el && el.selectionStart, to = el && el.selectionEnd;
  draw();
  const again = id && document.activeElement !== el && cmpEl(id);
  if (!again) return;
  again.focus({ preventScroll: true });
  if (typeof from === "number") try { again.setSelectionRange(from, to); } catch (e) { /* مش خانة كتابة */ }
}

function cmpRenderList() {
  const box = cmpEl("cmpList");
  if (!box || cmpState.tab === "new" || cmpState.tab === "saved") return;
  cmpEl("cmpClearBtn").style.display = cmpState.results && cmpState.results.params.q ? "" : "none";
  if (cmpState.results) { cmpKeepFocus(() => { box.innerHTML = cmpResultsHtml(); }); return; }
  if (cmpState.tab === "closed") { if (cmpToken()) cmpSearch(); else box.innerHTML = ""; return; }
  if (!cmpState.loaded) { box.innerHTML = spcSkeleton(4); return; }
  const open = cmpSort(cmpState.complaints.filter(c => !cmpState.source || c.source === cmpState.source));
  const mine = open.filter(c => c.mine);
  cmpKeepFocus(() => {
    box.innerHTML = cmpState.tab === "active" ? open.map(c => cmpCardHtml(c)).join("") || cmpEmpty(cmpState.source ? "No open complaints from this source" : "No open complaints 🎉")
      : cmpState.canManage ? cmpTodoHtml(open)
      : `<h3 class="cmp-list-title">Your open complaints</h3>` + (mine.map(c => cmpCardHtml(c)).join("") || cmpEmpty("You have no open complaints"));
  });
}

function cmpResultsHtml() {
  const { params, items, total } = cmpState.results;
  const title = params.q ? `<h3 class="cmp-list-title">${total ? `${total} complaint${total === 1 ? "" : "s"}` : "No complaints"} for ${cmpEsc(params.q)}</h3>` : "";
  if (!items.length) {
    return title + (params.scope === "closed" ? cmpEmpty("No closed complaints found")
      : `<div class="notes-empty">Nothing is registered with this yet. Use New complaint above to add it</div>`);
  }
  return title + items.map(c => cmpCardHtml(c)).join("") +
    (total > items.length ? `<div class="notes-empty">Showing ${items.length} of ${total} <button type="button" class="notes-btn notes-btn-ghost notes-btn-sm" onclick="cmpLoadMore(this)">Load more</button></div>` : "");
}

// 📋 "أعمل إيه دلوقتي": متأخرة / جديدة / مستنية رد
function cmpTodoHtml(open) {
  const group = (cls, title, hint, items) => `<section class="cmp-col ${cls}"><h3><b>${items.length}</b> ${title} <small>${hint}</small></h3>${items.map(c => cmpCardHtml(c)).join("") || cmpEmpty("Nothing here")}</section>`;
  return `<div class="cmp-cols">${group("cmp-col-late", "Late", "More than 48 hours", open.filter(cmpLate))}${group("", "New", "Nobody started yet", open.filter(c => !cmpLate(c) && c.status === "Open"))}${group("", "Waiting for a reply", "Under Progress", open.filter(c => !cmpLate(c) && c.status !== "Open"))}</div>`;
}

// البحث في كل الشكاوى (المقفولة بتظهر تحت وعليها Closed). تاب Closed: المقفولة بس، ومن غير بحث = كلها
function cmpSearch(event) {
  if (event) event.preventDefault();
  const params = { complaints: "search", scope: cmpState.tab === "closed" ? "closed" : "all", q: cmpEl("cmpSearchQ").value.trim(), source: cmpState.source };
  if (params.scope === "all" && !params.q) {
    if (cmpState.results) cmpClearSearch();
    else spcToast("Type a phone, email, unit, contract or complaint number", "warning");
    return;
  }
  if (cmpBox && cmpBox.where === "card") cmpBox = null;
  cmpEl("cmpList").innerHTML = spcSkeleton(3);
  cmpRunSearch(params, []);
}

function cmpSetSource(source) {
  cmpState.source = source;
  if (cmpState.results) cmpSearch(); else cmpRenderList();
}

function cmpRunSearch(params, items) {
  const tab = cmpState.tab;
  const seq = cmpSearch.seq = (cmpSearch.seq || 0) + 1;
  const current = () => seq === cmpSearch.seq && tab === cmpState.tab;
  return cmpGet(Object.assign({}, params, { offset: items.length })).then(res => {
    if (!current()) return;
    cmpState.results = { params, items: items.concat(res.results || []), total: res.total || 0 };
    cmpRenderList();
  }).catch(err => {
    if (!current()) return;
    if (items.length) { spcToast(err.message, "error"); cmpRenderList(); }
    else cmpEl("cmpList").innerHTML = `<div class="notes-empty">${cmpEsc(err.message)}</div>`;
  });
}

function cmpLoadMore(btn) {
  btn.disabled = true;
  btn.textContent = "Loading...";
  cmpRunSearch(cmpState.results.params, cmpState.results.items);
}

// بعد أي تغيير على السيرفر: نفس البحث (أو قايمة المقفولة) من الأول، إلا لو اليوزر نزل لصفحة تانية بـ Load more
function cmpRefreshResults() {
  if (cmpState.results && cmpState.results.items.length <= 50) cmpRunSearch(cmpState.results.params, []);
}

function cmpResetSearch() {
  cmpSearch.seq = (cmpSearch.seq || 0) + 1;
  cmpEl("cmpSearchQ").value = "";
  cmpState.results = null;
}

function cmpClearSearch() {
  cmpResetSearch();
  cmpRenderList();
}

// ------------------------------------------------------------
// ✍️ فورم الشكوى الجديدة
// ------------------------------------------------------------
function cmpFillSelect(id, options, extra) {
  const $el = $("#" + id);
  if ($el.data("select2")) $el.select2("destroy");
  $el.html("");
  options.forEach(o => $el.append(new Option(o.text, o.value, false, false)));
  $el.select2(Object.assign({ width: "100%" }, extra || {}));
}

function cmpFillTowers() {
  const options = cmpTowers.map(t => ({ value: t.name, text: t.name }));
  cmpFillSelect("cmpTower", [{ value: "", text: "-- Select tower --" }].concat(options));
  cmpFillContracts();
}

// التاورات من بورتال الفوترة، ولو واقف بنستخدم أسماء الأبراج من الشيت (واليونت تتكتب بالإيد)
function cmpLoadTowers() {
  if (Date.now() - cmpTowersAt < 30000) return;
  cmpTowersAt = Date.now();
  fetch(PYTHON_BACKEND_TOWERS_URL)
    .then(r => { if (!r.ok) throw new Error("towers " + r.status); return r.json(); })
    .then(data => { if (!(data.towers || []).length) throw new Error("no towers"); cmpSetTowers(data.towers); })
    .catch(() => {
      cmpTowersAt = 0; // المرة الجاية نجرب البورتال تاني
      if (cmpTowers) return;
      cmpTowers = Object.keys(towersData).sort().map(name => ({ id: "", name }));
      cmpFillTowers();
      cmpTowers = null;
    });
}

// قايمة جديدة (فتح الصفحة، أو زرار Refresh في الـ NOC). لو اتغيرت بنزوّد التاورز من غير ما نمسح اللي الإيجنت كاتبه
function cmpSetTowers(towers) {
  const same = cmpTowers && JSON.stringify(cmpTowers) === JSON.stringify(towers);
  cmpTowersAt = Date.now();
  if (same) return;
  const el = cmpEl("cmpTower"), chosen = el.value;
  cmpTowers = towers;
  if (!chosen) { cmpFillTowers(); return; }
  const names = towers.map(t => t.name);
  if (!names.includes(chosen)) names.push(chosen);
  cmpFillSelect("cmpTower", [{ value: "", text: "-- Select tower --" }].concat(names.map(n => ({ value: n, text: n }))));
  $("#cmpTower").val(chosen).trigger("change.select2");
}

// بعد زرار Refresh في الـ NOC: التاورز الجديدة بس، هل عقودها مفهومة للفورم؟ بيرجّع سطر لكل تاور
async function cmpCheckNewTowers(towers) {
  const lines = [];
  for (const t of towers) {
    try {
      const url = `${PYTHON_BACKEND_CONTRACT_NUMBERS_URL}?property_id=${encodeURIComponent(t.id)}`;
      const r = await fetch(url);
      if (!r.ok) throw new Error("contracts " + r.status);
      const contracts = ((await r.json()).contracts || []).map(c => String(c.contract_no).trim()).filter(Boolean);
      const bad = contracts.filter(no => cmpUnitOfContract(no) === no || !cmpContractType(no));
      lines.push(!contracts.length ? `⚠️ ${t.name}: no contracts yet, agents will type the unit by hand in complaints`
        : bad.length ? `⚠️ ${t.name}: complaints can't fully read ${bad.length} of ${contracts.length} contracts, e.g. ${bad.slice(0, 3).join(", ")}`
        : `✅ ${t.name}: ready in complaints, ${contracts.length} contracts`);
    } catch (err) {
      lines.push(`⚠️ ${t.name}: added, but its contracts could not be checked now`);
    }
  }
  return lines;
}

// 🏢 رقم اليونت من رقم العقد. الأشكال دي كلها من لفة على الـ 81 تاور (29 ديسمبر):
// المعتاد: SBD-T1_705-T1 -> T1_705
// كود التاور لازق في اليونت: CST1104O1 -> 104 ، DA1001T2 -> 1001 ، LM101AO1 -> 101 (A هنا هي التاور)
// اللي مش أكيد إنه كود بيفضل زي ما هو: MR14-201O1 -> MR14-201 ، A101-T1 -> A101
const CMP_GLUED_CODES = new RegExp("^(?:" + [
  "CST[12]",                                      // Centurion Star A / B
  "A(?:BR|RB)[12](?=\\d)",                        // Al Reem Bay 1 / 2
  "DA(?=\\d|RT?\\d)", "AW(?=[RBG]?\\d)",             // Al Dana ، Al Wifaq
  "JU(?=P?\\d)", "MB(?=R?\\d)",                  // Julphar ، Marina Bay
  "SM[12](?=\\d{3,4}$)",                          // Shams Meera 1 / 2
  "LM[A-D](?=T?\\d)", "LM(?=TH\\d)",             // Lamar
  "BGE", "CCT", "CVG", "GBD", "HTA", "OPR", "RBD", "SVT", "SRT", "WBI" // عقود قليلة اتكتبت من غير الشرطة
].join("|") + ")[\\s\\-_/.]*(?=.)", "i");

function cmpUnitOfContract(contractNo) {
  const no = String(contractNo).trim();
  const reem = no.match(/^(?:ARB\d)?Reem-ARB\d-(Retail\d+R)/i);
  if (reem) return reem[1];

  const parts = no.split("-");
  if (parts.length >= 3) {
    const last = parts.pop().trim();
    const glued = last.match(/^(.*\d[A-D]?)[\s/]*P?[OT]\d+$/i); // RBD-B3-G13T1
    if (glued) parts.push(glued[1]);
    else if (/^\d+[A-Z]?$/i.test(last)) parts.push(last);        // EastMang-RTL-G-11 من غير O/T
    if (!/^\s*\d+\s*$/.test(parts[0])) parts.shift();            // 1-FLT-01-T1: الأول رقم مبنى مش كود
    const letter = last.match(/^([A-D])[OT]\d+$/i);              // ST-1906- BT3 = يونت 1906 B
    const unit = parts.join("-").trim() + (letter ? " " + letter[1] : "");
    if (unit) return unit;
  }

  const base = no
    .replace(/(\d|[\s\-_/])[\s\-_/]*P[OT]\d*$/i, "$1")
    .replace(/(?:[\s\-_/.]+|(\d[\s\-]*[A-D]?|\dSH))[OT]\d+$/i, "$1")
    .replace(/[\s\-_/.]+$/, "");
  const lamar = base.match(/^LM(\d+)[A-D]$/i);
  if (lamar) return lamar[1];
  const unit = CMP_GLUED_CODES.test(base) ? base.replace(CMP_GLUED_CODES, "") : base.replace(/^[A-Z]{2,}[\s\-_/]+(?=.*\d)/i, "");
  return unit || base || no;
}

// قايمة العقود: بحث برقم اليونت أو العقد، ومرتبة باليونت. value: العقد اللي يفضل متختار
function cmpFillContracts(value) {
  const $el = $("#cmpContract");
  if (!$el.length) return;
  const wasOpen = $el.data("select2") && $el.data("select2").isOpen();
  const term = wasOpen ? $(".select2-container--open .select2-search__field").val() : "";
  const list = Array.from(new Set(cmpTowerContracts)).map(no => ({ no, unit: cmpUnitOfContract(no), previous: cmpPreviousType(no) ? 1 : 0 }))
    .sort((a, b) => a.unit.localeCompare(b.unit, "en", { numeric: true }) || a.previous - b.previous || a.no.localeCompare(b.no, "en", { numeric: true }));
  cmpFillSelect("cmpContract", [{ value: "", text: "" }].concat(list.map(c => ({ value: c.no, text: c.no }))), {
    placeholder: "Type the unit or contract number",
    matcher: (params, option) => !params.term || !params.term.trim() || (option.id && cmpContractMatches(option.id, params.term)) ? option : null,
    templateResult: o => o.id ? $("<span>").append($("<b>").text(o.id), $("<small>").text(["Unit " + cmpUnitOfContract(o.id), cmpContractLabel(o.id)].filter(Boolean).join(", "))).addClass("cmp-contract-option") : o.text,
    language: { noResults: cmpNoContractText }
  });
  // يونت اتكتبت في خانة البحث: القايمة بتفتح على عقودها
  $el.off("select2:open.cmp").on("select2:open.cmp", () => setTimeout(() => {
    const search = $(".select2-container--open .select2-search__field");
    if (cmpWantUnit && !$el.val() && !search.val()) search.val(cmpWantUnit).trigger("input");
  }));
  if (value) $el.val(value).trigger("change.select2");
  if (wasOpen) cmpOpenContracts(term);
}

function cmpOpenContracts(term) {
  $("#cmpContract").select2("open");
  if (term) $(".select2-container--open .select2-search__field").val(term).trigger("input");
}

// "104" بتجيب عقود اليونت 104 (و 1041) مش أي عقد جواه 104
function cmpContractMatches(contractNo, term) {
  const norm = v => String(v).toUpperCase().replace(/[^A-Z0-9]/g, "");
  const want = norm(cmpPlain(term)), unit = cmpUnitOfContract(contractNo);
  if (!want) return false;
  return [unit].concat(unit.split(/[\s_\-/]+/), unit.match(/\d+/g) || []).some(part => norm(part).startsWith(want)) ||
    (/[A-Z]/.test(want) && norm(contractNo).includes(want));
}

function cmpNoContractText() {
  const typed = String($(".select2-container--open .select2-search__field").val() || "").trim();
  if (!cmpTowerContracts.length || !typed) return cmpContractsNote;
  return CMP_FULL_CONTRACT.test(typed) ? cmpWrongTower(typed) : `No contract for "${typed}" in this tower. Tick "Not registered / no contract"`;
}

// PO = مالك سابق ، PT = مستأجر سابق (وساعات مكتوبة O1 (P) أو (P)T). بيرجع O أو T أو فاضي
function cmpPreviousType(contractNo) {
  const no = String(contractNo).trim();
  if (/^AW\s?(?:R?\d+|G\d+SH)$/i.test(no)) return "T"; // Al Wifaq من غير آخر = مستأجر حسابه اتقفل
  const end = no.match(/(?:^|[\s\-_/.\d])P([OT])\d*$/i) || no.match(/([OT])\d+\s*\(P\)$/i) || no.match(/\(P\)\s*([OT])\d*$/i);
  return end ? end[1].toUpperCase() : "";
}

function cmpContractLabel(contractNo) {
  const previous = cmpPreviousType(contractNo);
  return previous ? (previous === "O" ? "Previous owner" : "Previous tenant") : cmpContractType(contractNo);
}

// آخر رقم العقد: O + رقم = مالك، T + رقم = مستأجر، غير كده الإيجنت يختار
function cmpContractType(contractNo) {
  const previous = cmpPreviousType(contractNo);
  if (previous) return previous === "O" ? "Owner" : "Tenant";
  const end = String(contractNo).trim().match(/(?:^|[\s\-_/.\d]|[\d\s\-][A-D]|\dSH|Retail\d+R)([OT])\d+$/i);
  return !end ? "" : end[1].toUpperCase() === "O" ? "Owner" : "Tenant";
}

// رقم عقد كامل مش يونت (CST1104O1)
const CMP_FULL_CONTRACT = /^[A-Z]{2,}.*\d[\s\-_/]*[A-DP]?[OT]\d+$/i;

function cmpFindContract(text) {
  const norm = v => v.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return cmpTowerContracts.find(c => norm(c) === norm(text));
}

function cmpWrongTower(contractNo) {
  const centurion = contractNo.match(/^CST([12])/i);
  const tower = centurion && (cmpTowers || []).find(t => new RegExp(`^Centurion Star.* ${centurion[1] === "1" ? "A" : "B"}$`, "i").test(t.name.trim()));
  const other = tower && tower.name !== cmpEl("cmpTower").value;
  return `Contract ${contractNo.toUpperCase()} is not in this tower. ${other ? `It is from ${tower.name}` : "Check the tower"}`;
}

// عقد اتكتب في خانة البحث: لو في التاور ده بيتختار، ولو مش فيه بنقول
function cmpUseWantedContract() {
  if (!cmpWantContract || !cmpTowerContracts.length) return;
  const found = cmpFindContract(cmpWantContract);
  if (!found) { cmpEl("cmpContractMsg").textContent = cmpWrongTower(cmpWantContract); return; }
  cmpWantContract = "";
  cmpFillContracts(found);
  cmpContractChanged();
}

// اللي اتملى من العقد القديم ومحدش عدّله بيتمسح
function cmpClearAuto() {
  cmpContractSeq++;
  cmpEl("cmpContractMsg").textContent = "";
  Object.keys(cmpAuto).forEach(id => { if (cmpEl(id).value === cmpAuto[id]) cmpEl(id).value = ""; });
  cmpAuto = {};
  cmpContractEmail = "";
  cmpShowContractEmail();
}

// العقد بيملى اليونت ومالك/مستأجر على طول، والاسم والموبايل لما الرد يوصل
function cmpContractChanged() {
  const contractNo = cmpEl("cmpContract").value;
  cmpClearAuto();
  if (!contractNo) { cmpCheckDuplicate(); return; }
  cmpWantContract = cmpWantUnit = "";
  const set = (id, value) => { cmpEl(id).value = value; cmpAuto[id] = value; };
  set("cmpUnit", cmpUnitOfContract(contractNo));
  set("cmpCallerType", cmpContractType(contractNo));
  cmpCheckDuplicate();
  const seq = cmpContractSeq, msg = cmpEl("cmpContractMsg");
  msg.textContent = "Getting the name and phone, you can keep typing the complaint...";
  fetch(`${PYTHON_BACKEND_CONTRACT_DETAIL_URL}?tower=${encodeURIComponent(cmpEl("cmpTower").value)}&contract=${encodeURIComponent(contractNo)}`)
    .then(r => { if (!r.ok) throw new Error("contract " + r.status); return r.json(); })
    .then(d => {
      if (seq !== cmpContractSeq) return;
      const fill = (id, value) => { if (value && !cmpEl(id).value.trim()) set(id, value); };
      fill("cmpCallerName", String(d.customer_name || "").trim());
      fill("cmpPhone", String(d.phone || "").trim());
      cmpContractEmail = cmpEmailOf(d.email);
      cmpShowContractEmail();
      msg.textContent = d.customer_name ? "" : "The name is not in the system, please type it";
    })
    .catch(() => { if (seq === cmpContractSeq) msg.textContent = "Could not get the name, please type it"; });
}

function cmpSource() {
  const on = document.querySelector('input[name="cmpSource"]:checked');
  return on ? on.value : "";
}

// "Ahmed Ali <ahmed@x.com>" (شكل الـ Copy من الميل بوكس) -> ahmed@x.com
function cmpEmailOf(v) {
  const s = String(v || "").replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, "").trim(), m = s.match(/<\s*([^<>\s]+@[^<>\s]+)\s*>/);
  return (m ? m[1] : s).replace(/^mailto:/i, "");
}
function cmpEmailOk(v) { return /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(v); }
function cmpEmailTidy() { cmpEl("cmpEmail").value = cmpEmailOf(cmpEl("cmpEmail").value); cmpShowContractEmail(); }

// مكالمة / مكتب: إيميل العقد بيتملي لوحده. إيميل: لازم اللي العميل بعت منه فعلاً (بيتدوّر بيه في الميل بوكس)، فإيميل العقد اقتراح بس
function cmpShowContractEmail() {
  const input = cmpEl("cmpEmail"), byEmail = cmpSource() === "Email";
  if (!input) return;
  if (byEmail && cmpAuto.cmpEmail && input.value === cmpAuto.cmpEmail) input.value = "";
  if (byEmail) delete cmpAuto.cmpEmail;
  else if (cmpContractEmail && !input.value.trim() && document.activeElement !== input) input.value = cmpAuto.cmpEmail = cmpContractEmail;
  cmpEl("cmpEmailHint").innerHTML = !byEmail ? "" : "The address the customer wrote from" + (cmpEmailOk(cmpContractEmail) && !input.value.trim()
    ? `. On the contract: <button type="button" class="notes-btn notes-btn-ghost notes-btn-sm" onclick="cmpUseContractEmail()">Use ${cmpEsc(cmpContractEmail)}</button>` : "");
}

function cmpUseContractEmail() {
  cmpEl("cmpEmail").value = cmpContractEmail;
  cmpShowContractEmail();
}

// الإجباري حسب المصدر: مكالمة / مكتب = التليفون، إيميل = الإيميل. القديمة: الاتنين لو معروفين
function cmpSourceChanged() {
  const old = cmpEl("cmpOld").checked, byEmail = cmpSource() === "Email";
  cmpEl("cmpCallerNameMark").textContent = old ? "(if known)" : "*";
  cmpEl("cmpPhoneMark").textContent = old ? "(if known)" : byEmail ? "(optional)" : "*";
  cmpEl("cmpEmailMark").textContent = old ? "(if known)" : byEmail ? "*" : "(optional)";
  cmpEl("cmpEmailDateBox").style.display = byEmail && !old ? "" : "none";
  cmpEl("cmpEmailDate").max = notesTodayStr(0);
  cmpShowContractEmail();
}

function cmpTextLength() { cmpEl("cmpTextCut").style.display = cmpEl("cmpText").value.length >= 5000 ? "" : "none"; }

// "Not registered / no contract": اليونت والاسم والموبايل بالإيد. note: لو السيستم هو اللي علّمها (التاور مالوش عقود)
function cmpSetNoContract(on, note) {
  cmpEl("cmpNoContract").checked = on;
  cmpEl("cmpContractBox").style.display = on ? "none" : "";
  cmpEl("cmpUnitHint").textContent = on ? "" : "(filled from the contract)";
  cmpEl("cmpNoContractNote").textContent = on && note || "";
}

function cmpNoContractChanged() {
  const on = cmpEl("cmpNoContract").checked, type = cmpEl("cmpCallerType");
  const unit = cmpEl("cmpUnit").value;
  cmpSetNoContract(on);
  cmpClearAuto();
  cmpFillContracts();
  if (on) {
    cmpEl("cmpUnit").value = unit || cmpWantUnit;
    if (!type.value) type.value = "Not registered";
  } else if (type.value === "Not registered") type.value = "";
  cmpCheckDuplicate();
}

// نفس قاعدة complaintUnitMatch_ على السيرفر: "705" = "T1_705"
function cmpUnitsMatch(a, b) {
  const norm = s => String(s || "").toUpperCase().replace(/[^A-Z0-9\u0600-\u06FF]/g, "");
  const has = (full, part) => norm(full) === norm(part) || String(full).split(/[\s_\-/]+/).some(p => norm(p) === norm(part));
  return !!(norm(a) && norm(b)) && (has(a, b) || has(b, a));
}

function cmpTowerChanged() {
  const seq = ++cmpTowerSeq;
  const tower = (cmpTowers || []).find(t => t.name === cmpEl("cmpTower").value);
  const auto = cmpEl("cmpNoContractNote").textContent; // التاور اللي قبله كان من غير عقود، مش اختيار الإيجنت
  if (auto) cmpSetNoContract(false);
  cmpTowerContracts = [];
  cmpClearAuto();
  cmpContractsNote = tower && tower.id ? "Loading the contracts..." : "Choose the tower first";
  cmpFillContracts();
  cmpCheckDuplicate();
  const none = why => {
    cmpContractsNote = why;
    cmpFillContracts();
    if (!cmpEl("cmpNoContract").checked) { cmpSetNoContract(true, `${why}. Type the unit and the customer details`); cmpEl("cmpUnit").value = cmpEl("cmpUnit").value || cmpWantUnit; }
  };
  if (!cmpEl("cmpTower").value) return;
  if (!tower || !tower.id) { none("The contracts are not available now"); return; }
  spcLoadContracts(tower.id, (contracts, isUpdate) => {
    if (seq !== cmpTowerSeq) return;
    cmpTowerContracts = contracts.map(c => String(c.contract_no).trim()).filter(Boolean);
    if (!cmpTowerContracts.length) { none("The billing portal has no contracts for this tower"); return; }
    cmpFillContracts(isUpdate ? cmpEl("cmpContract").value : "");
    if (!cmpEl("cmpNoContract").checked) cmpUseWantedContract();
  }).catch(() => { if (seq === cmpTowerSeq) none("Could not load the contracts"); });
}

function cmpCallerTypeChanged() {
  if (cmpEl("cmpCallerType").value !== "Not registered" || cmpEl("cmpNoContract").checked) return;
  cmpEl("cmpNoContract").checked = true;
  cmpNoContractChanged();
  cmpEl("cmpCallerType").value = "Not registered";
}

function cmpDuplicates() {
  const tower = cmpEl("cmpTower") ? cmpEl("cmpTower").value : "";
  const unit = cmpEl("cmpUnit") ? cmpEl("cmpUnit").value : "";
  return tower && unit ? cmpState.complaints.filter(c => c.tower === tower && cmpUnitsMatch(c.unit, unit)) : [];
}

// الشكاوى اللي على نفس اليونت بتبان وهو بيكتب: المفتوحة من القايمة اللي معانا على طول، وآخر المقفول من السيرفر
function cmpCheckDuplicate() {
  if (!cmpEl("cmpDuplicate")) return;
  const tower = cmpEl("cmpTower").value, unit = cmpEl("cmpUnit").value.trim(), key = tower && unit ? tower + "|" + unit : "";
  if (key !== cmpUnitClosed.key) {
    cmpUnitClosed = { key, items: [] };
    clearTimeout(cmpUnitTimer);
    if (key && cmpToken()) {
      const mine = cmpUnitClosed;
      cmpUnitTimer = setTimeout(() => cmpGet({ complaints: "search", scope: "closed", tower, unit }).then(res => {
        if (cmpUnitClosed !== mine) return;
        mine.items = (res.results || []).slice(0, 3);
        cmpRenderDuplicate();
      }).catch(() => { if (cmpUnitClosed === mine) mine.key = "?"; }), 600); // "?" = نجرب تاني مع أي تغيير
    }
  }
  cmpRenderDuplicate();
}

function cmpRenderDuplicate() {
  const box = cmpEl("cmpDuplicate"), open = cmpDuplicates();
  const list = open.concat(cmpUnitClosed.items.filter(c => !cmpState.complaints.some(o => o.ref === c.ref)));
  box.style.display = list.length ? "block" : "none";
  box.innerHTML = list.length ? `<div>Complaints already on this unit</div>` + list.map(c => `<div class="cmp-same">
      <button type="button" class="cmp-same-text" data-cmp-open="${cmpEsc(c.ref)}"><b>${cmpEsc(c.ref)}</b> ${c.status === "Closed" ? `Closed ${cmpEsc(cmpStamp(c.closedAt))}` : `${cmpEsc(c.status)}, ${cmpEsc(cmpStamp(c.createdAt))}`}<span dir="auto">${cmpEsc(c.text)}</span></button>
      <button type="button" class="notes-btn notes-btn-primary notes-btn-sm" data-cmp-follow="${cmpEsc(c.ref)}">Write a follow-up</button>
    </div>`).join("") : "";
}

// متابعة على شكوى موجودة بدل واحدة جديدة، واللي اتكتب في الفورم (المصدر والنص والملفات) بيتنقل معاها. الفورم بيفضى بعد الحفظ بس
async function cmpFollowUp(ref) {
  const source = cmpSource(), text = cmpEl("cmpText").value.trim(), files = cmpFiles.new.slice();
  await cmpOpen(ref);
  if (cmpOpenRef !== ref || !cmpDetail) return;
  if (text) cmpDrafts[ref + "|called"] = text.slice(0, 2000);
  cmpOpenBox(ref, "called", "detail");
  Object.assign(cmpBox, { source: CMP_SOURCES[source] ? source : "", fromForm: true, error: text.length > 2000 ? "Only the first 2,000 characters fit here, please check the text" : "" });
  cmpFiles.note = files;
  cmpDraw("detail");
}

function cmpFormMsg(text, kind) {
  const el = cmpEl("cmpFormMsg");
  el.textContent = text || "";
  el.className = "notes-msg" + (kind ? " notes-msg-" + kind : "");
  el.style.display = text ? "block" : "none";
}

function cmpResetForm() {
  const form = cmpEl("cmpForm");
  if (!form) return;
  form.reset();
  cmpTowerSeq++;
  cmpTowerContracts = [];
  cmpAuto = {};
  cmpWantContract = cmpWantUnit = "";
  cmpContractsNote = "Choose the tower first";
  cmpClearAuto();
  cmpSetNoContract(false);
  cmpFiles.new = [];
  cmpRenderFiles("new");
  $("#cmpTower").val("").trigger("change.select2");
  cmpFillContracts();
  cmpFormMsg("");
  cmpCheckDuplicate();
  cmpEl("cmpOldHistory").replaceChildren();
  cmpAddOldHistory();
  cmpSetFormKind();
  cmpTextLength();
}

function cmpFormDirty() {
  return !!(["cmpText", "cmpCallerName", "cmpPhone", "cmpEmail", "cmpOldResolution"].some(id => cmpEl(id).value.trim()) || cmpFiles.new.length || cmpEl("cmpTower").value);
}

// ➕ شكوى جديدة من مصدرها (Call / Email / Office) باللي مكتوب في خانة البحث (تليفون / إيميل / يونت / عقد)
async function cmpNew(source) {
  const q = cmpState.tab === "closed" ? "" : cmpEl("cmpSearchQ").value.trim();
  if (cmpFormDirty() && await spcConfirm("You have a complaint that is not saved yet.", { okText: "Continue it", cancelText: "Start a new one" })) { cmpSwitchTab("new"); return; }
  cmpResetForm();
  document.querySelector(`input[name="cmpSource"][value="${source}"]`).checked = true;
  cmpSwitchTab("new");
  if (q.includes("@")) { cmpEl("cmpEmail").value = cmpEmailOf(q); cmpShowContractEmail(); }
  else if (cmpPlainDigits(q).length >= 7 && /^[+\d\s()\-.]+$/.test(cmpPlain(q))) cmpEl("cmpPhone").value = q;
  else if (/^[^\s-]+-.+-[^\s-]+$/.test(q) || CMP_FULL_CONTRACT.test(q)) cmpWantContract = q;
  else if (/\d/.test(q) && q.length <= 20 && !/^spc/i.test(q)) cmpWantUnit = q;
  else if (q && !/\d/.test(q)) cmpEl("cmpCallerName").value = q;
  cmpEl("cmpNewCard").scrollIntoView({ block: "nearest" });
}

async function cmpCancelForm() {
  if (cmpFormDirty() && !await spcConfirm("Discard this complaint? It is not saved.", { okText: "Discard", cancelText: "Keep writing", danger: true })) return;
  cmpResetForm();
  cmpSwitchTab("home");
}

// أرقام عربي -> إنجليزي (نفس complaintPlain_ على السيرفر)
function cmpPlain(v) { return String(v || "").replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660)); }
function cmpPlainDigits(v) { return cmpPlain(v).replace(/\D/g, ""); }

// 🕰️ نفس الفورم للشكوى الجديدة والقديمة - الخانات الزيادة بتظهر لما cmpOld يتعلّم بس
function cmpSetFormKind() {
  const old = cmpEl("cmpOld").checked;
  document.querySelectorAll("#cmpForm [data-cmp-old]").forEach(el => { el.style.display = old ? "" : "none"; });
  cmpEl("cmpFormTitle").textContent = old ? "Old complaint" : "New complaint";
  if (!old && cmpSource() === "Not sure") document.querySelector('input[name="cmpSource"]:checked').checked = false;
  cmpSourceChanged();
  if (!cmpEl("cmpOldHistory").children.length) cmpAddOldHistory();
  ["cmpOldDate", "cmpOldClosedDate"].forEach(id => { cmpEl(id).max = notesTodayStr(0); });
  cmpOldStatusChanged();
  cmpFormMsg("");
}

function cmpOldStatusChanged() {
  const show = cmpEl("cmpOld").checked && cmpEl("cmpOldStatus").value === "Closed";
  document.querySelectorAll("#cmpForm [data-cmp-old-closed]").forEach(el => { el.style.display = show ? "" : "none"; });
  cmpEl("cmpOwnerBox").style.display = show ? "none" : "";
}

function cmpAddOldHistory() {
  const row = document.createElement("div");
  row.className = "cmp-old-entry";
  row.innerHTML = `<input type="date" class="combo-input" data-old="date" aria-label="Date" max="${notesTodayStr(0)}">
    <input type="text" class="combo-input" data-old="by" maxlength="150" autocomplete="off" placeholder="Handled by (if known)" aria-label="Handled by">
    <button type="button" class="notes-btn notes-btn-ghost notes-btn-sm" onclick="this.parentElement.remove()" aria-label="Remove entry"><i class="fa-solid fa-xmark"></i></button>
    <textarea class="combo-input notes-textarea notes-textarea-sm" data-old="text" maxlength="2000" dir="auto" placeholder="What happened?" aria-label="What happened"></textarea>`;
  cmpEl("cmpOldHistory").appendChild(row);
}

// بيرجع { data } أو { error }
function cmpOldFormData() {
  const status = cmpEl("cmpOldStatus").value, date = cmpEl("cmpOldDate").value, today = notesTodayStr(0);
  if (!date || !status) return { error: "Please fill in: " + [!date && "Original complaint date", !status && "Status"].filter(Boolean).join(", ") };
  if (date > today) return { error: "The original complaint date can't be in the future" };
  const data = { date, status, history: [] };
  for (const row of cmpEl("cmpOldHistory").children) {
    const h = {};
    row.querySelectorAll("[data-old]").forEach(el => { h[el.dataset.old] = el.value.trim(); });
    if (!h.date && !h.by && !h.text) continue;
    if (!h.date || !h.text) return { error: "Each history entry needs a date and what happened" };
    if (h.date < date || h.date > today) return { error: "History dates must be between the complaint date and today" };
    data.history.push(h);
  }
  if (status === "Closed") {
    data.closedDate = cmpEl("cmpOldClosedDate").value;
    data.closedBy = cmpEl("cmpOldClosedBy").value.trim();
    data.resolution = cmpEl("cmpOldResolution").value.trim();
    if (!data.closedDate || !data.resolution) return { error: "Please fill in the closing date and how it was resolved" };
    if (data.closedDate < date || data.closedDate > today) return { error: "The closing date must be between the complaint date and today" };
  }
  return { data };
}

// قديمة: نفس التاور واليونت ونفس التاريخ الأصلي = غالبًا نفس الإيميل اتسجل قبل كده (حتى لو مقفولة)
async function cmpSameOld(data) {
  try {
    const res = await cmpGet({ complaints: "search", tower: data.tower, unit: data.unit });
    return (res.results || []).filter(c => c.createdAt.slice(0, 10) === data.date);
  } catch (err) {
    return [];
  }
}

async function cmpSubmit(event) {
  event.preventDefault();
  const btn = cmpEl("cmpSubmitBtn");
  if (btn.disabled) return;
  const data = {
    tower: cmpEl("cmpTower").value, unit: (cmpEl("cmpUnit").value || "").trim(), callerType: cmpEl("cmpCallerType").value,
    contract: cmpEl("cmpContract").value || "", callerName: cmpEl("cmpCallerName").value.trim(),
    phone: cmpEl("cmpPhone").value.trim(), text: cmpEl("cmpText").value.trim(), source: cmpSource(), email: cmpEmailOf(cmpEl("cmpEmail").value),
    assignTo: document.querySelector('input[name="cmpOwner"]:checked').value
  };
  if (data.tower && !data.contract && !cmpEl("cmpNoContract").checked) { cmpFormMsg(`Choose the contract, or tick "Not registered / no contract"`, "error"); return; }
  const isOld = cmpEl("cmpOld").checked;
  const byEmail = data.source === "Email";
  if (byEmail && !isOld) data.emailDate = cmpEl("cmpEmailDate").value;
  const optional = isOld ? ["callerName", "phone", "email"] : [byEmail ? "phone" : "email"];
  const missing = [["source", "Where it came from"], ["tower", "Tower"], ["unit", "Unit"], ["callerType", "Customer is"], ["callerName", "Customer name"], ["phone", "Customer phone"], ["email", "Customer email"], ["text", "Complaint"]]
    .filter(f => !data[f[0]] && !optional.includes(f[0])).map(f => f[1]);
  if (missing.length) { cmpFormMsg("Please fill in: " + missing.join(", "), "error"); return; }
  if (data.email && !cmpEmailOk(data.email)) { cmpFormMsg("Please enter a valid email address", "error"); return; }
  if (data.phone && cmpPlainDigits(data.phone).length < 7) { cmpFormMsg("Please enter a valid phone number", "error"); return; }
  if (isOld) {
    const old = cmpOldFormData();
    if (old.error) { cmpFormMsg(old.error, "error"); return; }
    Object.assign(data, old.data);
  }

  btn.disabled = true;
  try {
    if (isOld) {
      const late = data.status === "Closed" && data.history.some(h => h.date > data.closedDate);
      if (late && !await spcConfirm("A history entry is dated after the closing date.\nSave it like this?", { okText: "Save anyway" })) return;
      cmpFormMsg("Checking if it was already added...", "info");
      const same = await cmpSameOld(data);
      if (same.length && !await spcConfirm(`This unit already has a complaint with the same date (${same.map(c => `${c.ref}, ${c.status}`).join("; ")}).\nIt may be the same one. Add it anyway?`, { okText: "Add anyway" })) { cmpFormMsg("Not saved, this complaint may already be there", "info"); return; }
    }

    // نفس البيانات بعد خطأ شبكة = نفس الـ requestId، فالسيرفر مايعملش شكوى مكررة
    const key = JSON.stringify(data);
    if (cmpPendingRequest.key !== key) cmpPendingRequest = { key, id: cmpNewId() };
    cmpFormMsg("Submitting...", "info");
    const res = await cmpPost(Object.assign({ op: isOld ? "createOld" : "create", requestId: cmpPendingRequest.id }, data));
    cmpPendingRequest = { key: "", id: "" };
    const failed = await cmpUpload(res.ref, "new", text => cmpFormMsg(text, "info"));
    cmpResetForm();
    cmpFetchList().catch(() => {});
    cmpSaved = { ref: res.ref, name: data.callerName, old: isOld, failed };
    cmpSwitchTab("saved");
    cmpRenderSaved();
  } catch (err) {
    cmpFormMsg(err.message || String(err), "error");
  } finally {
    btn.disabled = false;
  }
}

// ✅ الرقم + رسالة جاهزة تتنسخ للعميل (الشكوى القديمة من غير رسالة)
function cmpRenderSaved() {
  const s = cmpSaved;
  const text = `Hello ${s.name},\nYour complaint is registered under number ${s.ref} and our team is following it up.\nPlease keep this number for any follow-up.`;
  cmpEl("cmpSavedCard").innerHTML = `<div class="cmp-saved-title">${s.old ? "Old complaint saved" : "Complaint saved"}. The reference number is</div>
    <div class="cmp-saved-ref">${cmpEsc(s.ref)}</div>
    ${s.failed.length ? `<div class="cmp-warning">Not uploaded: ${cmpEsc(s.failed.join(", "))}. Open the complaint and attach them again.</div>` : ""}
    ${s.old ? "" : `<div class="cmp-saved-head"><b>Message for the customer</b></div>
    <div id="cmpSavedText" class="cmp-text">${cmpEsc(text)}</div>`}
    <div class="cmp-action-buttons">
      ${s.old ? "" : `<button type="button" class="notes-btn notes-btn-primary" onclick="cmpCopySaved()"><i class="fa-solid fa-copy"></i> Copy message</button>`}
      <button type="button" class="notes-btn notes-btn-ghost" data-cmp-open="${cmpEsc(s.ref)}"><i class="fa-solid fa-eye"></i> Open the complaint</button>
      <button type="button" class="notes-btn notes-btn-ghost" onclick="cmpSwitchTab('home'); cmpEl('cmpSearchQ').focus()"><i class="fa-solid fa-magnifying-glass"></i> Next customer</button>
    </div>`;
}

function cmpCopySaved() {
  const el = cmpEl("cmpSavedText");
  const manual = () => { getSelection().selectAllChildren(el); spcToast("Press Ctrl + C to copy the selected message", "warning"); };
  if (!navigator.clipboard) { manual(); return; }
  navigator.clipboard.writeText(el.textContent).then(() => spcToast("Message copied", "success"), manual);
}

// ------------------------------------------------------------
// 📎 المرفقات (kind: "new" = الفورم، "note" = جوه الشكوى)
// ------------------------------------------------------------
function cmpAddFiles(input, kind) {
  const tooBig = [];
  Array.from(input.files || []).forEach(f => (f.size > cmpState.maxFileBytes ? tooBig.push(f.name) : cmpFiles[kind].push(f)));
  input.value = "";
  if (tooBig.length) spcToast(`Too big (max ${notesFmtSize(cmpState.maxFileBytes)}): ${tooBig.join(", ")}`, "error");
  if (cmpFiles[kind].length > cmpState.maxFiles) {
    cmpFiles[kind] = cmpFiles[kind].slice(0, cmpState.maxFiles);
    spcToast(`Up to ${cmpState.maxFiles} files`, "warning");
  }
  cmpRenderFiles(kind);
}

function cmpRenderFiles(kind) {
  const box = cmpEl(kind === "new" ? "cmpFilesList" : "cmpNoteFilesList");
  if (!box) return;
  box.innerHTML = cmpFilesChips(kind);
}

function cmpFilesChips(kind) {
  return cmpFiles[kind].map((f, i) => `<span class="notes-file-chip">${cmpEsc(f.name)} <small>${notesFmtSize(f.size)}</small>` +
    `<button type="button" class="notes-file-x" data-cmp-file-remove="${kind}|${i}" aria-label="Remove file">&times;</button></span>`).join("");
}

async function cmpUpload(ref, kind, progress) {
  const files = cmpFiles[kind];
  const failed = [];
  for (let i = 0; i < files.length; i++) {
    progress(`Uploading ${i + 1} of ${files.length}: ${files[i].name}...`);
    try {
      const dataB64 = await notesReadFileB64(files[i]);
      const send = { op: "upload", ref, name: files[i].name, mime: files[i].type || "application/octet-stream", dataB64, requestId: cmpNewId() };
      await cmpPost(send).catch(() => cmpPost(send)); // محاولة تانية بنفس الرقم: لو الأولى اتحفظت مابيتكررش
    } catch (err) {
      failed.push(`${files[i].name} (${err.message || err})`);
    }
  }
  cmpFiles[kind] = [];
  cmpRenderFiles(kind);
  return failed;
}

// صور و PDF و Text بيتفتحوا جوه الصفحة، والباقي (Excel / Word ...) بيتحمّل
function cmpCanPreview(mime) { return /^(image\/(?!svg)|application\/pdf|text\/plain)/.test(mime || ""); }

function cmpFilesHtml(files) {
  if (!files.length) return "";
  return `<div class="cmp-files">${files.map(a => {
    const view = cmpCanPreview(a.mime);
    return `<button type="button" title="${notesFmtSize(a.size)}, by ${cmpEsc(a.byName)}" data-cmp-file="${cmpEsc(a.fileId)}" data-name="${cmpEsc(a.name)}" data-mime="${cmpEsc(a.mime)}"><i class="fa-solid ${view ? "fa-paperclip" : "fa-download"}"></i> <bdi>${cmpEsc(a.name)}</bdi> <small>${view ? "View" : "Download"}</small></button>`;
  }).join("")}</div>`;
}

async function cmpOpenFile(ref, fileId, name, mime, btn) {
  const view = cmpCanPreview(mime);
  const label = btn.innerHTML;
  const seq = ++cmpFileSeq;
  btn.disabled = true;
  btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Loading...`;
  try {
    const res = await cmpGet({ complaints: "file", ref, fileId });
    if (seq !== cmpFileSeq || cmpOpenRef !== ref) return; // قفل الشكوى أو فتح ملف تاني
    const blob = new Blob([Uint8Array.from(atob(res.dataB64), ch => ch.charCodeAt(0))], { type: view ? mime : "application/octet-stream" });
    if (view) { await cmpShowFile(blob, name, mime); return; }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 120000);
  } catch (err) {
    spcToast(err.message || String(err), "error");
  } finally {
    btn.disabled = false;
    btn.innerHTML = label;
  }
}

async function cmpShowFile(blob, name, mime) {
  cmpCloseFile();
  cmpFileUrl = URL.createObjectURL(blob);
  const body = cmpEl("cmpFileBody");
  const el = document.createElement(mime.startsWith("image/") ? "img" : mime.startsWith("text/") ? "pre" : "iframe");
  if (el.tagName === "PRE") el.textContent = await blob.text();
  else el.src = cmpFileUrl;
  if (el.tagName === "IMG") el.alt = name;
  if (el.tagName === "IFRAME") el.title = name;
  body.replaceChildren(el);
  cmpEl("cmpFileTitle").textContent = name;
  cmpEl("cmpFileTab").href = cmpFileUrl;
  cmpEl("cmpFileDownload").href = cmpFileUrl;
  cmpEl("cmpFileDownload").download = name;
  cmpEl("cmpFileModal").style.display = "flex";
}

function cmpCloseFile() {
  const m = cmpEl("cmpFileModal");
  if (m) { m.style.display = "none"; cmpEl("cmpFileBody").replaceChildren(); }
  if (cmpFileUrl) URL.revokeObjectURL(cmpFileUrl);
  cmpFileUrl = "";
}

// ------------------------------------------------------------
// 🔍 تفاصيل الشكوى
// ------------------------------------------------------------
async function cmpOpen(ref, message) {
  cmpCloseReminder();
  notesHideBellPanel();
  cmpCloseFile();
  if (cmpOpenRef !== ref) {
    const onCard = cmpBox && cmpBox.where === "card";
    cmpFiles.note = []; cmpBox = null; cmpDetail = null; cmpFullText = "";
    if (onCard) cmpRenderList();
  }
  cmpOpenRef = ref;
  cmpEl("cmpDetailTitle").textContent = ref;
  const plain = html => { cmpEl("cmpDetailBody").innerHTML = `<div class="cmp-d-scroll">${message ? `<div class="cmp-done">${cmpEsc(message)}</div>` : ""}${html}</div>`; };
  plain(spcSkeleton(5));
  cmpEl("cmpDetailModal").style.display = "flex";
  try {
    const res = await cmpGet({ complaints: "detail", ref });
    if (cmpOpenRef !== ref) return;
    cmpDetail = res;
    cmpRenderDetail(res, message);
    cmpMarkClosedSeen(res.complaint);
  } catch (err) {
    if (cmpOpenRef === ref) plain(`<div class="notes-empty">${cmpEsc(err.message)}</div>`);
  }
}

// حد تاني غيّر الشكوى وهي مفتوحة قدامي: نجيب آخر حالة من غير ما اللي بيتكتب يضيع
async function cmpRefreshDetail() {
  const ref = cmpOpenRef, shown = cmpDetail && cmpDetail.complaint;
  if (!shown || shown.ref !== ref || (cmpBox && cmpBox.busy)) return;
  const now = cmpState.complaints.concat(cmpState.closedMine).find(c => c.ref === ref);
  if (now ? now.updatedAt === shown.updatedAt && cmpRaised(now) === cmpRaised(shown) : shown.status === "Closed") return;
  try {
    const res = await cmpGet({ complaints: "detail", ref });
    if (cmpOpenRef !== ref || (cmpBox && cmpBox.busy)) return;
    const at = x => x.activeAt || x.updatedAt, changed = at(res.complaint) !== at(shown);
    cmpDetail = res;
    if (cmpBox && cmpBox.where === "detail" && cmpBox.op !== "edit" && !cmpOps(res.complaint, "detail", res).includes(cmpBox.op)) cmpBox = null;
    cmpKeepFocus(() => cmpRenderDetail(res, changed ? `Just updated. ${cmpLast(res.complaint)}` : ""));
  } catch (e) { /* الإشارة الجاية هتحاول تاني */ }
}

function cmpCloseDetail() {
  cmpOpenRef = "";
  cmpDetail = null;
  if (cmpBox && cmpBox.where === "detail") cmpBox = null;
  cmpFiles.note = [];
  cmpCloseFile();
  const m = cmpEl("cmpDetailModal");
  if (m) m.style.display = "none";
}

// كل زرار بيفتح خانته لوحده بسؤال واضح. need: الكلام إجباري
const CMP_OPS = {
  called: { label: "Follow up", icon: "fa-repeat", ask: "What did the customer say?", ok: "Save", done: "Saved in the history" },
  progress: { label: "Under Progress", icon: "fa-spinner", ask: "What is happening now?", need: "Write what is happening now, so the agent can tell the customer", ok: "Set Under Progress", done: "The complaint is Under Progress" },
  note: { label: "Add update", icon: "fa-comment", ask: "What is new?", need: "Write the update first", ok: "Save update", done: "Update saved" },
  close: { label: "Close", icon: "fa-check", ask: "How was it solved?", need: "Write how it was solved first", ok: "Close complaint", done: "The complaint is closed. You can find it any time in Closed complaints" },
  reopen: { label: "Reopen", icon: "fa-rotate-left", ask: "Why is it open again?", ok: "Reopen as Open", ok2: "Reopen as Under Progress", done: "The complaint is open again" },
  escalate: { label: "Escalate", icon: "fa-triangle-exclamation", ask: "Why does it need escalating?", need: "Write a short reason first", ok: "Escalate" },
  assign: { label: "Assign", icon: "fa-right-left", ok: "Assign" },
  edit: { ok: "Save changes", done: "The details are corrected. The old ones stay in the history" }
};

// 🔁 Assign: من عبد الرحمن لندى أو العكس (نفس تعديل "Assigned to" على السيرفر، ومن غير إيميل)
const CMP_OWNERS = { "107": "Abdelrahman", "106": "Nada" };
function cmpAssignTo(c) { return c.owner === "106" ? "107" : "106"; }

function cmpAssignHtml(c) {
  const off = cmpBox.busy ? " disabled" : "", to = CMP_OWNERS[cmpAssignTo(c)], from = CMP_OWNERS[c.owner];
  return `<div class="cmp-box"><b>Assign to ${to}?</b>
    <div class="cmp-report-hint">${c.overdue ? `More than 48 hours passed, so it will be with both ${to} and ${from}.` : `It moves from ${from} to ${to} only. The 48 hours do not start again.`} ${to} gets a notification in the portal, no email.</div>
    <div class="cmp-action-buttons">
      <button type="button" class="notes-btn notes-btn-primary" data-cmp-save="1"${off}>Assign to ${to}</button>
      <button type="button" class="notes-btn notes-btn-ghost" data-cmp-cancel${off}>Cancel</button>
    </div>
    <div id="cmpActionMsg" class="notes-msg notes-msg-${cmpBox.error ? "error" : "info"}" role="status" style="display: ${cmpBox.error || cmpBox.busy ? "block" : "none"};">${cmpEsc(cmpBox.error || "Saving...")}</div>
  </div>`;
}

// ✏️ تصليح بيانات مكتوبة غلط: اللي ضافها أو التلاتة المسؤولين (السيرفر بيتأكد برضه)
function cmpCanEdit(c) { return cmpState.canManage || c.mine; }

function cmpEditFields(c) {
  const towers = (cmpTowers || []).map(t => t.name);
  return [["callerName", "Customer name", 150], ["phone", "Phone", 40], ["email", "Email", 150], ["callerType", "Customer is", ["Owner", "Tenant", "Not registered"]],
    ["tower", "Tower", towers.includes(c.tower) ? towers : [c.tower].concat(towers)], ["unit", "Unit", 60], ["contract", "Contract", 100],
    ["source", "Came from", (CMP_SOURCES[c.source] ? [] : [c.source]).concat(Object.keys(CMP_SOURCES))]]
    .concat(c.canReassign && !cmpState.canManage ? [["owner", "Assigned to", ["107", "106"]]] : []);
}

function cmpEditHtml(c) {
  const off = cmpBox.busy ? " disabled" : "", vals = cmpBox.vals || {};
  const names = { "107": "Abdelrahman", "106": "Nada", "": "Not recorded" };
  return `<div class="cmp-box"><b>Correct the details</b><div class="cmp-edit">${cmpEditFields(c).map(([f, label, kind]) => {
    const now = vals[f] === undefined ? c[f] || "" : vals[f], id = "cmpEdit_" + f;
    return `<label for="${id}">${label}${Array.isArray(kind)
      ? `<select id="${id}" class="combo-input" data-cmp-edit="${f}"${off}>${kind.map(v => `<option value="${cmpEsc(v)}"${v === now ? " selected" : ""}>${cmpEsc(names[v] || v)}</option>`).join("")}</select>`
      : `<input type="text" id="${id}" class="combo-input" data-cmp-edit="${f}" maxlength="${kind}" value="${cmpEsc(now)}" autocomplete="off"${off}>`}</label>`;
  }).join("")}</div>
    <div class="cmp-action-buttons">
      <button type="button" class="notes-btn notes-btn-primary" data-cmp-save="1"${off}>${CMP_OPS.edit.ok}</button>
      <button type="button" class="notes-btn notes-btn-ghost" data-cmp-cancel${off}>Cancel</button>
    </div>
    <div id="cmpActionMsg" class="notes-msg notes-msg-${cmpBox.error ? "error" : "info"}" role="status" style="display: ${cmpBox.error || cmpBox.busy ? "block" : "none"};">${cmpEsc(cmpBox.error || "Saving...")}</div>
  </div>`;
}

// اللي اتغير بس، وبيرجّع رسالة لو فيه حاجة غلط
function cmpEditChanges(c, vals) {
  const fields = {};
  Object.keys(vals || {}).forEach(f => {
    const v = f === "email" ? cmpEmailOf(vals[f]) : vals[f].trim();
    if (v !== (c[f] || "")) fields[f] = v;
  });
  if (!Object.keys(fields).length) return { error: "Nothing was changed" };
  if (fields.email && !cmpEmailOk(fields.email)) return { error: "Please enter a valid email address" };
  if (fields.phone && cmpPlainDigits(fields.phone).length < 7) return { error: "Please enter a valid phone number" };
  return { fields };
}

// الزراير المتاحة لليوزر ده على الشكوى دي. res (رد detail) بيحدد Escalate: الإيجنت -> الاتنين، عبد الرحمن -> ندى، ندى وفارس -> مفيش
function cmpOps(c, where, res) {
  const closed = c.status === "Closed", full = where === "detail";
  let ops;
  if (!cmpState.canManage) ops = full && !closed ? ["called", "note"] : ["called"];
  else if (closed) ops = ["reopen"].concat(full ? ["called", "note"] : []);
  else ops = c.status === "Open" ? ["progress", "close"].concat(full ? ["note", "called"] : []) : ["note", "close"].concat(full ? ["called"] : []);
  // Escalate للإيجنتس بس. المسؤولين بينقلوها لبعض بـ Assign طول ما هي على واحد بس
  if (cmpState.canManage) return ops.concat(full && c.canReassign ? ["assign"] : []);
  return ops.concat(full && res && (res.escalateTo || []).length ? ["escalate"] : []);
}

function cmpActionsHtml(c, where, res) {
  if (cmpBox && cmpBox.ref === c.ref && cmpBox.where === where) return cmpBoxHtml(c);
  return `<div class="cmp-action-buttons">${cmpOps(c, where, res).map((op, i) =>
    `<button type="button" class="notes-btn ${op === "escalate" ? "cmp-btn-escalate" : i ? "notes-btn-ghost" : "notes-btn-primary"}" data-cmp-box="${op}" data-ref="${cmpEsc(c.ref)}" data-where="${where}"><i class="fa-solid ${CMP_OPS[op].icon}"></i> ${op === "assign" ? `Assign to ${CMP_OWNERS[cmpAssignTo(c)]}` : CMP_OPS[op].label}</button>`).join("")}</div>`;
}

function cmpBoxHtml(c) {
  if (cmpBox.op === "edit") return cmpEditHtml(c);
  if (cmpBox.op === "assign") return cmpAssignHtml(c);
  const op = CMP_OPS[cmpBox.op];
  const off = cmpBox.busy ? " disabled" : "", closed = c.status === "Closed";
  const hint = cmpBox.op === "escalate" ? `An email goes to ${cmpEscalateTo.join(" and ")} now.`
    : closed && cmpBox.op === "called" ? "This complaint is closed. Saving opens it again for Abdelrahman and Nada, until one of them closes it."
    : closed && cmpBox.op === "note" ? "The complaint stays closed. To open it again use Follow up or Reopen." : "";
  return `<div class="cmp-box">
    ${cmpBox.op === "called" ? `<fieldset class="cmp-source"><legend>How did the customer contact us? *</legend>${Object.keys(CMP_SOURCES).map(s =>
      `<label><input type="radio" name="cmpAgain" value="${s}"${cmpBox.source === s ? " checked" : ""}${off}> <i class="fa-solid ${CMP_SOURCES[s].icon}"></i> ${s}</label>`).join("")}</fieldset>` : ""}
    <label for="cmpActionText">${op.ask}${op.need || (closed && cmpBox.op === "called") ? "" : ` <small>(optional)</small>`}</label>
    <textarea id="cmpActionText" class="combo-input notes-textarea notes-textarea-sm" maxlength="2000" dir="auto"${off}>${cmpEsc(cmpDrafts[c.ref + "|" + cmpBox.op] || "")}</textarea>
    ${hint ? `<div class="cmp-report-hint">${cmpEsc(hint)}</div>` : ""}
    <input type="file" id="cmpNoteFiles" multiple style="display: none;" onchange="cmpAddFiles(this, 'note')">
    <div id="cmpNoteFilesList" class="notes-chips">${cmpFilesChips("note")}</div>
    <div class="cmp-action-buttons">
      <button type="button" class="notes-btn ${cmpBox.op === "escalate" ? "cmp-btn-escalate" : "notes-btn-primary"}" data-cmp-save="1"${off}>${op.ok}</button>
      ${op.ok2 ? `<button type="button" class="notes-btn notes-btn-primary" data-cmp-save="2"${off}>${op.ok2}</button>` : ""}
      <button type="button" class="notes-btn notes-btn-ghost" onclick="cmpEl('cmpNoteFiles').click()"${off}><i class="fa-solid fa-paperclip"></i> Attach</button>
      <button type="button" class="notes-btn notes-btn-ghost" data-cmp-cancel${off}>Cancel</button>
    </div>
    <div id="cmpActionMsg" class="notes-msg notes-msg-${cmpBox.error ? "error" : "info"}" role="status" style="display: ${cmpBox.error || cmpBox.busy ? "block" : "none"};">${cmpEsc(cmpBox.error || "Saving...")}</div>
  </div>`;
}

function cmpDraw(where) {
  if (where === "detail") { if (cmpDetail && cmpOpenRef) cmpRenderDetail(cmpDetail); } else cmpRenderList();
}

function cmpOpenBox(ref, op, where) {
  if (cmpBox && cmpBox.busy) return;
  const before = cmpBox;
  cmpBox = { ref, op, where };
  cmpFiles.note = [];
  if (before && before.where !== where) cmpDraw(before.where);
  cmpDraw(where);
  const text = cmpEl(op === "edit" ? "cmpEdit_phone" : "cmpActionText");
  if (text) { text.focus(); text.setSelectionRange(text.value.length, text.value.length); }
}

function cmpKindClass(kind) {
  const hit = [[/^(Submitted|Original complaint|Added as old)/, "submitted"], [/^(Reopened|Open)/, "open"], [/^Under Progress/, "progress"], [/^(Closed|Kept closed)/, "closed"],
    [CMP_AGAIN, "called"], [/^(Escalated|Auto escalation)/, "escalated"], [/^Attached/, "file"]].find(x => x[0].test(kind));
  return "cmp-k-" + (hit ? hit[1] : "note");
}

// الأحدث فوق. الملفات اللي نفس الشخص رفعها ورا بعض (في 10 دقايق) بتبقى سطر واحد
function cmpSteps(history) {
  const ms = h => Date.parse(String(h.at).replace(" ", "T"));
  const steps = [];
  history.forEach(h => {
    const last = steps[steps.length - 1];
    if (h.kind === "Attached" && last && last.files && last.name === h.name && ms(h) - ms(last) < 600000) last.files.push(h.text);
    else steps.push({ at: h.at, name: h.name, kind: h.kind, text: h.text, files: h.kind === "Attached" ? [h.text] : null });
  });
  return steps.reverse().map(s => {
    if (s.files) return { ...s, label: s.files.length > 1 ? `Attached ${s.files.length} files` : "Attached a file", text: s.files.join(", ") };
    const moved = s.kind === "Edited" && /^Assigned to: .+ changed to (.+)$/.exec(s.text); // سطر واحد بس = نقل، مش تصليح بيانات
    if (moved) return { ...s, label: `Assigned to ${moved[1]}`, text: "" };
    return { ...s, label: s.kind === "Note" ? "Update" : s.kind };
  });
}

function cmpStepBy(s) { return [s.name, cmpStamp(s.at)].filter(Boolean).join(", "); }

function cmpRenderDetail(res, message) {
  const c = res.complaint;
  const closed = c.status === "Closed";
  const body = cmpEl("cmpDetailBody");
  const row = (label, value) => value ? `<div class="cmp-field"><span>${label}</span><b dir="auto">${cmpEsc(value)}</b></div>` : "";
  const steps = cmpSteps(res.history);
  const latest = steps.find(s => s.name !== "System" && !/^(Submitted|Attached|Edited|Auto escalation|Original complaint|Added as old complaint)/.test(s.kind));
  // إعادة الرسم مابتضيعش مكان النزول ولا "More details" المفتوحة
  const oldScroll = body.dataset.ref === c.ref && body.querySelector(".cmp-d-scroll");
  const top = oldScroll ? oldScroll.scrollTop : 0;
  const more = body.dataset.ref === c.ref && body.querySelector("details[open]") ? " open" : "";
  const full = cmpFullText === c.ref;
  body.dataset.ref = c.ref;
  cmpEscalateTo = res.escalateTo || [];

  cmpEl("cmpDetailTitle").innerHTML = `<span>${cmpEsc(c.ref)}</span>${cmpChipsHtml(c)}${cmpDueHtml(c)}`;
  body.innerHTML = `<div class="cmp-d-who">
      <div><b>${cmpEsc(c.tower)} / ${cmpEsc(c.unit)}</b><span dir="auto">${cmpEsc(cmpCaller(c))}</span>${c.phone ? `<span>${cmpEsc(c.phone)}</span>` : ""}${c.email ? `<span>${cmpEsc(c.email)}</span>` : ""}</div>
      ${cmpCanEdit(c) ? `<button type="button" class="cmp-d-edit" data-cmp-box="edit" data-ref="${cmpEsc(c.ref)}" data-where="detail"><i class="fa-solid fa-pen"></i> Edit</button>` : ""}
      <details${more}><summary>More details</summary><div class="cmp-fields">
        ${row("Came from", cmpSourceText(c))}${row("Email received on", c.emailDate ? cmpStamp(c.emailDate + " 00:00:00") : "")}${row("Contract", c.contract)}${row(c.old ? "Original date" : "Submitted", c.old ? cmpStamp(c.createdAt) : `${notesNiceStamp(c.createdAt)} by ${c.createdByName}`)}${row("Added to the tracker", c.old ? `${notesNiceStamp(c.enteredAt)} by ${c.createdByName}` : "")}${row("Assigned to", c.assignedTo.join(", "))}
        ${row("Escalated", c.escalatedAt ? `${notesNiceStamp(c.escalatedAt)} by ${c.escalatedBy}: ${c.escalateReason}` : "")}
        ${row("Follow up", closed ? "" : c.followUp)}
      </div></details>
    </div>
    ${message ? `<div class="cmp-done cmp-d-msg" role="status">${cmpEsc(message)}</div>` : ""}
    <div class="cmp-d-scroll" tabindex="0" role="region" aria-label="Complaint and history">
      ${cmpReopenedHtml(c, res.history)}
      <h4>Complaint</h4>
      <div id="cmpDetailText" class="cmp-d-text${full ? "" : " cmp-d-cut"}" dir="auto">${cmpEsc(c.text)}</div>
      <button type="button" id="cmpDetailMore" class="cmp-d-more" data-cmp-full>${full ? "Show less" : "Show the whole complaint"}</button>
      ${cmpFilesHtml(c.attachments)}
      ${closed && !(latest && latest.kind === "Closed") ? `<div class="cmp-d-now cmp-k-closed"><h4>Closed${c.closedBy ? ` by ${cmpEsc(c.closedBy)}` : ""}, ${cmpEsc(cmpStamp(c.closedAt))}</h4><div class="cmp-d-now-text" dir="auto">${cmpEsc(c.resolution)}</div></div>` : ""}
      <div class="cmp-d-now ${latest ? cmpKindClass(latest.kind) : ""}"><h4>Latest update</h4>${latest
        ? `<div class="cmp-d-now-text" dir="auto">${cmpEsc(latest.text || latest.label)}</div><small>${latest.text ? cmpEsc(latest.label) + ", " : ""}${cmpEsc(cmpStepBy(latest))}</small>`
        : `<div class="cmp-d-now-text">No updates yet</div>`}</div>
      <h4 class="cmp-d-title">History</h4>
      <ol class="cmp-history">${steps.map(s => `<li class="${cmpKindClass(s.kind)}"><b>${cmpEsc(s.label)}</b> <small>${cmpEsc(cmpStepBy(s))}</small>${s.text ? `<div dir="auto">${cmpEsc(s.text)}</div>` : ""}</li>`).join("")}</ol>
    </div>
    <div class="cmp-d-foot">${cmpActionsHtml(c, "detail", res)}</div>`;
  const text = cmpEl("cmpDetailText");
  cmpEl("cmpDetailMore").hidden = !full && text.scrollHeight <= text.clientHeight + 2;
  body.querySelector(".cmp-d-scroll").scrollTop = top;
}

// اتفتحت لوحدها بمتابعة: كانت مقفولة إمتى وبمين وبأي حل، وليه رجعت
function cmpReopenedHtml(c, history) {
  if (!cmpReopened(c)) return "";
  const was = history.filter(h => h.kind === "Closed" && h.at <= c.recallAt).pop();
  return `<div class="cmp-d-now cmp-k-open cmp-d-back"><h4>Was closed, open again</h4><div class="cmp-d-now-text">A new update came in (${cmpEsc(cmpStamp(c.recallAt))}). The complaint is not resolved.</div>
    ${was ? `<small dir="auto">Closed before${was.name ? ` by ${cmpEsc(was.name)}` : ""}, ${cmpEsc(cmpStamp(was.at))}${was.text ? `: ${cmpEsc(was.text)}` : ""}</small>` : ""}</div>`;
}

// second: الزرار التاني في الخانة (Reopen as Under Progress)
async function cmpAct(second) {
  const box = cmpBox;
  if (!box || box.busy) return;
  const { ref, op, where } = box;
  const key = ref + "|" + op;
  const text = (cmpDrafts[key] || "").trim();
  const c = where === "detail" ? cmpDetail && cmpDetail.complaint
    : cmpState.complaints.concat(cmpState.results ? cmpState.results.items : []).find(x => x.ref === ref);
  if (!c) return;
  const token = cmpToken();
  const edit = op === "edit" ? cmpEditChanges(c, box.vals) : null;
  if (edit && edit.error) { box.error = edit.error; cmpDraw(where); return; }
  if (!text && CMP_OPS[op].need && !(op === "note" && cmpFiles.note.length)) {
    box.error = CMP_OPS[op].need;
    cmpDraw(where);
    if (cmpEl("cmpActionText")) cmpEl("cmpActionText").focus();
    return;
  }
  if (op === "reopen" && second && !text) { box.error = CMP_OPS.progress.need; cmpDraw(where); if (cmpEl("cmpActionText")) cmpEl("cmpActionText").focus(); return; }
  if (op === "called" && !box.source) { box.error = "Choose how the customer contacted us"; cmpDraw(where); return; }
  if (op === "called" && !text && c.status === "Closed") { box.error = "Write what the customer said first"; cmpDraw(where); return; }
  const status = { progress: "Under Progress", close: "Closed", reopen: second ? "Under Progress" : "Open" }[op] ||
    (op === "note" && text && cmpState.canManage && c.status === "Under Progress" ? "Under Progress" : ""); // تحديث المسؤول = Follow Up
  const payload = status ? { op: "status", ref, status, from: c.status, text } : { op, ref, text };
  if (op === "called") payload.source = box.source;
  if (edit) { delete payload.text; payload.fields = edit.fields; }
  if (op === "assign") { delete payload.text; payload.op = "edit"; payload.fields = { owner: cmpAssignTo(c) }; }
  // نفس الكلام بعد خطأ شبكة = نفس الرقم، فمابيتسجلش مرتين
  const idKey = JSON.stringify(payload);
  payload.requestId = cmpRequestIds[idKey] = cmpRequestIds[idKey] || cmpNewId();

  box.busy = true;
  box.error = "";
  cmpDraw(where);
  const say = t => { const el = cmpBox === box && cmpEl("cmpActionMsg"); if (el) el.textContent = t; };
  let error = "", done = op === "called" && c.status === "Closed" ? "The complaint is open again, for Abdelrahman and Nada" : op === "assign" ? `Assigned to ${CMP_OWNERS[cmpAssignTo(c)]}` : CMP_OPS[op].done || "";
  try {
    // المرفقات الأول: لو العملية نفسها فشلت الملفات تبقى محفوظة في الشكوى
    const failed = await cmpUpload(ref, "note", say);
    say("Saving...");
    if (op !== "note" || text) {
      const res = await cmpPost(payload);
      if (op === "escalate") done = res.emailSent === false ? "Escalated in the portal, but the email could not be sent" : "Escalated and the email was sent";
    }
    if (failed.length) done += `. Not uploaded: ${failed.join(", ")}`;
    delete cmpRequestIds[idKey];
    delete cmpDrafts[key];
  } catch (err) {
    error = err.message || String(err);
  }
  if (token !== cmpToken()) return; // خرج أو يوزر تاني دخل والحفظ شغال
  box.busy = false;
  if (!error && cmpBox === box) cmpBox = null;
  if (!error && where === "detail" && cmpOpenRef === ref) cmpDetail = null; // cmpOpen تحت بيجيب الجديد
  box.error = error;
  const fresh = cmpFetchList().catch(() => {});
  if (!error && box.fromForm) { cmpResetForm(); cmpSwitchTab("home"); }
  if (error) {
    cmpDraw(where);
    if (where === "detail") return; // cmpFetchList بيحدّث التفاصيل لو الشكوى اتغيرت
    await fresh;
    if (cmpBox === box && cmpEl("cmpList") && !document.querySelector("#cmpList #cmpActionText")) { cmpBox = null; spcToast(error, "error"); }
    return;
  }
  if (where === "detail" && cmpOpenRef === ref) { await cmpOpen(ref, done); return; }
  spcToast(`${ref}: ${done}`, "success");
  await fresh;
  cmpDraw(where);
}

// ------------------------------------------------------------
// 📊 Pull report - ملف Excel فيه كل الشكاوى + شيت Full history (للأدمنز التلاتة، والسيرفر بيتأكد)
// ------------------------------------------------------------
function cmpReportMsg(text, kind) {
  const el = cmpEl("cmpReportMsg");
  el.textContent = text;
  el.className = "notes-msg notes-msg-" + kind;
  el.style.display = text ? "block" : "none";
}

function cmpOpenReport() {
  cmpReportMsg("", "info");
  cmpEl("cmpReportModal").style.display = "flex";
}

function cmpCloseReport() {
  const m = cmpEl("cmpReportModal");
  if (!m) return;
  m.style.display = "none";
}

async function cmpPullReport(event) {
  event.preventDefault();
  const btn = cmpEl("cmpReportBtn");
  if (btn.disabled) return;
  const from = cmpEl("cmpReportFrom").value, to = cmpEl("cmpReportTo").value, status = cmpEl("cmpReportStatus").value, which = cmpEl("cmpReportOld").value;
  if (from && to && from > to) { cmpReportMsg("The start date is after the end date", "error"); return; }
  btn.disabled = true;
  cmpReportMsg("Preparing the report...", "info");
  try {
    const res = await cmpGet({ complaints: "report", from, to, status });
    if (!Array.isArray(res.complaints)) throw new Error("The report is not available on the server yet");
    const list = res.complaints.filter(c => !which || !!c.old === (which === "old"));
    if (!list.length) { cmpReportMsg("No complaints match these choices", "error"); return; }
    const ExcelJS = await ccpLoadExcelJs_();
    const blob = new Blob([await cmpReportWorkbook(ExcelJS, list).xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `complaints_${from || to ? `${from || "start"}_to_${to || "today"}` : "all"}${status ? "_" + status.replace(/ /g, "-") : ""}${which ? "_" + which + "-only" : ""}_${new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    cmpReportMsg(`✅ Downloaded, ${list.length} complaint${list.length === 1 ? "" : "s"}`, "ok");
  } catch (err) {
    cmpReportMsg(err.message || String(err), "error");
  } finally {
    btn.disabled = false;
  }
}

function cmpReportWorkbook(ExcelJS, complaints) {
  // توقيت الإمارات زي ما هو في الشيت: ExcelJS بيكتب الـ UTC، فبنعتبر الوقت UTC من غير تحويل
  const when = v => (v ? new Date(v.replace(" ", "T") + "Z") : null);
  const now = new Date(Date.now() + 4 * 3600000);
  const TIME = "dd mmm yyyy hh:mm", DAY = "dd mmm yyyy";
  // الشكوى القديمة: أي حاجة قبل وقت إدخالها معروف يومها بس، فمابنكتبش ساعة ولا نحسب ساعات
  const dayOnly = (c, at) => !!c.old && !!at && at < c.enteredAt;
  const days = (a, b) => Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86400000);
  const today = now.toISOString();
  const wb = new ExcelJS.Workbook();

  // cols: [العنوان، العرض، القيمة، الفورمات، (اختياري) امتى التاريخ يبقى يوم من غير ساعة]. النص (تليفون / عقد / يونت) بيتكتب نص فالـ 0 مابيضيعش
  const addSheet = (name, frozen, cols, items) => {
    const ws = wb.addWorksheet(name, { views: [{ state: "frozen", xSplit: frozen, ySplit: 1 }] });
    ws.columns = cols.map(c => ({ width: c[1], style: { numFmt: c[3] || "@", alignment: { vertical: "top", wrapText: true } } }));
    const head = ws.addRow(cols.map(c => c[0]));
    head.height = 30;
    head.eachCell(c => {
      c.font = { bold: true, color: { argb: "FFFFFFFF" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E293B" } };
      c.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    });
    items.forEach(item => {
      const line = ws.addRow(cols.map(c => c[2](item)));
      cols.forEach((c, i) => { if (c[4] && c[4](item)) line.getCell(i + 1).numFmt = DAY; });
    });
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: items.length + 1, column: cols.length } };
    return ws;
  };

  // من الـ History: التصعيد بيفضل ظاهر حتى لو الشكوى اتقفلت واتفتحت تاني
  const escalation = c => c.history.filter(h => h.kind === "Escalated").pop() || { at: "", name: "", text: "" };
  addSheet("Complaints", 1, [
    ["Reference", 12, c => c.ref],
    ["Status", 15, c => c.status],
    ["Source", 14, c => c.source || "Not recorded"],
    ["Email received on", 14, c => (c.emailDate ? when(c.emailDate + " 00:00:00") : null), DAY],
    ["Submitted at", 18, c => when(c.createdAt), TIME, c => c.old],
    ["Submitted by", 20, c => (c.old ? "" : c.createdByName)],
    ["Old complaint", 12, c => (c.old ? "Yes" : "No")],
    ["Old: added at", 18, c => when(c.enteredAt), TIME],
    ["Old: added by", 20, c => (c.old ? c.createdByName : "")],
    ["Tower", 26, c => c.tower],
    ["Unit", 12, c => c.unit],
    ["Contract", 20, c => c.contract],
    ["Customer type", 15, c => c.callerType],
    ["Customer name", 22, c => c.callerName],
    ["Phone", 17, c => c.phone],
    ["Email", 28, c => c.email || ""],
    ["Complaint", 50, c => c.text],
    ["Given to first", 18, c => (c.owner === "106" ? "Nada" : "Abdelrahman")],
    ["Assigned to", 24, c => c.assignedTo.join(", ")],
    ["Passed 48 hours", 12, c => (c.passed48 ? "Yes" : dayOnly(c, c.closedAt) ? "Not counted" : "No")],
    ["Escalated", 12, c => (escalation(c).at ? "Yes" : "No")],
    ["Escalated at", 18, c => when(escalation(c).at), TIME],
    ["Escalated by", 20, c => escalation(c).name],
    ["Escalation reason", 32, c => escalation(c).text],
    ["Follow up", 32, c => c.followUp],
    ["Closed at", 18, c => when(c.closedAt), TIME, c => dayOnly(c, c.closedAt)],
    ["Closed by", 20, c => c.closedBy || (c.closedAt ? "Not recorded" : "")],
    ["Resolution", 40, c => c.resolution],
    ["Days to close", 12, c => (c.closedAt ? days(c.createdAt, c.closedAt) : null), "0"],
    ["Days open so far", 12, c => (c.closedAt ? null : days(c.createdAt, today)), "0"],
    ["Hours to close (new only)", 14, c => (c.closedAt && !c.old ? Math.round((when(c.closedAt) - when(c.createdAt)) / 360000) / 10 : null), "0.0"],
    ["Hours open so far (new only)", 14, c => (c.closedAt || c.old ? null : Math.round((now - when(c.createdAt)) / 360000) / 10), "0.0"],
    ["Times contacted again", 12, c => c.history.filter(h => CMP_AGAIN.test(h.kind)).length, "0"],
    ["Times reopened", 12, c => c.history.filter(h => h.kind.startsWith("Reopened")).length, "0"],
    ["Last updated", 18, c => when(c.updatedAt), TIME],
    ["Files", 32, c => c.attachments.map(a => a.name).join("\n")]
  ], complaints);
  addSheet("Full history", 1, [
    ["Reference", 12, h => h.ref],
    ["Tower", 26, h => h.tower],
    ["Unit", 12, h => h.unit],
    ["When", 18, h => when(h.at), TIME, h => h.dayOnly],
    ["By", 22, h => h.name || "Not recorded"],
    ["Action", 26, h => h.kind],
    ["Details", 70, h => h.text]
  ], complaints.flatMap(c => c.history.map(h => Object.assign({ ref: c.ref, tower: c.tower, unit: c.unit, dayOnly: dayOnly(c, h.at) }, h))));
  return wb;
}

document.addEventListener("click", ev => {
  const t = ev.target.closest ? ev.target : null;
  if (!t) return;
  const open = t.closest("[data-cmp-open]");
  if (open) { cmpOpen(open.getAttribute("data-cmp-open")); return; }
  const follow = t.closest("[data-cmp-follow]");
  if (follow) { cmpFollowUp(follow.dataset.cmpFollow); return; }
  const box = t.closest("[data-cmp-box]");
  if (box) { cmpOpenBox(box.dataset.ref, box.dataset.cmpBox, box.dataset.where); return; }
  const save = t.closest("[data-cmp-save]");
  if (save) { cmpAct(save.dataset.cmpSave === "2"); return; }
  if (t.closest("[data-cmp-cancel]")) { const where = cmpBox && cmpBox.where; cmpBox = null; cmpFiles.note = []; if (where) cmpDraw(where); return; }
  if (t.closest("[data-cmp-full]")) {
    cmpFullText = cmpFullText === cmpOpenRef ? "" : cmpOpenRef;
    cmpKeepFocus(() => cmpDraw("detail"));
    return;
  }
  const file = t.closest("[data-cmp-file]");
  if (file) { cmpOpenFile(cmpOpenRef, file.dataset.cmpFile, file.dataset.name, file.dataset.mime, file); return; }
  const rm = t.closest("[data-cmp-file-remove]");
  if (rm) {
    const [kind, i] = rm.getAttribute("data-cmp-file-remove").split("|");
    cmpFiles[kind].splice(Number(i), 1);
    cmpRenderFiles(kind);
  }
});

document.addEventListener("change", ev => {
  if (ev.target.name !== "cmpAgain" || !cmpBox) return;
  cmpBox.source = ev.target.value;
  if (cmpBox.error) { cmpBox.error = ""; cmpEl("cmpActionMsg").style.display = "none"; }
});

document.addEventListener("input", ev => {
  const f = ev.target.dataset && ev.target.dataset.cmpEdit;
  if ((ev.target.id !== "cmpActionText" && !f) || !cmpBox) return;
  if (f) (cmpBox.vals = cmpBox.vals || {})[f] = ev.target.value;
  else cmpDrafts[cmpBox.ref + "|" + cmpBox.op] = ev.target.value;
  if (cmpBox.error) { cmpBox.error = ""; cmpEl("cmpActionMsg").style.display = "none"; }
});
