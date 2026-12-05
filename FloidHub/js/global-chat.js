window.FloidGlobalChat = (() => {
  const store = window.FloidStore;
  const ui = window.FloidUI;
  const by = (id) => document.getElementById(id);
  const esc = ui.escapeHTML;
  const pageSize = 70;
  let session = 0;
  let owner;
  let firstId;
  let lastId;
  let loading = false;
  let requested = false;
  let sending = false;
  let preparing = false;
  let draft;
  let textRetry;
  let chosenKind;
  let previewUrl;
  let shelfRequest = 0;
  let saved = new Map();
  let hiddenIds = new Set();
  let mediaUrls = new Map();
  const savedBusy = new Set();
  const isOpen = () => owner === store.getCurrentSessionUid() && !by("globalChatModal").classList.contains("hidden");
  const message = (text) => { by("globalStatus").textContent = text; };

  async function mediaUrl(path) {
    const cached = mediaUrls.get(path);
    if (cached?.until > Date.now()) return cached.value;
    const entry = { until: Date.now() + 14 * 60 * 1000, value: store.getGlobalMedia(path) };
    mediaUrls.set(path, entry);
    if (mediaUrls.size > 180) mediaUrls.delete(mediaUrls.keys().next().value);
    try {
      return await entry.value;
    } catch (error) {
      if (mediaUrls.get(path) === entry) mediaUrls.delete(path);
      throw error;
    }
  }

  const mediaObserver = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      mediaObserver.unobserve(target);
      mediaUrl(target.dataset.globalMedia).then(
        (url) => { if (target.isConnected) target.src = url; },
        () => {
          if (!target.isConnected) return;
          target.alt = "Media belum dapat dimuat";
          target.addEventListener("click", () => mediaObserver.observe(target), { once: true });
        }
      );
    }
  });

  function watchImages(container) {
    container.querySelectorAll("img[data-global-media]:not([src])").forEach((image) => mediaObserver.observe(image));
  }

  function renderMessage(row) {
    const user = store.getUserById(row.sender_id);
    const own = row.sender_id === owner;
    const sticker = row.kind === "sticker" && !row.withdrawn;
    const active = sticker && saved.has(row.media_path);
    const time = new Date(row.created_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
    return `<article class="global-message${own ? " global-own" : ""}" data-global-id="${esc(row.id)}">
      ${ui.renderAvatar(user, "sm")}
      <div class="global-bubble">
        <div class="global-message-meta"><strong>${esc(user?.name || "Pengguna FloidHub")}</strong>
          <time datetime="${esc(row.created_at)}">${time}</time></div>
        ${row.withdrawn ? '<p class="withdrawn-note">Pesan ditarik</p>' : row.kind === "text" ? `<p>${esc(row.body)}</p>` :
          `<img class="global-attachment global-${sticker ? "sticker" : "photo"}" data-global-media="${esc(row.media_path)}" alt="${sticker ? "Stiker" : "Foto pesan"}" />`}
        ${sticker ? `<button type="button" class="link-btn" data-global-save="${esc(row.id)}"
          data-media-path="${esc(row.media_path)}" aria-pressed="${active}">${active ? "Tersimpan" : "Simpan stiker"}</button>` : ""}
        ${window.FloidV95.messageActions("global",row.id,own,!row.withdrawn)}
      </div></article>`;
  }

  function insertMessage(row) {
    if (row?.id == null) return;
    const container = by("globalMessages");
    const id = String(row.id);
    if (hiddenIds.has(id)) return;
    const current=container.querySelector(`[data-global-id="${CSS.escape(id)}"]`);
    if (current) {
      if(row.withdrawn && !current.querySelector(".withdrawn-note")) current.outerHTML=renderMessage(row);
      return;
    }
    container.querySelector(".global-empty")?.remove();
    const next = [...container.children].find((node) => Number(node.dataset.globalId) > Number(id));
    if (next) next.insertAdjacentHTML("beforebegin", renderMessage(row));
    else container.insertAdjacentHTML("beforeend", renderMessage(row));
  }

  async function loadMessages(older = false) {
    if (!isOpen()) return;
    if (loading) {
      if (!older) requested = true;
      return;
    }
    const visit = session;
    loading = true;
    const olderBtn = by("globalLoadOlder");
    olderBtn.disabled = true;
    try {
      const rows = await store.listGlobalMessages(older ? { before: firstId } : { after: lastId });
      if (visit !== session || !isOpen()) return;
      const pane = by("globalHistory");
      const beforeHeight = pane.scrollHeight;
      const beforeScroll = pane.scrollTop;
      const initialLoad = lastId === undefined;
      const nearBottom = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 80;
      if (lastId === undefined || older) {
        rows.reverse();
        olderBtn.classList.toggle("hidden", rows.length < pageSize);
      }
      if (!rows.length) {
        if (lastId === undefined) by("globalMessages").innerHTML = '<p class="global-empty">Belum ada pesan. Mulai dengan sapaan.</p>';
        else if (older) olderBtn.classList.add("hidden");
        return;
      }
      rows.forEach(insertMessage);
      const distance = pane.scrollHeight;
      if (older || firstId === undefined) firstId = rows[0].id;
      if (!older) lastId = rows.at(-1).id;
      watchImages(by("globalMessages"));
      if (older) pane.scrollTop = distance - beforeHeight + beforeScroll;
      else if (initialLoad || nearBottom) pane.scrollTop = pane.scrollHeight;
      if (!older && rows.length === pageSize && !initialLoad) requested = true;
    } catch {
      if (visit === session && isOpen()) message("Pesan belum dapat dimuat. Akan dicoba lagi.");
    } finally {
      if (visit === session) {
        loading = false;
        olderBtn.disabled = false;
        if (requested) {
          requested = false;
          void loadMessages();
        }
      }
    }
  }

  function updateSaveButtons() {
    for (const button of by("globalMessages").querySelectorAll("[data-global-save]")) {
      const active = saved.has(button.dataset.mediaPath);
      button.setAttribute("aria-pressed", String(active));
      button.textContent = active ? "Tersimpan" : "Simpan stiker";
      button.disabled = active || savedBusy.has(button.dataset.mediaPath);
    }
  }

  async function loadShelf() {
    const visit = session;
    const revision = ++shelfRequest;
    const rows = await store.listGlobalStickers();
    if (visit !== session || revision !== shelfRequest || !isOpen()) return;
    saved = new Map(rows.flatMap((row) => row.global_messages?.media_path ? [[row.global_messages.media_path, row.message_id]] : []));
    const shelf = by("globalStickers");
    shelf.innerHTML = saved.size ? [...saved].map(([path,id]) => `<div class="global-saved-tile">
      <button type="button" data-global-use="${esc(id)}" data-media-path="${esc(path)}" aria-label="Gunakan stiker">
        <img data-global-media="${esc(path)}" alt="" /></button>
      <button type="button" class="link-btn" data-global-remove="${esc(id)}" data-media-path="${esc(path)}">Hapus</button>
    </div>`).join("") : '<p class="global-empty">Belum ada stiker tersimpan.</p>';
    watchImages(shelf);
    updateSaveButtons();
  }

  function reportError(error) { if (isOpen()) message(error.message || "Terjadi kesalahan. Coba lagi."); }

  function clearPreview() {
    draft = null;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    by("globalPreviewImage").removeAttribute("src");
    by("globalPreview").classList.add("hidden");
    by("globalFile").value = "";
  }

  function showPreview(url, label) {
    const image = by("globalPreviewImage");
    if (url) image.src = url;
    by("globalAttachmentLabel").textContent = label;
    by("globalPreview").classList.remove("hidden");
  }

  function updateComposer() {
    by("globalForm").querySelectorAll("button,input").forEach((el) => { el.disabled = sending || preparing; });
    by("globalCancelMedia").disabled = sending || preparing;
  }

  function close() {
    if (by("globalChatModal").classList.contains("hidden")) return;
    session++;
    by("globalChatModal").classList.add("hidden");
    by("appShell").inert = false;
    document.body.classList.remove("global-room-open");
    by("openGlobalChat").focus({ preventScroll: true });
    mediaObserver.disconnect();
    clearPreview();
    owner = null;
  }

  function open() {
    const uid = store.getCurrentSessionUid();
    if (!uid || isOpen()) return;
    owner = uid;
    const visit=++session;
    hiddenIds=new Set();
    firstId = lastId = undefined;
    loading = requested = sending = preparing = false;
    textRetry = null;
    saved = new Map();
    mediaUrls = new Map();
    savedBusy.clear();
    by("globalMessages").innerHTML = "";
    by("globalStickers").innerHTML = "";
    by("globalInput").value = "";
    by("globalLoadOlder").classList.add("hidden");
    by("globalShelf").classList.add("hidden");
    by("globalShelfToggle").setAttribute("aria-expanded","false");
    message("");
    updateComposer();
    by("appShell").inert = true;
    document.body.classList.add("global-room-open");
    by("globalChatModal").classList.remove("hidden");
    by("closeGlobalChat").focus();
    void store.hiddenMessages("global").then((hidden)=>{
      if(visit===session){hiddenIds=hidden;for(const id of hidden)by("globalMessages").querySelector(`[data-global-id="${CSS.escape(id)}"]`)?.remove();}
    }).catch(reportError).finally(()=>{if(visit===session)void loadMessages();});
    void loadShelf().catch(reportError);
  }

  async function prepare(file) {
    if (!file || !isOpen() || sending || preparing) return;
    const visit = session;
    const kind = chosenKind;
    clearPreview();
    preparing = true;
    updateComposer();
    message("Menyiapkan lampiran…");
    let image;
    try {
      if (!file.type.startsWith("image/") || file.size > 20 * 1024 * 1024) {
        throw new Error("Pilih gambar berukuran maksimal 20 MB.");
      }
      image = await createImageBitmap(file);
      const scale = Math.min(1, (kind === "sticker" ? 256 : 1280) / Math.max(image.width,image.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", .79));
      if (visit !== session || !isOpen()) return;
      if (!blob || blob.type !== "image/webp" || blob.size > 1048576) throw new Error("Gambar belum bisa disiapkan. Coba gambar yang lebih kecil.");
      draft = { id: crypto.randomUUID(), kind, blob };
      previewUrl = URL.createObjectURL(blob);
      showPreview(previewUrl, kind === "sticker" ? "Stiker siap dikirim" : "Foto siap dikirim");
      message("");
    } catch (error) {
      if (visit === session) reportError(error);
    } finally {
      image?.close();
      if (visit === session) {
        preparing = false;
        updateComposer();
      }
    }
  }

  async function send(event) {
    event.preventDefault();
    if (!isOpen() || preparing || sending) return;
    const input = by("globalInput");
    const body = input.value.trim();
    if (!draft && !body) return;
    const visit = session;
    const pending = draft ?? (textRetry?.body === body ? textRetry : { id: crypto.randomUUID(), kind: "text", body });
    if (!draft) textRetry = pending;
    sending = true;
    updateComposer();
    message("Mengirim…");
    try {
      if(pending.kind==="text")window.FloidV95.guard(pending.body,"global");
      await store.sendGlobalMessage(pending);
      window.FloidV95.sound("send");
      if (visit !== session || !isOpen()) return;
      if (pending.kind === "text") input.value = "";
      clearPreview();
      textRetry = null;
      message("");
      void loadMessages();
    } catch (error) {
      if (visit === session) reportError(error);
    } finally {
      if (visit === session) {
        sending = false;
        updateComposer();
      }
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    by("openGlobalChat").onclick = open;
    by("closeGlobalChat").onclick = close;
    by("globalForm").onsubmit = send;
    by("globalLoadOlder").onclick = () => void loadMessages(true);
    by("globalCancelMedia").onclick = clearPreview;
    by("globalFile").onchange = (event) => void prepare(event.target.files[0]);
    by("globalShelfToggle").onclick = () => {
      const hidden = by("globalShelf").classList.toggle("hidden");
      by("globalShelfToggle").setAttribute("aria-expanded", String(!hidden));
      if (!hidden) void loadShelf().catch(reportError);
    };
    by("globalChatModal").addEventListener("click", async (event) => {
      if (event.target === by("globalChatModal")) { close(); return; }
      const pick = event.target.closest("[data-global-pick]");
      if (pick) {
        chosenKind = pick.dataset.globalPick;
        by("globalFile").click();
      }
      const use = event.target.closest("[data-global-use]");
      if (use && !sending && !preparing) {
        clearPreview();
        draft = { id: crypto.randomUUID(), kind: "sticker", savedId: use.dataset.globalUse };
        showPreview(use.querySelector("img").getAttribute("src"), "Stiker siap dikirim");
        by("globalShelfToggle").click();
      }
      const action = event.target.closest("[data-global-save],[data-global-remove]");
      if (!action) return;
      const path = action.dataset.mediaPath;
      if (savedBusy.has(path)) return;
      const visit = session;
      savedBusy.add(path);
      updateSaveButtons();
      try {
        await store.saveGlobalSticker(action.dataset.globalSave ?? action.dataset.globalRemove, Boolean(action.dataset.globalSave));
        if (visit === session) await loadShelf();
      } catch (error) {
        if (visit === session) reportError(error);
      } finally {
        if (visit === session) {
          savedBusy.delete(path);
          updateSaveButtons();
        }
      }
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && isOpen()) close();
    });
    store.onChange((key, row) => {
      if (key !== "globalChat" || !isOpen()) return;
      if (row && lastId !== undefined) {
        const pane = by("globalHistory");
        const nearBottom = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 80;
        insertMessage(row);
        watchImages(by("globalMessages"));
        if (nearBottom) pane.scrollTop = pane.scrollHeight;
      }
      void loadMessages();
    });
    setInterval(() => { if (!document.hidden && isOpen()) void loadMessages(); }, 15000);
  });

  function messageChanged(id,action) {
    if(!isOpen())return;
    const node=by("globalMessages").querySelector(`[data-global-id="${CSS.escape(String(id))}"]`);
    if(action==="hide"){
      hiddenIds.add(String(id));node?.remove();
    }else{
      const bubble=node?.querySelector(".global-bubble");
      bubble?.querySelectorAll("p,img,[data-global-save],.message-actions").forEach((element)=>element.remove());
      bubble?.insertAdjacentHTML("beforeend",'<p class="withdrawn-note">Pesan ditarik</p>');
      void loadShelf().catch(reportError);
    }
  }
  return { close,messageChanged };
})();
