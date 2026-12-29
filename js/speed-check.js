// ============================================================
// ⏱️ مؤقت (29 ديسمبر): قياس سرعة البورتال لفارس بس، وهيتشال بعد ما ناخد الأرقام.
// قراءة بس: مبيحفظش ولا بيبعت حاجة، والنتيجة أرقام وقت من غير أسماء عملاء أو عقود.
// ============================================================
(function () {
  const ALLOWED = ["114", "11"];
  const pages = {}; // من لحظة ما الرئيسية فتحت لحد ما بيانات كل صفحة بقت جاهزة
  const marks = { opened: null, data: null, loginClick: null, loginHome: null, loginData: null };
  const allowed = () => ALLOWED.includes(localStorage.getItem("loggedInUser") || "") && !!localStorage.getItem("sessionToken");
  const onHome = () => document.getElementById("home-page").classList.contains("active-page");
  const sec = ms => (ms / 1000).toFixed(2);
  let button = null;

  // وقت فتح الصفحة / الدخول من غير أي طلبات زيادة
  const startedLoggedIn = allowed();
  document.querySelector("#login-page .btn-login").addEventListener("click", () => {
    marks.loginClick = performance.now(); marks.loginHome = marks.loginData = null;
    Object.keys(pages).forEach(k => delete pages[k]);
  }, true);
  setInterval(() => {
    const now = performance.now();
    if (marks.loginClick !== null) {
      if (marks.loginHome === null && onHome()) marks.loginHome = now;
      if (marks.loginHome !== null && marks.loginData === null && spcDataFresh) marks.loginData = now;
    } else if (startedLoggedIn) {
      if (marks.opened === null && onHome()) marks.opened = now;
      if (marks.data === null && spcDataFresh) marks.data = now;
    }
    const home = marks.loginClick !== null ? marks.loginHome : marks.opened;
    const ready = {
      "My Day": () => document.querySelector("#myDayCardContainer .ccp-agent-report-card"),
      "My Day, new numbers": () => document.querySelector("#myDayCardContainer .ccp-agent-report-card") && !/updating now/.test(document.getElementById("myDayCardContainer").textContent),
      "complaints": () => cmpState.loaded, "leave": () => leaveState.loaded
    };
    if (home !== null) Object.keys(ready).forEach(k => { if (pages[k] === undefined && ready[k]()) pages[k] = now - home; });
    showButton();
  }, 50);

  function showButton() {
    const show = allowed() && onHome();
    if (show && !button) {
      button = document.createElement("button");
      button.type = "button";
      button.id = "spcSpeedBtn";
      button.textContent = "⏱️ Speed check";
      button.style.cssText = "position:fixed;left:18px;bottom:18px;z-index:9998;padding:12px 18px;border-radius:24px;border:none;background:#d97706;color:#fff;font-weight:700;font-size:14px;cursor:pointer;box-shadow:0 8px 20px rgba(0,0,0,.2)";
      button.onclick = run;
      document.body.appendChild(button);
    }
    if (button) button.style.display = show ? "block" : "none";
  }

  async function time(url) {
    const start = performance.now();
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
      const data = await res.json();
      return { ms: performance.now() - start, ok: res.ok && data.status !== "error", data };
    } catch (e) {
      return { ms: performance.now() - start, ok: false, data: null };
    }
  }

  async function run() {
    const out = openPanel();
    const lines = [];
    const add = text => { lines.push(text); out.value = lines.join("\n") + "\n..."; out.scrollTop = out.scrollHeight; };
    const token = encodeURIComponent(localStorage.getItem("sessionToken") || "");
    const sheet = params => `${GOOGLE_SHEET_API_URL}?${params}${params ? "&" : ""}t=${Date.now()}&token=${token}`;
    const twice = async (label, makeUrl) => {
      const a = await time(makeUrl()), b = await time(makeUrl());
      add(`${label}: ${sec(a.ms)} / ${sec(b.ms)}${a.ok && b.ok ? "" : " (failed)"}`);
    };

    add(`SPC speed check, ${new Date().toISOString()}`);

    add("-- sheet (seconds, two tries)");
    const today = getUAECurrentDate(), day = `${today.year}-${today.month}-${today.day}`;
    const me = encodeURIComponent((rosterData[0] || {}).name || "");
    await twice("all portal data", () => sheet(""));
    await twice("smallest call", () => sheet("action=checkForceLogout"));
    await twice("My Day status", () => sheet(`action=agentStatusReport&mode=day&date=${day}&name=${me}`));
    await twice("My Day calls", () => sheet(`action=callLogReport&mode=day&date=${day}&name=${me}`));
    await twice("month hours", () => sheet(`action=allAgentsLoginTotals&mode=month&month=${day.slice(0, 7)}`));
    await twice("complaints", () => sheet("action=compOptions&complaints=list"));
    await twice("leave", () => sheet("action=leaveList"));
    await twice("swaps", () => sheet("action=swapRequests"));
    await twice("notes", () => sheet("action=notesList"));
    await twice("payroll", () => sheet("action=compOptions&payroll=1"));

    const health = (await time(`${PYTHON_BACKEND_ORIGIN}/health?t=${Date.now()}`)).data || {};
    add(`-- server (up ${Math.round((health.up_seconds || 0) / 60)} min, ${health.contract_lists_ready} of ${health.towers} contract lists ready)`);
    await twice("live agent status", () => PYTHON_BACKEND_AGENT_STATUS_URL);
    await twice("towers list", () => PYTHON_BACKEND_TOWERS_URL);

    add("-- contracts: ready list / asking billing as before");
    const towers = ((await time(PYTHON_BACKEND_TOWERS_URL)).data || {}).towers || [];
    const picks = [0.1, 0.25, 0.4, 0.55, 0.7, 0.85].map(p => towers[Math.floor(p * towers.length)]).filter(Boolean);
    const samples = [];
    for (let i = 0; i < picks.length; i++) {
      const url = `${PYTHON_BACKEND_CONTRACT_NUMBERS_URL}?property_id=${encodeURIComponent(picks[i].id)}`;
      const first = await time(url);
      const before = await time(url + "&fresh=1");
      const contracts = (first.data && first.data.contracts) || [];
      if (contracts.length) samples.push({ tower: picks[i].name, contract: contracts[Math.floor(contracts.length / 2)].contract_no });
      add(`tower ${i + 1} (${contracts.length} contracts): ${sec(first.ms)}${first.data && first.data.ready ? "" : " (was not ready)"} / ${sec(before.ms)}${first.ok && before.ok ? "" : " (failed)"}`);
    }

    add("-- customer name after choosing a contract");
    for (let i = 0; i < Math.min(4, samples.length); i++) {
      const r = await time(`${PYTHON_BACKEND_CONTRACT_DETAIL_URL}?tower=${encodeURIComponent(samples[i].tower)}&contract=${encodeURIComponent(samples[i].contract)}`);
      add(`contract ${i + 1}: ${sec(r.ms)}${r.ok ? "" : " (failed)"}`);
    }
    add("-- month hours tab (first open / opened again)");
    const hours = async () => {
      const box = document.getElementById("hrHoursResult"), start = performance.now();
      hrHoursState.data = null; hrHoursState.month = "";
      box.innerHTML = "";
      hrInitHours();
      while (!hrHoursState.data && !hrHoursState.error && performance.now() - start < 60000) await new Promise(r => setTimeout(r, 20));
      const shown = performance.now() - start;
      while (hrHoursState.updating && performance.now() - start < 60000) await new Promise(r => setTimeout(r, 50));
      return shown;
    };
    const kept = !!spcKeptReport(SPC_HOURS_COPY_KEY), h1 = await hours(), h2 = await hours();
    add(`hours: ${sec(h1)}${kept ? " (had a saved copy)" : ""} / ${sec(h2)}`);

    add("-- ready after Home opened");
    Object.keys(pages).forEach(k => add(`${k}: ${sec(pages[k])}`));

    add("-- opening");
    if (marks.loginHome !== null) add(`login click to Home: ${sec(marks.loginHome - marks.loginClick)}, data ready: ${marks.loginData === null ? "-" : sec(marks.loginData - marks.loginClick)}`);
    else if (marks.opened !== null) add(`page open to Home: ${sec(marks.opened)}, data ready: ${marks.data === null ? "-" : sec(marks.data)}`);
    out.value = lines.join("\n") + "\ndone";
    const copy = document.getElementById("spcSpeedCopy");
    copy.disabled = false;
    copy.style.opacity = "1";
    copy.textContent = "Copy result";
  }

  function openPanel() {
    document.getElementById("spcSpeedPanel")?.remove();
    const panel = document.createElement("div");
    panel.id = "spcSpeedPanel";
    panel.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:100003;display:flex;align-items:center;justify-content:center;padding:16px";
    panel.innerHTML = `<div style="background:#fff;color:#1f2937;border-radius:14px;width:min(560px,100%);padding:20px">
      <div style="font-weight:700;font-size:16px;margin-bottom:4px">⏱️ Speed check</div>
      <div style="font-size:13px;color:#64748b;margin-bottom:10px">Reading only, nothing is saved or sent. Keep this page open for one to two minutes.</div>
      <textarea id="spcSpeedOut" readonly style="width:100%;box-sizing:border-box;height:300px;font:12px monospace;direction:ltr"></textarea>
      <div style="display:flex;gap:10px;margin-top:12px">
        <button type="button" id="spcSpeedClose" style="flex:1;padding:12px;border:1px solid #d1d5db;border-radius:8px;background:#fff;color:#1f2937;cursor:pointer">Close</button>
        <button type="button" id="spcSpeedCopy" disabled style="flex:2;padding:12px;border:none;border-radius:8px;background:#d97706;color:#fff;font-weight:700;cursor:pointer;opacity:.5">Measuring...</button>
      </div></div>`;
    document.body.appendChild(panel);
    const out = document.getElementById("spcSpeedOut");
    document.getElementById("spcSpeedClose").onclick = () => panel.remove();
    document.getElementById("spcSpeedCopy").onclick = async e => {
      out.select();
      try { await navigator.clipboard.writeText(out.value); } catch (err) { document.execCommand("copy"); }
      e.target.textContent = "✅ Copied, paste it to Claude";
    };
    return out;
  }
})();
