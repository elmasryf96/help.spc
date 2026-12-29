// ============================================================
// 🧭 CASE GUIDE - دليل الكيسات: سؤال ورا سؤال لحد "اعمل إيه وقول إيه" (30 ديسمبر 2026)
// كلام الدليل مش هنا (الـ repo مفتوح): بييجي من Apps Script (Guide.gs) بعد اللوجن، وبس لما الصفحة تتفتح.
// اللي بيمنع أي حد غير المسموح لهم هو السيرفر (GUIDE_VIEWERS_). القايمة اللي هنا بتخفي الكارت بس.
// ============================================================
const GUIDE_TRIAL_USERS = ["114"]; // null = لكل الفريق

let guideCases = null;     // في الذاكرة بس، مبيتخزنش على الجهاز
let guideOwner = "";
let guidePath = [];        // خطوات الكيس، وآخر واحدة هي اللي ظاهرة
let guideTrail = [];
let guideTower = "";
let guideRequest = 0;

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
  guideCases = null;
  guideOwner = "";
  guidePath = [];
  guideTrail = [];
  guideTower = "";
  ["guideApp", "guideQuestions"].forEach(id => { const el = document.getElementById(id); if (el) el.innerHTML = ""; });
  guideUpdateCard();
}

function guideEsc(s) {
  return String(s === undefined || s === null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// قيمة ممكن تختلف حسب البرج أو حسب الطريق اللي الإيجنت مشي فيه: { by: { "*": .., corniche: .., "@mgmt": .. } }
function guideVal(v) {
  if (!v || typeof v !== "object" || !v.by) return v;
  const step = Object.keys(v.by).find(k => k[0] === "@" && guidePath.includes(k.slice(1)));
  if (step) return v.by[step];
  return Object.prototype.hasOwnProperty.call(v.by, guideTower) ? v.by[guideTower] : v.by["*"];
}

async function initGuidePage() {
  const user = localStorage.getItem("loggedInUser") || "";
  if (guideOwner !== user) guideClearAll();
  if (guideCases) return guideDraw();
  const app = document.getElementById("guideApp");
  const request = ++guideRequest;
  app.innerHTML = `<div class="swap-empty"><i class="fa-solid fa-spinner fa-spin"></i> Loading the guide...</div>`;
  try {
    const url = GOOGLE_SHEET_API_URL + "?action=compOptions&guide=1&t=" + Date.now() +
      "&token=" + encodeURIComponent(localStorage.getItem("sessionToken") || "");
    const res = await fetch(url, { method: "GET", redirect: "follow" }).then(r => r.json());
    if (request !== guideRequest) return; // خرج أو فتحها تاني
    if (!res || res.status !== "success" || !res.cases || !res.cases.length) throw new Error((res && res.message) || "The guide did not load");
    guideCases = res.cases;
    guideOwner = user;
    guideRestart();
  } catch (err) {
    if (request !== guideRequest) return;
    app.innerHTML = `<div class="swap-msg swap-msg-error" style="display:block;">⚠️ ${guideEsc(err.message || err)}</div>
      <p style="margin-top:12px;"><button type="button" data-guide="retry">Try again</button></p>`;
  }
}

function guideRestart() {
  guideTower = "";
  guideTrail = [];
  guidePath = [guideCases[0].start];
  guideDraw();
}

function guidePick(o) {
  if (o.tw) guideTower = o.tw;
  guideTrail.push(o.t);
  guidePath.push(o.via ? [o.via, o.go] : [o.go]);
  guidePath = guidePath.flat();
  guideDraw(true);
}

function guideBack() {
  const steps = guideCases[0].steps;
  guidePath.pop();
  if (!steps[guidePath[guidePath.length - 1]]) guidePath.pop(); // علامة طريق مش خطوة
  guideTrail.pop();
  if (guidePath.length === 1) guideTower = "";
  guideDraw(true);
}

function guideMailText(body, team) {
  return `${team ? "Dear Team," : "Dear Valued Customer,"}\n\nGreetings from Smart Collection!\n\n${body}\n\n${team ? "" : "For further assistance please call 024935100\n\n"}Regards,`;
}

function guideDraw(moved) {
  const app = document.getElementById("guideApp");
  const c = guideCases[0];
  const n = c.steps[guidePath[guidePath.length - 1]];
  const get = k => guideVal(n[k]);
  const list = (title, items, tag) => items && items.length
    ? `<h3>${title}</h3><${tag}>${items.map(x => `<li>${guideEsc(x)}</li>`).join("")}</${tag}>` : "";
  const mail = (title, body, team) => `<h3>${title}</h3><div class="guide-mail">${guideEsc(guideMailText(body, team))}</div>
    <button type="button" data-guide="copy">Copy reply</button>`;

  let html = guidePath.length > 1
    ? `<div class="guide-bar"><button type="button" data-guide="back">Back</button><button type="button" data-guide="restart">Start again</button></div>
       <div class="guide-trail">${guideTrail.map(guideEsc).join(" › ")}</div>`
    : `<p class="guide-help"><b>${guideEsc(c.title)}</b>: ${guideEsc(c.about)}</p>`;

  if (n.q) {
    const help = [get("help"), get("help2")].filter(Boolean).join(" ");
    html += `<h2 tabindex="-1">${guideEsc(get("q"))}</h2>${help ? `<p class="guide-help">${guideEsc(help)}</p>` : ""}
      <div class="guide-opts ${n.two ? "guide-two" : ""}">${get("opts").map((o, i) =>
        `<button type="button" data-guide="pick" data-i="${i}">${guideEsc(o.t)}${o.s ? `<small>${guideEsc(o.s)}</small>` : ""}</button>`).join("")}</div>`;
  } else {
    const body = get("alt") || get("mail");
    html += `<h2 tabindex="-1">${guideEsc(n.end)}</h2>
      ${get("stop") ? `<p class="guide-stop">${guideEsc(get("stop"))}</p>` : ""}
      ${get("note") ? `<p>${guideEsc(get("note"))}</p>` : ""}
      ${get("say") ? `<h3>Say on the call</h3><div class="guide-say">${guideEsc(get("say"))}</div>` : ""}
      ${list("Do this", get("do"), "ol")}${list("Do not", get("dont"), "ul")}
      ${body ? mail(n.mail2 ? "Email 1, to the tenant" : "Email reply", body, get("team")) : ""}
      ${n.mail2 ? mail("Email 2, to the person who told us", n.mail2, guidePath.includes("mgmt")) : ""}`;
  }
  html += (get("flags") || []).map(f =>
    `<div class="guide-flag" lang="ar" dir="rtl"><b>للتأكيد ${f}:</b> ${guideEsc(c.questions[f - 1])}</div>`).join("");
  app.innerHTML = html;

  const box = document.getElementById("guideQuestions");
  const open = c.questions || [];
  box.hidden = !open.length;
  box.innerHTML = open.length ? `<b>لسه محتاج تأكيدك</b><ol>${open.map(q => `<li>${guideEsc(q)}</li>`).join("")}</ol>` : "";

  if (moved) {
    app.querySelector("h2").focus({ preventScroll: true });
    app.scrollIntoView({ block: "start" });
  }
}

document.addEventListener("click", ev => {
  const b = ev.target.closest("#guideApp [data-guide]");
  if (!b) return;
  const what = b.dataset.guide;
  if (what === "retry") initGuidePage();
  else if (what === "restart") guideRestart();
  else if (what === "back") guideBack();
  else if (what === "pick") {
    const n = guideCases[0].steps[guidePath[guidePath.length - 1]];
    guidePick(guideVal(n.opts)[Number(b.dataset.i)]);
  } else if (what === "copy") {
    navigator.clipboard.writeText(b.previousElementSibling.textContent)
      .then(() => { b.textContent = "Copied"; }, () => { b.textContent = "Select the text to copy it"; });
  }
});
