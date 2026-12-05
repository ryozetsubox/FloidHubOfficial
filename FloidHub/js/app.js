/**
 * FloidHub — Main Application Controller
 * Mengatur navigasi 60FPS, feed, jelajah, chat, stalk user lain, notifikasi,
 * laporan ke email developer, & pengaturan profil (foto, bio, username, privat/publik).
 */

(function () {
  let activeTab = "home";
  let feedFilter = "all";
  let myProfileSubTab = "posts";
  let pendingPostImageBase64 = "";
  let pendingSettingsAvatarBase64 = null; // null = tidak diubah, "" = dihapus, "data:..." = baru
  let activeCommentPostId = null;
  let reportTarget = null;
  let replyToCommentId = null;
  const pendingCommentLikes = new Set();
  let activeGroupId = null;
  let groupEditorId = null;
  let selectedMembers = new Set();
  const store = window.FloidStore;
  const ui = window.FloidUI;
  const byId = (id) => document.getElementById(id);
  const esc = ui.escapeHTML;
  let activeChatPartnerUid = null;
  let stalkReposts = false;
  let activeStalkUid = null;

  /**
   * Kompresi gambar otomatis menggunakan offscreen canvas agar hemat storage & tetap 60FPS
   */
  function compressImageFile(file, maxDimension = 720, quality = 0.82) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          let w = img.width;
          let h = img.height;
          if (w > maxDimension || h > maxDimension) {
            if (w > h) {
              h = Math.round((h * maxDimension) / w);
              w = maxDimension;
            } else {
              w = Math.round((w * maxDimension) / h);
              h = maxDimension;
            }
          }
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL("image/jpeg", quality));
        };
        img.onerror = reject;
        img.src = e.target.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  function openModal(id) {
    document.getElementById(id)?.classList.remove("hidden");
  }

  function closeModal(id) {
    document.getElementById(id)?.classList.add("hidden");
  }

  function updateUnreadBadges() {
    const me = window.FloidStore.getCurrentUser();
    if (!me) return;

    const unreadNotifs = window.FloidStore.getNotifs().filter(
      (n) => n.toUid === me.uid && !n.read && !["badge_event","paper_plane"].includes(n.type)
    ).length + Number(hasRoleReward(me)) + store.getPendingEventBadges().length;
    const badge = document.getElementById("notifBadge");
    byId("btnOpenNotifications").setAttribute("aria-label", unreadNotifs ? `Notifikasi, ${unreadNotifs} belum dibaca` : "Notifikasi");
    if (unreadNotifs > 0) {
      badge.textContent = unreadNotifs > 99 ? "99+" : unreadNotifs;
      badge.classList.remove("hidden");
    } else {
      badge.classList.add("hidden");
    }

    const unreadChats = window.FloidStore.getChats().some(
      (m) => m.toUid === me.uid && !m.read
    );
    document.getElementById("chatUnreadDot")?.classList.toggle("hidden", !unreadChats);
  }

  function switchMainTab(tabName) {
    if(tabName!=="chat"){window.FloidLive?.room(null,null);window.FloidChatPlay?.room(null,null);}
    activeTab = tabName;
    if (tabName !== "chat") document.body.classList.remove("room-open");
    document.querySelectorAll(".nav-tab-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === tabName);
    });

    document.getElementById("viewHome").classList.toggle("hidden", tabName !== "home");
    document.getElementById("viewExplore").classList.toggle("hidden", tabName !== "explore");
    document.getElementById("viewChat").classList.toggle("hidden", tabName !== "chat");
    document.getElementById("viewProfile").classList.toggle("hidden", tabName !== "profile");

    if (tabName === "home") renderFeed();
    if (tabName === "explore") renderExplore();
    if (tabName === "chat") renderChatThreads();
    if (tabName === "profile") renderMyProfile();
  }

  /* =========================================================
     1. RENDER BERANDA & INTERAKSI POSTINGAN
     ========================================================= */
  function renderFeed() {
    const me = window.FloidStore.getCurrentUser();
    if (!me) return;

    window.FloidStories?.renderRail();

    let posts = window.FloidStore.getPosts();
    if (feedFilter === "following") {
      const followingSet = new Set(me.following || []);
      posts = posts.filter((p) => followingSet.has(p.authorUid) || p.authorUid === me.uid || store.getUserById(p.authorUid)?.isDeveloper);
    }

    const container = document.getElementById("feedContainer");
    if (posts.length === 0) {
      container.innerHTML = `
        <div class="empty-state-box">
          <h4>Belum ada postingan</h4>
          <p>${
            feedFilter === "following"
              ? "Ikuti pengguna lain di tab Jelajah untuk melihat postingan mereka di sini."
              : "Jadilah yang pertama membagikan momen di FloidHub!"
          }</p>
          <button type="button" class="btn-primary-gradient" onclick="document.getElementById('btnOpenComposer').click()">+ Buat Postingan Pertama</button>
        </div>
      `;
      return;
    }

    container.innerHTML = window.FloidV95.feed(posts, me, feedFilter);
    window.FloidV95.watchVideos(container);
  }

  function toggleFollowUser(targetUid) {
    const me = window.FloidStore.getCurrentUser();
    if (!me || me.uid === targetUid) return;

    const users = window.FloidStore.getUsers();
    const myIdx = users.findIndex((u) => u.uid === me.uid);
    const targetIdx = users.findIndex((u) => u.uid === targetUid);
    if (myIdx === -1 || targetIdx === -1) return;

    const myFollowing = new Set(users[myIdx].following || []);
    const targetFollowers = new Set(users[targetIdx].followers || []);

    if (myFollowing.has(targetUid)) {
      myFollowing.delete(targetUid);
      targetFollowers.delete(me.uid);
      window.FloidStore.pushNotification({
        toUid: targetUid,
        fromUid: me.uid,
        type: "unfollow",
        text: "berhenti mengikuti Anda."
      });
      window.FloidUI.toast(`Berhenti mengikuti @${users[targetIdx].username}`);
    } else {
      myFollowing.add(targetUid);
      targetFollowers.add(me.uid);
      window.FloidStore.pushNotification({
        toUid: targetUid,
        fromUid: me.uid,
        type: "follow",
        text: "mulai mengikuti Anda."
      });
      window.FloidUI.toast(`Sekarang mengikuti @${users[targetIdx].username}`, "success");
    }

    users[myIdx].following = Array.from(myFollowing);
    users[targetIdx].followers = Array.from(targetFollowers);
    window.FloidStore.saveUsers(users);

    // Refresh tampilan yang sedang terbuka
    if (activeTab === "explore") renderExplore();
    if (activeTab === "profile") renderMyProfile();
    if (activeTab === "home") renderFeed();
    if (activeStalkUid === targetUid && !document.getElementById("stalkModal").classList.contains("hidden")) {
      openStalkProfile(targetUid);
    }
  }

  /* =========================================================
     2. JELAJAH & PENCARIAN AKUN (USERNAME / ID)
     ========================================================= */
  function renderExplore() {
    const me = window.FloidStore.getCurrentUser();
    if (!me) return;

    const query = document.getElementById("exploreSearchInput").value.trim().toLowerCase();
    const allUsers = window.FloidStore.getUsers().filter((u) => u.uid !== me.uid);

    const filtered = query
      ? allUsers.filter(
          (u) =>
            (query.startsWith("#") || /^\d+$/.test(query))
              ? String(u.accountId).replace(/^#/,"") === query.replace(/^#/,"")
              : Boolean(query.replace(/^@/,"")) && u.username.toLowerCase().includes(query.replace(/^@/,""))
        )
      : allUsers.filter((u) => u.isDeveloper || u.isExecutive);

    document.getElementById("exploreHeading").textContent = query ? "Hasil pencarian" : "Tim FloidHub";
    document.getElementById("exploreCountBadge").textContent = filtered.length;
    const listEl = document.getElementById("exploreResultsList");

    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state-box">
          <h4>${query ? "Pengguna tidak ditemukan" : "Cari pengguna"}</h4>
          <p>${
            query
              ? "Coba cari dengan @username lain atau nomor ID akun (contoh: #1)."
              : "Masukkan username atau nomor ID untuk menemukan pengguna."
          }</p>
        </div>
      `;
      return;
    }

    const myFollowing = new Set(me.following || []);
    listEl.innerHTML = filtered
      .map((u) => {
        const isFollowing = myFollowing.has(u.uid);
        return `
          <div class="user-row-card">
            <div class="user-row-left" data-stalk-uid="${window.FloidUI.escapeHTML(u.uid)}">
              ${ui.renderAvatar(u, "md")}
              <div class="user-row-info">
                <div class="user-row-name">
                  <span>${window.FloidUI.escapeHTML(u.name)}</span>
                  ${window.FloidUI.renderVerifiedBadge(u)}
                  ${window.FloidUI.renderDevBadge(u)}
                  <span class="id-chip">${window.FloidUI.escapeHTML(u.accountId)}</span>
                </div>
                <div class="user-row-sub">@${window.FloidUI.escapeHTML(u.username)} • ${u.isPrivate ? "Privat" : "Publik"}</div>
              </div>
            </div>
            <button type="button" class="btn-follow-sm ${isFollowing ? "following" : ""}" aria-pressed="${isFollowing}" data-toggle-follow="${window.FloidUI.escapeHTML(u.uid)}">
              ${isFollowing ? "Following" : "Follow"}
            </button>
          </div>
        `;
      })
      .join("");
  }

  /* =========================================================
     3. STALK / CEK PROFIL PENGGUNA LAIN
     ========================================================= */
  function openStalkProfile(targetUid) {
    const me = window.FloidStore.getCurrentUser();
    if (!me) return;

    if (targetUid === me.uid) {
      closeModal("stalkModal");
      switchMainTab("profile");
      return;
    }

    const target = window.FloidStore.getUserById(targetUid);
    if (!target) return;

    if (activeStalkUid !== targetUid || byId("stalkModal").classList.contains("hidden")) {
      window.FloidSocial.visit(targetUid);
    }
    if(activeStalkUid!==targetUid)stalkReposts=false;
    activeStalkUid = targetUid;
    const container = document.getElementById("stalkProfileContent");
    const heroHtml = window.FloidUI.renderProfileHero(target, me, false);

    let postsSectionHtml = "";
    if (target.isPrivate) {
      postsSectionHtml = `
        <div class="private-lock-card">
          <div class="private-lock-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <rect x="4" y="11" width="16" height="9" rx="2"/><path d="M8 11V7a4 4 0 018 0v4" stroke-linecap="round"/>
            </svg>
          </div>
          <h4>Akun Ini Privat</h4>
          <p class="muted-desc" style="margin-top:6px;">Pengguna ini mengatur profilnya menjadi privat. Postingan tidak ditampilkan secara publik.</p>
        </div>
      `;
    } else {
      const userPosts = stalkReposts ? repostedPosts(target.uid) : store.getPosts().filter((p) => p.authorUid === target.uid);
      postsSectionHtml =
        userPosts.length === 0
          ? `<div class="empty-state-box"><h4>${stalkReposts?"Belum ada repost":"Belum ada postingan"}</h4></div>`
          : `<div class="feed-list">${userPosts.map((p) => window.FloidUI.renderPostCard(p, me)).join("")}</div>`;
    }

    container.innerHTML = `
      <div class="profile-hero-card">${heroHtml}</div>
      ${target.isPrivate?"":`<div class="profile-subtabs"><button type="button" class="profile-subtab ${!stalkReposts?"active":""}" data-stalk-list="posts">Posts</button><button type="button" class="profile-subtab ${stalkReposts?"active":""}" data-stalk-list="reposts">Repost</button></div>`}
      ${postsSectionHtml}
    `;

    window.FloidV95.watchVideos(container);
    openModal("stalkModal");
  }

  /* =========================================================
     4. DIRECT MESSAGE (CHAT)
     ========================================================= */
  const groupReadPending = new Set();

  function renderChatThreads() {
    const me = window.FloidStore.getCurrentUser();
    if (!me) return;

    window.FloidLive?.room(null,null);window.FloidChatPlay?.room(null,null);
    resetSticker();
    stickerObserver.disconnect();
    document.body.classList.remove("room-open");
    document.getElementById("chatListPane").classList.remove("hidden");
    document.getElementById("chatRoomPane").classList.add("hidden");
    activeChatPartnerUid = null;
    activeGroupId = null;
    byId("chatMessageInput").value = "";
    byId("chatMessageInput").dispatchEvent(new Event("social-reset"));

    const chats = window.FloidStore.getChats();
    const partnerMap = new Map();
    const groupMessages = new Map();

    chats.forEach((m) => {
      if (m.groupId) {
        groupMessages.set(m.groupId, m);
      } else if (m.fromUid === me.uid || m.toUid === me.uid) {
        const partnerUid = m.fromUid === me.uid ? m.toUid : m.fromUid;
        partnerMap.set(partnerUid, m);
      }
    });

    const listEl = document.getElementById("chatThreadList");
    const groups = store.getGroups();
    if (partnerMap.size === 0 && groups.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state-box">
          <h4>Belum ada percakapan</h4>
          <p>Buat grup atau mulai pesan langsung dari profil pengguna lain.</p>
        </div>
      `;
      return;
    }

    const threads = [
      ...groups.map((group) => ({ group, last: groupMessages.get(group.id), createdAt: group.createdAt })),
      ...Array.from(partnerMap, ([uid, last]) => ({ partner: store.getUserById(uid), last, createdAt: last.createdAt }))
    ].sort((a, b) => (b.last?.createdAt || b.createdAt).localeCompare(a.last?.createdAt || a.createdAt));

    listEl.innerHTML = threads.map(({ group, partner, last }) => {
      if (!group && !partner) return "";
      const name = group?.name || partner.name;
      return `
        <button type="button" class="user-row-card chat-thread-button"
          ${group ? `data-open-group="${esc(group.id)}"` : `data-open-chat-room="${esc(partner.uid)}"`}>
          <span class="user-row-left">
            ${group ? `<span class="avatar-circle md">${groupIcon}</span>` : ui.renderAvatar(partner, "md")}
            <span class="user-row-info">
              <span class="user-row-name">${esc(name)} ${group ? `<span class="id-chip">Grup</span>` : ui.renderDevBadge(partner, false)}</span>
              ${partner ? `<span class="social-context hidden" data-radar="${esc(partner.uid)}"></span>` : ""}
              <span class="user-row-sub">${last ? (last.stickerPath ? "Stiker" : esc(last.text)) : `${groupMemberIds(group).length} anggota`}</span>
            </span>
          </span>
          ${last ? `<span class="id-chip">${ui.timeAgo(last.createdAt)}</span>` : ""}
        </button>`;
    }).join("");
    window.FloidSocial.renderRadar();
  }

  const groupIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" width="24" height="24" aria-hidden="true"><circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M16 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 4v2" stroke-linecap="round"/></svg>`;

  function groupMemberIds(group) {
    return Array.from(new Set([group.ownerUid, ...group.members]));
  }

  function openChatRoom(partnerUid, groupId = null) {
    const me = store.getCurrentUser();
    const partner = partnerUid ? store.getUserById(partnerUid) : null;
    const group = groupId ? store.getGroups().find((g) => g.id === groupId) : null;
    if (!me || (!partner && !group)) {
      if (activeTab === "chat") renderChatThreads();
      return;
    }

    closeModal("stalkModal");
    if (activeTab !== "chat") switchMainTab("chat");
    if (activeChatPartnerUid !== partnerUid || activeGroupId !== groupId) {
      byId("chatMessageInput").value = "";
      byId("chatMessageInput").dispatchEvent(new Event("social-reset"));
      resetSticker();
    }
    activeChatPartnerUid = partnerUid;
    activeGroupId = groupId;
    window.FloidLive?.room(partnerUid,groupId);window.FloidChatPlay?.room(partnerUid,groupId);
    byId("chatListPane").classList.add("hidden");
    byId("chatRoomPane").classList.remove("hidden");
    document.body.classList.add("room-open");

    const header = byId("chatPartnerHeader");
    header.innerHTML = group ? `
      <div class="avatar-circle sm">${groupIcon}</div>
      <div class="room-group-info">
        <div class="user-row-name">${esc(group.name)}</div>
        <button type="button" class="link-btn sm" data-group-members="${esc(group.id)}">
          ${groupMemberIds(group).length} anggota${[group.ownerUid,group.coadminUid].includes(me.uid) ? " · Kelola" : ""}
        </button>
      </div>` : `
      ${ui.renderAvatar(partner, "sm")}
      <div>
        <div class="user-row-name">
          <span>${esc(partner.name)}</span>
          ${ui.renderVerifiedBadge(partner)}
          ${ui.renderDevBadge(partner)}
        </div>
        <div class="user-row-sub">@${esc(partner.username)} • ${esc(partner.accountId)}</div>
      </div>`;
    header.onclick = group ? null : (event) => {
      if (!event.target.closest("[data-equipment-user]")) openStalkProfile(partner.uid);
    };

    const chats = store.getChats();
    let changed = false;
    if (!group && !document.hidden) {
      chats.forEach((m) => {
        if (m.fromUid === partnerUid && m.toUid === me.uid && !m.read) {
          m.read = true;
          changed = true;
        }
      });
    }
    if (changed) {
      store.saveChats(chats);
      updateUnreadBadges();
    }

    const roomMsgs = chats.filter((m) => group ? m.groupId === group.id :
      (m.fromUid === me.uid && m.toUid === partnerUid) ||
      (m.fromUid === partnerUid && m.toUid === me.uid));

    if (group && !document.hidden) {
      const unread = roomMsgs.filter((m) => m.fromUid !== me.uid && !m.readers.includes(me.uid) && !groupReadPending.has(m.id)).map((m) => m.id);
      if (unread.length) {
        unread.forEach((id) => groupReadPending.add(id));
        store.markGroupRead(unread).catch(console.error).finally(() => unread.forEach((id) => groupReadPending.delete(id)));
      }
    }

    const box = byId("chatMessagesContainer");
    const roomKey = groupId || partnerUid;
    const newRoom = box.dataset.room !== roomKey;
    const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 50;
    box.dataset.room = roomKey;
    stickerObserver.disconnect();
    box.innerHTML = roomMsgs.length ? roomMsgs.map((m) => {
      const author = group && m.fromUid !== me.uid ? store.getUserById(m.fromUid) : null;
      const seen = group ? m.readers.length > 0 : m.read;
      const readLabel = seen ? (group ? "Dibaca anggota grup" : "Sudah dibaca") : "Belum dibaca";
      return `
        <div class="chat-bubble ${m.fromUid === me.uid ? "me" : "them"}">
          ${author ? `<button type="button" class="chat-sender" data-stalk-uid="${esc(author.uid)}">${esc(author.name)}</button>` : ""}
          ${m.withdrawn ? '<div class="chat-message-text withdrawn-note">Pesan ditarik</div>' : m.stickerPath ? `<img class="chat-sticker ${m.photoAttachment?"dm-photo":""}" data-sticker-path="${esc(m.stickerPath)}" width="116" height="116" alt="${m.photoAttachment?"Foto pesan":"Stiker dari galeri"}" />` :
            `<div class="chat-message-text">${esc(m.text)}</div>`}
          ${window.FloidV95.messageActions("private",m.id,m.fromUid===me.uid,!m.withdrawn)}
          <span class="chat-time">${ui.timeAgo(m.createdAt)}
            ${m.fromUid === me.uid ? `<span class="chat-check ${seen ? "seen" : ""}" role="img" aria-label="${readLabel}" title="${readLabel}">✓</span>` : ""}
          </span>
        </div>`;
    }).join("") : `<p class="muted-desc chat-empty">Belum ada pesan. Mulai percakapan di sini.</p>`;
    if (newRoom || atEnd) box.scrollTop = box.scrollHeight;
    box.querySelectorAll("[data-sticker-path]").forEach((img) => stickerObserver.observe(img));
  }

  function renderGroupOptions() {
    const me = store.getCurrentUser();
    const group = store.getGroups().find((g) => g.id === groupEditorId);
    const members = new Set(group ? groupMemberIds(group) : [me.uid]);
    const query = byId("groupSearch").value.trim().toLowerCase().replace(/^@/, "");
    const eligible = store.getUsers().filter((u) => !members.has(u.uid) &&
      [u.name, u.username, u.accountId].some((value) => value.toLowerCase().includes(query)));
    byId("groupOptions").innerHTML = eligible.map((u) => `
      <label class="group-option">
        <input type="checkbox" value="${esc(u.uid)}" ${selectedMembers.has(u.uid) ? "checked" : ""} />
        ${ui.renderAvatar(u, "sm")}
        <span><strong>${esc(u.name)}</strong><small>@${esc(u.username)}</small></span>
      </label>`).join("") || `<p class="muted-desc">Tidak ada pengguna yang cocok.</p>`;
  }

  function openGroupEditor(groupId = null) {
    const me = store.getCurrentUser();
    const group = store.getGroups().find((g) => g.id === groupId);
    if (groupId && !group) return;
    const canEdit = !group || [group.ownerUid,group.coadminUid].includes(me.uid);
    groupEditorId = groupId;
    selectedMembers = new Set();
    byId("groupForm").reset();
    byId("groupModalTitle").textContent = group ? group.name : "Buat Grup";
    byId("groupNameLabel").classList.toggle("hidden", !!group);
    byId("groupName").required = !group;
    byId("groupSearch").classList.toggle("hidden", !canEdit);
    byId("groupOptions").classList.toggle("hidden", !canEdit);
    byId("btnSaveGroup").classList.toggle("hidden", !canEdit);
    byId("btnSaveGroup").textContent = group ? "Tambahkan Anggota" : "Buat Grup";
    const summary = byId("groupMembersSummary");
    summary.classList.toggle("hidden", !group);
    summary.innerHTML = group ? groupMemberIds(group).map((id) => {
      const user=store.getUserById(id);
      const owner=id===group.ownerUid, coadmin=id===group.coadminUid;
      const canManage=canEdit&&id!==me.uid&&!owner&&(!coadmin||group.ownerUid===me.uid);
      const action=(key,label)=>`<button type="button" class="btn-secondary-sm" data-group-action="${key}" data-member="${esc(id)}">${label}</button>`;
      return `<div class="group-admin-row"><strong>${user?"@"+esc(user.username):"Pengguna"}${owner?" · Pemilik":coadmin?" · Admin kedua":""}</strong>
        ${canManage?`<div>${action("warn","Peringatkan")}${action("kick","Keluarkan")}${group.ownerUid===me.uid?action(coadmin?"demote":"promote",coadmin?"Lepas admin":"Jadikan admin kedua"):""}</div>`:""}</div>`;
    }).join("") : "";
    openModal("groupModal");
    if (canEdit) byId(group ? "groupSearch" : "groupName").focus();
  }

  /* =========================================================
     5. PROFIL SAYA & PENGATURAN AKUN
     ========================================================= */
  function repostedPosts(uid) {
    const posts=new Map(store.getPosts().map((post)=>[post.id,post]));
    return store.getReposts().filter((row)=>row.user_id===uid).map((row)=>posts.get(row.post_id)).filter(Boolean);
  }

  function renderMyProfile() {
    const me = window.FloidStore.getCurrentUser();
    if (!me) return;

    const heroCard = document.getElementById("myProfileHeaderCard");
    heroCard.innerHTML = window.FloidUI.renderProfileHero(me, me, true);

    document.getElementById("btnTriggerSettings")?.addEventListener("click", openProfileSettings);

    const allPosts = window.FloidStore.getPosts();
    const list =
      myProfileSubTab === "posts"
        ? allPosts.filter((p) => p.authorUid === me.uid)
        : myProfileSubTab === "reposts" ? repostedPosts(me.uid)
        : allPosts.filter((p) => Array.isArray(p.likes) && p.likes.includes(me.uid));

    const container = document.getElementById("myProfilePostsList");
    if (list.length === 0) {
      container.innerHTML = `
        <div class="empty-state-box">
          <h4>${myProfileSubTab === "posts" ? "Belum ada postingan" : myProfileSubTab === "reposts" ? "Belum ada repost" : "Belum ada postingan disukai"}</h4>
          <p>${
            myProfileSubTab === "posts"
              ? "Postingan yang Anda bagikan akan tampil rapi di sini."
              : myProfileSubTab === "reposts" ? "Kiriman yang kamu repost akan tampil di sini." : "Tekan ikon hati pada postingan untuk menyimpannya di sini."
          }</p>
        </div>
      `;
    } else {
      container.innerHTML = list.map((p) => window.FloidUI.renderPostCard(p, me)).join("");
    }
    window.FloidV95.watchVideos(container);
  }

  function openProfileSettings() {
    const me = window.FloidStore.getCurrentUser();
    if (!me) return;

    pendingSettingsAvatarBase64 = null;
    document.getElementById("settingsAvatarPreview").innerHTML = window.FloidUI.renderAvatarInner(me);
    document.getElementById("settingsAccountIdDisplay").textContent = me.accountId;
    document.getElementById("settingsNameInput").value = me.name;
    document.getElementById("settingsUsernameInput").value = me.username;
    document.getElementById("settingsBioInput").value = me.bio || "";

    const toggle = document.getElementById("settingsPrivateToggle");
    toggle.checked = Boolean(me.isPrivate);
    updatePrivacyLabel(toggle.checked);

    openModal("settingsModal");
  }

  function updatePrivacyLabel(isPrivate) {
    document.getElementById("privacyStatusTitle").textContent = isPrivate ? "Akun Privat" : "Akun Publik";
    document.getElementById("privacyStatusDesc").textContent = isPrivate
      ? "Hanya Anda yang dapat melihat daftar postingan Anda saat pengguna lain membuka profil."
      : "Semua pengguna dapat melihat postingan dan aktivitas profil Anda.";
  }

  /* =========================================================
     6. NOTIFIKASI & KOMENTAR
     ========================================================= */
  let claimBusy = false;
  const eventClaims = new Set();
  const roleRewardCoins = (user) => user.isDeveloper || user.isExecutive ? Math.max(0, 500 - user.roleCoinsReceived) : 0;
  const hasRoleReward = (user) => roleRewardCoins(user) > 0;

  function renderNotificationsModal() {
    const me = window.FloidStore.getCurrentUser();
    if (!me) return;

    const myNotifs = store.getNotifs().filter((n) => n.toUid === me.uid && !["badge_event","paper_plane"].includes(n.type));
    const eventBadges = store.getPendingEventBadges();
    const container = document.getElementById("notificationsListContainer");

    if (myNotifs.length === 0 && !eventBadges.length && !hasRoleReward(me)) {
      container.innerHTML = `<div class="empty-state-box"><h4>Belum ada notifikasi</h4><p>Interaksi seperti like, komentar, share, dan pengikut baru akan muncul di sini.</p></div>`;
    } else {
      container.innerHTML = myNotifs
        .map((n) => {
          const actor = window.FloidStore.getUserById(n.fromUid);
          const actorName = actor ? actor.name : "Sistem FloidHub";
          return `
            <div class="notif-card ${n.read ? "" : "unread"}">
              <div class="user-row-left" ${actor ? `data-stalk-uid="${window.FloidUI.escapeHTML(actor.uid)}"` : ""}>
                ${actor ? ui.renderAvatar(actor) : `<span class="avatar-circle sm">!</span>`}
                <div class="user-row-info">
                  <div style="font-size:13px;"><strong>${window.FloidUI.escapeHTML(actorName)}</strong> ${window.FloidUI.escapeHTML(n.text)}</div>
                  <div class="user-row-sub">${ui.timeAgo(n.createdAt)}</div>
                  ${n.type === "plus_order" ? '<button type="button" class="link-btn sm" data-open-plus>Kelola pembayaran</button>' : n.type === "plus_status" ? '<button type="button" class="link-btn sm" data-open-plus>Buka FloidHub+</button>' :
                    n.type === "wave" && actor ? `<button type="button" class="link-btn sm" data-wave-chat="${esc(actor.uid)}">Buka chat</button>` :
                    n.groupId ? `<button class="link-btn sm" type="button" data-open-group="${esc(n.groupId)}">Buka grup</button>` :
                    n.postId && store.getPosts().some((p) => p.id === n.postId) ?
                      `<button class="link-btn sm" type="button" data-open-notif-post="${esc(n.postId)}">Buka postingan</button>` : ""}
                </div>
              </div>
            </div>
          `;
        })
        .join("");
    }

    for (const id of eventBadges) {
      const badge = window.FloidCatalog.items[id];
      container.insertAdjacentHTML("afterbegin", `<article class="notif-card role-reward unread">
        <div>${ui.renderDevBadge({ ...me, equippedBadge: id }, false)}<p>${badge.description}</p></div>
        <button type="button" class="btn-secondary-sm" data-claim-event="${id}" ${eventClaims.has(id) ? "disabled" : ""}>Klaim</button>
      </article>`);
    }
    if (hasRoleReward(me)) {
      container.insertAdjacentHTML("afterbegin", `<article class="notif-card role-reward unread">
        ${ui.coinIcon}<div><strong>expensive developer</strong>
        <p>${roleRewardCoins(me)} koin gratis · satu kali klaim</p></div>
        <button id="btnClaimRoleCoins" type="button" class="btn-secondary-sm" ${claimBusy ? "disabled" : ""}>Klaim</button>
      </article>`);
    }
    openModal("notifModal");
    void window.FloidSocial.refresh();
  }

  function openReport(postId, commentId = null) {
    reportTarget = { postId, commentId };
    byId("reportTitle").textContent = commentId ? "Laporkan Komentar" : "Laporkan Postingan";
    byId("reportExtraNote").value = "";
    document.querySelector('input[name="reportReason"]').checked = true;
    openModal("reportModal");
  }

  function setCommentReply(comment) {
    replyToCommentId = comment?.id || null;
    byId("commentReplyContext").classList.toggle("hidden", !comment);
    if (comment) {
      const author = store.getUserById(comment.authorUid);
      byId("commentReplyLabel").textContent = `Membalas ${author ? "@" + author.username : "komentar"}`;
    }
  }

  function openCommentsModal(postId, reopen = false) {
    const post = store.getPosts().find((p) => p.id === postId);
    if (!post) {
      closeModal("commentModal");
      return;
    }
    if (reopen || activeCommentPostId !== postId) {
      setCommentReply(null);
      byId("commentSubmitForm").reset();
      byId("commentMentionOptions").classList.add("hidden");
    }
    activeCommentPostId = postId;
    byId("commentPostPreview").innerHTML = `<div class="comment-preview-author">${ui.renderAvatar(store.getUserById(post.authorUid), "comment-avatar")}<strong>${esc(store.getUserById(post.authorUid)?.name || "Pengguna")}</strong></div><div>${ui.renderMentions(post.content, post.mentions)}</div>`;
    const container = byId("commentsListContainer");
    const comments = post.comments || [];
    const me = store.getCurrentUser();
    const indexed = new Map(comments.map((c) => [c.id, c]));
    const children = new Map();
    for (const comment of comments) {
      const key = indexed.has(comment.parentId) ? comment.parentId : null;
      if (!children.has(key)) children.set(key, []);
      children.get(key).push(comment);
    }

    const rows = [], visited = new Set();
    const stack = [...comments.slice().reverse(), ...(children.get(null) || []).slice().reverse()]
      .map((comment) => [comment, 0]);
    while (stack.length) {
      const [c, depth] = stack.pop();
      if (visited.has(c.id)) continue;
      visited.add(c.id);
      const author = store.getUserById(c.authorUid);
      const parent = indexed.get(c.parentId);
      const parentAuthor = parent && store.getUserById(parent.authorUid);
      const liked = c.reactions.some((r) => r.uid === me.uid);
      rows.push(`
        <div class="comment-item ${depth ? "comment-nested" : ""}" style="--comment-indent:${Math.min(depth, 3) * 13}px">
          <div class="post-name-row">
            ${ui.renderAvatar(author, "comment-avatar")}
            <button class="comment-author" type="button" ${author ? `data-stalk-uid="${esc(author.uid)}"` : "disabled"}>${esc(author?.name || "Pengguna")}</button>
            ${ui.renderVerifiedBadge(author)}${ui.renderDevBadge(author)}
            <span class="user-row-sub">• ${ui.timeAgo(c.createdAt)}</span>
          </div>
          ${parentAuthor ? `<small class="reply-parent">Membalas @${esc(parentAuthor.username)}</small>` : ""}
          <div class="comment-text">${ui.renderMentions(c.text, c.mentions)}</div>
          <div class="comment-actions">
            <button type="button" data-comment-like="${esc(c.id)}" aria-pressed="${liked}">
              <span aria-hidden="true">${liked ? "♥" : "♡"}</span> ${c.reactions.length}
              <span class="sr-only">${liked ? "Batal suka" : "Suka"}</span>
            </button>
            <button type="button" data-reply-comment="${esc(c.id)}">Balas</button>
            ${[c.authorUid,post.authorUid].includes(me.uid) ? `<button type="button" data-delete-comment="${esc(c.id)}">Hapus untuk semua</button>` : ""}
            ${c.authorUid !== me.uid ? `<button type="button" data-report-comment="${esc(c.id)}">Laporkan</button>` : ""}
          </div>
        </div>`);
      for (const child of [...(children.get(c.id) || [])].reverse()) stack.push([child, depth + 1]);
    }

    const scrollTop = container.scrollTop;
    container.innerHTML = rows.join("") || `<p class="muted-desc chat-empty">Belum ada komentar.</p>`;
    container.scrollTop = reopen ? 0 : scrollTop;
    if (replyToCommentId && !indexed.has(replyToCommentId)) setCommentReply(null);
    openModal("commentModal");
    if (reopen) byId("commentModal").querySelector(".close-modal-btn").focus({ preventScroll: true });
  }

  function initMentionInput(input, options) {
    function showOptions() {
      const cursor = input.selectionStart;
      const match = input.value.slice(0, cursor).match(/(^|[^a-zA-Z0-9_.@])@([a-zA-Z0-9_.]*)$/);
      const candidates = match ? store.getMentionCandidates().filter((user) =>
        user.username.toLowerCase().startsWith(match[2].toLowerCase())).slice(0, 6) : [];
      options.innerHTML = candidates.map((u) => `<button type="button" data-mention-name="${esc(u.username)}">
        <strong>@${esc(u.username)}</strong><span>${esc(u.name)}</span>
      </button>`).join("");
      options.classList.toggle("hidden", !candidates.length);
      if (!candidates.length) return;
      options.onclick = (event) => {
        const button = event.target.closest("[data-mention-name]");
        if (!button) return;
        const start = cursor - match[2].length - 1;
        const end = cursor + (input.value.slice(cursor).match(/^[a-zA-Z0-9_.]*/)?.[0].length || 0);
        const value = "@" + button.dataset.mentionName + " ";
        if (input.value.length - (end - start) + value.length > input.maxLength) return;
        input.setRangeText(value, start, end, "end");
        input.focus();
        input.dispatchEvent(new Event("input", { bubbles: true }));
        options.classList.add("hidden");
      };
    }
    input.addEventListener("input", showOptions);
    input.addEventListener("click", showOptions);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape") options.classList.add("hidden");
      if (event.key === "ArrowDown" && !options.classList.contains("hidden")) {
        event.preventDefault();
        options.querySelector("button")?.focus();
      }
    });
  }

  function openFollowListModal(targetUid, mode) {
    const _t = window.FloidStore.getUserById(targetUid), _m = window.FloidStore.getCurrentUser();
    if (_t && _t.isDeveloper && (!_m || _m.uid !== _t.uid)) { window.FloidUI.toast("This list is private."); return; }
    const target = window.FloidStore.getUserById(targetUid);
    if (!target) return;

    const uids = mode === "followers" ? target.followers || [] : target.following || [];
    document.getElementById("followListModalTitle").textContent =
      mode === "followers" ? `Followers (${uids.length})` : `Following (${uids.length})`;

    const container = document.getElementById("followListContainer");
    if (uids.length === 0) {
      container.innerHTML = `<p class="muted-desc" style="text-align:center;padding:24px 0;">Belum ada daftar ${mode === "followers" ? "pengikut" : "mengikuti"}.</p>`;
    } else {
      container.innerHTML = uids
        .map((uid) => {
          const u = window.FloidStore.getUserById(uid);
          if (!u) return "";
          return `
            <div class="user-row-card">
              <div class="user-row-left" data-stalk-uid="${window.FloidUI.escapeHTML(u.uid)}">
                ${ui.renderAvatar(u, "sm")}
                <div class="user-row-info">
                  <div class="user-row-name">
                    <span>${window.FloidUI.escapeHTML(u.name)}</span>
                    ${window.FloidUI.renderDevBadge(u)}
                    <span class="id-chip">${window.FloidUI.escapeHTML(u.accountId)}</span>
                  </div>
                  <div class="user-row-sub">@${window.FloidUI.escapeHTML(u.username)}</div>
                </div>
              </div>
            </div>
          `;
        })
        .join("");
    }

    openModal("followListModal");
  }

  /* =========================================================
     7. BOOTSTRAP & EVENT DELEGATION
     ========================================================= */
  let editingPostId = null;
  let composerRevision = 0;
  function openComposer(post = null) {
    composerRevision++;
    editingPostId = post?.id || null;
    byId("btnPublishPost").disabled = false;
    byId("composerTitle").textContent = post ? "Edit postingan" : "Buat Postingan";
    byId("btnPublishPost").textContent = post ? "Simpan perubahan" : "Publikasikan";
    byId("postMentionOptions").classList.add("hidden");
    byId("postImageInput").value = "";
    window.FloidV95.resetComposer(Boolean(post));
    byId("postContentInput").value = post?.content || "";
    const select = byId("postTagSelect");
    select.querySelector("[data-legacy-tag]")?.remove();
    if (post && !Array.from(select.options).some((option) => option.value === (post.tag || ""))) {
      const option = new Option(post.tag || "Tanpa tag", post.tag || "");
      option.dataset.legacyTag = "";
      select.add(option);
    }
    if (post) select.value = post.tag || "";
    else select.selectedIndex = 0;
    byId("postCharCounter").textContent = `${byId("postContentInput").value.length}/500`;
    pendingPostImageBase64 = post?.imageUrl || "";
    byId("postImagePreviewWrap").classList.toggle("hidden", !pendingPostImageBase64);
    if (pendingPostImageBase64) byId("postImagePreview").src = pendingPostImageBase64;
    else byId("postImagePreview").removeAttribute("src");
    openModal("composerModal");
  }

  let stickerDraft = null;
  let stickerRevision = 0;
  let stickerPreviewUrl = "";
  const stickerUrls = new Map();
  const stickerObserver = new IntersectionObserver((entries, observer) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      const path = target.dataset.stickerPath;
      let cached = stickerUrls.get(path);
      if (!cached || cached.until < Date.now()) {
        cached = { until: Date.now() + 50000, url: store.getStickerUrl(path) };
        stickerUrls.set(path, cached);
        if (stickerUrls.size > 100) stickerUrls.delete(stickerUrls.keys().next().value);
      }
      cached.url.then((url) => { if (target.isConnected) target.src = url; }).catch(() => {
        if (stickerUrls.get(path) === cached) stickerUrls.delete(path);
        if (target.isConnected) target.alt = "Stiker tidak tersedia";
      });
    }
  }, { rootMargin: "150px" });

  function resetSticker() {
    stickerRevision++;
    stickerDraft = null;
    if (stickerPreviewUrl) URL.revokeObjectURL(stickerPreviewUrl);
    stickerPreviewUrl = "";
    byId("stickerFile").value = "";
    byId("stickerPreview").removeAttribute("src");
    byId("stickerPreviewBar").classList.add("hidden");
  }

  async function prepareSticker(event) {
    const file = event.target.files[0];
    if (!file) return;
    resetSticker();
    const revision = stickerRevision;
    let image;
    try {
      if (!file.type.startsWith("image/") || file.size > 20 * 1024 * 1024) {
        throw new Error("Pilih foto galeri berukuran maksimal 20 MB.");
      }
      image = await createImageBitmap(file);
      const scale = Math.min(1, 256 / Math.max(image.width, image.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", .82));
      if (revision !== stickerRevision) return;
      if (!blob || blob.type !== "image/webp" || blob.size > 131072) throw new Error("Foto ini gagal dibuat menjadi stiker.");
      stickerDraft = blob;
      stickerPreviewUrl = URL.createObjectURL(blob);
      byId("stickerPreview").src = stickerPreviewUrl;
      byId("stickerPreviewBar").classList.remove("hidden");
    } catch (error) {
      if (revision === stickerRevision) ui.toast(error.message, "error");
    } finally {
      image?.close();
    }
  }

  async function sendPreparedSticker(event) {
    const button = event.currentTarget;
    const revision = stickerRevision;
    const groupId = activeGroupId, toUid = activeChatPartnerUid;
    if (!stickerDraft || (!groupId && !toUid) || button.disabled) return;
    button.disabled = true;
    try {
      await store.sendSticker({ groupId, toUid, blob: stickerDraft });
      if (revision === stickerRevision) resetSticker();
    } catch (error) {
      ui.toast(error.message, "error");
    } finally {
      button.disabled = false;
    }
  }

  // Realtime: setiap perubahan dari Supabase langsung merender ulang tampilan aktif
  window.FloidStore.onChange((key) => {
    if (!window.FloidStore.getCurrentUser() || document.getElementById("appShell").classList.contains("hidden")) return;
    if (["social","globalChat","gachaHighlight"].includes(key)) return;
    if (["stories", "storySeen"].includes(key)) { window.FloidStories?.renderRail(); return; }
    updateUnreadBadges();
    if (activeTab === "home") renderFeed();
    else if (activeTab === "explore") renderExplore();
    else if (activeTab === "chat" && ["chats", "groups", "users", "all"].includes(key)) {
      if (activeGroupId&&!store.getGroups().some((group)=>group.id===activeGroupId)) {
        closeModal("groupModal");
        renderChatThreads();
      } else if (activeChatPartnerUid || activeGroupId) openChatRoom(activeChatPartnerUid, activeGroupId);
      else renderChatThreads();
    }
    else if (activeTab === "profile") renderMyProfile();
    if (activeStalkUid && !document.getElementById("stalkModal").classList.contains("hidden")) openStalkProfile(activeStalkUid);
    if (["notifs","users","all"].includes(key) && !byId("notifModal").classList.contains("hidden")) renderNotificationsModal();
    if (["posts", "users", "all"].includes(key) && activeCommentPostId && !byId("commentModal").classList.contains("hidden")) openCommentsModal(activeCommentPostId);
  });

  function enterAuthenticatedApp() {
    void window.FloidSocial.refresh(true);
    document.getElementById("authScreen").classList.add("hidden");
    document.getElementById("appShell").classList.remove("hidden");
    updateUnreadBadges();
    switchMainTab("home");
    window.FloidV95.openDeepLink(openStalkProfile);
  }

  function logoutToAuthScreen() {
    window.FloidLive?.room(null,null);window.FloidChatPlay?.room(null,null);
    window.FloidGlobalChat.close();
    window.FloidStore.setCurrentSessionUid(null);
    document.querySelectorAll(".modal-backdrop").forEach((modal) => modal.classList.add("hidden"));
    byId("storyViewer")?.close();
    byId("planeDialog").close();
    resetSticker();
    stickerObserver.disconnect();
    stickerUrls.clear();
    activeChatPartnerUid = activeGroupId = activeCommentPostId = activeStalkUid = null;
    document.body.classList.remove("room-open");
    document.getElementById("appShell").classList.add("hidden");
    document.getElementById("authScreen").classList.remove("hidden");
    window.FloidUI.toast("Anda telah keluar dari akun.");
  }

  document.addEventListener("DOMContentLoaded", () => {

    window.FloidAuth.initAuthEvents(() => {
      enterAuthenticatedApp();
    });

    document.addEventListener("floidhub-passkey",enterAuthenticatedApp);


    // Cek sesi aktif saat halaman dibuka
    window.FloidStore.ready.then((u) => { if (u) enterAuthenticatedApp(); });

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && activeTab === "chat" && (activeChatPartnerUid || activeGroupId)) openChatRoom(activeChatPartnerUid, activeGroupId);
    });
    byId("btnAccountInfo").onclick = () => {
      const user = store.getUserById(activeStalkUid);
      if (!user) return;
      const formatDate = (date) => date ? new Date(date).toLocaleDateString("id-ID", { dateStyle: "long" }) : "Belum tercatat";
      const rows = [
        ["ID akun", user.accountId], ["Bergabung", formatDate(user.createdAt)],
        ["Pergantian username", `${user.usernameChanges} kali`]
      ];
      if (user.isVerified) rows.push(
        ["Jenis akun", user.isDeveloper ? "Developer" : user.isExecutive ? "Executive" : "Terverifikasi"],
        ["Tanggal verifikasi", formatDate(user.verifiedAt)]
      );
      byId("accountInfoContent").innerHTML = `<div class="account-summary">
        ${ui.renderAvatar(user, "md")}
        <div><strong>${esc(user.name)} ${ui.renderVerifiedBadge(user)}</strong><small>@${esc(user.username)}</small></div>
      </div><dl>${rows.map(([label,value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>`;
      openModal("accountInfoModal");
    };

    // Navigasi Bar Bawah
    document.querySelectorAll(".nav-tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchMainTab(btn.dataset.tab));
    });

    // Filter Beranda
    document.querySelectorAll("[data-feed-filter]").forEach((pill) => {
      pill.addEventListener("click", () => {
        document.querySelectorAll("[data-feed-filter]").forEach((p) => p.classList.remove("active"));
        pill.classList.add("active");
        feedFilter = pill.dataset.feedFilter;
        renderFeed();
      });
    });

    // Sub-tab Profil Saya
    document.querySelectorAll("[data-profile-tab]").forEach((tab) => {
      tab.addEventListener("click", () => {
        document.querySelectorAll("[data-profile-tab]").forEach((t) => t.classList.remove("active"));
        tab.classList.add("active");
        myProfileSubTab = tab.dataset.profileTab;
        renderMyProfile();
      });
    });

    // Pencarian Jelajah
    document.getElementById("exploreSearchInput").addEventListener("input", renderExplore);

    // Buka Modal Buat Postingan
    byId("btnOpenComposer").addEventListener("click", () => openComposer());

    document.getElementById("postContentInput").addEventListener("input", (e) => {
      document.getElementById("postCharCounter").textContent = `${e.target.value.length}/500`;
    });

    document.getElementById("postImageInput").addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const revision = ++composerRevision;
      const publish = byId("btnPublishPost");
      publish.disabled = true;
      try {
        const image = await window.FloidV95.studio(file,byId("feedPhotoEffect").value,720,"data");
        if (revision !== composerRevision) return;
        pendingPostImageBase64 = image;
        document.getElementById("postImagePreview").src = pendingPostImageBase64;
        document.getElementById("postImagePreviewWrap").classList.remove("hidden");
      } catch {
        window.FloidUI.toast("Gagal memproses gambar.", "error");
      } finally {
        if (revision === composerRevision) publish.disabled = false;
      }
    });

    byId("feedPhotoEffect").addEventListener("change", () => {
      const input=byId("postImageInput");
      if (input.files.length) input.dispatchEvent(new Event("change"));
    });

    document.getElementById("btnRemovePostImage").addEventListener("click", () => {
      composerRevision++;
      byId("btnPublishPost").disabled = false;
      pendingPostImageBase64 = "";
      document.getElementById("postImageInput").value = "";
      document.getElementById("postImagePreviewWrap").classList.add("hidden");
    });

    initMentionInput(byId("postContentInput"), byId("postMentionOptions"));
    initMentionInput(byId("commentInputField"), byId("commentMentionOptions"));
    byId("btnPublishPost").addEventListener("click", async (event) => {
      const button = event.currentTarget;
      const content = byId("postContentInput").value.trim();
      const tag = byId("postTagSelect").value;
      if (!store.getCurrentUser() || button.disabled) return;
      const video = window.FloidV95.video();
      if (!content && !pendingPostImageBase64 && !video && !editingPostId) {
        ui.toast("Tulis sesuatu atau pilih foto terlebih dahulu.", "warning");
        return;
      }
      button.disabled = true;
      try {
        const postId = editingPostId;
        window.FloidV95.guard(content,"post");
        const payload = { content, tag, imageUrl: pendingPostImageBase64, video };
        if (postId) await store.editPost(postId, payload);
        else await store.publishPost(payload);
        closeModal("composerModal");
        ui.toast(postId ? "Perubahan disimpan." : "Postingan berhasil dipublikasikan!", "success");
        if (activeTab === "profile") renderMyProfile();
        else if (!postId) switchMainTab("home");
      } catch (error) {
        ui.toast(error.message, "error");
      } finally {
        button.disabled = false;
      }
    });

    byId("btnCancelReply").onclick = () => setCommentReply(null);
    byId("commentSubmitForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const input = byId("commentInputField");
      const button = event.submitter || event.currentTarget.querySelector("button");
      const postId = activeCommentPostId;
      const text = input.value.trim();
      if (!store.getCurrentUser() || !postId || !text || button.disabled) return;
      button.disabled = true;
      try {
        window.FloidV95.guard(text,`comment:${postId}`);
        await store.addComment(postId, replyToCommentId, text);
        window.FloidV95.remember(text,`comment:${postId}`);
        if (activeCommentPostId === postId) {
          input.value = "";
          setCommentReply(null);
          byId("commentMentionOptions").classList.add("hidden");
        }
      } catch (error) {
        ui.toast(error.message, "error");
      } finally {
        button.disabled = false;
      }
    });

    // Notifikasi Modal
    document.getElementById("btnOpenNotifications").addEventListener("click", () => {
      renderNotificationsModal();
      void store.refresh("notifs").catch(() => {});
    });
    document.getElementById("btnMarkAllNotifRead").addEventListener("click", () => {
      const me = window.FloidStore.getCurrentUser();
      if (!me) return;
      const notifs = window.FloidStore.getNotifs();
      notifs.forEach((n) => {
        if (n.toUid === me.uid) n.read = true;
      });
      window.FloidStore.saveNotifs(notifs);
      updateUnreadBadges();
      renderNotificationsModal();
    });

    byId("btnSubmitReport").addEventListener("click", async (event) => {
      const me = store.getCurrentUser();
      const post = store.getPosts().find((p) => p.id === reportTarget?.postId);
      const comment = reportTarget?.commentId && post?.comments.find((c) => c.id === reportTarget.commentId);
      const button = event.currentTarget;
      if (!me || !post || button.disabled || (reportTarget.commentId && !comment)) return;
      const reason = document.querySelector('input[name="reportReason"]:checked').value;
      const note = byId("reportExtraNote").value.trim();
      const author = store.getUserById(comment?.authorUid || post.authorUid);
      button.disabled = true;
      try {
        await store.reportContent({ postId: comment ? null : post.id, commentId: comment?.id, reason: note ? reason + " — " + note : reason });
        closeModal("reportModal");
        ui.toast("Laporan tersimpan untuk ditinjau.", "success");
        void window.FloidEmail.sendDeveloperReport({
          postId: comment ? `${post.id} / komentar ${comment.id}` : post.id,
          reporter: `${me.name} (@${me.username} / ${me.accountId})`,
          author: author ? `${author.name} (@${author.username} / ${author.accountId})` : comment?.authorUid || post.authorUid,
          reason, note, excerpt: (comment?.text || post.content).slice(0, 140)
        });
      } catch (error) {
        ui.toast(error.message, "error");
      } finally {
        button.disabled = false;
      }
    });

    byId("btnCreateGroup").onclick = () => openGroupEditor();
    byId("groupSearch").addEventListener("input", renderGroupOptions);
    byId("groupOptions").addEventListener("change", (event) => {
      const option = event.target;
      if (!option.matches('input[type="checkbox"]')) return;
      if (option.checked && selectedMembers.size >= 30) {
        option.checked = false;
        ui.toast("Maksimal 30 undangan sekaligus.", "warning");
        return;
      }
      if (option.checked) selectedMembers.add(option.value);
      else selectedMembers.delete(option.value);
    });
    byId("groupForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = byId("btnSaveGroup");
      const name = byId("groupName").value.trim();
      if (!store.getCurrentUser() || button.disabled) return;
      if (groupEditorId && !selectedMembers.size) return ui.toast("Pilih pengguna yang ingin ditambahkan.", "warning");
      button.disabled = true;
      try {
        const id = await store.saveGroup(groupEditorId, name, Array.from(selectedMembers));
        closeModal("groupModal");
        openChatRoom(null, id);
        ui.toast(groupEditorId ? "Anggota ditambahkan." : "Grup berhasil dibuat.", "success");
      } catch (error) {
        ui.toast(error.message, "error");
      } finally {
        button.disabled = false;
      }
    });
    byId("btnBackChatList").addEventListener("click", renderChatThreads);
    byId("pickSticker").onclick = () => byId("stickerFile").click();
    byId("cancelSticker").onclick = resetSticker;
    byId("stickerFile").onchange = prepareSticker;
    byId("sendSticker").onclick = sendPreparedSticker;
    document.addEventListener("keydown", (e) => {
      if (e.target.matches('[role="button"][data-equipment-user]') && ["Enter", " "].includes(e.key)) {
        e.preventDefault();
        e.target.click();
      }
    });
    let previousDraft = "";
    let draftPartner = null;
    byId("chatMessageInput").addEventListener("social-reset", () => { previousDraft = ""; });
    byId("chatMessageInput").addEventListener("input", (event) => {
      const draft = event.target.value.trim();
      if (draftPartner === activeChatPartnerUid && previousDraft && !draft && activeChatPartnerUid) {
        window.FloidSocial.erased(activeChatPartnerUid);
      }
      previousDraft = draft;
      draftPartner = activeChatPartnerUid;
    });
    document.addEventListener("floidhub-direct-chat", (event) => {
      closeModal("notifModal");
      openChatRoom(event.detail);
    });
    byId("chatSendForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const input = byId("chatMessageInput");
      const button = event.submitter || event.currentTarget.querySelector('button[type="submit"]');
      const text = input.value.trim();
      const toUid = activeChatPartnerUid, groupId = activeGroupId;
      if (!store.getCurrentUser() || (!toUid && !groupId) || !text || button.disabled) return;
      button.disabled = true;
      try {
        window.FloidV95.guard(text,"chat");
        await store.sendMessage({ toUid, groupId, text });

        window.FloidV95.sound("send");
        if (toUid === activeChatPartnerUid && groupId === activeGroupId && input.value.trim() === text) {
          input.value = "";
          previousDraft = "";
        }
      } catch (error) {
        ui.toast(error.message, "error");
      } finally {
        button.disabled = false;
      }
    });

    // Pengaturan Profil: Foto, Username, Bio, Privat/Publik, & Logout
    document.getElementById("settingsAvatarInput").addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        pendingSettingsAvatarBase64 = await compressImageFile(file, 256, 0.85);
        document.getElementById("settingsAvatarPreview").innerHTML = `<img src="${pendingSettingsAvatarBase64}" alt="Avatar baru" />`;
      } catch {
        window.FloidUI.toast("Gagal memuat foto profil.", "error");
      }
    });

    document.getElementById("btnResetAvatar").addEventListener("click", () => {
      const me = window.FloidStore.getCurrentUser();
      if (!me) return;
      pendingSettingsAvatarBase64 = "";
      const tempUser = Object.assign({}, me, { avatarUrl: "" });
      document.getElementById("settingsAvatarPreview").innerHTML = window.FloidUI.renderAvatarInner(tempUser);
    });

    document.getElementById("settingsUsernameInput").addEventListener("input", (e) => {
      e.target.value = e.target.value.toLowerCase().replace(/[^a-z0-9._]/g, "");
    });

    document.getElementById("settingsPrivateToggle").addEventListener("change", (e) => {
      updatePrivacyLabel(e.target.checked);
    });

    document.getElementById("btnSaveSettings").addEventListener("click", async (event) => {
      const me = window.FloidStore.getCurrentUser();
      if (!me) return;

      const newName = document.getElementById("settingsNameInput").value.trim();
      const newUsername = document.getElementById("settingsUsernameInput").value.trim().toLowerCase();
      const newBio = document.getElementById("settingsBioInput").value.trim();
      const isPrivate = document.getElementById("settingsPrivateToggle").checked;

      if (newName.length < 2) {
        window.FloidUI.toast("Nama tampilan minimal 2 karakter.", "error");
        return;
      }
      if (newUsername.length < 3) {
        window.FloidUI.toast("Username minimal 3 karakter.", "error");
        return;
      }

      const duplicateUser = window.FloidStore.getUserByUsername(newUsername);
      if (duplicateUser && duplicateUser.uid !== me.uid) {
        window.FloidUI.toast(`Username @${newUsername} sudah dipakai pengguna lain.`, "error");
        return;
      }

      const limit=window.FloidPlus.active(me)?10:5;
      if(newName!==me.name&&me.nicknameChanges>=limit){ui.toast(`Batas perubahan nickname (${limit} kali) sudah tercapai.`,"error");return;}
      const button=event.currentTarget;
      if(button.disabled)return;
      const fields={name:newName,username:newUsername,bio:newBio,is_private:isPrivate};
      if(pendingSettingsAvatarBase64!==null)fields.avatar_url=pendingSettingsAvatarBase64;
      button.disabled=true;
      try{
        await store.updateProfile(fields);
        closeModal("settingsModal");
        ui.toast("Pengaturan profil berhasil disimpan!","success");
        renderMyProfile();
      }catch(error){ui.toast(error.message,"error");}
      finally{button.disabled=false;}
    });

    document.getElementById("btnLogout").addEventListener("click", logoutToAuthScreen);

    // Tutup Modal via Tombol Close atau Backdrop
    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
    });

    document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) backdrop.classList.add("hidden");
      });
    });

    // Global Event Delegation untuk Card Actions, Stalking, Like, Share, Report, Follow
    document.body.addEventListener("click", async (e) => {
      const me = window.FloidStore.getCurrentUser();
      if (!me) return;

      // Tutup dropdown postingan jika klik di luar
      if (!e.target.closest(".post-menu-wrap")) {
        document.querySelectorAll(".post-dropdown").forEach((d) => d.classList.add("hidden"));
      }

      // Toggle menu titik tiga postingan
      const toggleMenuBtn = e.target.closest("[data-toggle-menu]");
      if (toggleMenuBtn) {
        const menu = toggleMenuBtn.closest(".post-menu-wrap").querySelector(".post-dropdown");
        document.querySelectorAll(".post-dropdown").forEach((dropdown) => {
          if (dropdown !== menu) dropdown.classList.add("hidden");
        });
        menu.classList.toggle("hidden");
        return;
      }

      const edit = e.target.closest("[data-edit-post]");
      if (edit) {
        const post = store.getPosts().find((item) => item.id === edit.dataset.editPost);
        if (post?.authorUid === me.uid && ui.canEditPost(post)) openComposer(post);
        else ui.toast("Waktu edit postingan sudah habis.", "error");
        return;
      }

      const badge = e.target.closest("[data-equipment-user]");
      if (badge) {
        window.FloidCollection.openEquipment(badge.dataset.equipmentUser, badge.dataset.item);
        return;
      }

      // Hapus postingan milik sendiri
      const deletePostBtn = e.target.closest("[data-delete-post]");
      if (deletePostBtn) {
        const postId = deletePostBtn.dataset.deletePost;
        const post = store.getPosts().find((item) => item.id === postId);
        if (post?.authorUid !== me.uid || !await ui.askAction({title:"Hapus postingan?", description:"Postingan ini akan dihapus untuk semua pengguna.", label:"Hapus postingan"})) return;
        if (store.getCurrentSessionUid() !== me.uid) return;
        const remaining = window.FloidStore.getPosts().filter((p) => p.id !== postId);
        window.FloidStore.savePosts(remaining);
        window.FloidUI.toast("Postingan dihapus.");
        if (activeTab === "home") renderFeed();
        if (activeTab === "profile") renderMyProfile();
        return;
      }

      // Laporkan postingan
      const reportPostBtn = e.target.closest("[data-report-post]");
      if (reportPostBtn) {
        openReport(reportPostBtn.dataset.reportPost);
        return;
      }

      // Like postingan
      const likeBtn = e.target.closest("[data-like-post]");
      if (likeBtn) {
        const postId = likeBtn.dataset.likePost;
        const posts = window.FloidStore.getPosts();
        const post = posts.find((p) => p.id === postId);
        if (!post) return;

        post.likes = post.likes || [];
        const idx = post.likes.indexOf(me.uid);
        if (idx === -1) {
          post.likes.push(me.uid);
          window.FloidStore.pushNotification({
            toUid: post.authorUid,
            fromUid: me.uid,
            type: "like",
            text: "menyukai postingan Anda.",
            postId: post.id
          });
        } else {
          post.likes.splice(idx, 1);
        }
        window.FloidStore.savePosts(posts);

        if (activeTab === "home") renderFeed();
        if (activeTab === "profile") renderMyProfile();
        if (activeStalkUid && !document.getElementById("stalkModal").classList.contains("hidden")) {
          openStalkProfile(activeStalkUid);
        }
        return;
      }

      const notifPost = e.target.closest("[data-open-notif-post]");
      if (notifPost) {
        closeModal("notifModal");
        openCommentsModal(notifPost.dataset.openNotifPost, true);
        return;
      }

      const openGroup = e.target.closest("[data-open-group]");
      if (openGroup) {
        closeModal("notifModal");
        if (!store.getGroups().some((g) => g.id === openGroup.dataset.openGroup)) await store.refresh("groups");
        openChatRoom(null, openGroup.dataset.openGroup);
        return;
      }

      const stalkList=e.target.closest("[data-stalk-list]");
      if(stalkList&&activeStalkUid){
        stalkReposts=stalkList.dataset.stalkList==="reposts";
        openStalkProfile(activeStalkUid);
        return;
      }
      const groupAction=e.target.closest("[data-group-action]");
      if(groupAction&&groupEditorId){
        const group=groupEditorId,action=groupAction.dataset.groupAction;
        const member=groupAction.dataset.member;
        const username=store.getUserById(member)?.username;
        const target=username?`@${username}`:"anggota ini";
        groupAction.disabled=true;
        try{
          let note=null;
          if(action==="warn"){
            note=await ui.askAction({title:"Kirim peringatan",description:`Peringatan untuk ${target} · 3–300 karakter`,label:"Kirim peringatan",input:true});
            if(!note)return;
          }
          if(action==="kick"&&!await ui.askAction({title:"Keluarkan anggota?",description:`${target} akan kehilangan akses ke grup ini.`,label:"Keluarkan"}))return;
          if(action==="promote"&&store.getGroups().find((item)=>item.id===group)?.coadminUid&&
            !await ui.askAction({title:"Ganti admin kedua?",description:`${target} akan menjadi admin kedua grup.`,label:"Ganti admin"}))return;
          if(store.getCurrentSessionUid()!==me.uid||groupEditorId!==group)return;
          await store.openPlusRpc("group_manage",{p_group:group,p_user:member,p_action:action,p_note:note});
          await store.refresh("groups");
          if(!byId("groupModal").classList.contains("hidden")&&groupEditorId===group)openGroupEditor(group);
          ui.toast("Grup diperbarui.","success");
        }catch(error){ui.toast(error.message,"error");}
        finally{groupAction.disabled=false;}
        return;
      }
      const removeComment=e.target.closest("[data-delete-comment]");
      if(removeComment){
        removeComment.disabled=true;
        try{
          if(!await ui.askAction({title:"Hapus komentar?",description:"Komentar akan dihapus untuk semua pengguna. Balasannya tetap tersedia.",label:"Hapus komentar"}))return;
          if(store.getCurrentSessionUid()!==me.uid)return;
          await store.openPlusRpc("delete_floid_comment",{p_id:removeComment.dataset.deleteComment});
          await store.refresh("posts");
          ui.toast("Komentar dihapus.","success");
        }catch(error){ui.toast(error.message,"error");}
        finally{removeComment.disabled=false;}
        return;
      }
      const groupMembers = e.target.closest("[data-group-members]");
      if (groupMembers) {
        openGroupEditor(groupMembers.dataset.groupMembers);
        return;
      }

      const action = e.target.closest("[data-comment-like], [data-reply-comment], [data-report-comment]");
      if (action) {
        const post = store.getPosts().find((p) => p.id === activeCommentPostId);
        const id = action.dataset.commentLike || action.dataset.replyComment || action.dataset.reportComment;
        const comment = post?.comments.find((c) => c.id === id);
        if (!comment) return;
        if (action.dataset.replyComment) {
          setCommentReply(comment);
          byId("commentInputField").focus();
        } else if (action.dataset.reportComment) {
          openReport(post.id, comment.id);
        } else if (!pendingCommentLikes.has(id)) {
          pendingCommentLikes.add(id);
          action.disabled = true;
          try {
            await store.toggleCommentLike(id, comment.reactions.some((r) => r.uid === me.uid));
          } catch (error) {
            ui.toast(error.message, "error");
          } finally {
            action.disabled = false;
            pendingCommentLikes.delete(id);
          }
        }
        return;
      }

      // Buka komentar
      const commentBtn = e.target.closest("[data-comment-post]");
      if (commentBtn) {
        openCommentsModal(commentBtn.dataset.commentPost, true);
        return;
      }

      // Bagikan postingan
      const shareBtn = e.target.closest("[data-share-post]");
      if (shareBtn) {
        const post = window.FloidStore.getPosts().find((p) => p.id === shareBtn.dataset.sharePost);
        if (post) {
          window.FloidStore.pushNotification({
            toUid: post.authorUid,
            fromUid: me.uid,
            type: "share",
            text: "membagikan postingan Anda.",
            postId: post.id
          });
          await window.FloidV95.sharePost(post.id);
        }
        return;
      }

      if (e.target.closest("#btnOpenShop")) {
        window.FloidCollection.openShop();
        return;
      }

      const eventClaim = e.target.closest("[data-claim-event]");
      if (eventClaim) {
        const id = eventClaim.dataset.claimEvent;
        if (eventClaims.has(id) || !store.getPendingEventBadges().includes(id)) return;
        eventClaims.add(id);
        eventClaim.disabled = true;
        try {
          await store.claimEventBadge(id);
          ui.toast(`Badge ${window.FloidCatalog.items[id].name} masuk ke Equipment.`, "success");
        } catch (error) {
          ui.toast(error.message, "error");
          void store.refresh("notifs").catch(() => {});
        } finally {
          eventClaims.delete(id);
          if (!byId("notifModal").classList.contains("hidden")) renderNotificationsModal();
        }
        return;
      }

      const claim = e.target.closest("#btnClaimRoleCoins");
      if (claim) {
        if (claimBusy || !hasRoleReward(me)) return;
        const reward = roleRewardCoins(me);
        claimBusy = claim.disabled = true;
        try {
          await store.claimRoleCoins();
          ui.toast(`${reward} koin masuk ke saldo.`, "success");
        } catch (error) {
          await store.refresh("users");
          ui.toast(error.message, "error");
        } finally {
          claimBusy = false;
          if (!byId("notifModal").classList.contains("hidden")) renderNotificationsModal();
        }
        return;
      }

      // Follow / Unfollow
      const followBtn = e.target.closest("[data-toggle-follow]");
      if (followBtn) {
        const uid = followBtn.dataset.toggleFollow;
        toggleFollowUser(uid);
        document.querySelectorAll(`[data-toggle-follow="${CSS.escape(uid)}"]`).forEach((button) => {
          if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
            button.animate([{ transform: "scale(.90)" }, { transform: "scale(1.045)", offset: .55 }, { transform: "scale(1)" }], 290);
          }
        });
        return;
      }

      // Mulai Chat dari Profil / Stalk
      const startChatBtn = e.target.closest("[data-start-chat]");
      if (startChatBtn) {
        openChatRoom(startChatBtn.dataset.startChat);
        return;
      }

      // Buka Chat Room dari daftar thread
      const openThreadBtn = e.target.closest("[data-open-chat-room]");
      if (openThreadBtn) {
        openChatRoom(openThreadBtn.dataset.openChatRoom);
        return;
      }

      // Buka Daftar Pengikut / Mengikuti
      const followListTrigger = e.target.closest("[data-open-follow-list]");
      if (followListTrigger) {
        openFollowListModal(
          followListTrigger.dataset.targetUid,
          followListTrigger.dataset.openFollowList
        );
        return;
      }

      // Stalk / Cek Profil Pengguna Lain
      if (e.target.closest("[data-wave-chat], [data-social-open]")) return;
      const stalkTrigger = e.target.closest("[data-stalk-uid]");
      if (stalkTrigger) {
        closeModal("notifModal");
        closeModal("commentModal");
        closeModal("followListModal");
        openStalkProfile(stalkTrigger.dataset.stalkUid);
      }
    });
  });
})();
