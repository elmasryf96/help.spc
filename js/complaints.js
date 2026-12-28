// ============================================================
// 📣 COMPLAINT TRACKER (added 2026-12-28)
// - الإيجنت يقدّم شكوى (تاور + يونت + المتصل) ويطلعله رقم SPC-xxxx
// - Open / Under Progress / Closed - تغيير الحالة لليوزرز اللي السيرفر بيرجّعلهم canManage بس
// - 🔔 تفضل في الجرس + نافذة تذكير كل ما البورتال يتفتح، لحد ما الشكوى تتقفل
// - بعد 48 ساعة (أو Escalate) بتنضم المسؤولة التانية - الحساب كله على السيرفر
// الداتا في شيت "Complaints" من خلال Apps Script (Complaints.gs، بيتنادى من Leave.gs)
// ============================================================

let cmpState = cmpEmptyState_();
let cmpLastSignal = null;
let cmpReminderToken = null;    // الجلسة اللي ظهرلها التذكير خلاص
let cmpTowers = null;           // [{ id, name }]
let cmpTowerContracts = [];     // أرقام عقود التاور المختار في الفورم
let cmpTowerSeq = 0;
let cmpFiles = { new: [], note: [] };
let cmpPendingRequest = { key: "", id: "" };
let cmpOpenRef = "";
let cmpEscalateTo = [];         // إيميل التصعيد هيروح لمين لو اليوزر ده داس (فاضية = الزرار مش بيظهر)
let cmpFileSeq = 0;
let cmpFileUrl = "";

function cmpEmptyState_() {
  return { complaints: [], closedMine: [], canManage: false, loaded: false, owner: "", tab: "active", results: null, maxFileBytes: 10 * 1024 * 1024, maxFiles: 15 };
}

// ------------------------------------------------------------
// أدوات
// ------------------------------------------------------------
function cmpEl(id) { return document.getElementById(id); }
function cmpEsc(s) { return notesEsc(s); }
function cmpUser() { return localStorage.getItem("loggedInUser") || ""; }
function cmpToken() { return localStorage.getItem("sessionToken") || ""; }

// الشكاوى القديمة متسجلة باليوم بس (00:00:00) فمابنعرضش ساعة
function cmpStamp(at) {
  const s = String(at || "");
  return s.endsWith(" 00:00:00") ? notesNiceStamp(s).replace(/, 12:00 AM$/, "") : notesNiceStamp(s);
}

function cmpCaller(c) { return `${c.callerName || "Name not recorded"} (${c.callerType})`; }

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
  }).then(r => r.json()).then(res => {
    if (!res || res.status !== "success") throw new Error((res && res.message) || "Something went wrong, please try again");
    return res;
  });
}

// ------------------------------------------------------------
// 🌐 القايمة + الإشارة (مفيش Polling جديد: نفس طلب checkForceLogout اللي auth.js بيعمله كل 15 ثانية)
// ------------------------------------------------------------
function cmpFetchList() {
  const token = cmpToken();
  return cmpGet({ complaints: "list" }).then(res => {
    if (token !== cmpToken()) return; // خرج أو يوزر تاني دخل والطلب شغال
    if (!Array.isArray(res.complaints)) { const e = new Error("The complaint tracker is not set up on the server yet"); e.notReady = true; throw e; }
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
  });
}

function cmpAfterChange() {
  const count = cmpEl("cmpCountActive");
  if (count) count.textContent = String(cmpState.complaints.length);
  const report = cmpEl("cmpReportOpen");
  if (report) report.style.display = cmpState.canManage ? "" : "none";
  cmpRenderList();
  cmpCheckDuplicate();
  notesUpdateBell();
}

function complaintsOnServerSignal(value) {
  if (!cmpUser() || !cmpToken()) {
    if (cmpState.loaded || cmpLastSignal !== null) complaintsClearAll();
    return;
  }
  if (cmpState.owner && cmpState.owner !== cmpUser()) complaintsClearAll();
  const v = String(value === undefined || value === null ? "0" : value);
  if (v === cmpLastSignal) return;
  cmpLastSignal = v;
  cmpFetchList().catch(e => { if (!e.notReady) cmpLastSignal = null; }); // null = نحاول تاني مع الإشارة الجاية
}

function complaintsClearAll() {
  cmpState = cmpEmptyState_();
  cmpLastSignal = null;
  cmpCloseDetail();
  cmpCloseReminder();
  cmpCloseReport();
  cmpResetForm();
  cmpAfterChange();
}

// أول ما شكوى تعدّي 48 ساعة والبورتال مفتوح: نسحب القايمة من جديد (المسؤولة التانية بتنضم على السيرفر)
setInterval(() => {
  if (cmpToken() && cmpState.complaints.some(c => !c.overdue && c.dueAt <= Date.now())) cmpFetchList().catch(() => {});
}, 60000);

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
    id: c.ref, overdue: c.escalated, title: `📣 ${c.ref} - ${c.tower} / ${c.unit}`,
    text: `${c.status}${c.escalated ? " (escalated)" : ""}, submitted ${cmpAge(c)} ago`, sort: (c.escalated ? "0" : "1") + c.createdAt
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
    if (byMe) return;
    if (!prev) cmpToast(`📣 Complaint ${c.ref}`, `${c.tower} / ${c.unit}`, c.ref);
    else if (c.escalated && !prev.escalated) cmpToast(`🚨 ${c.ref} was escalated`, c.escalateReason || "48 hours passed and it is still not closed", c.ref);
    else if (c.updatedAt !== prev.updatedAt) cmpToast(`📣 Update on ${c.ref}`, c.lastUpdate, c.ref);
  });
  after.closedMine.filter(c => old[c.ref] && c.closedBy !== me).forEach(c => cmpToast(`✅ ${c.ref} is closed`, c.resolution, c.ref));
}

function cmpToast(head, text, ref) {
  const stack = cmpEl("notesToastStack");
  if (!stack) return;
  const el = document.createElement("div");
  el.className = "notes-toast";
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
  const items = cmpState.complaints.filter(c => c.notify);
  if (!items.length) return;
  cmpEl("cmpReminderTitle").textContent = `🔔 ${items.length} complaint${items.length === 1 ? " is" : "s are"} still open`;
  cmpEl("cmpReminderBody").innerHTML = items.map(cmpCardHtml).join("");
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
  cmpSwitchTab("active");
  cmpFetchList().catch(err => {
    if (!cmpState.loaded) cmpEl("cmpList").innerHTML = `<div class="notes-empty">${cmpEsc(err.message)}</div>`;
  });
}

function cmpSwitchTab(tab) {
  cmpState.tab = tab;
  cmpResetSearch();
  document.querySelectorAll("[data-cmp-tab]").forEach(b => b.classList.toggle("active", b.getAttribute("data-cmp-tab") === tab));
  const form = tab === "new" || tab === "old";
  cmpEl("cmpNewCard").style.display = form ? "block" : "none";
  cmpEl("cmpListCard").style.display = form ? "none" : "block";
  if (form) cmpSetFormKind(tab === "old");
  cmpRenderList();
}

function cmpChipsHtml(c) {
  const cls = { "Open": "open", "Under Progress": "progress", "Closed": "closed" }[c.status] || "open";
  return `<span class="cmp-chip cmp-chip-${cls}">${cmpEsc(c.status)}</span>` +
    (c.old ? `<span class="cmp-chip cmp-chip-old">Old</span>` : "") +
    (c.escalated && c.status !== "Closed" ? `<span class="cmp-chip cmp-chip-escalated">${c.escalatedAt ? "Escalated" : "Over 48 hours"}</span>` : "");
}

function cmpCardHtml(c) {
  return `<button type="button" class="cmp-card${c.status === "Closed" ? " cmp-card-closed" : c.escalated ? " cmp-card-escalated" : ""}" data-cmp-open="${cmpEsc(c.ref)}">
    <span class="cmp-card-top"><b>${cmpEsc(c.ref)}</b>${cmpChipsHtml(c)}<span class="cmp-card-when">${cmpEsc(cmpStamp(c.createdAt))}</span></span>
    <span class="cmp-card-place">${cmpEsc(c.tower)} / ${cmpEsc(c.unit)}</span>
    <span class="cmp-card-text" dir="auto">${cmpEsc(c.text)}</span>
    <span class="cmp-card-meta">${cmpEsc(cmpCaller(c))}, by ${cmpEsc(c.createdByName)}</span>
    <span class="cmp-card-foot">${c.attachments.length ? `<span><i class="fa-solid fa-paperclip"></i> ${c.attachments.length} file${c.attachments.length === 1 ? "" : "s"}</span>` : ""}<span class="cmp-card-view"><i class="fa-solid fa-eye"></i> View</span></span>
  </button>`;
}

function cmpRenderList() {
  const box = cmpEl("cmpList");
  if (!box || cmpState.tab === "new" || cmpState.tab === "old") return;
  const closed = cmpState.tab === "closed";
  if (cmpState.results) {
    const { items, total } = cmpState.results;
    box.innerHTML = items.length
      ? items.map(cmpCardHtml).join("") + (total > items.length ? `<div class="notes-empty">Showing ${items.length} of ${total} <button type="button" class="notes-btn notes-btn-ghost notes-btn-sm" onclick="cmpLoadMore(this)">Load more</button></div>` : "")
      : `<div class="notes-empty">No ${closed ? "closed " : ""}complaints found</div>`;
    return;
  }
  if (closed) { if (cmpToken()) cmpSearch(); else box.innerHTML = ""; }
  else if (!cmpState.loaded) box.innerHTML = spcSkeleton(4);
  else box.innerHTML = cmpState.complaints.length ? cmpState.complaints.map(cmpCardHtml).join("") : `<div class="notes-empty">No open complaints 🎉</div>`;
}

// تاب Open: البحث في كل الشكاوى (المقفولة بتظهر تحت وعليها Closed). تاب Closed: المقفولة بس، ومن غير بحث = كلها
function cmpSearch(event) {
  if (event) event.preventDefault();
  const params = {
    complaints: "search", scope: cmpState.tab === "closed" ? "closed" : "all",
    q: cmpEl("cmpSearchQ").value.trim(), tower: cmpEl("cmpSearchTower").value, unit: cmpEl("cmpSearchUnit").value.trim()
  };
  if (params.scope === "all" && !params.q && !params.tower && !params.unit) { spcToast("Type a complaint number, contract or phone, or choose the tower and unit", "warning"); return; }
  cmpEl("cmpList").innerHTML = spcSkeleton(3);
  cmpRunSearch(params, []);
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
  cmpEl("cmpSearchUnit").value = "";
  $("#cmpSearchTower").val("").trigger("change.select2");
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
  cmpFillSelect("cmpSearchTower", [{ value: "", text: "-- Any tower --" }].concat(options));
  cmpFillUnits();
  cmpFillContracts();
}

// التاورات من بورتال الفوترة، ولو واقف بنستخدم أسماء الأبراج من الشيت (واليونت تتكتب بالإيد)
function cmpLoadTowers() {
  if (cmpTowers) return;
  fetch(PYTHON_BACKEND_TOWERS_URL)
    .then(r => { if (!r.ok) throw new Error("towers " + r.status); return r.json(); })
    .then(data => { if (!(data.towers || []).length) throw new Error("no towers"); cmpTowers = data.towers; cmpFillTowers(); })
    .catch(() => {
      cmpTowers = Object.keys(towersData).sort().map(name => ({ id: "", name }));
      cmpFillTowers();
      cmpTowers = null; // المرة الجاية نجرب البورتال تاني
    });
}

// SBD-T1_705-T1 -> T1_705
function cmpUnitOfContract(contractNo) {
  const parts = String(contractNo).split("-");
  return parts.length >= 3 ? parts.slice(1, -1).join("-").trim() : "";
}

function cmpFillUnits(keep) {
  const units = Array.from(new Set(cmpTowerContracts.map(cmpUnitOfContract).filter(Boolean))).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  if (keep && !units.includes(keep)) units.unshift(keep);
  cmpFillSelect("cmpUnit", [{ value: "", text: "" }].concat(units.map(u => ({ value: u, text: u }))), { tags: true, placeholder: "Choose or type the unit" });
  if (keep) $("#cmpUnit").val(keep).trigger("change.select2");
}

function cmpFillContracts(message) {
  const unit = $("#cmpUnit").val() || "";
  const forUnit = cmpTowerContracts.filter(c => cmpUnitsMatch(cmpUnitOfContract(c), unit));
  const list = unit && forUnit.length ? forUnit : cmpTowerContracts;
  const first = message || (!$("#cmpTower").val() ? "-- Select tower first --" : list.length ? "-- No contract --" : "-- No contracts found --");
  cmpFillSelect("cmpContract", [{ value: "", text: first }].concat(list.map(c => ({ value: c, text: c }))));
  cmpEl("cmpContract").disabled = cmpEl("cmpCallerType").value === "Not registered";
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
  cmpTowerContracts = [];
  cmpFillUnits();
  cmpFillContracts(tower && tower.id ? "-- Loading contracts... --" : "");
  cmpCheckDuplicate();
  if (!tower || !tower.id) return;
  fetch(`${PYTHON_BACKEND_CONTRACT_NUMBERS_URL}?property_id=${encodeURIComponent(tower.id)}`)
    .then(r => { if (!r.ok) throw new Error("contracts " + r.status); return r.json(); })
    .then(data => {
      if (seq !== cmpTowerSeq) return;
      cmpTowerContracts = (data.contracts || []).map(c => c.contract_no);
      cmpFillUnits($("#cmpUnit").val()); // لو الإيجنت كتب اليونت قبل ما العقود توصل
      cmpFillContracts();
    })
    .catch(() => { if (seq === cmpTowerSeq) cmpFillContracts("-- Could not load contracts, you can continue without one --"); });
}

function cmpUnitChanged() {
  const contract = $("#cmpContract").val();
  cmpFillContracts();
  if (contract && $(`#cmpContract option`).toArray().some(o => o.value === contract) && cmpUnitsMatch(cmpUnitOfContract(contract), $("#cmpUnit").val())) {
    $("#cmpContract").val(contract).trigger("change.select2");
  }
  cmpCheckDuplicate();
}

function cmpContractChanged() {
  const contract = $("#cmpContract").val();
  const unit = cmpUnitOfContract(contract || "");
  if (!contract || !unit || $("#cmpUnit").val()) return;
  $("#cmpUnit").val(unit).trigger("change.select2");
  cmpCheckDuplicate();
}

function cmpCallerTypeChanged() {
  const off = cmpEl("cmpCallerType").value === "Not registered";
  if (off) $("#cmpContract").val("").trigger("change.select2");
  cmpEl("cmpContract").disabled = off;
}

function cmpDuplicates() {
  const tower = cmpEl("cmpTower") ? cmpEl("cmpTower").value : "";
  const unit = cmpEl("cmpUnit") ? cmpEl("cmpUnit").value : "";
  return tower && unit ? cmpState.complaints.filter(c => c.tower === tower && cmpUnitsMatch(c.unit, unit)) : [];
}

function cmpCheckDuplicate() {
  const box = cmpEl("cmpDuplicate");
  if (!box) return;
  const list = cmpDuplicates();
  box.style.display = list.length ? "block" : "none";
  box.innerHTML = list.length ? `⚠️ This unit already has an open complaint: ` +
    list.map(c => `<button type="button" class="notes-btn notes-btn-ghost notes-btn-sm" data-cmp-open="${cmpEsc(c.ref)}">${cmpEsc(c.ref)}</button>`).join(" ") : "";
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
  cmpFiles.new = [];
  cmpRenderFiles("new");
  $("#cmpTower").val("").trigger("change.select2");
  cmpFillUnits();
  cmpFillContracts();
  cmpFormMsg("");
  cmpCheckDuplicate();
  cmpEl("cmpOldHistory").replaceChildren();
  cmpAddOldHistory();
  cmpOldStatusChanged();
}

// 🕰️ نفس الفورم للشكوى الجديدة والقديمة - الخانات الزيادة بتظهر في تاب Old بس
function cmpSetFormKind(old) {
  document.querySelectorAll("#cmpForm [data-cmp-old]").forEach(el => { el.style.display = old ? "" : "none"; });
  cmpEl("cmpFormTitle").textContent = old ? "Old complaint" : "New complaint";
  ["cmpCallerNameMark", "cmpPhoneMark"].forEach(id => { cmpEl(id).textContent = old ? "(if known)" : "*"; });
  if (!cmpEl("cmpOldHistory").children.length) cmpAddOldHistory();
  ["cmpOldDate", "cmpOldClosedDate"].forEach(id => { cmpEl(id).max = notesTodayStr(0); });
  cmpOldStatusChanged();
  cmpFormMsg("");
}

function cmpOldStatusChanged() {
  const show = cmpState.tab === "old" && cmpEl("cmpOldStatus").value === "Closed";
  document.querySelectorAll("#cmpForm [data-cmp-old-closed]").forEach(el => { el.style.display = show ? "" : "none"; });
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

async function cmpSubmit(event) {
  event.preventDefault();
  const btn = cmpEl("cmpSubmitBtn");
  if (btn.disabled) return;
  const data = {
    tower: cmpEl("cmpTower").value, unit: (cmpEl("cmpUnit").value || "").trim(), callerType: cmpEl("cmpCallerType").value,
    contract: cmpEl("cmpContract").value || "", callerName: cmpEl("cmpCallerName").value.trim(),
    phone: cmpEl("cmpPhone").value.trim(), text: cmpEl("cmpText").value.trim()
  };
  const isOld = cmpState.tab === "old";
  const missing = [["tower", "Tower"], ["unit", "Unit"], ["callerType", "Caller is"], ["callerName", "Caller name"], ["phone", "Caller phone"], ["text", "Complaint"]]
    .filter(f => !data[f[0]] && !(isOld && (f[0] === "callerName" || f[0] === "phone"))).map(f => f[1]);
  if (missing.length) { cmpFormMsg("Please fill in: " + missing.join(", "), "error"); return; }
  if ((!isOld || data.phone) && data.phone.replace(/\D/g, "").length < 7) { cmpFormMsg("Please enter a valid phone number", "error"); return; }
  if (isOld) {
    const old = cmpOldFormData();
    if (old.error) { cmpFormMsg(old.error, "error"); return; }
    Object.assign(data, old.data);
  }

  btn.disabled = true;
  try {
    const dup = cmpDuplicates();
    if (dup.length && data.status !== "Closed" && !await spcConfirm(`This unit already has an open complaint (${dup.map(c => c.ref).join(", ")}).\nSubmit a new one anyway?`, { okText: "Submit new" })) return;

    // نفس البيانات بعد خطأ شبكة = نفس الـ requestId، فالسيرفر مايعملش شكوى مكررة
    const key = JSON.stringify(data);
    if (cmpPendingRequest.key !== key) cmpPendingRequest = { key, id: Date.now().toString(36) + Math.random().toString(36).slice(2, 10) };
    cmpFormMsg("Submitting...", "info");
    const res = await cmpPost(Object.assign({ op: isOld ? "createOld" : "create", requestId: cmpPendingRequest.id }, data));
    cmpPendingRequest = { key: "", id: "" };
    const failed = await cmpUpload(res.ref, "new", text => cmpFormMsg(text, "info"));
    cmpResetForm();
    cmpFetchList().catch(() => {});
    cmpSwitchTab(data.status === "Closed" ? "closed" : "active");
    await cmpOpen(res.ref, `✅ ${isOld ? "Old complaint saved" : "Complaint submitted"}. The reference number is ${res.ref}` + (failed.length ? `\n⚠️ Not uploaded: ${failed.join(", ")}. Add them again below.` : ""));
  } catch (err) {
    cmpFormMsg(err.message || String(err), "error");
  } finally {
    btn.disabled = false;
  }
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
  box.innerHTML = cmpFiles[kind].map((f, i) => `<span class="notes-file-chip">${cmpEsc(f.name)} <small>${notesFmtSize(f.size)}</small>` +
    `<button type="button" class="notes-file-x" data-cmp-file-remove="${kind}|${i}" aria-label="Remove file">&times;</button></span>`).join("");
}

async function cmpUpload(ref, kind, progress) {
  const files = cmpFiles[kind];
  const failed = [];
  for (let i = 0; i < files.length; i++) {
    progress(`Uploading ${i + 1} of ${files.length}: ${files[i].name}...`);
    try {
      const dataB64 = await notesReadFileB64(files[i]);
      await cmpPost({ op: "upload", ref, name: files[i].name, mime: files[i].type || "application/octet-stream", dataB64 });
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
  return `<h4>Attachments (${files.length})</h4><ul class="cmp-files">${files.map(a => {
    const view = cmpCanPreview(a.mime);
    return `<li><i class="fa-solid fa-paperclip"></i><span class="cmp-file-name" dir="auto">${cmpEsc(a.name)} <small>${notesFmtSize(a.size)}, by ${cmpEsc(a.byName)}</small></span>
      <button type="button" class="notes-btn notes-btn-primary notes-btn-sm" data-cmp-file="${cmpEsc(a.fileId)}" data-name="${cmpEsc(a.name)}" data-mime="${cmpEsc(a.mime)}"><i class="fa-solid ${view ? "fa-eye" : "fa-download"}"></i> ${view ? "View" : "Download"}</button></li>`;
  }).join("")}</ul>`;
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
  if (cmpOpenRef !== ref) cmpFiles.note = [];
  cmpOpenRef = ref;
  cmpEl("cmpDetailTitle").textContent = ref;
  cmpEl("cmpDetailBody").innerHTML = (message ? `<div class="cmp-done">${cmpEsc(message)}</div>` : "") + spcSkeleton(5);
  cmpEl("cmpDetailModal").style.display = "flex";
  try {
    const res = await cmpGet({ complaints: "detail", ref });
    if (cmpOpenRef !== ref) return;
    cmpRenderDetail(res, message);
    cmpMarkClosedSeen(res.complaint);
  } catch (err) {
    if (cmpOpenRef === ref) cmpEl("cmpDetailBody").innerHTML = (message ? `<div class="cmp-done">${cmpEsc(message)}</div>` : "") + `<div class="notes-empty">${cmpEsc(err.message)}</div>`;
  }
}

function cmpCloseDetail() {
  cmpOpenRef = "";
  cmpCloseFile();
  const m = cmpEl("cmpDetailModal");
  if (m) m.style.display = "none";
}

function cmpRenderDetail(res, message) {
  const c = res.complaint;
  const closed = c.status === "Closed";
  const row = (label, value) => value ? `<div class="cmp-field"><span>${label}</span><b dir="auto">${cmpEsc(value)}</b></div>` : "";
  const btn = (op, cls, icon, label) => `<button type="button" class="notes-btn ${cls}" data-cmp-do="${op}"><i class="fa-solid ${icon}"></i> ${label}</button>`;
  const buttons = [btn("note", "notes-btn-ghost", "fa-comment", "Add note")];
  if (res.canManage) {
    if (closed) buttons.push(btn("Open", "notes-btn-ghost", "fa-rotate-left", "Reopen as Open"));
    buttons.push(btn("Under Progress", "notes-btn-primary", "fa-spinner", closed ? "Reopen as Under Progress" : c.status === "Open" ? "Set Under Progress" : "Update follow up"));
    if (!closed) buttons.push(btn("Closed", "notes-btn-ok", "fa-check", "Close complaint"));
  }
  // السيرفر بيحدد: الإيجنت -> عبد الرحمن وندى، عبد الرحمن -> ندى بس، ندى وفارس -> مفيش زرار
  cmpEscalateTo = res.escalateTo || [];
  if (cmpEscalateTo.length) buttons.push(btn("escalate", "cmp-btn-escalate", "fa-triangle-exclamation", cmpEscalateTo.length === 1 ? `Escalate to ${cmpEsc(cmpEscalateTo[0])}` : "Escalate"));

  cmpEl("cmpDetailTitle").innerHTML = `${cmpEsc(c.ref)} ${cmpChipsHtml(c)}`;
  cmpEl("cmpDetailBody").innerHTML =
    (message ? `<div class="cmp-done">${cmpEsc(message)}</div>` : "") +
    `<div class="cmp-fields">
      ${row("Tower", c.tower)}${row("Unit", c.unit)}${row("Contract", c.contract)}
      ${row("Caller", cmpCaller(c))}${row("Phone", c.phone)}
      ${row(c.old ? "Original date" : "Submitted", c.old ? cmpStamp(c.createdAt) : `${notesNiceStamp(c.createdAt)} by ${c.createdByName}`)}${row("Added to the tracker", c.old ? `${notesNiceStamp(c.enteredAt)} by ${c.createdByName}` : "")}${row("Assigned to", c.assignedTo.join(", "))}
      ${row("Escalated", c.escalatedAt ? `${notesNiceStamp(c.escalatedAt)} by ${c.escalatedBy}: ${c.escalateReason}` : "")}
      ${row("Follow up", closed ? "" : c.followUp)}
    </div>
    <div class="cmp-text" dir="auto">${cmpEsc(c.text)}</div>
    ${closed ? `<div class="cmp-done" dir="auto"><b>Closed${c.closedBy ? ` by ${cmpEsc(c.closedBy)}` : ""}, ${cmpEsc(cmpStamp(c.closedAt))}</b>\n${cmpEsc(c.resolution)}</div>` : ""}
    ${cmpFilesHtml(c.attachments)}
    <div class="cmp-action">
      <label for="cmpActionText">Write a note${res.canManage ? `, what you are following up on${cmpEscalateTo.length ? "," : ", or"} how it was resolved` : ""}${cmpEscalateTo.length ? ", or why you are escalating" : ""}</label>
      <textarea id="cmpActionText" class="combo-input notes-textarea notes-textarea-sm" maxlength="2000" dir="auto"></textarea>
      <input type="file" id="cmpNoteFiles" multiple style="display: none;" onchange="cmpAddFiles(this, 'note')">
      <div id="cmpNoteFilesList" class="notes-chips"></div>
      <div class="cmp-action-buttons">
        <button type="button" class="notes-btn notes-btn-ghost" onclick="cmpEl('cmpNoteFiles').click()"><i class="fa-solid fa-paperclip"></i> Attach</button>
        ${buttons.join("")}
      </div>
      <div id="cmpActionMsg" class="notes-msg" role="status" style="display: none;"></div>
    </div>
    <h4>History</h4>
    <ul class="cmp-history">${res.history.slice().reverse().map(h => `<li><b>${cmpEsc(h.kind)}</b> ${h.name ? `${cmpEsc(h.name)}, ` : ""}${cmpEsc(cmpStamp(h.at))}${h.text ? `<div dir="auto">${cmpEsc(h.text)}</div>` : ""}</li>`).join("")}</ul>`;
  cmpRenderFiles("note");
}

async function cmpAct(op) {
  const ref = cmpOpenRef;
  const text = cmpEl("cmpActionText").value.trim();
  const say = (t, kind) => {
    const el = cmpOpenRef === ref ? cmpEl("cmpActionMsg") : null;
    if (el) { el.textContent = t; el.className = "notes-msg notes-msg-" + kind; el.style.display = "block"; }
  };
  const need = { note: "Write the note first", Closed: "Write how the complaint was resolved first", escalate: "Write a short reason first" }[op];
  if (!text && need && !(op === "note" && cmpFiles.note.length)) { say(need, "error"); cmpEl("cmpActionText").focus(); return; }
  if (op === "escalate" && !await spcConfirm(`Escalate ${ref}?\nAn email will be sent to ${cmpEscalateTo.join(" and ")} now.`, { okText: "Escalate", danger: true })) return;

  const buttons = document.querySelectorAll("#cmpDetailBody [data-cmp-do]");
  buttons.forEach(b => { b.disabled = true; });
  say("Saving...", "info");
  try {
    let message = "✅ Saved";
    // المرفقات الأول: لو العملية نفسها فشلت الملفات تبقى محفوظة في الشكوى
    const failed = await cmpUpload(ref, "note", t => say(t, "info"));
    if (failed.length) message += `\n⚠️ Not uploaded: ${failed.join(", ")}`;
    if (op === "note") { if (text) await cmpPost({ op: "note", ref, text }); }
    else if (op === "escalate") {
      const res = await cmpPost({ op: "escalate", ref, text });
      message = res.emailSent ? "✅ Escalated and the email was sent" : "⚠️ Escalated in the portal, but the email could not be sent";
    } else {
      await cmpPost({ op: "status", ref, status: op, text });
      if (op === "Closed") message = message.replace("✅ Saved", `✅ ${ref} is closed. You can find it any time in the "Closed complaints" tab`);
    }
    cmpFetchList().catch(() => {});
    if (cmpOpenRef === ref) await cmpOpen(ref, message);
  } catch (err) {
    say(err.message || String(err), "error");
    buttons.forEach(b => { b.disabled = false; });
  }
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
  if (m) m.style.display = "none";
}

async function cmpPullReport(event) {
  event.preventDefault();
  const btn = cmpEl("cmpReportBtn");
  if (btn.disabled) return;
  const from = cmpEl("cmpReportFrom").value, to = cmpEl("cmpReportTo").value, status = cmpEl("cmpReportStatus").value;
  if (from && to && from > to) { cmpReportMsg("The start date is after the end date", "error"); return; }
  btn.disabled = true;
  cmpReportMsg("Preparing the report...", "info");
  try {
    const res = await cmpGet({ complaints: "report", from, to, status });
    if (!Array.isArray(res.complaints)) throw new Error("The report is not available on the server yet");
    if (!res.complaints.length) { cmpReportMsg("No complaints match these dates and status", "error"); return; }
    const ExcelJS = await ccpLoadExcelJs_();
    const blob = new Blob([await cmpReportWorkbook(ExcelJS, res.complaints).xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `complaints_${from || to ? `${from || "start"}_to_${to || "today"}` : "all"}${status ? "_" + status.replace(/ /g, "-") : ""}_${new Date(Date.now() + 4 * 3600000).toISOString().slice(0, 10)}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    cmpReportMsg(`✅ Downloaded, ${res.complaints.length} complaint${res.complaints.length === 1 ? "" : "s"}`, "ok");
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
  const TIME = "dd mmm yyyy hh:mm";
  const wb = new ExcelJS.Workbook();

  // cols: [العنوان، العرض، القيمة، الفورمات]. النص (تليفون / عقد / يونت) بيتكتب نص فالـ 0 مابيضيعش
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
    items.forEach(item => ws.addRow(cols.map(c => c[2](item))));
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: items.length + 1, column: cols.length } };
    return ws;
  };

  // من الـ History: التصعيد بيفضل ظاهر حتى لو الشكوى اتقفلت واتفتحت تاني
  const escalation = c => c.history.filter(h => h.kind === "Escalated").pop() || { at: "", name: "", text: "" };
  addSheet("Complaints", 1, [
    ["Reference", 12, c => c.ref],
    ["Status", 15, c => c.status],
    ["Submitted at", 18, c => when(c.createdAt), TIME],
    ["Submitted by", 20, c => c.createdByName],
    ["Old complaint", 12, c => (c.old ? "Yes" : "No")],
    ["Old: added at", 18, c => when(c.enteredAt), TIME],
    ["Tower", 26, c => c.tower],
    ["Unit", 12, c => c.unit],
    ["Contract", 20, c => c.contract],
    ["Caller type", 15, c => c.callerType],
    ["Caller name", 22, c => c.callerName],
    ["Phone", 17, c => c.phone],
    ["Complaint", 50, c => c.text],
    ["Assigned to", 24, c => c.assignedTo.join(", ")],
    ["Passed 48 hours", 12, c => (c.passed48 ? "Yes" : "No")],
    ["Escalated", 12, c => (escalation(c).at ? "Yes" : "No")],
    ["Escalated at", 18, c => when(escalation(c).at), TIME],
    ["Escalated by", 20, c => escalation(c).name],
    ["Escalation reason", 32, c => escalation(c).text],
    ["Follow up", 32, c => c.followUp],
    ["Closed at", 18, c => when(c.closedAt), TIME],
    ["Closed by", 20, c => c.closedBy],
    ["Resolution", 40, c => c.resolution],
    ["Hours to close", 12, c => (c.closedAt ? Math.round((when(c.closedAt) - when(c.createdAt)) / 360000) / 10 : null), "0.0"],
    ["Hours open so far", 12, c => (c.closedAt ? null : Math.round((now - when(c.createdAt)) / 360000) / 10), "0.0"],
    ["Times reopened", 12, c => c.history.filter(h => h.kind.startsWith("Reopened")).length, "0"],
    ["Last updated", 18, c => when(c.updatedAt), TIME],
    ["Files", 32, c => c.attachments.map(a => a.name).join("\n")]
  ], complaints);
  addSheet("Full history", 1, [
    ["Reference", 12, h => h.ref],
    ["Tower", 26, h => h.tower],
    ["Unit", 12, h => h.unit],
    ["When", 18, h => when(h.at), TIME],
    ["By", 22, h => h.name],
    ["Action", 26, h => h.kind],
    ["Details", 70, h => h.text]
  ], complaints.flatMap(c => c.history.map(h => Object.assign({ ref: c.ref, tower: c.tower, unit: c.unit }, h))));
  return wb;
}

document.addEventListener("click", ev => {
  const t = ev.target.closest ? ev.target : null;
  if (!t) return;
  const open = t.closest("[data-cmp-open]");
  if (open) { cmpOpen(open.getAttribute("data-cmp-open")); return; }
  const act = t.closest("[data-cmp-do]");
  if (act && !act.disabled) { cmpAct(act.getAttribute("data-cmp-do")); return; }
  const file = t.closest("[data-cmp-file]");
  if (file) { cmpOpenFile(cmpOpenRef, file.dataset.cmpFile, file.dataset.name, file.dataset.mime, file); return; }
  const rm = t.closest("[data-cmp-file-remove]");
  if (rm) {
    const [kind, i] = rm.getAttribute("data-cmp-file-remove").split("|");
    cmpFiles[kind].splice(Number(i), 1);
    cmpRenderFiles(kind);
  }
});
