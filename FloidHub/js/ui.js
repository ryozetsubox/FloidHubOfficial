/**
 * FloidHub — Komponen UI Modular, Ikon & Renderer Tampilan
 */

window.FloidUI = (function () {
  function escapeHTML(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function timeAgo(isoDate) {
    const diff = Math.floor((Date.now() - new Date(isoDate).getTime()) / 1000);
    if (diff < 60) return "Baru saja";
    if (diff < 3600) return Math.floor(diff / 60) + "m lalu";
    if (diff < 86400) return Math.floor(diff / 3600) + "j lalu";
    return Math.floor(diff / 86400) + "h lalu";
  }

  function askAction({title, description = "", label = "Lanjutkan", input = false}) {
    const dialog = document.getElementById("actionDialog");
    if (dialog.open) return Promise.resolve(null);
    const form = dialog.querySelector("form");
    const field = document.getElementById("actionField");
    const text = document.getElementById("actionInput");
    const counter = document.getElementById("actionLength");
    const cancel = document.getElementById("actionCancel");
    const submit = document.getElementById("actionSubmit");
    const descriptionNode = document.getElementById("actionDescription");
    document.getElementById("actionTitle").textContent = title;
    descriptionNode.textContent = description;
    descriptionNode.hidden = !description;
    field.classList.toggle("hidden", !input);
    text.disabled = !input;
    text.required = input;
    text.value = "";
    text.setCustomValidity("");
    counter.textContent = "0 / 300";
    submit.textContent = label;
    submit.disabled = input;
    text.oninput = () => {
      counter.textContent = `${text.value.length} / 300`;
      submit.disabled = text.value.trim().length < 3;
    };
    dialog.returnValue = "";
    let value = null;
    return new Promise((resolve) => {
      form.onsubmit = (event) => {
        event.preventDefault();
        if (submit.disabled || (input && text.value.trim().length < 3)) return;
        value = input ? text.value.trim() : true;
        dialog.close();
      };
      cancel.onclick = () => dialog.close();
      dialog.addEventListener("close", () => resolve(value), { once: true });
      dialog.showModal();
      (input ? text : cancel).focus({ preventScroll: true });
    });
  }

  function toast(message, type = "info") {
    const container = document.getElementById("toastContainer");
    if (!container) return;
    const item = document.createElement("div");
    item.className = `toast-item ${type}`;
    item.textContent = message;
    container.appendChild(item);

    setTimeout(() => {
      item.style.opacity = "0";
      item.style.transform = "translate3d(0, -10px, 0)";
      item.style.transition = "opacity 0.2s ease, transform 0.2s ease";
      setTimeout(() => item.remove(), 220);
    }, 3200);
  }

  function renderAvatarInner(user) {
    if (!user) return "?";
    if (user.avatarUrl) {
      return `<img src="${escapeHTML(user.avatarUrl)}" alt="${escapeHTML(user.name)}" loading="lazy" />`;
    }
    const initials = user.name
      .split(" ")
      .slice(0, 2)
      .map((w) => w[0] || "")
      .join("")
      .toUpperCase();
    return escapeHTML(initials || "U");
  }

  function renderVerifiedBadge(user) {
    if (!user || !(user.isVerified || user.isDeveloper || user.isExecutive)) return "";
    return `
      <span class="verified-badge" role="button" tabindex="0" data-verified-uid="${escapeHTML(user.uid)}" title="Akun Terverifikasi">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3">
          <path d="M5 13l4 4L19 7" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </span>
    `;
  }

  const equipment = window.FloidCatalog.items;

  function activeBadge(user) {
    if (user.equippedBadge === "developer" && !user.isDeveloper) return user.isExecutive ? "executive" : "none";
    if (user.equippedBadge === "executive" && !user.isExecutive) return user.isDeveloper ? "developer" : "none";
    return user.equippedBadge ?? (user.isExecutive ? "executive" : user.isDeveloper ? "developer" : "none");
  }

  const epicDetails = new Map([
    ["glacial-shatter", '<span></span>'.repeat(4)],
    ["blood-ravens", '<span><i></i></span>'.repeat(3)],
    ["prismatic-weave", '<span></span>'.repeat(2)],
    ["azure-thunderstar", '<span></span>'.repeat(5)]
  ]);

  const clockNumerals = ["XII", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI"]
    .map((numeral, i) => {
      const angle = i * Math.PI / 6;
      return `<b style="--dial-x:${(50 + 41 * Math.sin(angle)).toFixed(2)}%;--dial-y:${(50 - 41 * Math.cos(angle)).toFixed(2)}%">${numeral}</b>`;
    }).join("");

  function renderAvatar(user, size = "sm") {
    const frame = equipment[user?.equippedFrame];
    const hasFrame = frame?.kind === "frame";
    if (user?.equippedFrame === "astral-deluge") {
      return `<span class="avatar-circle ${size} avatar-framed avatar-legendary">
        ${renderAvatarInner(user)}<span class="legendary-sky" aria-hidden="true">
          <span class="legendary-orbit"></span>
          ${'<i class="legendary-meteor"></i>'.repeat(5)}
        </span></span>`;
    }
    if (hasFrame && frame.art) {
      const artwork = escapeHTML(new URL(frame.art, document.baseURI).href.replaceAll("'", "%27"));
      const effect = epicDetails.get(user.equippedFrame);
      const clock = user.equippedFrame === "midnight-chronograph";
      const frameClass = clock ? " avatar-clock" : frame.ornament ? ` avatar-ornament ornament-${frame.ornament}`
        : frame.tier === "Epic" ? ` avatar-epic epic-${user.equippedFrame}` : "";
      return `<span class="avatar-circle ${size} avatar-framed avatar-illustrated${frameClass}"
        style="--frame-color:${frame.color};--frame-art:url('${artwork}');--frame-position:${frame.position}">
        ${renderAvatarInner(user)}${clock ? `<span class="clock-dial" aria-hidden="true">
          ${clockNumerals}<i class="clock-hand minute-hand"></i><i class="clock-hand second-hand"></i><i class="clock-pin"></i>
        </span>` : ""}${effect ? `<span class="epic-details" aria-hidden="true">${effect}</span>` : ""}</span>`;
    }
    return `<span class="avatar-circle ${size} ${hasFrame ? "avatar-framed" : ""} ${user?.equippedFrame === "ember" ? "avatar-ember" : ""}"
      ${hasFrame ? `style="--frame-color:${frame.color};--frame-edge:${frame.edge}"` : ""}>${renderAvatarInner(user)}</span>`;
  }

  function renderDevBadge(user, interactive = true) {
    if (!user) return "";
    const key = activeBadge(user);
    const badge = equipment[key];
    const premium = window.FloidPlus?.chip(user) || "";
    if (badge?.kind !== "badge") return premium;
    return `<span class="dev-badge badge-${key} ${badge.absolute ? (key === "executive" ? "executive-badge" : "") : badge.tier === "Event" ? "badge-event" : "badge-common"}"
      ${badge.color ? `style="--badge-color:${badge.color}"` : ""}
      ${interactive ? `role="button" tabindex="0" data-equipment-user="${escapeHTML(user.uid)}" data-item="${key}"` : ""}>
      ${badge.absolute ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
        <path d="m12 3 8 4v5c0 4-4 7-8 9-4-2-8-5-8-9V7zM9 12l2 2 4-4" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>` : key === "popular" ? `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M22 3C16.8 6 11 4 7.7 8.6L2 17l6.4-1.4-3.1 5.2c5-.7 9.4-3.8 10.3-7.5l-3.9 1.1C16.6 11.9 20.1 8 22 3z"/>
      </svg>` : `<span aria-hidden="true">${badge.symbol || ""}</span>`}${badge.name}</span>${premium}`;
  }

  function canEditPost(post) {
    return Date.parse(post.createdAt) > Date.now() - 7 * 86400000;
  }

  function renderMentions(text, mentions = {}) {
    let html = "", offset = 0;
    const source = String(text || "");
    for (const match of source.matchAll(/(^|[^a-zA-Z0-9_.@])@([a-zA-Z0-9_.]+)/g)) {
      const [, prefix, name] = match;
      const normalized = name.toLowerCase();
      const key = Object.hasOwn(mentions, normalized) ? normalized : normalized.replace(/\.+$/, "");
      if (!Object.hasOwn(mentions, key)) continue;
      const start = match.index + prefix.length;
      html += escapeHTML(source.slice(offset, start));
      html += `<button type="button" class="mention-link" data-stalk-uid="${escapeHTML(mentions[key])}">@${name.slice(0, key.length)}</button>`;
      offset = start + key.length + 1;
    }
    return html + escapeHTML(source.slice(offset));
  }

  function renderPostCard(post, currentUser) {
    const author = window.FloidStore.getUserById(post.authorUid);
    if (!author) return "";

    const isLiked = Array.isArray(post.likes) && post.likes.includes(currentUser.uid);
    const isOwnPost = author.uid === currentUser.uid;
    const likeCount = (post.likes ? post.likes.length : 0) + (post.likeBoost || 0);
    const commentCount = post.comments ? post.comments.length : 0;

    return `
      <article class="post-card" data-post-id="${escapeHTML(post.id)}">
        <div class="post-header">
          <div class="post-author-trigger" data-stalk-uid="${escapeHTML(author.uid)}">
            ${renderAvatar(author, "md")}
            <div class="post-author-meta">
              <div class="post-name-row">
                <span class="post-author-name">${escapeHTML(author.name)}</span>
                ${renderVerifiedBadge(author)}
                ${renderDevBadge(author)}
                <span class="id-chip">${escapeHTML(author.accountId)}</span>
              </div>
              <div class="post-sub-row">
                <span>@${escapeHTML(author.username)}</span>
                <span>•</span>
                <span>${timeAgo(post.createdAt)}${post.editedAt ? " · Diedit" : ""}</span>
              </div>
            </div>
          </div>

          <div class="post-menu-wrap">
            <button type="button" class="post-more-btn" data-toggle-menu="${escapeHTML(post.id)}" aria-label="Opsi postingan">
              <svg viewBox="0 0 24 24" fill="currentColor" width="18" height="18">
                <circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/>
              </svg>
            </button>
            <div class="post-dropdown hidden">
              ${
                isOwnPost
                  ? `${canEditPost(post) ? `<button type="button" data-edit-post="${escapeHTML(post.id)}">Edit postingan</button>` : ""}
                    <button type="button" class="danger" data-delete-post="${escapeHTML(post.id)}">🗑️ Hapus Postingan</button>`
                  : `<button type="button" class="danger" data-report-post="${escapeHTML(post.id)}">🚩 Laporkan Postingan</button>`
              }
            </div>
          </div>
        </div>

        <div class="post-body-text">${renderMentions(post.content, post.mentions)}</div>
        ${post.imagePath ? `<img class="post-media-img" data-hd-photo="${escapeHTML(post.imagePath)}" alt="Foto Ultra-HD" />` : ""}
        ${post.videoPath ? `<video controls playsinline preload="none" class="post-video" data-post-video="${escapeHTML(post.videoPath)}" aria-label="Video postingan"></video>` : ""}
        ${post.tag ? `<span class="post-tag-pill">${escapeHTML(post.tag)}</span>` : ""}
        ${post.imageUrl ? `<img class="post-media-img" src="${escapeHTML(post.imageUrl)}" alt="Lampiran postingan" loading="lazy" />` : ""}

        <div class="post-actions-bar">
          <button type="button" class="post-action-btn ${isLiked ? "liked" : ""}" data-like-post="${escapeHTML(post.id)}">
            <svg viewBox="0 0 24 24" fill="${isLiked ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2">
              <path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 000-7.78z" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
            <span>${likeCount}</span>
          </button>

          <button type="button" class="post-action-btn" data-comment-post="${escapeHTML(post.id)}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M21 11.5a8.38 8.38 0 01-.9 3.8 8.5 8.5 0 01-7.6 4.7 8.38 8.38 0 01-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 01-.9-3.8 8.5 8.5 0 014.7-7.6 8.38 8.38 0 013.8-.9h.5a8.48 8.48 0 018 8v.5z" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
            <span>${commentCount}</span>
          </button>

          <button type="button" class="post-action-btn repost-action" data-repost="${escapeHTML(post.id)}"
            aria-pressed="${window.FloidStore.getReposts().some((r)=>r.user_id===currentUser.uid&&r.post_id===post.id)}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m17 3 4 4-4 4M3 11V9a2 2 0 0 1 2-2h16m-14 6-4 4 4 4m14-8v2a2 2 0 0 1-2 2H3"/></svg><span>Repost</span>
          </button>
          <button type="button" class="post-action-btn" data-share-post="${escapeHTML(post.id)}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/>
              <path d="M8.59 13.51l6.83 3.98M15.41 6.51l-6.82 3.98"/>
            </svg>
            <span>Bagikan</span>
          </button>
        </div>
      </article>
    `;
  }

  const coinIcon = '<span class="floid-coin" aria-hidden="true"><i></i></span>';

  function renderProfileHero(targetUser, currentUser, isOwnProfile) {
    const allPosts = window.FloidStore.getPosts();
    const postCount = allPosts.filter((p) => p.authorUid === targetUser.uid).length;
    const followerCount = targetUser.followersCount != null ? targetUser.followersCount : (targetUser.followers || []).length;
    const followingCount = targetUser.followingCount != null ? targetUser.followingCount : (targetUser.following || []).length;
    const isFollowing = Array.isArray(currentUser.following) && currentUser.following.includes(targetUser.uid);

    return `
      <div class="profile-hero-body">
        <div class="profile-top-row">
          ${renderAvatar(targetUser, "lg")}
        </div>

        <div class="profile-name-block">
          <h2>
            <span>${escapeHTML(targetUser.name)}</span>
            ${renderVerifiedBadge(targetUser)}
            ${renderDevBadge(targetUser)}
          </h2>
          <div class="profile-handle-row">
            <span class="profile-username">@${escapeHTML(targetUser.username)}</span>
            <span class="id-chip">${escapeHTML(targetUser.accountId)}</span>
          </div>
        </div>

        ${targetUser.bio ? `<p class="profile-bio-text">${escapeHTML(targetUser.bio)}</p>` : ""}

        <div class="profile-stats-row">
          <div class="stat-box">
            <span class="stat-value">${postCount}</span>
            <span class="stat-label">Posts</span>
          </div>
          <div class="stat-box" data-open-follow-list="followers" data-target-uid="${escapeHTML(targetUser.uid)}">
            <span class="stat-value">${followerCount}</span>
            <span class="stat-label">Followers</span>
          </div>
          <div class="stat-box" data-open-follow-list="following" data-target-uid="${escapeHTML(targetUser.uid)}">
            <span class="stat-value">${followingCount}</span>
            <span class="stat-label">Following</span>
          </div>
          <div class="stat-box">
            <span class="stat-value">${targetUser.receivedLikes.toLocaleString("id-ID")}</span>
            <span class="stat-label">Total like</span>
          </div>
        </div>

        ${isOwnProfile ? `<div class="wallet">
          <div class="wallet-balance">${coinIcon}<strong>${targetUser.coinBalance.toLocaleString("id-ID")} koin</strong></div>
          <button type="button" id="btnOpenShop" class="btn-secondary-sm">Toko <span aria-hidden="true">›</span></button>
        </div>` : ""}
        <div class="profile-action-buttons">
          ${
            isOwnProfile
              ? `<button type="button" id="btnTriggerSettings" class="btn-secondary-full">Pengaturan Profil</button><button type="button" class="btn-secondary-full" data-equipment-user="${escapeHTML(targetUser.uid)}">Equipment</button>`
              : `
                <button type="button" class="profile-follow ${isFollowing ? "following" : ""}" aria-pressed="${isFollowing}" data-toggle-follow="${escapeHTML(targetUser.uid)}">
                  ${isFollowing ? "Following" : "Follow"}
                </button>
                <button type="button" class="btn-secondary-full" data-start-chat="${escapeHTML(targetUser.uid)}">
                  💬 Kirim Pesan
                </button>
              `
          }
        </div>
      </div>
    `;
  }

  return {
    escapeHTML,
    timeAgo,
    toast, askAction,
    renderAvatarInner, renderAvatar, equipment, activeBadge, coinIcon, canEditPost,
    renderMentions,
    renderVerifiedBadge,
    renderDevBadge,
    renderPostCard,
    renderProfileHero
  };
})();
