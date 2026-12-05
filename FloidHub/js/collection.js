window.FloidCollection = (() => {
  const store = window.FloidStore;
  const ui = window.FloidUI;
  const { items, poolIds, eventIds } = window.FloidCatalog;
  const byId = (id) => document.getElementById(id);
  const number = (value) => Number(value || 0).toLocaleString("id-ID");
  const itemKind = (kind) => kind === "frame" ? "Border" : "Badge";
  const isOpen = (id) => !byId(id).classList.contains("hidden");
  const roleBadges = (user) => [...(user.isDeveloper ? ["developer"] : []), ...(user.isExecutive ? ["executive"] : [])];

  let equipmentUserId;
  let equipmentTab = "frame";
  let selectedItem;
  let equipmentState;
  let equipmentError = "";
  let equipping = false;
  let equipmentVisit = 0;

  function isEquipped(user, key) {
    return key === (equipmentTab === "frame" ? user.equippedFrame || "none" : ui.activeBadge(user));
  }

  function canEquip(user, key) {
    return key === "none" || roleBadges(user).includes(key) || equipmentState?.owned.includes(key);
  }

  function badgeSample(user, key) {
    return key === "none"
      ? '<span class="equipment-no-badge" aria-hidden="true">–</span>'
      : ui.renderDevBadge({ ...user, equippedBadge: key, plus: null }, false);
  }

  function renderEquipment() {
    const user = store.getUserById(equipmentUserId);
    if (!user) return;
    const own = user.uid === store.getCurrentUser()?.uid;
    const frame = equipmentTab === "frame";
    const active = frame ? user.equippedFrame || "none" : ui.activeBadge(user);
    const legacy = frame ? "ember" : "starboy";
    const keys = ["none", ...(frame ? [] : [...roleBadges(user), ...eventIds]),
      ...(equipmentState?.owned.includes(legacy) || active === legacy ? [legacy] : []),
      ...poolIds[equipmentTab]];
    if (!selectedItem || (own && !keys.includes(selectedItem))) selectedItem = active;
    const info = items[selectedItem];
    const owned = own && canEquip(user, selectedItem);
    const installed = own && isEquipped(user, selectedItem);
    const preview = (key) => frame
      ? ui.renderAvatar({ ...user, equippedFrame: key }, "equipment-avatar")
      : badgeSample(user, key);

    byId("equipmentTitle").textContent = own ? "Equipment" : "Informasi badge";
    byId("equipmentTabs").classList.toggle("hidden", !own);
    byId("plusEquipment").classList.toggle("hidden", !own);
    byId("equipmentTabs").querySelectorAll("button").forEach((tab) => {
      const activeTab = tab.dataset.equipmentTab === equipmentTab;
      tab.classList.toggle("active", activeTab);
      tab.setAttribute("aria-pressed", String(activeTab));
    });
    const list = byId("equipmentList");
    list.classList.toggle("hidden", !own);
    list.innerHTML = own ? keys.map((key) => {
      const name = items[key]?.name || (frame ? "Tanpa border" : "Tanpa badge");
      const status = isEquipped(user, key) ? "Terpasang" : !equipmentState && items[key]?.pool
        ? "Memuat…" : canEquip(user, key) ? "Dimiliki" : "Terkunci";
      return `<button type="button" class="equipment-option ${status === "Terkunci" ? "locked" : ""}"
        data-equipment-item="${key}" aria-pressed="${key === selectedItem}">
        <span class="equipment-tile-preview">${preview(key)}</span><strong>${name}</strong><small>${status}</small>
      </button>`;
    }).join("") : "";

    const tier = info?.tier || "Common";
    const details = byId("equipmentDetails");
    details.className = `equipment-details${info?.absolute ? " role-card role-" + selectedItem : ""}`;
    const name = info?.name || (frame ? "Tanpa border" : "Tanpa badge");
    details.innerHTML = `
      ${info?.absolute ? `<div class="role-art" aria-hidden="true"><span class="role-crest"></span></div>` : ""}
      <div class="equipment-detail-row">
        ${info?.absolute ? "" : `<div class="equipment-detail-preview">${preview(selectedItem)}</div>`}
        <div><h4>${name}</h4>
          ${info?.absolute ? '<p class="role-tier">Absolute Being <strong aria-label="Infinity">∞</strong></p>'
            : info ? `<p class="${tier.toLowerCase()}-tier">${tier}</p>` : ""}
          ${info ? `<p class="equipment-description">${info.description}</p>` : ""}
        </div>
      </div>
      ${equipmentError ? `<p class="shop-status" role="status">${ui.escapeHTML(equipmentError)}</p>
        <button type="button" class="btn-secondary-sm" data-collection-reload>Coba lagi</button>` : ""}
      ${own && owned ? `<button type="button" id="equipItem" class="btn-secondary-sm" ${installed || equipping ? "disabled" : ""}>
        ${installed ? "Terpasang" : "Pakai"}
      </button>` : own && equipmentState && info?.pool ? '<button type="button" class="btn-secondary-sm" data-collection-shop>Cari di Toko</button>' : ""}
    `;
  }

  async function loadEquipment() {
    const visit = ++equipmentVisit;
    const uid = equipmentUserId;
    try {
      const state = await store.getGachaState();
      if (visit !== equipmentVisit || store.getCurrentUser()?.uid !== uid) return;
      equipmentState = state;
      equipmentError = "";
    } catch {
      if (visit !== equipmentVisit || store.getCurrentUser()?.uid !== uid) return;
      equipmentError = "Koleksi gagal dimuat.";
    }
    if (isOpen("equipmentModal")) renderEquipment();
  }

  function openEquipment(uid, item) {
    const target = store.getUserById(uid);
    if (!target) return;
    equipmentVisit++;
    equipmentUserId = uid;
    selectedItem = item || null;
    equipmentError = "";
    equipmentState = null;
    equipmentTab = item || uid !== store.getCurrentUser()?.uid ? "badge" : "frame";
    renderEquipment();
    byId("equipmentModal").classList.remove("hidden");
    byId("equipmentTitle").parentElement.querySelector("button").focus({ preventScroll: true });
    if (uid === store.getCurrentUser()?.uid) void loadEquipment();
  }

  async function equipSelectedItem(button) {
    const user = store.getCurrentUser();
    if (!user || user.uid !== equipmentUserId || equipping || !canEquip(user, selectedItem)) return;
    const isFrame = equipmentTab === "frame";
    const badge = isFrame ? ui.activeBadge(user) : selectedItem;
    const frame = isFrame ? (selectedItem === "none" ? null : selectedItem) : user.equippedFrame || null;
    equipping = button.disabled = true;
    try {
      await store.setEquipment(badge, frame);
      ui.toast("Equipment diperbarui.", "success");
    } catch (error) {
      ui.toast(error.message, "error");
    } finally {
      equipping = false;
      if (isOpen("equipmentModal")) renderEquipment();
    }
  }

  let shopState;
  let shopUid;
  let shopVisit = 0;
  let inProgress = false;
  let status = "";
  let pendingPull = null;
  const pendingKey = (uid) => `floidhub-pending-pull-${uid}`;

  function readPending(uid) {
    try {
      const value = JSON.parse(sessionStorage.getItem(pendingKey(uid)));
      if (value && [1, 10].includes(value.count) && typeof value.id === "string") return value;
    } catch {
      // History remains available from the server if session storage is unavailable.
    }
    return null;
  }

  function rememberPending(uid, value) {
    try {
      if (value) sessionStorage.setItem(pendingKey(uid), JSON.stringify(value));
      else sessionStorage.removeItem(pendingKey(uid));
    } catch {
      // Keep the active request in memory for retry.
    }
  }

  function renderResults(user, result, reveal) {
    const celebration = byId("frameCelebration");
    const frames = reveal ? result?.rolls?.filter((roll) => roll.kind === "frame") || [] : [];
    celebration.classList.toggle("hidden", !frames.length);
    celebration.classList.toggle("legendary-celebration", frames.some(({ itemId }) => items[itemId]?.tier === "Legendary"));
    celebration.classList.toggle("epic-celebration", frames.some(({ itemId }) => items[itemId]?.tier === "Epic"));
    celebration.innerHTML = frames.length ? `<span class="celebration-rings" aria-hidden="true"></span>
      <h4>Congratulations!</h4><p>Border baru masuk koleksi.</p>
      <div class="celebration-frames">${frames.map(({ itemId }) => `<div>
        ${ui.renderAvatar({ ...user, equippedFrame: itemId }, "equipment-avatar")}
        <strong>${items[itemId].name}</strong>
      </div>`).join("")}</div>` : "";
    const section = byId("shopResultsSection");
    section.classList.toggle("hidden", !result?.rolls?.length);
    if (!result?.rolls?.length) return;
    const coins = result.rolls.reduce((total, roll) => total + (roll.kind === "coin" ? roll.coins ?? 1 : 0), 0);
    const unlocks = result.rolls.filter((roll) => roll.kind !== "coin").length;
    byId("shopResultSummary").textContent = `+${coins} koin · ${unlocks} item baru`;
    const container = byId("shopResults");
    container.classList.toggle("reveal", reveal);
    container.innerHTML = result.rolls.map((roll, index) => {
      const item = items[roll.itemId];
      const duplicate = items[roll.duplicateItemId];
      const detail = item ? itemKind(roll.kind) + (item.tier && item.tier !== "Common" ? ` ${item.tier}` : "")
        : duplicate ? `Duplikat ${duplicate.name}` : "Koin";
      return `<div class="shop-prize ${item ? "is-unlock" : ""} ${item?.tier === "Legendary" ? "legendary-prize" : item?.tier === "Epic" ? "epic-prize" : ""}" style="--prize-delay:${index * 75}ms">
        ${item?.art || item?.tier === "Legendary" ? ui.renderAvatar({ ...user, equippedFrame: roll.itemId }, "equipment-avatar")
          : item ? `<span class="prize-mark" style="--prize-color:${item.color}">${item.symbol || "○"}</span>` : ui.coinIcon}
        <strong>${item?.name || `${roll.coins ?? 1} koin`}</strong>
        <small>${detail}</small>
        ${roll.guaranteed ? '<span class="prize-guaranteed">Jaminan Rare</span>' : ""}
      </div>`;
    }).join("");
  }

  function renderShop({ pulled } = {}) {
    const me = store.getCurrentUser();
    if (!me || shopUid !== me.uid) return;
    const balance = shopState?.balance ?? me.coinBalance;
    const daily=window.FloidPlus.active(me)?10:5;
    byId("openQuest").querySelector("small").textContent=`${daily} quest harian · ${daily} koin per quest`;
    byId("shopBalance").innerHTML = `${ui.coinIcon}<b>${number(balance)}</b><span class="sr-only"> koin</span>`;
    const actions = byId("shopActions");
    if (pendingPull) {
      actions.innerHTML = `<button type="button" class="pull-button pull-gold pull-retry" data-pull="${pendingPull.count}" ${inProgress ? "disabled" : ""}>
        <strong>${inProgress ? "Memutar brankas…" : `Lanjutkan pull ${pendingPull.count}×`}</strong>
        <small>${inProgress ? "Mengambil hasil dari server" : "Gunakan permintaan sebelumnya"}</small>
      </button>`;
    } else if (!shopState) {
      actions.innerHTML = `<button type="button" class="pull-button pull-retry" id="shopRetry" ${inProgress ? "disabled" : ""}>
        ${inProgress || !status ? "Memuat toko…" : "Muat ulang toko"}
      </button>`;
    } else {
      const intro = shopState.introAvailable;
      const price = intro ? 90 : 100;
      actions.innerHTML = `
        <button type="button" class="pull-button" data-pull="1" ${inProgress ? "disabled" : ""}><strong>Pull 1×</strong><small>${ui.coinIcon} 10 koin</small></button>
        <button type="button" class="pull-button pull-gold" data-pull="10" ${inProgress ? "disabled" : ""}>
          <strong>Pull 10×${intro ? '<span class="pull-offer">−10%</span>' : ""}</strong>
          <small>${ui.coinIcon} ${intro ? "<s>100</s> " : ""}${price} koin</small>
        </button>`;
    }
    const pity = shopState?.rareMisses;
    byId("shopPity").classList.toggle("hidden", !Number.isInteger(pity));
    byId("pityMeter").value = pity ?? 0;
    byId("pityCount").textContent = `${pity ?? 0}/20`;
    byId("shopStatus").textContent = status || (shopState?.introAvailable ? "Paket 10× pertama seharga 90 koin." : "");
    byId("openQuest").disabled = inProgress || claimingQuest;
    byId("shopRedeem").disabled = inProgress || me.redeemableLikes < 1;
    byId("shopExchangeHint").textContent = `${number(me.redeemableLikes)} like siap ditukar · 1 like = 1 koin`;
    renderResults(me, pulled ?? shopState?.lastPull, Boolean(pulled));
  }

  async function updateShop(visit = shopVisit, uid = shopUid) {
    const state = await store.getGachaState();
    if (shopVisit === visit && store.getCurrentUser()?.uid === uid) shopState = state;
  }

  async function openShop() {
    const user = store.getCurrentUser();
    if (!user) return;
    const visit = ++shopVisit;
    if (shopUid !== user.uid) {
      shopState = null;
      pendingPull = readPending(user.uid);
      inProgress = false;
    }
    shopUid = user.uid;
    status = "";
    byId("shopModal").classList.remove("hidden");
    byId("shopModal").querySelector(".shop-content").scrollTop = 0;
    byId("shopModal").querySelector("[data-close-modal]").focus({ preventScroll: true });
    renderShop();
    try {
      await updateShop(visit, user.uid);
    } catch {
      if (visit === shopVisit) status = "Toko gagal dimuat. Coba lagi.";
    }
    if (visit === shopVisit && isOpen("shopModal") && !inProgress) renderShop();
  }

  async function buyPull(count) {
    const user = store.getCurrentUser();
    if (!user || user.uid !== shopUid || inProgress || ![1,10].includes(count)) return;
    const uid = user.uid;
    const prev = pendingPull;
    if (!prev && !shopState) return;
    const price = count === 1 ? 10 : shopState?.introAvailable ? 90 : 100;
    if (!prev && shopState.balance < price) {
      status = `Butuh ${number(price - shopState.balance)} koin lagi.`;
      renderShop();
      return;
    }
    const request = prev || { count, id: crypto.randomUUID() };
    pendingPull = request;
    rememberPending(uid, request);
    inProgress = true;
    status = "";
    const hero = byId("shopHero");
    hero.classList.add("charging");
    renderShop();

    let result;
    try {
      result = await store.pullGacha(request.count, request.id);
      rememberPending(uid, null);
      if (uid !== shopUid || uid !== store.getCurrentUser()?.uid) return;
      pendingPull = null;
      hero.classList.replace("charging", "unlocking");
      if (isOpen("shopModal") && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        await new Promise((resolve) => setTimeout(resolve, 730));
      }
      if (uid !== shopUid || uid !== store.getCurrentUser()?.uid) return;
      shopState = {
        ...shopState, lastPull: result, balance: result.balanceAfter,
        introAvailable: result.introAvailable, rareMisses: result.rareMisses
      };
      status = `Pull selesai · ${number(result.cost)} koin digunakan.`;
      await Promise.allSettled([updateShop(), store.refresh("users")]);
      if (isOpen("equipmentModal") && equipmentUserId === uid) void loadEquipment();
    } catch (error) {
      if (uid !== shopUid || uid !== store.getCurrentUser()?.uid) return;
      if (error.code === "22023" || error.code === "P0001") {
        pendingPull = null;
        rememberPending(uid, null);
        status = error.message;
        await updateShop().catch(() => {});
      } else {
        status = "Hasil belum diterima. Lanjutkan pull untuk mengambil hasil yang sama.";
      }
    } finally {
      if (uid === shopUid) {
        inProgress = false;
        hero.classList.remove("charging", "unlocking");
        if (isOpen("shopModal")) {
          renderShop({ pulled: result });
          if (result) byId(result.rolls.some((roll) => roll.kind === "frame") ? "frameCelebration" : "shopResultsSection").scrollIntoView({
            behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
            block: "start"
          });
        }
      }
    }
  }

  async function redeemCoins() {
    if (inProgress || (store.getCurrentUser()?.redeemableLikes || 0) < 1) return;
    inProgress = true;
    status = "";
    renderShop();
    try {
      await store.redeemLikeCoins();
      await updateShop();
      status = "Like berhasil ditukar menjadi koin.";
    } catch (error) {
      status = error.message;
    } finally {
      inProgress = false;
      if (isOpen("shopModal")) renderShop();
    }
  }

  let questVisit = 0;
  let questState;
  let claimingQuest = false;

  const questLabels = {
    like:"Beri like pertama pada postingan pengguna lain",comment:"Komentari postingan pengguna lain",
    post:"Publikasikan postingan",repost:"Repost kiriman pengguna lain",follow:"Ikuti pengguna lain",
    wave:"Kirim satu sapaan",global:"Kirim pesan di Chat Global",story:"Bagikan Story",video:"Publikasikan video",dm:"Kirim pesan pribadi",group:"Kirim pesan di grup",photo:"Kirim foto di chat",sticker:"Kirim stiker di chat"
  };

  function renderQuest(message = "") {
    byId("questBalance").innerHTML = `${ui.coinIcon}<b>${number(shopState?.balance ?? store.getCurrentUser()?.coinBalance)}</b>`;
    byId("questStatus").textContent = message;
    const reward=window.FloidPlus.active()?10:5;
    byId("questList").innerHTML = (questState || []).map(({mission,progress,claimed}) => `<article class="quest-card">
      <div class="quest-card-heading"><strong>${questLabels[mission]}</strong><span>+${reward} koin</span></div>
      <progress value="${progress > 0 || claimed ? 1 : 0}" max="1" aria-label="Progres quest"></progress>
      <button type="button" class="btn-secondary-sm quest-claim ${claimed?"is-claimed":"gold-action"}" data-mission="${mission}" ${claimingQuest || claimed || progress<1 ? "disabled" : ""}>
        ${claimed ? "Sudah diklaim" : progress>0 ? `Klaim ${reward} koin` : "Belum selesai"}</button>
    </article>`).join("");
  }

  async function openQuest() {
    const uid = store.getCurrentSessionUid();
    if (!uid || inProgress || claimingQuest) return;
    const visit = ++questVisit;
    byId("shopModal").classList.add("hidden");
    byId("questModal").classList.remove("hidden");
    byId("questBack").focus();
    byId("questRetry").classList.add("hidden");
    questState = null;
    renderQuest("Memuat progres…");
    try {
      const data = await store.getDailyQuest();
      if (visit !== questVisit || !isOpen("questModal") || uid !== store.getCurrentSessionUid()) return;
      questState = data;
      renderQuest();
    } catch (error) {
      if (visit === questVisit && isOpen("questModal")) {
        renderQuest(error.message);
        byId("questRetry").classList.remove("hidden");
      }
    }
  }

  function closeQuest(showShop) {
    ++questVisit;
    byId("questModal").classList.add("hidden");
    if (showShop) {
      byId("shopModal").classList.remove("hidden");
      renderShop();
      byId("openQuest").focus();
    } else {
      byId("equipmentModal").classList.add("hidden");
      document.querySelector('[data-tab="home"]').click();
    }
  }

  async function handleQuestAction(event) {
    const id = event.target.closest("[data-mission]")?.dataset.mission;
    if (!id || claimingQuest) return;
    const uid = store.getCurrentSessionUid();
    claimingQuest = true;
    renderQuest();
    let message = "";
    try {
      const balance = await store.claimDailyQuest(id);
      if (uid !== store.getCurrentSessionUid()) return;
      const claimed = questState.find((row)=>row.mission===id);
      if (claimed) claimed.claimed=true;
      if (shopState) shopState.balance = balance;
      await Promise.allSettled([store.refresh("users"), updateShop()]);
      message = "Hadiah quest masuk ke saldo.";
    } catch (error) {
      message = error.message;
      try { questState = await store.getDailyQuest(); } catch {}
    } finally {
      claimingQuest = false;
      if (uid===store.getCurrentSessionUid()) {
        if (isOpen("questModal")) renderQuest(message);
        if (isOpen("shopModal")) renderShop();
      }
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    window.FloidPlus.equipment();
    byId("equipmentTabs").onclick = (event) => {
      const tab = event.target.closest("[data-equipment-tab]");
      if (!tab || equipping) return;
      equipmentTab = tab.dataset.equipmentTab;
      selectedItem = null;
      renderEquipment();
    };
    byId("equipmentList").onclick = (event) => {
      const button = event.target.closest("[data-equipment-item]");
      if (!button || equipping) return;
      selectedItem = button.dataset.equipmentItem;
      renderEquipment();
      byId("equipmentList").querySelector(`[data-equipment-item="${selectedItem}"]`).focus({ preventScroll: true });
    };
    byId("equipmentDetails").onclick = (event) => {
      const button = event.target.closest("button");
      if (button?.id === "equipItem") void equipSelectedItem(button);
      if (button?.hasAttribute("data-collection-shop")) void openShop();
      if (button?.hasAttribute("data-collection-reload")) void loadEquipment();
    };
    byId("shopActions").onclick = (event) => {
      const button = event.target.closest("button");
      if (button?.id === "shopRetry") void openShop();
      if (button?.dataset.pull) void buyPull(Number(button.dataset.pull));
    };
    byId("shopRedeem").onclick = redeemCoins;
    byId("openQuest").onclick = openQuest;
    byId("questBack").onclick = () => closeQuest(true);
    byId("questList").onclick = handleQuestAction;
    byId("questRetry").onclick = openQuest;
    byId("questGoFeed").onclick = () => closeQuest(false);
  });

  return { openEquipment, openShop };
})();
