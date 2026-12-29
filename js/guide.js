// ============================================================
// 🧭 CASE GUIDE - دليل الكيسات (نسخة 2، 30 ديسمبر 2026)
// شاشة واحدة (مكالمة/إيميل، البرج، مين بيتكلم، عايز إيه) -> سؤال واحد لو لازم -> اعمل إيه وقول إيه.
// كلام الدليل مش هنا (الـ repo مفتوح): بييجي من Apps Script (Guide.gs) بعد اللوجن، وبس لما الصفحة تتفتح.
// اللي بيمنع أي حد غير المسموح لهم هو السيرفر (GUIDE_VIEWERS_). القايمة اللي هنا بتخفي الكارت بس.
// ============================================================
const GUIDE_TRIAL_USERS = ["114"]; // null = لكل الفريق

let guideData = null;      // في الذاكرة بس، مبيتخزنش على الجهاز
let guideOwner = "";
let guideRequest = 0;
let guideCase = null;      // { ch, who, tower, date, path: [خطوات], trail: [اللي اختاره] }

function guideAllowed() {
  const user = (localStorage.getItem("loggedInUser") || "").trim();
  return !!user && (!GUIDE_TRIAL_USERS || GUIDE_TRIAL_USERS.includes(user));
}

function guideUpdateCard() {
  const card = document.getElementById("guideMenuCard");
  if (card) card.style.display = guideAllowed() ? "flex" : "none";
}

function guideClearAll() {
  guideRequest++;
  guideData = null;
  guideCase = null;
  guideOwner = "";
  const app = document.getElementById("guideApp");
  if (app) app.innerHTML = "";
  guideUpdateCard();
}

function guideEsc(s) {
  return String(s === undefined || s === null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// ---------- البرج: بياناته من Tower Info اللي متحملة أصلاً ----------
function guideTowerNames() {
  return Object.keys(typeof towersData === "object" && towersData ? towersData : {}).sort();
}

function guideTowerInfo() {
  return (guideCase.tower && towersData[guideCase.tower]) || {};
}

function guideTowerKey() {
  const name = guideCase.tower.toLowerCase();
  return Object.keys(guideData.towers).find(k => name.includes(guideData.towers[k])) || "general";
}

// الحاجات اللي معروفة خلاص عن الكيس، ومنها بيتحدد أي كلام يظهر
function guideFacts() {
  const info = guideTowerInfo();
  const key = guideCase.tower ? guideTowerKey() : "";
  const facts = new Set([guideCase.ch, guideCase.who, key]);
  if (String(info.online || "").toLowerCase() === "no") facts.add("nolink");
  if (key === "centurion" || (key === "general" && String(info.deposit || "").toLowerCase() === "client")) facts.add("client");
  if (guideFee()) facts.add("fee");
  return facts;
}

function guideFee() {
  const raw = String(guideTowerInfo().final === undefined ? "" : guideTowerInfo().final).trim();
  if (!raw || raw === "-" || raw === "null") return "";
  return isNaN(raw) ? raw : "AED " + parseFloat(raw).toFixed(2);
}

function guideIs(cond) {
  const facts = guideFacts();
  return String(cond || "").split(" ").filter(Boolean).every(c => c[0] === "!" ? !facts.has(c.slice(1)) : facts.has(c));
}

function guideOne(v) {
  if (!Array.isArray(v)) return v || "";
  const hit = v.find(x => guideIs(x[0]));
  return hit ? hit[1] : "";
}

function guideList(v) {
  return (v || []).map(x => Array.isArray(x) ? (guideIs(x[0]) ? x[1] : "") : x).filter(Boolean);
}

// ---------- التواريخ (بتوقيت الإمارات) ----------
function guideToday() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Dubai" });
}

function guideAddDays(iso, n) {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function guideNice(iso) {
  return new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
}

function guideWhen(iso) {
  const today = guideToday();
  const diff = Math.round((Date.parse(iso) - Date.parse(today)) / 86400000);
  if (diff < 0) return iso.slice(0, 7) === today.slice(0, 7) ? "past" : "old";
  return diff <= 1 ? "today" : diff <= 3 ? "soon" : "later";
}

function guideBillTo() {
  const today = guideToday();
  return guideCase.date && guideCase.date < today ? guideCase.date : today;
}

function guideFill(text) {
  const noLink = guideIs("nolink");
  const to = guideBillTo();
  let out = String(text || "")
    .replace(/\{link\}/g, noLink ? "payment details" : "payment link")
    .replace(/\{pay\}/g, noLink ? "This tower has no online payment, so do not send a link. Get the payment details from your team leader." : "Take a new payment link from billing.")
    .replace(/\{fee\}/g, guideFee())
    .replace(/\{from\}/g, guideNice(to.slice(0, 8) + "01"))
    .replace(/\{to\}/g, guideNice(to));
  if (guideCase.date) {
    out = out.replace(/\{date\}/g, guideNice(guideCase.date)).replace(/\{remind\}/g, guideNice(guideAddDays(guideCase.date, -1)));
  }
  return noLink ? out.replace("the direct payment link:\n<payment link>", "the payment details:\n<payment details>") : out;
}

// ---------- تحميل ----------
async function initGuidePage() {
  const user = localStorage.getItem("loggedInUser") || "";
  if (guideOwner !== user) guideClearAll();
  if (guideData) return guideDraw();
  const app = document.getElementById("guideApp");
  const request = ++guideRequest;
  app.innerHTML = `<div class="swap-empty"><i class="fa-solid fa-spinner fa-spin"></i> Loading the guide...</div>`;
  try {
    const url = GOOGLE_SHEET_API_URL + "?action=compOptions&guide=1&t=" + Date.now() +
      "&token=" + encodeURIComponent(localStorage.getItem("sessionToken") || "");
    const res = await fetch(url, { method: "GET", redirect: "follow" }).then(r => r.json());
    if (request !== guideRequest) return; // خرج أو فتحها تاني
    if (!res || res.status !== "success" || !res.guide) throw new Error((res && res.message) || "The guide did not load");
    guideData = res.guide;
    guideOwner = user;
    guideNew();
  } catch (err) {
    if (request !== guideRequest) return;
    app.innerHTML = `<div class="swap-msg swap-msg-error" style="display:block;">⚠️ ${guideEsc(err.message || err)}</div>
      <p style="margin-top:12px;"><button type="button" data-guide="retry">Try again</button></p>`;
  }
}

// كيس جديد: بيفضل على نفس الطريقة (مكالمة أو إيميل)
function guideNew() {
  guideCase = { ch: (guideCase && guideCase.ch) || "call", who: "tenant", tower: "", date: "", path: [], trail: [] };
  guideDraw();
}

function guideGo(id, label) {
  guideCase.path.push(id);
  guideCase.trail.push(label);
  guideDraw(true);
}

function guideBack() {
  guideCase.path.pop();
  guideCase.trail.pop();
  guideDraw(true);
}

// ---------- الرسم ----------
function guideDraw(moved) {
  const app = document.getElementById("guideApp");
  const id = guideCase.path[guideCase.path.length - 1];
  app.innerHTML = id ? guideBarHtml() + guideStepHtml(id) : guideStartHtml();
  if (!moved) return;
  const h = app.querySelector("h2");
  if (h) h.focus({ preventScroll: true });
  app.scrollIntoView({ block: "start" });
}

function guideDirect() {
  if (!guideCase.tower && guideCase.who !== "third") return "";
  const hit = guideData.direct.find(d => guideIs(d[0]));
  return hit ? hit[1] : "";
}

function guideStartHtml() {
  const c = guideCase;
  const chip = (kind, value, label, on) => `<button type="button" data-guide="${kind}" data-v="${value}" aria-pressed="${on}">${guideEsc(label)}</button>`;
  return `<div class="guide-field"><span class="guide-label">You are on</span><div class="guide-chips">${chip("ch", "call", "A call", c.ch === "call")}${chip("ch", "email", "An email", c.ch === "email")}</div></div>
    <div class="guide-field"><label class="guide-label" for="guideTower">Tower</label>
      <input id="guideTower" list="guideTowers" autocomplete="off" placeholder="Type the tower name" value="${guideEsc(c.tower)}">
      <datalist id="guideTowers">${guideTowerNames().map(n => `<option value="${guideEsc(n)}"></option>`).join("")}</datalist>
      <p class="guide-warn" id="guideTowerWarn" hidden></p></div>
    <div id="guideRest">${guideRestHtml()}</div>`;
}

function guideRestHtml() {
  const c = guideCase;
  const callers = guideData.callers.filter(x => guideIs(x[0]));
  if (!callers.some(x => x[1] === c.who)) c.who = "tenant";
  const direct = guideDirect();
  return `<div class="guide-field"><span class="guide-label">Who is it?</span><div class="guide-chips">${callers.map(x =>
      `<button type="button" data-guide="who" data-v="${x[1]}" aria-pressed="${c.who === x[1]}">${guideEsc(x[2])}</button>`).join("")}</div></div>` +
    (direct ? guideStepHtml(direct)
      : `<h2 tabindex="-1">What do they want?</h2><div class="guide-opts">${guideData.wants.map((w, i) => guideIs(w[0])
        ? `<button type="button" data-guide="want" data-i="${i}">${guideEsc(w[1])}</button>` : "").join("")}</div>`);
}

function guideBarHtml() {
  const c = guideCase;
  const who = guideData.callers.find(x => x[1] === c.who)[2];
  return `<div class="guide-bar"><button type="button" data-guide="back">Back</button><button type="button" data-guide="new">New case</button></div>
    <div class="guide-trail"><b>${guideEsc(c.tower)}</b> · ${guideEsc(who)} · ${c.ch === "call" ? "Call" : "Email"}<br>${c.trail.map(guideEsc).join(" › ")}</div>
    ${guideIs("general") ? `<p class="guide-help">This tower has no special rules in the guide, so these are the general steps.</p>` : ""}`;
}

function guideStepHtml(id) {
  const n = guideData.steps[id];
  if (n.date) return guideDateHtml(n);
  if (n.q) {
    const help = guideOne(n.help);
    return `<h2 tabindex="-1">${guideEsc(guideOne(n.q))}</h2>${help ? `<p class="guide-help">${guideEsc(help)}</p>` : ""}
      <div class="guide-opts">${n.opts.map((o, i) => guideIs(o[0]) ? `<button type="button" data-guide="opt" data-i="${i}">${guideEsc(o[1])}</button>` : "").join("")}</div>`;
  }
  return guideEndHtml(n);
}

function guideDateHtml(n) {
  const call = guideCase.ch === "call";
  return `<h2 tabindex="-1">${call ? "Ask: " : ""}${guideEsc(guideOne(n.ask))}</h2>
    ${guideOne(n.help) ? `<p class="guide-help">${guideEsc(guideOne(n.help))}</p>` : ""}
    <div class="guide-chips"><button type="button" data-guide="day" data-n="0">Today</button><button type="button" data-guide="day" data-n="1">Tomorrow</button></div>
    <div class="guide-field"><label class="guide-label" for="guideDate">Or another date</label>
      <div class="guide-chips"><input type="date" id="guideDate" value="${guideEsc(guideCase.date)}"><button type="button" data-guide="date">Continue</button></div>
      <p class="guide-warn" id="guideDateWarn" hidden>Choose the date first.</p></div>
    ${call ? "" : `<div class="guide-opts"><button type="button" data-guide="nodate">There is no date in the email</button></div>`}`;
}

function guideMailText(body, toTeam) {
  return `${toTeam ? "Dear Team," : "Dear Valued Customer,"}\n\nGreetings from Smart Collection!\n\n${body}\n\n${toTeam ? "" : "For further assistance please call 024935100\n\n"}Regards,`;
}

function guideNoteText(n) {
  const c = guideCase;
  const who = guideData.callers.find(x => x[1] === c.who)[2];
  return [`Tower: ${c.tower}`, "Unit / contract: ", `From: ${who}, by ${c.ch === "call" ? "phone" : "email"}`,
    c.trail.length ? `Case: ${c.trail.join(", ")}` : "What they need: ",
    c.date ? `Move-out date: ${guideNice(c.date)}` : c.trail.length ? "" : "Move-out date: ",
    guideOne(n.lead) ? `Why: ${guideFill(guideOne(n.lead))}` : "", "Details: "].filter(Boolean).join("\n");
}

function guideEndHtml(n) {
  const call = guideCase.ch === "call";
  const get = k => guideFill(guideOne(n[k]));
  const list = (title, items, tag) => items.length ? `<h3>${title}</h3><${tag}>${items.map(x => `<li>${guideEsc(guideFill(x))}</li>`).join("")}</${tag}>` : "";
  const box = (title, text, button) => `<h3>${guideEsc(title)}</h3><div class="guide-mail">${guideEsc(text)}</div><button type="button" data-guide="copy">${button}</button>`;
  const mail = get("mail");
  const team = guideCase.who === "mgmt";
  const lead = get("lead");
  const after = guideList(n.after);
  const asks = (n.ifask || []).filter(a => guideIs(a[0]));
  const extra = (n.x || []).map((o, i) => guideIs(o[0]) ? `<button type="button" data-guide="x" data-i="${i}">${guideEsc(o[1])}</button>` : "").join("");
  const different = title => extra ? `<h3>${title}</h3><div class="guide-chips guide-extra">${extra}</div>` : "";
  return `<h2 tabindex="-1">${guideEsc(get("end"))}</h2>
    ${lead ? `<p class="guide-stop">This goes to your team leader. ${guideEsc(lead)}</p>` : ""}
    ${n.calc ? different("First open the account. Is any of these true?") : ""}
    ${call && get("say") ? `<h3>Say now</h3><div class="guide-say">${guideEsc(get("say"))}</div>` : ""}
    ${call ? list("During the call", guideList(n.now), "ul") : ""}
    ${list(call ? "After the call" : "Do this", after, "ol")}
    ${n.calc ? `<div class="guide-calc"><label for="guideLast">Last monthly invoice, AED</label><input id="guideLast" type="number" min="0" step="0.01" inputmode="decimal"><p id="guideLimit">Enter it to see the limit for this final bill.</p></div>` : ""}
    ${mail && (!call || n.callMail) ? box(get("mailTitle") || "Email", guideMailText(mail, team && n.mailTo !== "tenant"), "Copy email") : ""}
    ${n.mail2 ? box(get("mail2Title"), guideMailText(get("mail2"), team), "Copy email") : ""}
    ${lead || n.to ? box("Note for " + (n.to || "your team leader"), guideNoteText(n), "Copy note") : ""}
    ${list("Do not", guideList(n.dont), "ul")}
    ${asks.length ? `<h3>If they ask</h3><ul>${asks.map(a => `<li><b>${guideEsc(a[1])}</b> ${a[3]
      ? `<button type="button" class="guide-link" data-guide="ask" data-i="${n.ifask.indexOf(a)}">See the steps</button>` : guideEsc(guideFill(a[2]))}</li>`).join("")}</ul>` : ""}
    ${n.calc ? "" : different("Something different?")}`;
}

// ---------- أزرار ----------
function guidePickTower(value) {
  const typed = value.trim().toLowerCase();
  const name = guideTowerNames().find(t => t.toLowerCase() === typed) || "";
  if (name === guideCase.tower) return;
  guideCase.tower = name;
  if (name) document.getElementById("guideTowerWarn").hidden = true;
  document.getElementById("guideRest").innerHTML = guideRestHtml();
}

function guidePickDate(iso, label) {
  const n = guideData.steps[guideCase.path[guideCase.path.length - 1]];
  guideCase.date = iso;
  guideGo(guideOne(n.go[guideWhen(iso)]), label || guideNice(iso));
}

document.addEventListener("input", ev => {
  if (ev.target.id === "guideTower") guidePickTower(ev.target.value);
  if (ev.target.id === "guideLast") {
    const last = parseFloat(ev.target.value);
    const days = Number(guideBillTo().slice(8, 10));
    document.getElementById("guideLimit").textContent = last > 0
      ? `Limit for ${days} day${days === 1 ? "" : "s"}: AED ${(last / 30 * days * 2 + 100).toFixed(2)}. If the final bill is above it, do not save it.`
      : "Enter it to see the limit for this final bill.";
  }
});

document.addEventListener("click", ev => {
  const b = ev.target.closest("#guideApp [data-guide]");
  if (!b) return;
  const what = b.dataset.guide;
  if (what === "retry") return initGuidePage();
  const step = guideData.steps[guideCase.path[guideCase.path.length - 1]];
  const i = Number(b.dataset.i);
  if (what === "ch" || what === "who") {
    guideCase[what] = b.dataset.v;
    guideDraw();
    document.querySelector(`#guideApp [data-guide="${what}"][data-v="${b.dataset.v}"]`).focus({ preventScroll: true });
  } else if (what === "want") {
    if (!guideCase.tower) {
      const warn = document.getElementById("guideTowerWarn");
      const typed = document.getElementById("guideTower").value.trim();
      warn.textContent = typed ? "Choose the tower from the list." : "Choose the tower first.";
      warn.hidden = false;
      document.getElementById("guideTower").focus();
      return;
    }
    guideCase.date = "";
    guideGo(guideData.wants[i][2], guideData.wants[i][1]);
  } else if (what === "opt") guideGo(step.opts[i][2], step.opts[i][1]);
  else if (what === "x") guideGo(step.x[i][2], step.x[i][1]);
  else if (what === "ask") guideGo(step.ifask[i][3], step.ifask[i][1]);
  else if (what === "day") guidePickDate(guideAddDays(guideToday(), Number(b.dataset.n)), b.textContent);
  else if (what === "date") {
    const value = document.getElementById("guideDate").value;
    if (value) guidePickDate(value);
    else document.getElementById("guideDateWarn").hidden = false;
  } else if (what === "nodate") guideGo(step.none, "No date given");
  else if (what === "back") guideBack();
  else if (what === "new") guideNew();
  else if (what === "copy") {
    navigator.clipboard.writeText(b.previousElementSibling.textContent)
      .then(() => { b.textContent = "Copied"; }, () => { b.textContent = "Select the text to copy it"; });
  }
});
