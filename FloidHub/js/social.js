window.FloidSocial = (() => {
  const store = window.FloidStore;
  const ui = window.FloidUI;
  const byId = (id) => document.getElementById(id);
  const esc = ui.escapeHTML;
  const defaults = { discoverable: true, radar: false, footprints: false };
  let state;
  let owner;
  let revision = 0;
  let expiryTimer;
  let selected = new Set();
  let waveBusy = false;

  function renderRadar() {
    clearTimeout(expiryTimer);
    const now = Date.now();
    const active = (state?.radar || []).filter((event) => Date.parse(event.expires) > now);
    for (const node of document.querySelectorAll("[data-radar]")) {
      const event = active.find(({ actor }) => actor === node.dataset.radar);
      node.textContent = !event ? "" : event.kind === "visit"
        ? "Lagi mampir ke profilmu" : "Sempat ngetik pesan lalu dihapus…";
      node.classList.toggle("hidden", !event);
    }
    if (active.length) {
      expiryTimer = setTimeout(renderRadar, Math.min(...active.map(({ expires }) => Date.parse(expires) - now)) + 20);
    }
  }

  function render() {
    const users = (state?.online || []).map(store.getUserById).filter(Boolean);
    byId("waveList").textContent = `${(state?.online || []).length} online`;
    byId("randomWave").disabled = waveBusy || users.every((user) => selected.has(user.uid));

    const names = (state?.visitors || []).map(store.getUserById).filter(Boolean);
    const notice = byId("footprintNotice");
    const total = state?.visits || 0;
    const anonymous = total - names.length;
    notice.classList.toggle("hidden", !total);
    notice.innerHTML = total ? `<strong>${total} orang mampir ke profilmu dalam 24 jam terakhir.</strong>
      <p>${names.map((user) => '@' + esc(user.username)).join(", ")}
      ${anonymous > 0 ? `${names.length ? " · " : ""}${anonymous} anonim` : ""}</p>` : "";

    renderRadar();
  }

  async function refresh(heartbeat = false) {
    const uid = store.getCurrentSessionUid();
    if (!uid || document.hidden) return;
    if (owner !== uid) {
      owner = uid;
      state = null;
      selected = new Set();
      render();
    }
    const sequence = ++revision;
    try {
      const data = await store.socialRpc("state", { p_heartbeat: heartbeat });
      if (sequence !== revision || uid !== store.getCurrentSessionUid()) return;
      state = data;
      render();
    } catch {}
  }

  const signal = (target, kind) => store.socialRpc("signal", { p_target: target, p_kind: kind });

  function directChat(uid) {
    document.dispatchEvent(new CustomEvent("floidhub-direct-chat", { detail: uid }));
  }

  function fillPrefs() {
    for (const [key, value] of Object.entries(state?.prefs || defaults)) {
      byId("socialPrefs").querySelector(`[name="${key}"]`).checked = value;
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    document.addEventListener("click", async (event) => {
      const wave = event.target.closest("[data-wave], #randomWave");
      if (wave && !waveBusy) {
        const candidates = (state?.online || []).filter((uid) => store.getUserById(uid) && !selected.has(uid));
        const uid = wave.dataset.wave || candidates[Math.floor(Math.random() * candidates.length)];
        if (!uid) return;
        waveBusy = true;
        render();
        try {
          await store.socialRpc("wave", { p_target: uid });
          selected.add(uid);
          ui.toast("Sapaan terkirim 👋", "success");
        } catch (error) {
          ui.toast(error.message, "error");
          void refresh();
        } finally {
          waveBusy = false;
          render();
        }
      }
      const chat = event.target.closest("[data-wave-chat]");
      if (chat) directChat(chat.dataset.waveChat);
      if (event.target.closest("#btnTriggerSettings")) fillPrefs();
    });
    byId("saveSocialPrefs").addEventListener("click", async (event) => {
      const button = event.currentTarget;
      const args = Object.fromEntries([...byId("socialPrefs").querySelectorAll("input")].map(
        (field) => [`p_${field.name}`, field.checked]
      ));
      button.disabled = true;
      try {
        await store.socialRpc("preferences", args);
        await refresh();
        ui.toast("Privasi interaksi disimpan.", "success");
      } catch (error) {
        ui.toast(error.message, "error");
      } finally {
        button.disabled = false;
      }
    });
    store.onChange((key) => {
      if (key === "notifs" || key === "social") void refresh();
    });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) void refresh(true); });
    setInterval(() => void refresh(true), 20000);
  });

  return {
    refresh, renderRadar,
    visit: (uid) => { if (owner === store.getCurrentSessionUid() && (state?.prefs?.radar || state?.prefs?.footprints)) void signal(uid, "visit").catch(() => {}); },
    erased: (uid) => { if (owner === store.getCurrentSessionUid() && state?.prefs?.radar) void signal(uid, "erased").catch(() => {}); }
  };
})();
