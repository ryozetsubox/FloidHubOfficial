/** FloidHub — fitur tambahan: verified popup, tema, FPS, keamanan akun, online, ripple */
(function () {
  const S = () => window.FloidStore, $ = (s) => document.querySelector(s);
  const esc = (t) => window.FloidUI.escapeHTML(String(t));

  /* ---- Tema ---- */
  const setTheme = (t) => { document.documentElement.dataset.theme = t; localStorage.setItem("floid_theme", t); };
  setTheme(localStorage.getItem("floid_theme") || "dark");

  /* ---- Ripple saat tombol ditekan ---- */
  document.addEventListener("pointerdown", (e) => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const b = e.target.closest("button, .nav-tab-btn, .filter-pill"); if (!b) return;
    const r = b.getBoundingClientRect(), s = Math.max(r.width, r.height) * 2, el = document.createElement("span");
    el.className = "fl-ripple"; el.style.cssText = `width:${s}px;height:${s}px;left:${e.clientX - r.left - s / 2}px;top:${e.clientY - r.top - s / 2}px`;
    b.appendChild(el); setTimeout(() => el.remove(), 650);
  }, { passive: true });

  /* ---- Popup verified ---- */
  document.addEventListener("click", (e) => {
    const badge = e.target.closest(".verified-badge"); if (!badge) return;
    e.stopPropagation();
    const u = S().getUserById(badge.dataset.verifiedUid); if (!u) return;
    const when = new Date(u.verifiedAt || u.createdAt);
    const days = Math.max(0, Math.floor((Date.now() - when) / 86400000));
    const back = document.createElement("div"); back.className = "fl-pop-back";
    back.innerHTML = `<div class="fl-pop">
      <div style="display:flex;align-items:center;gap:8px"><span class="verified-badge verified-popup-icon">${badge.innerHTML}</span><h4 style="margin:0">Akun Terverifikasi</h4></div>
      <p><b>${esc(u.name)}</b> (@${esc(u.username)}) telah diverifikasi secara resmi oleh <b>FloidHub</b> sebagai akun asli dan terpercaya.</p>
      <div class="fl-row"><span>Diverifikasi pada</span><b>${when.toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" })}</b></div>
      <div class="fl-row"><span>Lama terverifikasi</span><b>${days < 1 ? "Hari ini" : days + " hari"}</b></div>
      <div class="fl-row"><span>Jenis akun</span><b>${u.isExecutive ? "Executive" : u.isDeveloper ? "Developer" : "Terverifikasi"}</b></div>
      <div class="fl-row"><span>ID Akun</span><b>${esc(u.accountId)}</b></div>
      <button class="fl-btn" style="width:100%;margin-top:12px;padding:11px;border-radius:12px;border:0;font-weight:800;color:#fff;background:var(--grad-primary)">Mengerti</button></div>`;
    back.setAttribute("role", "dialog");
    back.setAttribute("aria-modal", "true");
    back.setAttribute("aria-label", "Akun Terverifikasi");
    const close = () => { back.remove(); badge.focus(); };
    back.onclick = (ev) => { if (ev.target === back || ev.target.closest("button")) close(); };
    back.onkeydown = (ev) => { if (ev.key === "Escape") close(); };
    document.body.appendChild(back);
    back.querySelector("button").focus();
  }, true);
  document.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && e.target.matches("[data-verified-uid]")) {
      e.preventDefault();
      e.target.click();
    }
  });

  /* ---- Pengaturan: keamanan, privasi (online), tampilan ---- */
  function injectSettings() {
    const logout = $("#btnLogout"); if (!logout || $("#flExtra")) return;
    const me = S().getCurrentUser(); if (!me) return;
    const box = document.createElement("div"); box.id = "flExtra";
    box.innerHTML = `
      <div class="fl-set"><h5>🔐 Keamanan</h5>
        <input id="flOldPass" type="password" placeholder="Password lama" autocomplete="current-password">
        <input id="flNewPass" type="password" placeholder="Password baru (min. 8 karakter)" autocomplete="new-password">
        <button class="fl-btn" id="flSavePass">Ganti Password</button>
        <input id="flNewEmail" type="email" placeholder="Email baru" style="margin-top:12px">
        <button class="fl-btn" id="flSaveEmail">Ganti Email</button></div>
      <div class="fl-set"><h5>🕶️ Privasi</h5>
        <div class="fl-line"><span>Status Online</span><button class="fl-switch ${me.isOnline ? "on" : ""}" id="flOnline" aria-label="Online"></button></div></div>
      <div class="fl-set"><h5>🎨 Tampilan</h5>
        <div class="fl-line"><span>Mode Light</span><button class="fl-switch ${document.documentElement.dataset.theme === "light" ? "on" : ""}" id="flTheme" aria-label="Light mode"></button></div>
      </div>`;
    logout.parentNode.insertBefore(box, logout.previousElementSibling || logout);
    const T = window.FloidUI.toast;
    $("#flSavePass").onclick = async () => {
      const n = $("#flNewPass").value; if (n.length < 8 || !/[a-z]/.test(n) || !/[A-Z]/.test(n) || !/\d/.test(n)) return T("Password baru min. 8 karakter, huruf besar, kecil & angka.", "error");
      const r = await S().changePassword($("#flOldPass").value, n);
      if (r.error) return T(r.error, "error"); $("#flOldPass").value = $("#flNewPass").value = ""; T("Password berhasil diganti.", "success");
    };
    $("#flSaveEmail").onclick = async () => {
      const r = await S().changeEmail($("#flNewEmail").value.trim());
      r.error ? T(r.error, "error") : T("Email diperbarui. Cek inbox email baru untuk konfirmasi.", "success");
    };
    $("#flOnline").onclick = (e) => { const on = e.currentTarget.classList.toggle("on"); S().setOnline(on); T(on ? "Kamu terlihat Online" : "Kamu terlihat Offline"); };
    $("#flTheme").onclick = (e) => setTheme(e.currentTarget.classList.toggle("on") ? "light" : "dark");
  }

  document.addEventListener("DOMContentLoaded", () => {
    document.addEventListener("click", (e) => { if (e.target.closest("#btnTriggerSettings")) injectSettings(); });
    window.addEventListener("beforeunload", () => { const m = S().getCurrentUser(); if (m && m.isOnline) S().setOnline(false); });
  });
})();
