// ============================================================
// AUTH: profile dropdown, password visibility, login, change password, logout, roles
// Split from the original script.js on 2026-09-06
// ============================================================

// ============================================================
// 🔽 PROFILE DROPDOWN CONTROLS
// ============================================================
function toggleProfileDropdown(e) {
  if (e) {
    e.stopPropagation();
    e.preventDefault();
  }
  // كل صفحة (home + sub-pages) بقى ليها هيدر مستقل، فبندور على الـ dropdown
  // اللي جوه نفس الكارت اللي ضغط عليه اليوزر، مش أول واحد في الصفحة كلها
  const wrapper = e && e.currentTarget ? e.currentTarget.closest(".user-menu-wrapper") : document.querySelector(".user-menu-wrapper:not(.hidden-page-wrapper)");
  const dropdown = wrapper ? wrapper.querySelector(".profile-dropdown-menu") : null;
  if (dropdown) {
    dropdown.classList.toggle("show-menu");
  }
}

function hideProfileDropdown() {
  // بنقفل كل الـ dropdowns الموجودة (فيه واحد في كل هيدر دلوقتي)
  document.querySelectorAll(".profile-dropdown-menu").forEach(dropdown => {
    dropdown.classList.remove("show-menu");
  });
}

document.addEventListener("click", (e) => {
  const clickedInsideAnyMenu = Array.from(document.querySelectorAll(".user-menu-wrapper")).some(w => w.contains(e.target));
  if (!clickedInsideAnyMenu) {
    hideProfileDropdown();
  }
});

// ============================================================
// 👁️ TOGGLE PASSWORD VISIBILITY (EYE BUTTON)
// ============================================================
function togglePassVisibility(inputId, btn) {
  const input = document.getElementById(inputId);
  if (!input) return;

  const icon = btn.querySelector('i');

  if (input.type === "password") {
    input.type = "text";
    if (icon) {
      icon.className = "fa-solid fa-eye-slash";
    }
    btn.style.color = "#d97706";
  } else {
    input.type = "password";
    if (icon) {
      icon.className = "fa-solid fa-eye";
    }
    btn.style.color = "#64748b";
  }
}

// ============================================================
// 🔐 LOGIN, AUTHENTICATION & PROFILE MODAL
// ============================================================
function handleLogin(event) {
  if (event) {
    if (typeof event.preventDefault === 'function') event.preventDefault();
  }

  const user = document.getElementById("username").value.trim();
  const pass = document.getElementById("password").value.trim();
  const errorMsg = document.getElementById("login-error");
  const submitBtn = document.querySelector("#login-page .btn-login");

  if (errorMsg) {
    errorMsg.style.display = "none";
    errorMsg.innerText = "❌ Invalid Username or Password!"; // رجّع النص الافتراضي لو كان اتغيّر من محاولة فيها خطأ شبكة قبل كده
  }
  if (submitBtn) { submitBtn.disabled = true; submitBtn.innerText = "Checking..."; }

  // اللوجن بقى بيبعت طلب خفيف بيتحقق بس من شيت اليوزرز (مش الموقع كله زي قبل
  // كده) عشان يبقى سريع، وبرضو بيتأكد من أحدث نسخة في الشيت في اللحظة دي بالظبط
  fetch(GOOGLE_SHEET_API_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ action: "login", username: user, password: pass })
  })
    .then(res => res.json())
    .then(res => {
      if (submitBtn) { submitBtn.disabled = false; submitBtn.innerText = "Sign In"; }

      if (res.status === "success" && res.user) {
        localStorage.setItem("loggedInUser", user);
        // مبقاش بنخزن الباسورد نفسه في الجهاز خالص - بدل كده بنخزن توكن جلسة
        // موقّع من السيرفر (sessionToken)، وهو اللي بيتبعت مع أي عملية حساسة
        // (تغيير باسورد / تعديل برج / فورس لوجاوت) عشان السيرفر يتأكد إن
        // الطلب فعلاً جاي من يوزر سجل دخول صح، مش من أي حد عرف رابط الموقع بس
        localStorage.setItem("sessionToken", res.token || "");
        localStorage.setItem("userRole", res.user.role || "user");
        localStorage.setItem("userFullName", res.user.fullName || user);
        localStorage.setItem("userEmail", res.user.email || "");

        // بنحدّث dynamicUsers محليًا (من غير باسورد - السيرفر بقى مبيرجعوش أصلاً)
        dynamicUsers[user] = {
          role: res.user.role || "user",
          fullName: res.user.fullName || user,
          email: res.user.email || ""
        };

        // اللوجن بقى سريع جدًا، وممكن يخلص قبل ما بيانات الموقع (towers/roster/
        // schedule/unitMapping) اللي بتتحمل مرة واحدة بس عند فتح الصفحة تكون
        // وصلت - فبنستنى نفس الـ promise ده (من init.js) الأول عشان مانعملش
        // طلبين مع بعض. بس بما إن الـ fetch الأول ده (window.initialDataReadyPromise)
        // كان حصل قبل ما نعرف الـ sessionToken (يعني من غير توكن، وبعد إصلاح
        // تسريب البيانات هيرجع فاضي من غير توكن صحيح) - لازم نعمل fetch جديد
        // تاني دلوقتي بعد ما عرفنا التوكن عشان فعلاً نجيب الداتا الحقيقية
        Promise.resolve(window.initialDataReadyPromise).then(() => fetchAllDataFromGoogleSheet()).finally(() => {
          updateUserProfileUI();
          resetInactivityTimer(); // تشغيل مؤقت الخمول عند تسجيل الدخول الناجح
          navigateTo('home-page');
          initBreakQueueGlobal(); // ☕ يبدأ يشتغل في الخلفية طول ما هو مسجل دخول
        });
      } else {
        if (errorMsg) errorMsg.style.display = "block";
      }
    })
    .catch(err => {
      if (submitBtn) { submitBtn.disabled = false; submitBtn.innerText = "Sign In"; }
      console.error("Login request failed:", err);
      if (errorMsg) {
        errorMsg.innerText = "❌ Network error. Please check your connection and try again.";
        errorMsg.style.display = "block";
      }
    });

  return false;
}

function updateUserProfileUI() {
  const fullName = localStorage.getItem("userFullName") || localStorage.getItem("loggedInUser") || "SPC Team";
  const email = localStorage.getItem("userEmail") || "No email registered";
  const parts = fullName.trim().split(" ");
  let initials = parts[0] ? parts[0][0] : "U";
  if (parts.length > 1) initials += parts[parts.length - 1][0];
  initials = initials.toUpperCase();

  // بنحدّث كل نسخ الهيدر الموجودة في الصفحات كلها (مش بس اللي في الداشبورد)
  document.querySelectorAll(".display-user-fullname").forEach(el => el.innerText = fullName);
  document.querySelectorAll(".dropdown-user-fullname").forEach(el => el.innerText = fullName);
  document.querySelectorAll(".dropdown-user-email").forEach(el => el.innerText = email);
  document.querySelectorAll(".user-avatar-text").forEach(el => el.innerText = initials);
}

function openChangePasswordModal() {
  const username = localStorage.getItem("loggedInUser") || "-";
  const fullName = localStorage.getItem("userFullName") || username;
  const email = localStorage.getItem("userEmail") || "No email registered";

  if (document.getElementById("modalProfileFullName")) document.getElementById("modalProfileFullName").innerText = fullName;
  if (document.getElementById("modalProfileUsername")) document.getElementById("modalProfileUsername").innerText = "@" + username;
  if (document.getElementById("modalProfileEmail")) document.getElementById("modalProfileEmail").innerText = email;

  if (document.getElementById("oldPasswordInput")) document.getElementById("oldPasswordInput").value = "";
  if (document.getElementById("newPasswordInput")) document.getElementById("newPasswordInput").value = "";
  if (document.getElementById("confirmPasswordInput")) document.getElementById("confirmPasswordInput").value = "";
  
  const msgEl = document.getElementById("passChangeMsg");
  if (msgEl) msgEl.style.display = "none";

  const modal = document.getElementById("changePasswordModal");
  if (modal) modal.style.display = "flex";
}

function closeChangePasswordModal() {
  const modal = document.getElementById("changePasswordModal");
  if (modal) modal.style.display = "none";
}

function submitPasswordChange() {
  const oldPass = document.getElementById("oldPasswordInput").value.trim();
  const newPass = document.getElementById("newPasswordInput").value.trim();
  const confirmPass = document.getElementById("confirmPasswordInput").value.trim();
  const msgEl = document.getElementById("passChangeMsg");
  const username = localStorage.getItem("loggedInUser");

  // فحص الباسورد القديم بقى بيتم على السيرفر نفسه (مش هنا محليًا) عشان محدش
  // يقدر يغيّر باسورد أي حد من غير ما يثبت الباسورد القديم فعليًا للسيرفر

  if (newPass !== confirmPass) {
    msgEl.style.color = "#ef4444";
    msgEl.innerText = "❌ New passwords do not match!";
    msgEl.style.display = "block";
    return;
  }

  msgEl.style.color = "#d97706";
  msgEl.innerText = "⏳ Updating password in Google Sheet...";
  msgEl.style.display = "block";

  fetch(GOOGLE_SHEET_API_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({
      action: "changePassword",
      username: username,
      oldPassword: oldPass,
      newPassword: newPass,
      token: localStorage.getItem("sessionToken") || ""
    })
  })
  .then(res => res.json())
  .then(res => {
    if (res.status === "success") {
      msgEl.style.color = "#22c55e";
      msgEl.innerText = "✅ Password updated successfully in Google Sheet!";

      setTimeout(() => {
        fetchAllDataFromGoogleSheet();
        closeChangePasswordModal();
      }, 1200);
    } else {
      msgEl.style.color = "#ef4444";
      msgEl.innerText = "❌ Error: " + (res.message || "Failed to update in Sheet");
    }
  })
  .catch(err => {
    msgEl.style.color = "#ef4444";
    msgEl.innerText = "❌ Network error. Check connection!";
  });
}

function handleLogout() {
  clearTimeout(inactivityTimer); // إيقاف مؤقت الخمول عند الخروج اليدوي
  const userInp = document.getElementById("username");
  if (userInp) userInp.value = "";
  const passInp = document.getElementById("password");
  if (passInp) passInp.value = "";
  const errorMsg = document.getElementById("login-error");
  if (errorMsg) errorMsg.style.display = "none";
  localStorage.removeItem("loggedInUser");
  localStorage.removeItem("userPassword");
  localStorage.removeItem("sessionToken");
  localStorage.removeItem("userRole");
  localStorage.removeItem("userFullName");
  localStorage.removeItem("userEmail");
  clearSearch();
  clearSchedSearch();
  clearMappingSearch();
  if (typeof stopBreakQueuePolling === "function") stopBreakQueuePolling();
  if (typeof notesClearAll === "function") notesClearAll(); // 📝 خروج يدوي = نمسح النوتس ونوقف أي منبّه
  if (typeof complaintsClearAll === "function") complaintsClearAll(); // 📣 نقفل أي شكوى أو مرفق مفتوح
  navigateTo('login-page');
}

function isAdmin() {
  return localStorage.getItem("userRole") === "admin";
}

// ============================================================
// 🚨 FORCE LOGOUT (ADMIN BROADCAST) - كل تاب مفتوح بيتابع لو الأدمن دوس زرار
// "تسجيل خروج للجميع" بعد ما يعمل تعديل على الموقع، عشان الكل ياخد آخر نسخة
// ============================================================
const FORCE_LOGOUT_CHECK_SECONDS = 15;
const FORCE_LOGOUT_SEEN_KEY = "forceLogoutSeenAt";

async function checkForceLogoutSignal() {
  try {
    const res = await fetch(`${GOOGLE_SHEET_API_URL}?action=checkForceLogout&t=${Date.now()}`);
    const data = await res.json();
    if (!data || data.status !== "success") return;

    // 🔄 إشارة تغيّر طلبات الـ Shift Swap (بتيجي مع نفس الطلب الخفيف ده، من غير Polling إضافي) - roster.js
    if (typeof swapOnServerSignal === "function") swapOnServerSignal(data.swapChangedAt);

    // 📝 نفس الفكرة للنوتس والريمايندرز - js/notes.js
    if (typeof notesOnServerSignal === "function") notesOnServerSignal(data.notesChangedAt);

    // 🌴 الإجازات + تعديلات الروستر من الأدمن - js/leave.js
    if (typeof leaveOnServerSignal === "function") leaveOnServerSignal(data.leaveChangedAt, data.rosterChangedAt);

    // 📣 الشكاوى - بتستخدم نفس إشارة الإجازات - js/complaints.js
    if (typeof complaintsOnServerSignal === "function") complaintsOnServerSignal(data.leaveChangedAt);

    const serverTimestamp = String(data.forceLogoutAt || "0");
    const seenTimestamp = localStorage.getItem(FORCE_LOGOUT_SEEN_KEY);

    // أول مرة الميزة دي تشتغل عند اليوزر ده على الجهاز ده، بنسجل بس القيمة
    // الحالية من غير أي Logout، عشان منعملش فورس لوجاوت لناس فاتحة الموقع أول مرة
    if (seenTimestamp === null) {
      localStorage.setItem(FORCE_LOGOUT_SEEN_KEY, serverTimestamp);
      return;
    }

    if (Number(serverTimestamp) > Number(seenTimestamp)) {
      localStorage.setItem(FORCE_LOGOUT_SEEN_KEY, serverTimestamp);
      localStorage.removeItem("loggedInUser");
      localStorage.removeItem("userPassword");
      localStorage.removeItem("sessionToken");
      localStorage.removeItem("userRole");
      localStorage.removeItem("userFullName");
      localStorage.removeItem("userEmail");
      location.reload();
    }
  } catch (e) {
    console.error("Force logout check failed:", e);
  }
}

// بيبعت إشارة "تسجيل خروج للجميع" - أي تاب مفتوح (بما فيه تاب الأدمن نفسه) هيتعمله Logout + Reload خلال 15 ثانية
function triggerForceLogoutForEveryone() {
  return fetch(GOOGLE_SHEET_API_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ action: "triggerForceLogout", token: localStorage.getItem("sessionToken") || "" })
  }).then(res => res.json());
}

function updateUIForRole() {
  const adminMiniBtn = document.getElementById("adminMiniBtn");
  if (adminMiniBtn) adminMiniBtn.style.display = isAdmin() ? "inline-flex" : "none";
  const addTowerBtn = document.getElementById("directAddTowerBtn");
  if (addTowerBtn) addTowerBtn.style.display = isAdmin() ? "inline-flex" : "none";
  const rosterAdminBtn = document.getElementById("adminRosterManageBtn");
  if (rosterAdminBtn) rosterAdminBtn.style.display = isAdmin() ? "inline-flex" : "none";
  const ccPulseMenuCard = document.getElementById("ccPulseMenuCard");
  if (ccPulseMenuCard) ccPulseMenuCard.style.display = isAdmin() ? "flex" : "none";
  const breakAdminControlsCard = document.getElementById("breakAdminControlsCard");
  if (breakAdminControlsCard) breakAdminControlsCard.style.display = isAdmin() ? "block" : "none";
  updateUserProfileUI();
}
