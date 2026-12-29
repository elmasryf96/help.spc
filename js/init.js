// ============================================================
// APP BOOTSTRAP: runs once on page load (must load LAST, after all other js files)
// Split from the original script.js on 2026-09-06
// ============================================================

document.addEventListener("DOMContentLoaded", () => {
  startGlobalLiveClock();
  updateDashboardLiveWidget();

  checkForceLogoutSignal();
  setInterval(checkForceLogoutSignal, FORCE_LOGOUT_CHECK_SECONDS * 1000);

  const loggedUser = localStorage.getItem("loggedInUser");

  // مسجل دخول: الهوم بيفتح فورًا بآخر نسخة محفوظة على الجهاز، والجديدة بتتسحب في الخلفية (core.js).
  // مش مسجل: مفيش داعي نطلب حاجة، السيرفر مبيرجعش بيانات من غير دخول.
  window.initialDataReadyPromise = Promise.resolve();
  if (loggedUser) {
    spcShowSavedCopy();
    window.initialDataReadyPromise = spcOpenHome();
  }
});
