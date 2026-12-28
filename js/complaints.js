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
  });
}

function cmpAfterChange() {
  const count = cmpEl("cmpCountActive");
  if (count) count.textContent = String(cmpState.complaints.length);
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
  cmpState.results = null;
  document.querySelectorAll("[data-cmp-tab]").forEach(b => b.classList.toggle("active", b.getAttribute("data-cmp-tab") === tab));
  cmpEl("cmpNewCard").style.display = tab === "new" ? "block" : "none";
  cmpEl("cmpListCard").style.display = tab === "new" ? "none" : "block";
  cmpRenderList();
}

function cmpChipsHtml(c) {
  const cls = { "Open": "open", "Under Progress": "progress", "Closed": "closed" }[c.status] || "open";
  return `<span class="cmp-chip cmp-chip-${cls}">${cmpEsc(c.status)}</span>` +
    (c.escalated && c.status !== "Closed" ? `<span class="cmp-chip cmp-chip-escalated">${c.escalatedAt ? "Escalated" : "Over 48 hours"}</span>` : "");
}

function cmpCardHtml(c) {
  return `<button type="button" class="cmp-card${c.status === "Closed" ? " cmp-card-closed" : c.escalated ? " cmp-card-escalated" : ""}" data-cmp-open="${cmpEsc(c.ref)}">
    <span class="cmp-card-top"><b>${cmpEsc(c.ref)}</b>${cmpChipsHtml(c)}<span class="cmp-card-when">${cmpEsc(notesNiceStamp(c.createdAt))}</span></span>
    <span class="cmp-card-place">${cmpEsc(c.tower)} / ${cmpEsc(c.unit)}</span>
    <span class="cmp-card-text" dir="auto">${cmpEsc(c.text)}</span>
    <span class="cmp-card-meta">${cmpEsc(c.callerName)} (${cmpEsc(c.callerType)}), by ${cmpEsc(c.createdByName)}</span>
  </button>`;
}

function cmpRenderList() {
  const box = cmpEl("cmpList");
  if (!box || cmpState.tab === "new") return;
  const closed = cmpState.tab === "closed";
  if (cmpState.results) {
    const { items, total } = cmpState.results;
    box.innerHTML = items.length
      ? items.map(cmpCardHtml).join("") + (total > items.length ? `<div class="notes-empty">Showing the newest ${items.length} of ${total}. Add more details to narrow it down.</div>` : "")
      : `<div class="notes-empty">No ${closed ? "closed" : "open"} complaints match.${closed ? "" : ` <button type="button" class="notes-btn notes-btn-ghost notes-btn-sm" onclick="cmpSearchClosed()">Search closed complaints</button>`}</div>`;
    return;
  }
  if (closed) box.innerHTML = `<div class="notes-empty">Closed complaints are hidden. Search above to find one.</div>`;
  else if (!cmpState.loaded) box.innerHTML = spcSkeleton(4);
  else box.innerHTML = cmpState.complaints.length ? cmpState.complaints.map(cmpCardHtml).join("") : `<div class="notes-empty">No open complaints 🎉</div>`;
}

function cmpSearch(event) {
  if (event) event.preventDefault();
  const params = {
    complaints: "search", scope: cmpState.tab === "closed" ? "closed" : "active",
    q: cmpEl("cmpSearchQ").value.trim(), tower: cmpEl("cmpSearchTower").value, unit: cmpEl("cmpSearchUnit").value.trim()
  };
  if (!params.q && !params.tower && !params.unit) { spcToast("Type a complaint number, contract or phone, or choose the tower and unit", "warning"); return; }
  const tab = cmpState.tab;
  const seq = cmpSearch.seq = (cmpSearch.seq || 0) + 1;
  cmpEl("cmpList").innerHTML = spcSkeleton(3);
  cmpGet(params).then(res => {
    if (seq !== cmpSearch.seq || tab !== cmpState.tab) return;
    cmpState.results = { items: res.results || [], total: res.total || 0 };
    cmpRenderList();
  }).catch(err => {
    if (seq !== cmpSearch.seq || tab !== cmpState.tab) return;
    cmpEl("cmpList").innerHTML = `<div class="notes-empty">${cmpEsc(err.message)}</div>`;
  });
}

function cmpSearchClosed() {
  cmpSwitchTab("closed");
  cmpSearch();
}

function cmpClearSearch() {
  cmpSearch.seq = (cmpSearch.seq || 0) + 1;
  cmpEl("cmpSearchQ").value = "";
  cmpEl("cmpSearchUnit").value = "";
  $("#cmpSearchTower").val("").trigger("change.select2");
  cmpState.results = null;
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
  const missing = [["tower", "Tower"], ["unit", "Unit"], ["callerType", "Caller is"], ["callerName", "Caller name"], ["phone", "Caller phone"], ["text", "Complaint"]]
    .filter(f => !data[f[0]]).map(f => f[1]);
  if (missing.length) { cmpFormMsg("Please fill in: " + missing.join(", "), "error"); return; }
  if (data.phone.replace(/\D/g, "").length < 7) { cmpFormMsg("Please enter a valid phone number", "error"); return; }

  btn.disabled = true;
  try {
    const dup = cmpDuplicates();
    if (dup.length && !await spcConfirm(`This unit already has an open complaint (${dup.map(c => c.ref).join(", ")}).\nSubmit a new one anyway?`, { okText: "Submit new" })) return;

    // نفس البيانات بعد خطأ شبكة = نفس الـ requestId، فالسيرفر مايعملش شكوى مكررة
    const key = JSON.stringify(data);
    if (cmpPendingRequest.key !== key) cmpPendingRequest = { key, id: Date.now().toString(36) + Math.random().toString(36).slice(2, 10) };
    cmpFormMsg("Submitting...", "info");
    const res = await cmpPost(Object.assign({ op: "create", requestId: cmpPendingRequest.id }, data));
    cmpPendingRequest = { key: "", id: "" };
    const failed = await cmpUpload(res.ref, "new", text => cmpFormMsg(text, "info"));
    cmpResetForm();
    cmpFetchList().catch(() => {});
    cmpSwitchTab("active");
    await cmpOpen(res.ref, `✅ Complaint submitted. The reference number is ${res.ref}` + (failed.length ? `\n⚠️ Not uploaded: ${failed.join(", ")}. Add them again below.` : ""));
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

async function cmpOpenFile(ref, fileId, name, mime, btn) {
  const win = /^(image\/(?!svg)|application\/pdf)/.test(mime) ? window.open("", "_blank") : null;
  btn.disabled = true;
  try {
    const res = await cmpGet({ complaints: "file", ref, fileId });
    const bytes = Uint8Array.from(atob(res.dataB64), ch => ch.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: win ? mime : "application/octet-stream" }));
    if (win) win.location.href = url;
    else { const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); }
    setTimeout(() => URL.revokeObjectURL(url), 120000);
  } catch (err) {
    if (win) win.close();
    spcToast(err.message || String(err), "error");
  } finally {
    btn.disabled = false;
  }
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
    buttons.push(btn("Under Progress", "notes-btn-primary", "fa-spinner", closed ? "Reopen as Under Progress" : c.status === "Open" ? "Set Under Progress" : "Update follow up"));
    if (!closed) buttons.push(btn("Closed", "notes-btn-ok", "fa-check", "Close complaint"));
  }
  if (!closed && !c.escalatedAt) buttons.push(btn("escalate", "cmp-btn-escalate", "fa-triangle-exclamation", "Escalate"));

  cmpEl("cmpDetailTitle").innerHTML = `${cmpEsc(c.ref)} ${cmpChipsHtml(c)}`;
  cmpEl("cmpDetailBody").innerHTML =
    (message ? `<div class="cmp-done">${cmpEsc(message)}</div>` : "") +
    `<div class="cmp-fields">
      ${row("Tower", c.tower)}${row("Unit", c.unit)}${row("Contract", c.contract)}
      ${row("Caller", `${c.callerName} (${c.callerType})`)}${row("Phone", c.phone)}
      ${row("Submitted", `${notesNiceStamp(c.createdAt)} by ${c.createdByName}`)}${row("Assigned to", c.assignedTo.join(", "))}
      ${row("Escalated", c.escalatedAt ? `${notesNiceStamp(c.escalatedAt)} by ${c.escalatedBy}: ${c.escalateReason}` : "")}
      ${row("Follow up", closed ? "" : c.followUp)}
    </div>
    <div class="cmp-text" dir="auto">${cmpEsc(c.text)}</div>
    ${closed ? `<div class="cmp-done" dir="auto"><b>Closed by ${cmpEsc(c.closedBy)}, ${cmpEsc(notesNiceStamp(c.closedAt))}</b>\n${cmpEsc(c.resolution)}</div>` : ""}
    ${c.attachments.length ? `<div class="notes-chips">${c.attachments.map(a => `<button type="button" class="notes-file-open" data-cmp-file="${cmpEsc(a.fileId)}" data-name="${cmpEsc(a.name)}" data-mime="${cmpEsc(a.mime)}"><i class="fa-solid fa-paperclip"></i> ${cmpEsc(a.name)}</button>`).join("")}</div>` : ""}
    <div class="cmp-action">
      <label for="cmpActionText">Write a note, what you are following up on, how it was resolved, or why you are escalating</label>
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
    <ul class="cmp-history">${res.history.slice().reverse().map(h => `<li><b>${cmpEsc(h.kind)}</b> ${cmpEsc(h.name)}, ${cmpEsc(notesNiceStamp(h.at))}${h.text ? `<div dir="auto">${cmpEsc(h.text)}</div>` : ""}</li>`).join("")}</ul>`;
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
  if (op === "escalate" && !await spcConfirm(`Escalate ${ref}?\nAn email will be sent to the complaint team now.`, { okText: "Escalate", danger: true })) return;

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
    } else await cmpPost({ op: "status", ref, status: op, text });
    cmpFetchList().catch(() => {});
    if (cmpState.results) { cmpState.results = null; cmpRenderList(); }
    if (cmpOpenRef === ref) await cmpOpen(ref, message);
  } catch (err) {
    say(err.message || String(err), "error");
    buttons.forEach(b => { b.disabled = false; });
  }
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
