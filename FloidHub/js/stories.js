/* FloidHub — Story di beranda, kompresi media, dan pemutar. */
window.FloidStories = (function () {
  const store = window.FloidStore, ui = window.FloidUI;
  const byId = (id) => document.getElementById(id);
  const maxOutputBytes = 12 * 1024 * 1024;
  const maxSourceBytes = 120 * 1024 * 1024;
  const acceptedVideoTypes = ["video/mp4", "video/webm"];
  const emojis = ["❤️", "🔥", "😂", "😍", "👏", "😮"];
  const uploadHint = "Video 20–30 detik, hingga 60 detik dengan FloidHub+. Story tayang selama 24 jam.";
  let sequence = [], index = -1, generation = 0, media = null, playing = false;
  let elapsed = 0, lastTick = 0, paused = false, muted = true, hasLoaded = false;
  let previewUrl, railSignature, expiryTimer;
  let uploadSession = null;

  const isActive = (story) => Date.parse(story.expires_at) > Date.now();

  function renderRail() {
    const rail = byId("storyRail"), me = store.getCurrentUser();
    if (!rail || !me) return;
    const groups = new Map();
    const stories = store.getStories().filter(isActive);
    for (const story of stories) {
      const author = store.getUserById(story.author_id);
      if (!author) continue;
      if (!groups.has(author.uid)) groups.set(author.uid, { author, stories: [] });
      groups.get(author.uid).stories.push(story);
    }
    const ordered = [...groups.values()].sort((a, b) => Number(b.author.uid === me.uid) - Number(a.author.uid === me.uid));
    const signature = JSON.stringify([me.uid, me.avatarUrl, me.name, ordered.map(({ author, stories }) =>
      [author.uid, author.avatarUrl, author.name, author.username, stories.map((s) => [s.id, s.seen])])]);
    clearTimeout(expiryTimer);
    if (stories.length) {
      const nearest = stories.reduce((minimum, story) => Math.min(minimum, Date.parse(story.expires_at)), Infinity);
      expiryTimer = setTimeout(renderRail, Math.max(100, nearest - Date.now() + 100));
    }
    if (railSignature === signature) return;
    railSignature = signature;
    rail.innerHTML = `
      <button type="button" id="btnAddStory" class="story-tile">
        <span class="story-ring story-ring-add">${ui.renderAvatar(me, "md")}<b aria-hidden="true">+</b></span>
        <span>Tambah Story</span>
      </button>
      ${ordered.map(({ author, stories }) => {
        const own = author.uid === me.uid;
        const unseen = own ? undefined : stories.find((s) => !s.seen);
        return `<button type="button" class="story-tile" data-story-open="${ui.escapeHTML((unseen || stories[0]).id)}">
          <span class="story-ring ${!own && !unseen ? "story-ring-seen" : ""}">${ui.renderAvatar(author, "md")}</span>
          <span>${own ? "Story Anda" : ui.escapeHTML(author.username)}</span>
        </button>`;
      }).join("")}`;
  }

  function waitFor(target, name, signal, timeout = 15000) {
    return new Promise((resolve, reject) => {
      function done(error) {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        target.removeEventListener(name, ready);
        target.removeEventListener("error", failed);
        error ? reject(error) : resolve();
      }
      const ready = () => done();
      const failed = () => done(new Error("Format media ini tidak bisa dibaca oleh browser."));
      const abort = () => done(signal.reason);
      const timer = setTimeout(failed, timeout);
      target.addEventListener(name, ready, { once: true });
      target.addEventListener("error", failed, { once: true });
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
    });
  }

  function resize(width, height, max) {
    const scale = Math.min(1, max / Math.max(width, height));
    return [width, height].map((value) => Math.max(2, Math.round(value * scale / 2) * 2));
  }

  async function preparePhoto(url, signal) {
    const image = new Image();
    const loaded = waitFor(image, "load", signal);
    image.src = url;
    await loaded;
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = resize(image.naturalWidth,image.naturalHeight,1080);
    window.FloidV95.paintPhoto(canvas,image,document.getElementById("storyPhotoEffect").value);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", .82));
    if (!blob || blob.size>maxOutputBytes) throw new Error("Foto gagal diproses atau melebihi 12 MB.");
    return { blob, kind: "photo", durationSeconds: 6 };
  }

  async function compressVideo(video, signal, status, audioContext) {
    const choices = [
      "video/mp4;codecs=avc1.42001f,mp4a.40.2", "video/mp4",
      "video/webm;codecs=vp8,opus", "video/webm;codecs=vp9,opus", "video/webm"
    ];
    const format = choices.find((type) => window.MediaRecorder?.isTypeSupported(type));
    const canvas = document.createElement("canvas");
    if (!format || !canvas.captureStream || !audioContext) {
      throw new Error("Browser ini belum bisa mengompresi video. Gunakan MP4/WebM yang sudah diperkecil.");
    }
    [canvas.width, canvas.height] = resize(video.videoWidth, video.videoHeight, 720);
    const ctx = canvas.getContext("2d", { alpha: false });
    const frameDriven = typeof video.requestVideoFrameCallback === "function";
    const stream = canvas.captureStream(frameDriven ? 0 : 24);
    const videoTrack = stream.getVideoTracks()[0];
    const audio = audioContext.createMediaStreamDestination();
    const source = audioContext.createMediaElementSource(video);
    source.connect(audio);
    for (const track of audio.stream.getAudioTracks()) stream.addTrack(track);
    const recorder = new MediaRecorder(stream, { mimeType: format, videoBitsPerSecond: 950000, audioBitsPerSecond: 64000 });
    let frame, stopTimer;
    const chunks = [];
    let lastPercent = -1;
    let totalBytes = 0;
    let oversized = false;
    const draw = () => {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      videoTrack.requestFrame?.();
      const percent = Math.min(99, Math.floor(video.currentTime / video.duration * 100));
      if (percent !== lastPercent) {
        lastPercent = percent;
        status(`Mengompresi video… ${percent}%`);
      }
    };
    const renderFrame = () => {
      draw();
      frame = video.requestVideoFrameCallback(renderFrame);
    };
    const onPlaying = () => {
      if (recorder.state === "inactive") {
        recorder.start(1000);
        if (frameDriven) frame = video.requestVideoFrameCallback(renderFrame);
        else frame = setInterval(draw, 1000 / 24);
      } else if (recorder.state === "paused") recorder.resume();
    };
    const onWaiting = () => { if (recorder.state === "recording") recorder.pause(); };
    try {
      await audioContext.resume();
      signal.throwIfAborted();
      draw();
      const output = new Promise((resolve, reject) => {
        const fail = () => reject(new Error("Kompresi video terhenti. Coba lagi dengan tab tetap terbuka."));
        const abort = () => reject(signal.reason);
        const stop = () => { if (recorder.state !== "inactive") recorder.stop(); };
        recorder.addEventListener("dataavailable", (event) => {
          totalBytes += event.data.size;
          if (totalBytes > maxOutputBytes) { oversized = true; stop(); }
          else if (event.data.size) chunks.push(event.data);
        });
        recorder.addEventListener("stop", () => {
          const type = recorder.mimeType.split(";")[0];
          if (oversized) reject(new Error("Video hasil kompresi melebihi 12 MB."));
          else resolve(new Blob(chunks, { type }));
        }, { once: true });
        recorder.addEventListener("error", fail, { once: true });
        video.addEventListener("ended", stop, { once: true });
        video.addEventListener("error", fail, { once: true });
        signal.addEventListener("abort", abort, { once: true });
        stopTimer = setTimeout(fail, (video.duration + 20) * 1000);
        video.addEventListener("playing", onPlaying);
        video.addEventListener("waiting", onWaiting);
        video.play().catch(fail);
      });
      const blob = await output;
      if (!blob.size || !acceptedVideoTypes.includes(blob.type)) throw new Error("Video hasil kompresi tidak valid.");
      return blob;
    } finally {
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("waiting", onWaiting);
      if (frameDriven && frame !== undefined) video.cancelVideoFrameCallback(frame);
      else clearInterval(frame);
      clearTimeout(stopTimer);
      if (recorder.state !== "inactive") recorder.stop();
      for (const track of stream.getTracks()) track.stop();
      source.disconnect();
    }
  }

  async function prepareStory(file, signal, status, audioContext) {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    try {
      if (file.type.startsWith("image/")) return await preparePhoto(url, signal);
      video.playsInline = true;
      video.preload = "auto";
      const loaded = waitFor(video, "loadedmetadata", signal);
      video.src = url;
      await loaded;
      if (!Number.isFinite(video.duration) || video.duration < 19.98 || video.duration > 30.05) {
        throw new Error("Durasi video Story harus 20–30 detik.");
      }
      let blob;
      const normalizedType = file.type.split(";")[0];
      const alreadySmall = file.size <= maxOutputBytes;
      if (alreadySmall && Math.max(video.videoWidth, video.videoHeight) <= 1080 && acceptedVideoTypes.includes(normalizedType)) {
        blob = file.type === normalizedType ? file : file.slice(0, file.size, normalizedType);
      } else {
        if (video.readyState < 2) await waitFor(video, "loadeddata", signal);
        blob = await compressVideo(video, signal, status, audioContext);
      }
      return { blob, kind: "video", durationSeconds: Math.max(20, Math.min(60, Math.round(video.duration))) };
    } finally {
      video.pause();
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
    }
  }

  function resetPreview() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    byId("storyPreview").replaceChildren();
    byId("storyPreview").classList.add("hidden");
  }

  function showPreview() {
    resetPreview();
    const input = byId("storyFile"), file = input.files[0];
    if (!file) return;
    if (file.size > maxSourceBytes || !/^(image|video)\//.test(file.type)) {
      input.value = "";
      ui.toast("Pilih foto atau video dengan ukuran maksimal 120 MB.", "error");
      return;
    }
    const item = document.createElement(file.type.startsWith("image/") ? "img" : "video");
    if (item.tagName === "VIDEO") {
      item.controls = true;
      item.preload = "metadata";
      item.playsInline = true;
    } else item.alt = "Pratinjau foto Story";
    previewUrl = URL.createObjectURL(file);
    item.src = previewUrl;
    byId("storyPreview").append(item);
    byId("storyPreview").classList.remove("hidden");
  }

  async function uploadStory(event) {
    event.preventDefault();
    const form = event.currentTarget, file = byId("storyFile").files[0];
    const button = form.querySelector('button[type="submit"]');
    if (!file || button.disabled) return;
    const status = (text) => { byId("storyUploadStatus").textContent = text; };
    const controller = new AbortController();
    const userId = store.getCurrentUser()?.uid;
    const AudioEngine = window.AudioContext || window.webkitAudioContext;
    let audio = null;
    try {
      if (file.type.startsWith("video/") && AudioEngine) audio = new AudioEngine();
    } catch {
      // Video yang sudah ringan masih bisa langsung diunggah.
    }
    // Resume selama gesture pengguna agar pemrosesan suara diizinkan browser.
    if (audio) audio.resume().catch(() => {});
    const session = { controller, uploading: false };
    uploadSession = session;
    button.disabled = true;
    byId("storyFile").disabled = true;
    const caption = byId("storyCaption").value.trim();
    try {
      status("Menyiapkan Story…");
      const prepared = await prepareStory(file, controller.signal, status, audio);
      controller.signal.throwIfAborted();
      if (!userId || userId !== store.getCurrentUser()?.uid || byId("appShell").classList.contains("hidden")) {
        throw new Error("Sesi berubah. Masuk kembali untuk mengunggah Story.");
      }
      session.uploading = true;
      status("Mengunggah Story…");
      window.FloidV95.guard(caption,"story");
      await store.publishStory({ ...prepared, caption });
      form.reset();
      resetPreview();
      byId("storyComposer").classList.add("hidden");
      ui.toast("Story berhasil dibagikan.", "success");
    } catch (error) {
      if (error.name !== "AbortError") ui.toast(error.message, "error");
    } finally {
      if (audio) audio.close().catch(() => {});
      button.disabled = false;
      byId("storyFile").disabled = false;
      if (uploadSession === session) uploadSession = null;
      status(uploadHint);
    }
  }

  function clearPlayback() {
    clearTimeout(lastTick);
    lastTick = 0;
    playing = hasLoaded = false;
    if (media?.tagName === "VIDEO") {
      media.pause();
      media.removeAttribute("src");
      media.load();
    }
    media = null;
    byId("storyMedia").replaceChildren();
  }

  function closeStory() {
    generation++;
    clearPlayback();
    const viewer = byId("storyViewer");
    if (viewer.open) viewer.close();
  }

  function updateProgress(ratio) {
    const active = byId("storyProgress").children[index]?.firstElementChild;
    if (active) active.style.transform = `scaleX(${Math.max(0, Math.min(1, ratio))})`;
  }

  function tick(currentGeneration, duration, previous = performance.now()) {
    lastTick = setTimeout(() => {
      const now = performance.now();
      if (currentGeneration !== generation || !byId("storyViewer").open || !playing) return;
      const video = media?.tagName === "VIDEO" ? media : null;
      elapsed += video ? 0 : Math.min(100, now - previous);
      const ratio = video ? video.currentTime / (Number.isFinite(video.duration) ? video.duration : duration) : elapsed / (duration * 1000);
      updateProgress(ratio);
      if ((!video && ratio >= 1) || !isActive(sequence[index])) step(1);
      else tick(currentGeneration, duration, now);
    }, 32);
  }

  function syncPlayback() {
    const story = sequence[index];
    const next = hasLoaded && !paused && !document.hidden && document.activeElement !== byId("storyReplyInput");
    if (next === playing || !story || !byId("storyViewer").open) return;
    playing = next;
    clearTimeout(lastTick);
    if (media?.tagName === "VIDEO") {
      if (playing) media.play().catch(() => { if (playing) { paused = true; syncPlayback(); } });
      else media.pause();
    }
    if (playing) tick(generation, story.duration_seconds);
    const pause = byId("storyPause");
    pause.textContent = paused ? "▶" : "❚❚";
    pause.setAttribute("aria-label", paused ? "Putar Story" : "Jeda Story");
  }

  async function showStory(story) {
    clearPlayback();
    const current = ++generation;
    const author = store.getUserById(story.author_id);
    const owner = story.author_id === store.getCurrentUser()?.uid;
    const viewer = byId("storyViewer"), stage = byId("storyMedia");
    elapsed = 0;
    paused = false;
    byId("storyPause").textContent = "❚❚";
    byId("storyPause").setAttribute("aria-label", "Jeda Story");
    byId("storyProgress").innerHTML = sequence.map((_, i) =>
      `<span><i style="transform:scaleX(${Number(i < index)})"></i></span>`).join("");
    byId("storyAuthor").innerHTML = `${ui.renderAvatar(author, "sm")}
      <span><strong>${ui.escapeHTML(author?.username || "Pengguna")}</strong><small>${ui.timeAgo(story.created_at)}</small></span>`;
    const caption = byId("storyViewerCaption");
    caption.textContent = story.caption;
    caption.classList.toggle("hidden", !story.caption);
    byId("storyOwnerTools").classList.toggle("hidden", !owner);
    byId("storyFeedback").classList.toggle("hidden", owner);
    byId("storySound").classList.toggle("hidden", story.kind !== "video");
    byId("storySound").textContent = muted ? "Suara mati" : "Suara aktif";
    byId("storySound").setAttribute("aria-label", muted ? "Nyalakan suara" : "Matikan suara");
    byId("storyReplyForm").reset();
    setFeedbackStatus("");
    byId("storyViewCount").textContent = "";
    byId("storyReactionOptions").innerHTML = emojis.map((emoji) =>
      `<button type="button" data-story-emoji="${emoji}" aria-label="Reaksi ${emoji}" aria-pressed="false">${emoji}</button>`).join("");
    stage.textContent = "Memuat Story…";
    if (!viewer.open) viewer.showModal();
    byId("storyClose").focus();
    store.storyInfo(story).then((info) => {
      if (current !== generation) return;
      if (owner) byId("storyViewCount").textContent = `${info.count} penonton`;
      else if (info.emoji) highlightReaction(info.emoji);
    }).catch(console.error);
    try {
      const url = await store.getStoryMedia(story);
      if (current !== generation || !viewer.open) return;
      const video = story.kind === "video";
      const item = document.createElement(video ? "video" : "img");
      const loaded = () => {
        if (current !== generation || !viewer.open) return;
        hasLoaded = true;
        syncPlayback();
        store.markStoryViewed(story).catch(console.error);
      };
      if (video) {
        item.playsInline = true;
        item.muted = muted;
        item.preload = "auto";
        item.addEventListener("loadeddata", loaded, { once: true });
        item.addEventListener("ended", () => { if (current === generation) step(1); });
      } else {
        item.alt = story.caption || "Foto Story";
        item.addEventListener("load", loaded, { once: true });
      }
      item.addEventListener("error", () => {
        if (current === generation) stage.textContent = "Media Story tidak bisa diputar.";
      });
      media = item;
      stage.replaceChildren(item);
      item.src = url;
    } catch {
      if (current === generation) stage.textContent = "Story ini sudah tidak tersedia.";
    }
  }

  function step(direction) {
    let next = index + direction;
    while (sequence[next] && !isActive(sequence[next])) next += direction;
    if (next < 0) return;
    if (!sequence[next]) return closeStory();
    index = next;
    showStory(sequence[index]);
  }

  function openStory(id) {
    const stories = store.getStories().filter(isActive);
    const clicked = stories.find((story) => story.id === id);
    if (!clicked) return;
    const authors = [...new Set(stories.map((story) => story.author_id))];
    const start = authors.indexOf(clicked.author_id);
    const order = [...authors.slice(start), ...authors.slice(0, start)];
    sequence = order.flatMap((author) => stories.filter((story) => story.author_id === author));
    index = sequence.findIndex((story) => story.id === id);
    paused = false;
    muted = true;
    showStory(sequence[index]);
  }

  function highlightReaction(emoji) {
    byId("storyReactionOptions").querySelectorAll("button").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.storyEmoji === emoji));
    });
  }

  function setFeedbackStatus(text) {
    const status = byId("storyFeedbackStatus");
    status.textContent = text;
    status.classList.toggle("hidden", !text);
  }

  async function sendFeedback(payload) {
    const story = sequence[index];
    const current = generation;
    try {
      await store.storyFeedback(story.id, payload);
      if (current !== generation) return;
      if (payload.emoji) highlightReaction(payload.emoji);
      else byId("storyReplyForm").reset();
      setFeedbackStatus(payload.emoji ? "Reaksi dikirim lewat chat." : "Balasan dikirim lewat chat.");
    } catch (error) {
      if (current === generation) setFeedbackStatus(error.message);
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    const viewer = byId("storyViewer"), composer = byId("storyComposer");
    const reply = byId("storyReplyInput");
    byId("storyRail").addEventListener("click", (event) => {
      if (event.target.closest("#btnAddStory")) {
        if (uploadSession) {
          composer.classList.remove("hidden");
          return;
        }
        byId("storyUploadForm").reset();
        resetPreview();
        composer.classList.remove("hidden");
        return;
      }
      const tile = event.target.closest("[data-story-open]");
      if (tile) openStory(tile.dataset.storyOpen);
    });
    byId("storyPhotoEffect").onchange=(event)=>{
      const image=byId("storyComposer").querySelector("img");
      if(image)image.dataset.photoEffect=event.target.value;
    };
    byId("storyFile").addEventListener("change", showPreview);
    byId("storyUploadForm").addEventListener("submit", uploadStory);
    composer.addEventListener("click", (event) => {
      if (event.target !== composer && !event.target.closest("[data-close-modal]")) return;
      if (uploadSession && !uploadSession.uploading) uploadSession.controller.abort();
    });
    byId("storyClose").onclick = closeStory;
    viewer.addEventListener("close", () => {
      if (!viewer.open) { generation++; clearPlayback(); }
    });
    viewer.addEventListener("click", (event) => { if (event.target === viewer) closeStory(); });
    viewer.addEventListener("keydown", (event) => {
      if (event.target === reply) return;
      if (event.key === "ArrowLeft") step(-1);
      if (event.key === "ArrowRight") step(1);
    });
    let touchStart = null;
    const stage = byId("storyStage");
    stage.addEventListener("touchstart", (event) => {
      if (event.touches.length === 1 && !event.target.closest("button")) touchStart = event.touches[0];
    }, { passive: true });
    stage.addEventListener("touchend", (event) => {
      if (!touchStart) return;
      const end = event.changedTouches[0];
      const dx = end.clientX - touchStart.clientX;
      const dy = end.clientY - touchStart.clientY;
      touchStart = null;
      if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) step(dx < 0 ? 1 : -1);
    }, { passive: true });
    stage.addEventListener("touchcancel", () => { touchStart = null; }, { passive: true });
    byId("storyPrevious").onclick = () => step(-1);
    byId("storyNext").onclick = () => step(1);
    byId("storyPause").onclick = () => { paused = !paused; syncPlayback(); };
    byId("storySound").onclick = (event) => {
      muted = !muted;
      if (media?.tagName === "VIDEO") media.muted = muted;
      event.currentTarget.textContent = muted ? "Suara mati" : "Suara aktif";
      event.currentTarget.setAttribute("aria-label", muted ? "Nyalakan suara" : "Matikan suara");
    };
    document.addEventListener("visibilitychange", syncPlayback);
    reply.addEventListener("focus", syncPlayback);
    reply.addEventListener("blur", () => setTimeout(syncPlayback, 0));
    byId("storyReactionOptions").onclick = async (event) => {
      const button = event.target.closest("[data-story-emoji]");
      const buttons = [...byId("storyReactionOptions").querySelectorAll("button")];
      if (!button || button.disabled || button.getAttribute("aria-pressed") === "true") return;
      buttons.forEach((item) => { item.disabled = true; });
      await sendFeedback({ emoji: button.dataset.storyEmoji });
      buttons.forEach((item) => { item.disabled = false; });
    };
    byId("storyReplyForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const text = reply.value.trim();
      const button = event.submitter || event.currentTarget.querySelector("button");
      if (!text || button.disabled) return;
      button.disabled = true;
      await sendFeedback({ text });
      button.disabled = false;
    });
    byId("storyDelete").onclick = async (event) => {
      const button = event.currentTarget;
      const story = sequence[index];
      if (!story || button.disabled) return;
      button.disabled = true;
      try {
        if (!await ui.askAction({title:"Hapus Story?", description:"Story ini akan dihapus untuk semua pengguna.", label:"Hapus Story"})) return;
        await store.deleteStory(story);
        closeStory();
        ui.toast("Story dihapus.");
      } catch (error) {
        ui.toast(error.message, "error");
      } finally {
        button.disabled = false;
      }
    };
  });

  return { renderRail };
})();
