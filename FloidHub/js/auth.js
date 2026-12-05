/**
 * FloidHub — Sistem Autentikasi (Sign In, Sign Up, Password Rules, OTP & Reset)
 */

window.FloidAuth = (function () {
  const DOMAIN_TYPOS = {
    "gmial.com": "gmail.com",
    "gmai.com": "gmail.com",
    "gmal.com": "gmail.com",
    "gmail.co": "gmail.com",
    "yaho.com": "yahoo.com",
    "yahooo.com": "yahoo.com",
    "hotmal.com": "hotmail.com",
    "outlok.com": "outlook.com"
  };

  let pendingRegistration = null;
  let pendingForgot = null;
  let otpInterval = null;

  function checkEmailAutoCorrect(rawEmail) {
    const clean = String(rawEmail || "").trim().toLowerCase();
    const parts = clean.split("@");
    if (parts.length !== 2) return null;
    const domain = parts[1];
    if (DOMAIN_TYPOS[domain]) {
      return `${parts[0]}@${DOMAIN_TYPOS[domain]}`;
    }
    return null;
  }

  function isValidEmailFormat(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(email || "").trim());
  }

  /**
   * Validasi Password: Wajib huruf besar, huruf kecil, dan nomor (min 6 karakter)
   */
  function evaluatePassword(password) {
    const val = String(password || "");
    const hasUpper = /[A-Z]/.test(val);
    const hasLower = /[a-z]/.test(val);
    const hasNumber = /[0-9]/.test(val);
    const hasLength = val.length >= 6;

    let score = 0;
    if (hasUpper) score++;
    if (hasLower) score++;
    if (hasNumber) score++;
    if (hasLength) score++;
    if (val.length >= 10) score++;

    return {
      hasUpper,
      hasLower,
      hasNumber,
      hasLength,
      isStrongEnough: hasUpper && hasLower && hasNumber && hasLength,
      score
    };
  }

  function startResendTimer(seconds = 60) {
    const btnResend = document.getElementById("btnResendOtp");
    const timerSpan = document.getElementById("otpTimer");
    if (!btnResend || !timerSpan) return;

    clearInterval(otpInterval);
    let remaining = seconds;
    btnResend.disabled = true;
    timerSpan.textContent = remaining;

    otpInterval = setInterval(() => {
      remaining--;
      timerSpan.textContent = remaining;
      if (remaining <= 0) {
        clearInterval(otpInterval);
        btnResend.disabled = false;
        btnResend.textContent = "Kirim ulang kode OTP";
      }
    }, 1000);
  }

  function showAlert(boxId, message) {
    const el = document.getElementById(boxId);
    if (!el) return;
    if (!message) {
      el.classList.add("hidden");
      el.textContent = "";
    } else {
      el.textContent = message;
      el.classList.remove("hidden");
    }
  }

  function initAuthEvents(onAuthenticated) {
    const tabLogin = document.getElementById("tabLogin");
    const tabRegister = document.getElementById("tabRegister");
    const indicator = document.getElementById("authTabIndicator");
    const authTabBar = document.getElementById("authTabBar");

    const loginForm = document.getElementById("loginForm");
    const registerForm = document.getElementById("registerForm");
    const otpSection = document.getElementById("otpSection");
    const forgotSection = document.getElementById("forgotSection");

    function switchAuthMode(mode) {
      showAlert("loginErrorBox", "");
      showAlert("registerErrorBox", "");
      showAlert("otpErrorBox", "");
      showAlert("forgotErrorBox", "");

      loginForm.classList.add("hidden");
      registerForm.classList.add("hidden");
      otpSection.classList.add("hidden");
      forgotSection.classList.add("hidden");

      if (mode === "login") {
        authTabBar.classList.remove("hidden");
        tabLogin.classList.add("active");
        tabRegister.classList.remove("active");
        indicator.classList.remove("right");
        loginForm.classList.remove("hidden");
      } else if (mode === "register") {
        authTabBar.classList.remove("hidden");
        tabRegister.classList.add("active");
        tabLogin.classList.remove("active");
        indicator.classList.add("right");
        registerForm.classList.remove("hidden");
      } else if (mode === "otp") {
        authTabBar.classList.add("hidden");
        otpSection.classList.remove("hidden");
      } else if (mode === "forgot") {
        authTabBar.classList.add("hidden");
        forgotSection.classList.remove("hidden");
      }
    }

    tabLogin.addEventListener("click", () => switchAuthMode("login"));
    tabRegister.addEventListener("click", () => switchAuthMode("register"));

    // Toggle visibility password
    document.querySelectorAll(".toggle-pass-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const input = document.getElementById(btn.dataset.target);
        if (!input) return;
        input.type = input.type === "password" ? "text" : "password";
      });
    });

    // Sanitasi username saat mengetik
    const regUsername = document.getElementById("regUsername");
    regUsername.addEventListener("input", () => {
      regUsername.value = regUsername.value
        .toLowerCase()
        .replace(/[^a-z0-9._]/g, "");
    });

    // Email Autocorrect Detection
    const regEmail = document.getElementById("regEmail");
    const suggestBanner = document.getElementById("emailSuggestBanner");
    const suggestText = document.getElementById("emailSuggestText");
    const btnApplyFix = document.getElementById("btnApplyEmailFix");

    regEmail.addEventListener("input", () => {
      const fixed = checkEmailAutoCorrect(regEmail.value);
      if (fixed) {
        suggestText.textContent = fixed;
        suggestBanner.classList.remove("hidden");
      } else {
        suggestBanner.classList.add("hidden");
      }
    });

    btnApplyFix.addEventListener("click", () => {
      if (suggestText.textContent) {
        regEmail.value = suggestText.textContent;
        suggestBanner.classList.add("hidden");
      }
    });

    // Real-time Password Rules & Strength Meter
    const regPassword = document.getElementById("regPassword");
    const strengthFill = document.getElementById("strengthFill");
    const strengthLabel = document.getElementById("strengthLabel");

    regPassword.addEventListener("input", () => {
      const res = evaluatePassword(regPassword.value);
      document.getElementById("ruleUpper").classList.toggle("valid", res.hasUpper);
      document.getElementById("ruleLower").classList.toggle("valid", res.hasLower);
      document.getElementById("ruleNumber").classList.toggle("valid", res.hasNumber);
      document.getElementById("ruleLength").classList.toggle("valid", res.hasLength);

      if (!regPassword.value) {
        strengthFill.style.width = "0%";
        strengthLabel.textContent = "Belum diisi";
        strengthLabel.style.color = "var(--text-muted)";
      } else if (!res.isStrongEnough) {
        strengthFill.style.width = `${Math.max(25, res.score * 20)}%`;
        strengthFill.style.backgroundColor = "var(--accent-rose)";
        strengthLabel.textContent = "Lemah";
        strengthLabel.style.color = "var(--accent-rose)";
      } else if (res.score === 4) {
        strengthFill.style.width = "78%";
        strengthFill.style.backgroundColor = "var(--accent-amber)";
        strengthLabel.textContent = "Cukup Kuat";
        strengthLabel.style.color = "var(--accent-amber)";
      } else {
        strengthFill.style.width = "100%";
        strengthFill.style.backgroundColor = "var(--accent-emerald)";
        strengthLabel.textContent = "Sangat Kuat";
        strengthLabel.style.color = "var(--accent-emerald)";
      }
    });

    // SUBMIT 1: LOGIN
    loginForm.addEventListener("submit", (e) => {
      e.preventDefault();
      showAlert("loginErrorBox", "");

      const identifier = document.getElementById("loginIdentifier").value.trim().toLowerCase();
      const password = document.getElementById("loginPassword").value;

      if (!identifier || !password) {
        showAlert("loginErrorBox", "Masukkan email/username dan password Anda.");
        return;
      }

      window.FloidStore.signIn(identifier, password).then((res) => {
        if (res.error || !res.user) { showAlert("loginErrorBox", "Email/username atau password salah."); return; }
        window.FloidUI.toast(`Selamat datang kembali, ${res.user.name}!`, "success");
        loginForm.reset();
        onAuthenticated(res.user);
      });
    });

    // SUBMIT 2: REGISTER -> KIRIM OTP EMAILJS
    registerForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      showAlert("registerErrorBox", "");

      const name = document.getElementById("regName").value.trim();
      const username = regUsername.value.trim().toLowerCase();
      const email = regEmail.value.trim().toLowerCase();
      const password = regPassword.value;

      if (name.length < 2) {
        showAlert("registerErrorBox", "Nama tampilan minimal 2 karakter.");
        return;
      }
      if (username.length < 3) {
        showAlert("registerErrorBox", "Username minimal 3 karakter (huruf kecil, angka, titik, atau underscore).");
        return;
      }
      if (!isValidEmailFormat(email)) {
        showAlert("registerErrorBox", "Format email tidak valid. Periksa kembali alamat email Anda.");
        return;
      }
      if (window.FloidStore.getUserByEmail(email)) {
        showAlert("registerErrorBox", "Email ini sudah terdaftar. Silakan masuk ke akun Anda.");
        return;
      }
      if (window.FloidStore.getUserByUsername(username)) {
        showAlert("registerErrorBox", `Username @${username} sudah digunakan pengguna lain.`);
        return;
      }

      const passEval = evaluatePassword(password);
      if (!passEval.isStrongEnough) {
        showAlert(
          "registerErrorBox",
          "Peringatan: Password Anda terlalu lemah! Wajib mengandung minimal 1 huruf besar, 1 huruf kecil, 1 angka, dan panjang minimal 6 karakter."
        );
        return;
      }

      const btnSubmit = document.getElementById("btnRegisterSubmit");
      btnSubmit.disabled = true;

      try {
        const otpCode = window.FloidEmail.generateOtpCode();
        const sendResult = await window.FloidEmail.sendOtpEmail(
          email,
          name,
          otpCode,
          "Verifikasi Pendaftaran Akun FloidHub"
        );

        pendingRegistration = {
          name,
          username,
          email,
          password,
          otpCode,
          expiresAt: Date.now() + 5 * 60 * 1000
        };

        document.getElementById("otpTargetEmail").textContent = email;
        const noticeBox = document.getElementById("otpConfigNotice");
        if (!sendResult.sentViaEmailJS) {
          noticeBox.innerHTML = `Mode Pengujian Lokal (Kunci EmailJS di <code>js/config.js</code> belum diisi): Kode OTP Anda adalah <strong>${otpCode}</strong>`;
          noticeBox.classList.remove("hidden");
        } else {
          noticeBox.classList.add("hidden");
          window.FloidUI.toast("Kode OTP terkirim ke email Anda!", "success");
        }

        // Reset input kotak OTP
        document.querySelectorAll(".otp-digit").forEach((inp) => (inp.value = ""));
        switchAuthMode("otp");
        startResendTimer(60);
        document.querySelector(".otp-digit")?.focus();
      } catch (err) {
        console.error(err);
        showAlert(
          "registerErrorBox",
          "Gagal mengirim email OTP via EmailJS. Pastikan koneksi internet aktif dan konfigurasi EmailJS benar."
        );
      } finally {
        btnSubmit.disabled = false;
      }
    });

    // OTP Digit Auto-Focus & Paste
    const otpDigits = Array.from(document.querySelectorAll(".otp-digit"));
    otpDigits.forEach((input, idx) => {
      input.addEventListener("input", () => {
        input.value = input.value.replace(/[^0-9]/g, "").slice(0, 1);
        if (input.value && idx < otpDigits.length - 1) {
          otpDigits[idx + 1].focus();
        }
      });

      input.addEventListener("keydown", (e) => {
        if (e.key === "Backspace" && !input.value && idx > 0) {
          otpDigits[idx - 1].focus();
        }
      });

      input.addEventListener("paste", (e) => {
        e.preventDefault();
        const pasted = (e.clipboardData || window.clipboardData)
          .getData("text")
          .replace(/[^0-9]/g, "")
          .slice(0, 6);
        pasted.split("").forEach((char, i) => {
          if (otpDigits[i]) otpDigits[i].value = char;
        });
        const nextFocus = Math.min(pasted.length, otpDigits.length - 1);
        otpDigits[nextFocus]?.focus();
      });
    });

    // VERIFIKASI OTP & BUAT AKUN BARU
    document.getElementById("btnVerifyOtp").addEventListener("click", () => {
      showAlert("otpErrorBox", "");
      if (!pendingRegistration) {
        switchAuthMode("register");
        return;
      }

      const enteredCode = otpDigits.map((i) => i.value).join("");
      if (enteredCode.length < 6) {
        showAlert("otpErrorBox", "Masukkan 6 digit kode OTP yang dikirim ke email Anda.");
        return;
      }
      if (Date.now() > pendingRegistration.expiresAt) {
        showAlert("otpErrorBox", "Kode OTP sudah kedaluwarsa. Silakan kirim ulang kode baru.");
        return;
      }
      if (enteredCode !== pendingRegistration.otpCode) {
        showAlert("otpErrorBox", "Kode OTP salah. Periksa kembali kotak masuk atau folder spam email Anda.");
        return;
      }

      const pr = pendingRegistration;
      window.FloidStore.signUp(pr).then((r) => {
        if (r.error || (!r.user && !r.confirmationRequired)) { window.FloidUI.toast("Gagal membuat akun: " + (r.error || "coba lagi"), "error"); return; }
        clearInterval(otpInterval);
        pendingRegistration = null;
        registerForm.reset();
        if (r.confirmationRequired) {
          switchAuthMode("login");
          window.FloidUI.toast("Periksa email untuk mengonfirmasi akun, lalu masuk.", "success");
          return;
        }
        window.FloidUI.toast(`Akun berhasil dibuat! ID Akun Anda: ${r.user.accountId}`, "success");
        onAuthenticated(r.user);
      });
    });

    // Kirim Ulang OTP
    document.getElementById("btnResendOtp").addEventListener("click", async () => {
      if (!pendingRegistration) return;
      const newCode = window.FloidEmail.generateOtpCode();
      pendingRegistration.otpCode = newCode;
      pendingRegistration.expiresAt = Date.now() + 5 * 60 * 1000;

      const res = await window.FloidEmail.sendOtpEmail(
        pendingRegistration.email,
        pendingRegistration.name,
        newCode,
        "Kirim Ulang Kode Verifikasi FloidHub"
      );

      const noticeBox = document.getElementById("otpConfigNotice");
      if (!res.sentViaEmailJS) {
        noticeBox.innerHTML = `Mode Pengujian Lokal: Kode OTP baru Anda adalah <strong>${newCode}</strong>`;
        noticeBox.classList.remove("hidden");
      } else {
        window.FloidUI.toast("Kode OTP baru telah dikirim ke email Anda.", "success");
      }
      startResendTimer(60);
    });

    document.getElementById("btnCancelOtp").addEventListener("click", () => {
      clearInterval(otpInterval);
      pendingRegistration = null;
      switchAuthMode("register");
    });

    // FORGOT PASSWORD FLOW
    document.getElementById("btnOpenForgot").addEventListener("click", () => {
      document.getElementById("forgotStep1").classList.remove("hidden");
      document.getElementById("forgotStep2").classList.add("hidden");
      switchAuthMode("forgot");
    });

    document.getElementById("btnBackToLogin").addEventListener("click", () => {
      pendingForgot = null;
      switchAuthMode("login");
    });

    document.getElementById("btnSendForgotOtp").addEventListener("click", async () => {
      showAlert("forgotErrorBox", "");
      const email = document.getElementById("forgotEmailInput").value.trim().toLowerCase();
      const user = window.FloidStore.getUserByEmail(email);

      if (!user) {
        showAlert("forgotErrorBox", "Email tidak ditemukan di sistem FloidHub.");
        return;
      }

      const otpCode = window.FloidEmail.generateOtpCode();
      const res = await window.FloidEmail.sendOtpEmail(
        user.email,
        user.name,
        otpCode,
        "Reset Password Akun FloidHub"
      );

      pendingForgot = { uid: user.uid, otpCode };
      const notice = document.getElementById("forgotConfigNotice");
      if (!res.sentViaEmailJS) {
        notice.innerHTML = `Mode Pengujian Lokal: Kode OTP reset Anda adalah <strong>${otpCode}</strong>`;
        notice.classList.remove("hidden");
      } else {
        notice.classList.add("hidden");
        window.FloidUI.toast("Kode OTP reset password dikirim ke email Anda.", "success");
      }

      document.getElementById("forgotStep1").classList.add("hidden");
      document.getElementById("forgotStep2").classList.remove("hidden");
    });

    document.getElementById("btnConfirmForgotReset").addEventListener("click", () => {
      showAlert("forgotErrorBox", "");
      if (!pendingForgot) return;

      const enteredOtp = document.getElementById("forgotOtpInput").value.trim();
      const newPass = document.getElementById("forgotNewPassInput").value;

      if (enteredOtp !== pendingForgot.otpCode) {
        showAlert("forgotErrorBox", "Kode OTP reset password tidak sesuai.");
        return;
      }

      const passEval = evaluatePassword(newPass);
      if (!passEval.isStrongEnough) {
        showAlert(
          "forgotErrorBox",
          "Password baru terlalu lemah! Wajib mengandung huruf besar, huruf kecil, dan angka (min. 6 karakter)."
        );
        return;
      }

      const users = window.FloidStore.getUsers();
      const idx = users.findIndex((u) => u.uid === pendingForgot.uid);
      if (idx !== -1) {
        users[idx].password = newPass;
        window.FloidStore.saveUsers(users);
      }

      pendingForgot = null;
      document.getElementById("forgotEmailInput").value = "";
      document.getElementById("forgotOtpInput").value = "";
      document.getElementById("forgotNewPassInput").value = "";

      window.FloidUI.toast("Password berhasil diperbarui! Silakan masuk.", "success");
      switchAuthMode("login");
    });
  }

  return {
    initAuthEvents,
    evaluatePassword,
    isValidEmailFormat
  };
})();
