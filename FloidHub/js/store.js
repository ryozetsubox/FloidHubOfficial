/**
 * FloidHub — Data Store (Supabase + Realtime)
 * API sinkron lama (getUsers/getPosts/...) dipertahankan: data dibaca dari cache
 * lokal, ditulis ke Supabase (write-through), dan cache diperbarui otomatis
 * oleh Realtime sehingga semua user melihat perubahan seketika.
 */
window.FloidStore = (function () {
  const cfg = window.FLOID_CONFIG.SUPABASE;
  const sb = window.supabase.createClient(cfg.URL, cfg.ANON_KEY, { auth: { experimental: { passkey: true } } });
  const cache = { users: [], posts: [], chats: [], notifs: [], groups: [], stories: [], eventBadges: [], reposts: [] };
  // Baseline = data terakhir yang SUDAH sinkron dengan Supabase.
  // app.js mengubah array cache langsung lalu memanggil saveX(), jadi perubahan
  // harus dibandingkan dengan snapshot ini (bukan dengan cache yang sudah ikut berubah).
  const base = { users: new Map(), posts: new Map(), chats: new Map(), notifs: new Map() };
  const snap = {
    users: (u) => ({ name: u.name, username: u.username, bio: u.bio, avatarUrl: u.avatarUrl, isPrivate: u.isPrivate, isOnline: u.isOnline, following: (u.following || []).slice() }),
    posts: (p) => ({ authorUid: p.authorUid, likes: (p.likes || []).slice() }),
    chats: (m) => ({ read: m.read }),
    notifs: (n) => ({ read: n.read })
  };
  const baseKey = { users: (x) => x.uid, posts: (x) => x.id, chats: (x) => x.id, notifs: (x) => x.id };
  function rebase(key) { if (base[key]) base[key] = new Map(cache[key].map((x) => [baseKey[key](x), snap[key](x)])); }
  const listeners = new Set();
  let me = null, authUser = null, timers = {};
  const TABLE_KEY = {
    profiles: "users", follows: "users", posts: "posts", post_reactions: "posts", comments: "posts",
    comment_reactions: "posts", messages: "chats", group_message_reads: "chats", notifications: "notifs", chat_groups: "groups", group_members: "groups", stories: "stories"
  };
  const emit = (k, value) => listeners.forEach((fn) => { try { fn(k, value); } catch (e) { console.error(e); } });
  const log = (label) => ({ error }) => {
    if (!error) return;
    console.error("[Supabase] " + label, error.message);
    if (window.FloidUI && window.FloidUI.toast) window.FloidUI.toast("Gagal menyimpan ke server (" + label + "): " + error.message, "error");
  };

  /* ---------- Mapper DB -> bentuk lama ---------- */
  const mapUser = (p, follows, stats) => ({
    plus: p.plus_status, uid: p.id, accountId: p.account_id, name: p.name, username: p.username, bio: p.bio || "",
    avatarUrl: p.avatar_url || "", isDeveloper: p.is_developer, isExecutive: p.is_executive, isVerified: p.is_verified || p.is_developer,
    verifiedAt: p.verified_at, isPrivate: p.is_private, isOnline: p.is_online, createdAt: p.created_at,
    email: authUser && authUser.id === p.id ? authUser.email : "",
    followers: follows.filter((f) => f.following_id === p.id).map((f) => f.follower_id),
    following: follows.filter((f) => f.follower_id === p.id).map((f) => f.following_id),
    roleCoinsReceived: Number(p.role_coins_received ?? (p.role_coins_claimed ? 100 : 0)),
    equippedBadge: p.equipped_badge, equippedFrame: p.equipped_frame,
    nicknameChanges: p.nickname_changes || 0, usernameChanges: p.username_changes || 0, coinBalance: Number(p.coin_balance || 0),
    receivedLikes: Number(stats[p.id]?.received_likes || 0), redeemableLikes: Number(stats[p.id]?.redeemable_likes || 0),
    followersCount: stats[p.id] ? Number(stats[p.id].followers_count) : 0,
    followingCount: stats[p.id] ? Number(stats[p.id].following_count) : 0
  });
  const mapPost = (r) => ({
    id: r.id, authorUid: r.author_id, content: r.content, editedAt: r.edited_at, mentions: r.mentions || {}, tag: r.tag, imageUrl: r.image_url || "",
    imagePath:r.image_path,videoPath: r.video_path, likeBoost: r.like_boost || 0, createdAt: r.created_at,
    likes: (r.post_reactions || []).map((x) => x.user_id),
    reactions: (r.post_reactions || []).map((x) => ({ uid: x.user_id, emoji: x.emoji })),
    comments: (r.comments || []).sort((a, b) => a.created_at.localeCompare(b.created_at)).map((c) => ({
      id: c.id, authorUid: c.author_id, parentId: c.parent_id, text: c.content, mentions: c.mentions || {}, createdAt: c.created_at,
      reactions: (c.comment_reactions || []).map((x) => ({ uid: x.user_id, emoji: x.emoji }))
    }))
  });
  const mapMsg = (m) => ({ id: m.id, fromUid: m.from_id, toUid: m.to_id, groupId: m.group_id, text: m.text, stickerPath: m.sticker_path, photoAttachment:m.photo_attachment, withdrawn: m.withdrawn, read: m.read, readers: (m.group_message_reads || []).map((r) => r.reader_id), createdAt: m.created_at });
  const mapNotif = (n) => ({ id: n.id, toUid: n.to_id, fromUid: n.from_id, type: n.type, text: n.text, postId: n.post_id, groupId: n.group_id, read: n.read, createdAt: n.created_at });

  /* ---------- Muat data ---------- */
  const loaders = {
    async users() {
      const [p, f, s] = await Promise.all([
        sb.from("profiles").select("*"), sb.from("follows").select("follower_id,following_id"), sb.from("profile_stats").select("*")
      ]);
      const vip=await sb.rpc("plus_profiles");
      const members=new Map((vip.data||[]).map((row)=>[row.user_id,row]));
      const stats = {}; (s.data || []).forEach((x) => (stats[x.id] = x));
      cache.users = (p.data || []).map((u) => mapUser({ ...u, plus_status:members.get(u.id) }, f.data || [], stats));
    },
    async posts() {
      const { data } = await sb.from("posts")
        .select("*, post_reactions(user_id,emoji), comments(*, comment_reactions(user_id,emoji))")
        .order("created_at", { ascending: false }).limit(300);
      if (data) cache.posts = data.map(mapPost);
      const reposts = await sb.from("post_reposts").select("*").order("created_at", { ascending: false }).limit(200);
      if (reposts.data) cache.reposts = reposts.data;
    },
    async chats() {
      const { data } = await sb.from("messages").select("*, group_message_reads(reader_id)").order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1000);
      const hidden = await hiddenMessages("private");
      if (data) cache.chats = data.reverse().map(mapMsg).filter((m) => !hidden.has(String(m.id)));
    },
    async notifs() {
      const uid = authUser?.id;
      if (!uid) return;
      const [notifs, events] = await Promise.all([
        sb.from("notifications").select("*").order("created_at", { ascending: false }).limit(100),
        sb.rpc("pending_event_badges")
      ]);
      if (authUser?.id !== uid) return;
      if (notifs.data) cache.notifs = notifs.data.map(mapNotif);
      if (Array.isArray(events.data)) cache.eventBadges = events.data.filter((id) => window.FloidCatalog.eventIds.includes(id));
    },
    async stories() {
      const uid = authUser?.id;
      if (!uid) return;
      const [stories, views] = await Promise.all([
        sb.from("stories").select("*").gt("expires_at", new Date().toISOString()).order("created_at").limit(200),
        sb.from("story_views").select("story_id").eq("user_id", uid)
      ]);
      if (authUser?.id !== uid || !stories.data) return;
      const seen = new Set((views.data || []).map((v) => v.story_id));
      cache.stories = stories.data.map((story) => ({ ...story, seen: seen.has(story.id) }));
    },
    async groups() {
      const [g, m] = await Promise.all([sb.from("chat_groups").select("*"), sb.from("group_members").select("*")]);
      if (!g.data || !m.data) return;
      cache.groups = g.data.map((x) => ({
        id: x.id, name: x.name, ownerUid: x.owner_id, createdAt: x.created_at,
        coadminUid: m.data.find((row)=>row.group_id===x.id&&row.coadmin)?.user_id,
        members: (m.data || []).filter((y) => y.group_id === x.id).map((y) => y.user_id)
      }));
    }
  };
  async function refresh(key) { await loaders[key](); rebase(key); me = cache.users.find((u) => authUser && u.uid === authUser.id) || null; emit(key); }
  const schedule = (key) => { clearTimeout(timers[key]); timers[key] = setTimeout(() => refresh(key), 120); };

  let channel = null;
  function subscribe() {
    if (channel) return;
    channel = sb.channel("floidhub-realtime")
      .on("postgres_changes", { event: "*", schema: "public" }, (p) => {
        if (p.table === "global_messages" && ["INSERT","UPDATE"].includes(p.eventType)) emit("globalChat", p.new);
        if (p.table === "post_reposts") schedule("posts");
        if (p.table === "gacha_highlights" && p.eventType === "INSERT") emit("gachaHighlight", p.new);
        if (p.table === "social_radar") emit("social");
        if (TABLE_KEY[p.table]) schedule(TABLE_KEY[p.table]);
        if (["post_reactions", "posts"].includes(p.table)) schedule("users");
        if (p.table === "notifications" && ["group_invite","group_removed"].includes(p.new?.type)) {
          schedule("groups");
          schedule("chats");
        }
        if (p.table === "profiles" || p.table === "follows") schedule("stories");
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED" && authUser) {
          Object.keys(loaders).forEach(schedule);
          emit("globalChat");
        }
      });
  }
  async function hydrate() {
    const { data } = await sb.auth.getSession();
    authUser = data.session ? data.session.user : null;
    if (!authUser) {
      Object.values(timers).forEach(clearTimeout);
      if (channel) { sb.removeChannel(channel); channel = null; }
      Object.keys(cache).forEach((k) => (cache[k] = []));
      Object.keys(base).forEach(rebase);
      me = null;
      return null;
    }
    await Promise.all(Object.keys(loaders).map((k) => loaders[k]()));
    Object.keys(base).forEach(rebase);
    me = cache.users.find((u) => u.uid === authUser.id) || null;
    subscribe(); emit("all");
    if (me) cleanExpiredStories(me.uid).catch(console.error);
    return me;
  }

  /* ---------- Auth ---------- */
  async function signIn(identifier, password) {
    let email = String(identifier).trim();
    if (!email.includes("@")) {
      const { data } = await sb.rpc("email_for_login", { p_username: email.replace(/^@/, "") });
      if (!data) return { error: "not_found" };
      email = data;
    }
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) return { error: error.message };
    return { user: await hydrate() };
  }
  async function signUp(r) {
    const { data, error } = await sb.auth.signUp({ email: r.email, password: r.password, options: { data: { name: r.name, username: r.username } } });
    if (error) return { error: error.message };
    if (!data.session) return { confirmationRequired: true };
    return { user: await hydrate() };
  }
  async function changePassword(oldPass, newPass) {
    const ok = await sb.auth.signInWithPassword({ email: authUser.email, password: oldPass });
    if (ok.error) return { error: "Password lama salah." };
    const { error } = await sb.auth.updateUser({ password: newPass });
    return { error: error && error.message };
  }
  async function changeEmail(newEmail) {
    const { error } = await sb.auth.updateUser({ email: newEmail });
    return { error: error && error.message };
  }
  function setCurrentSessionUid(uid) { if (!uid) sb.auth.signOut().then(hydrate); }

  /* ---------- Penulisan (diff snapshot sinkron vs array baru) ---------- */
  function saveUsers(users) {
    const mine = me && users.find((u) => u.uid === me.uid), old = me && base.users.get(me.uid);
    if (!mine || !old) return;
    const mineFollowing = mine.following || [];
    const add = mineFollowing.filter((x) => !old.following.includes(x));
    const del = old.following.filter((x) => !mineFollowing.includes(x));
    add.forEach((x) => sb.from("follows").insert({ follower_id: me.uid, following_id: x }).then(log("follow")));
    del.forEach((x) => sb.from("follows").delete().match({ follower_id: me.uid, following_id: x }).then(log("unfollow")));
    [...add.map((x) => [x, 1]), ...del.map((x) => [x, -1])].forEach(([uid, d]) => {
      const t = cache.users.find((u) => u.uid === uid); if (t) t.followersCount += d;
    });
    const f = { name: "name", username: "username", bio: "bio", avatarUrl: "avatar_url", isPrivate: "is_private", isOnline: "is_online" };
    const patch = {}; Object.keys(f).forEach((k) => { if (mine[k] !== old[k]) patch[f[k]] = mine[k]; });
    if (Object.keys(patch).length) sb.from("profiles").update(patch).eq("id", me.uid).then(log("profil"));
    base.users.set(me.uid, snap.users(mine));
    cache.users = users;
    me = mine;
  }
  function savePosts(posts) {
    posts.forEach((p) => {
      const o = base.posts.get(p.id);
      if (!o) return;
      (p.likes || []).filter((u) => u === me.uid && !o.likes.includes(u))
        .forEach(() => sb.from("post_reactions").upsert({ post_id: p.id, user_id: me.uid, emoji: "❤️" }).then(log("like")));
      o.likes.filter((u) => u === me.uid && !(p.likes || []).includes(u))
        .forEach(() => sb.from("post_reactions").delete().match({ post_id: p.id, user_id: me.uid }).then(log("unlike")));

    });
    const keep = new Set(posts.map((p) => p.id));
    base.posts.forEach((o, id) => { if (!keep.has(id) && o.authorUid === me.uid) sb.from("posts").delete().eq("id", id).then(log("hapus post")); });
    cache.posts = posts;
    rebase("posts");
  }
  async function publishPost({ content, tag, imageUrl, video }) {
    const uid = me.uid;
    const bucket = sb.storage.from("floid-post-videos");
    const path = video ? `${uid}/${crypto.randomUUID()}.${video.type === "video/mp4" ? "mp4" : "webm"}` : null;
    if (video) {
      const { error } = await bucket.upload(path, video, { contentType: video.type });
      if (error) throw error;
    }
    const { error } = await sb.from("posts").insert({ author_id: uid, content, tag: tag || null, image_url: imageUrl || null, video_path: path });
    if (error) {
      if (path) await bucket.remove([path]).catch(() => {});
      throw error;
    }
    await refresh("posts");
  }

  async function editPost(id, { content, tag, imageUrl }) {
    const { error } = await sb.rpc("edit_own_post", { p_id: id, p_content: content, p_tag: tag, p_image: imageUrl || null });
    if (error) throw error;
    await refresh("posts");
  }

  async function setEquipment(badge, frame) {
    const { error } = await sb.rpc("set_equipment", { p_badge: badge, p_frame: frame });
    if (error) throw error;
    await refresh("users");
  }

  async function addComment(postId, parentId, text) {
    const { error } = await sb.from("comments").insert({ post_id: postId, author_id: me.uid, content: text, parent_id: parentId });
    if (error) throw error;
    await refresh("posts");
  }

  function getMentionCandidates() {
    if (!me) return [];
    const following = new Set(me.following);
    return cache.users.filter((u) => following.has(u.uid) && me.followers.includes(u.uid));
  }

  function saveChats(chats) {
    chats.forEach((m) => {
      const o = base.chats.get(m.id);
      if (!o && m.fromUid === me.uid) sb.from("messages").insert({ id: m.id, from_id: me.uid, to_id: m.groupId ? null : m.toUid, group_id: m.groupId || null, text: m.text }).then(log("pesan"));
      else if (o && !o.read && m.read && m.toUid === me.uid) sb.from("messages").update({ read: true }).eq("id", m.id).then(log("baca"));
    });
    cache.chats = chats;
    rebase("chats");
  }
  function saveNotifs(notifs) {
    notifs.forEach((n) => { const o = base.notifs.get(n.id); if (o && !o.read && n.read) sb.from("notifications").update({ read: true }).eq("id", n.id).then(log("notif")); });
    cache.notifs = notifs;
    rebase("notifs");
  }
  function pushNotification({ toUid, fromUid, type, text, postId = null }) {
    if (!toUid || toUid === fromUid) return;
    sb.from("notifications").insert({ to_id: toUid, from_id: fromUid, type, text, post_id: postId }).then(log("notif"));
  }

  /* ---------- Fitur baru ---------- */
  const react = (table, key, id, emoji) => {
    const mineR = table === "post_reactions" ? cache.posts.find((p) => p.id === id) : null;
    const had = mineR && mineR.reactions.find((r) => r.uid === me.uid && r.emoji === emoji);
    return had
      ? sb.from(table).delete().match({ [key]: id, user_id: me.uid })
      : sb.from(table).upsert({ [key]: id, user_id: me.uid, emoji });
  };
  const reactPost = (postId, emoji) => react("post_reactions", "post_id", postId, emoji).then(log("reaksi"));
  async function toggleCommentLike(cid, liked) {
    const action = liked
      ? sb.from("comment_reactions").delete().match({ comment_id: cid, user_id: me.uid })
      : sb.from("comment_reactions").upsert({ comment_id: cid, user_id: me.uid, emoji: "❤️" }, { ignoreDuplicates: true });
    const { error } = await action;
    if (error) throw error;
    await refresh("posts");
  }

  async function reportContent({ postId = null, commentId = null, reason }) {
    const { error } = await sb.rpc("submit_content_report", { p_post: postId, p_comment: commentId, p_reason: reason });
    if (error) throw error;
  }

  const setOnline = (on) => me ? sb.rpc("plus_online",{p_online:on}).then(log("online")) : Promise.resolve();

  async function saveGroup(groupId, name, members) {
    const response = groupId
      ? await sb.rpc("add_group_members", { p_group: groupId, p_members: members })
      : await sb.rpc("create_chat_group", { p_name: name, p_members: members });
    if (response.error) throw response.error;
    await refresh("groups");
    return groupId || response.data;
  }

  async function sendMessage({ groupId = null, toUid = null, text }) {
    const { error } = await sb.from("messages").insert({ from_id: me.uid, group_id: groupId, to_id: toUid, text });
    if (error) throw error;
    await refresh("chats");
  }

  const stickerBucket = () => sb.storage.from("floid-stickers");

  async function sendSticker({ groupId, toUid, blob, photo=false }) {
    const uid = me.uid;
    const id = crypto.randomUUID();
    const path = `${uid}/${id}.webp`;
    const { error: uploadError } = await stickerBucket().upload(path, blob, { contentType: "image/webp" });
    if (uploadError) throw uploadError;
    const { error } = await sb.from("messages").insert({
      id, from_id: uid, group_id: groupId, to_id: toUid, text: "", sticker_path: path, photo_attachment:photo
    });
    if (error) {
      await stickerBucket().remove([path]);
      throw error;
    }
    await refresh("chats");
  }

  async function getStickerUrl(path) {
    const { data, error } = await stickerBucket().createSignedUrl(path, 60);
    if (error) throw error;
    return data.signedUrl;
  }

  const storyBucket = () => sb.storage.from("floid-stories");

  async function cleanExpiredStories(uid) {
    const { data } = await sb.from("stories").select("id,media_path").eq("author_id", uid)
      .lte("expires_at", new Date().toISOString()).limit(50);
    if (data?.length && authUser?.id === uid) {
      const { error } = await storyBucket().remove(data.map((s) => s.media_path));
      if (!error) await sb.from("stories").delete().in("id", data.map((s) => s.id)).eq("author_id", uid);
    }
  }

  async function publishStory({ blob, kind, durationSeconds, caption }) {
    if (!me) throw new Error("Sesi berakhir. Masuk kembali untuk mengunggah Story.");
    const authorId = me.uid;
    const extension = { "image/jpeg": "jpg", "video/webm": "webm", "video/mp4": "mp4" }[blob.type];
    const id = crypto.randomUUID();
    const path = `${authorId}/${id}.${extension}`;
    const upload = await storyBucket().upload(path, blob, { contentType: blob.type, cacheControl: "60" });
    if (upload.error) throw upload.error;
    const { error } = await sb.from("stories").insert({
      id, author_id: authorId, media_path: path, kind, duration_seconds: durationSeconds, caption
    });
    if (error) {
      const existing = await sb.from("stories").select("id").eq("id", id).maybeSingle();
      if (!existing.data) {
        if (!existing.error) await storyBucket().remove([path]);
        throw error;
      }
    }
    await refresh("stories");
    cleanExpiredStories(authorId).catch(console.error);
  }

  async function getStoryMedia(story) {
    const expiresIn = Math.min(120, Math.ceil((Date.parse(story.expires_at) - Date.now()) / 1000));
    if (expiresIn <= 0) throw new Error("Story sudah berakhir.");
    const { data, error } = await storyBucket().createSignedUrl(story.media_path, expiresIn);
    if (error) throw error;
    return data.signedUrl;
  }

  async function markStoryViewed(story) {
    if (!me || story.author_id === me.uid || story.seen) return;
    const { error } = await sb.from("story_views").upsert({ story_id: story.id, user_id: me.uid }, { ignoreDuplicates: true });
    if (!error) {
      const item = cache.stories.find((s) => s.id === story.id);
      if (item) item.seen = true;
      emit("storySeen");
    }
  }

  async function storyInfo(story) {
    if (story.author_id === me.uid) {
      const { count } = await sb.from("story_views").select("story_id", { count: "exact", head: true }).eq("story_id", story.id);
      return { count: count ?? 0 };
    }
    const { data } = await sb.from("story_reactions").select("emoji").eq("story_id", story.id).eq("user_id", me.uid).maybeSingle();
    return { emoji: data?.emoji };
  }

  async function storyFeedback(storyId, { text = null, emoji = null }) {
    const { error } = await sb.rpc("send_story_feedback", { p_story: storyId, p_text: text, p_emoji: emoji });
    if (error) throw error;
    await refresh("chats");
  }

  async function deleteStory(story) {
    const { error } = await storyBucket().remove([story.media_path]);
    if (error) throw error;
    const deleted = await sb.from("stories").delete().eq("id", story.id);
    if (deleted.error) throw deleted.error;
    await refresh("stories");
  }

  async function markGroupRead(ids) {
    const readerId = me?.uid;
    if (!ids.length || !readerId) return;
    const { error } = await sb.from("group_message_reads").upsert(
      ids.map((id) => ({ message_id: id, reader_id: readerId })), { ignoreDuplicates: true }
    );
    if (error) throw error;
    if (me?.uid === readerId) {
      const seen = new Set(ids);
      for (const message of cache.chats) {
        if (seen.has(message.id) && !message.readers.includes(readerId)) message.readers.push(readerId);
      }
    }
  }

  async function redeemLikeCoins() {
    const { error } = await sb.rpc("redeem_like_coins");
    if (error) throw error;
    await refresh("users");
  }

  async function getGachaState() {
    const { data, error } = await sb.rpc("get_gacha_state");
    if (error) throw error;
    if (!data) throw new Error("Sesi toko sudah berakhir.");
    return data;
  }

  async function pullGacha(count, requestId) {
    const { data, error } = await sb.rpc("pull_gacha", { p_count: count, p_request: requestId });
    if (error) throw error;
    return data;
  }

  async function claimRoleCoins() {
    const { error } = await sb.rpc("claim_role_coins");
    if (error) throw error;
    await refresh("users");
  }

  async function claimEventBadge(item) {
    const uid = authUser?.id;
    const { error } = await sb.rpc("claim_event_badge", { p_item: item });
    if (error) throw error;
    if (authUser?.id === uid) {
      cache.eventBadges = cache.eventBadges.filter((id) => id !== item);
      emit("notifs");
    }
  }

  async function hiddenMessages(room) {
    const { data, error } = await sb.from("hidden_chat_messages").select("message_id").eq("room", room);
    if (error) throw error;
    return new Set((data || []).map((row) => String(row.message_id)));
  }

  async function manageMessage(room, id, unsend) {
    const { error } = await sb.rpc("manage_chat_message", { p_room: room, p_id: String(id), p_unsend: unsend });
    if (error) throw error;
    if (room === "private") await refresh("chats");
  }

  async function repost(postId) {
    const table = sb.from("post_reposts");
    const owned = cache.reposts.some((r) => r.post_id === postId && r.user_id === me.uid);
    const { error } = await (owned ? table.delete().eq("user_id",me.uid).eq("post_id",postId)
      : table.upsert({ user_id:me.uid,post_id:postId },{ ignoreDuplicates:true }));
    if (error) throw error;
    await refresh("posts");
  }

  async function getPostVideo(path) {
    const { data,error } = await sb.storage.from("floid-post-videos").createSignedUrl(path, 900);
    if (error) throw error;
    return data.signedUrl;
  }

  async function passkey(signIn) {
    const fn = signIn ? sb.auth.signInWithPasskey : sb.auth.registerPasskey;
    if (typeof fn !== "function") throw new Error("Passkey belum tersedia pada layanan Auth ini.");
    const { error } = await fn.call(sb.auth);
    if (error) throw error;
    if (signIn) return hydrate();
  }

  function privateBroadcast(topic,receive,ready) {
    const channel = sb.channel(topic,{ config:{ private:true, broadcast:{ ack:true } } })
      .on("broadcast",{event:"flow"},({payload})=>receive(payload)).subscribe(ready);
    return {
      send: (payload) => channel.send({type:"broadcast",event:"flow",payload}),
      close: () => sb.removeChannel(channel)
    };
  }

  const globalBucket = () => sb.storage.from("floid-global-media");

  async function listGlobalMessages({ before, after } = {}) {
    let rows = sb.from("global_messages").select("id,sender_id,kind,body,media_path,created_at,withdrawn");
    if (before !== undefined) rows = rows.lt("id", before);
    if (after !== undefined) rows = rows.gt("id", after);
    const { data, error } = await rows.order("id", { ascending: after !== undefined }).limit(70);
    if (error) throw error;
    return data;
  }

  async function sendGlobalMessage(draft) {
    const uid = authUser?.id;
    if (!uid) throw new Error("Masuk kembali untuk membuka Chat Global.");
    if (draft.blob && !draft.uploaded) {
      const path = `${uid}/${draft.id}.webp`;
      const { error } = await globalBucket().upload(path, draft.blob, { contentType: "image/webp" });
      if (error && ![error.status, error.statusCode].some((code) => String(code) === "409")) throw error;
      draft.uploaded = true;
    }
    if (uid !== authUser?.id) throw new Error("Sesi berubah. Coba lagi.");
    const { error } = await sb.rpc("send_global_message", {
      p_request: draft.id, p_kind: draft.kind, p_body: draft.body ?? null, p_saved: draft.savedId ?? null
    });
    if (error) throw error;
  }

  async function listGlobalStickers() {
    const { data, error } = await sb.from("global_saved_stickers")
      .select("message_id,global_messages(media_path)").order("saved_at", { ascending: false });
    if (error) throw error;
    return data;
  }

  async function saveGlobalSticker(id, keep) {
    const { error } = await sb.rpc("save_global_sticker", { p_message: id, p_keep: keep });
    if (error) throw error;
  }

  async function getGlobalMedia(path) {
    const { data, error } = await globalBucket().createSignedUrl(path, 900);
    if (error) throw error;
    return data.signedUrl;
  }

  async function dailyQuestRpc(name,args) {
    const { data, error } = await sb.rpc(name,args);
    if (error) throw error;
    return data;
  }

  async function socialRpc(name, args) {
    const { data, error } = await sb.rpc(`social_${name}`, args);
    if (error) throw error;
    return data;
  }

  const ready = hydrate();
  sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_OUT") setTimeout(hydrate, 0); });

  return {
    claimEventBadge, getPendingEventBadges: () => cache.eventBadges,
    openPlusRpc:dailyQuestRpc,
    async getPlusPhoto(path){
      const {data,error}=await sb.storage.from("floid-plus-photos").createSignedUrl(path,900);
      if(error)throw error;return data.signedUrl;
    },
    hiddenMessages, manageMessage, getReposts:()=>cache.reposts, repost, getPostVideo, passkey, privateBroadcast,
    listGlobalMessages, sendGlobalMessage, listGlobalStickers, saveGlobalSticker, getGlobalMedia,
    getDailyQuest: () => dailyQuestRpc("daily_missions"),
    claimDailyQuest: (mission) => dailyQuestRpc("claim_daily_mission", { p_mission:mission }),
    socialRpc, getGachaState, pullGacha, claimRoleCoins, markGroupRead, redeemLikeCoins, editPost, setEquipment, sendSticker, getStickerUrl, ready, onChange: (fn) => listeners.add(fn), refresh,
    getUsers: () => cache.users, saveUsers,
    async updateProfile(fields) {
      const {error}=await sb.from("profiles").update(fields).eq("id",me.uid);
      if(error)throw error;
      await refresh("users");
    },
    getUserById: (id) => cache.users.find((u) => u.uid === id) || null,
    getUserByEmail: (e) => cache.users.find((u) => u.email && u.email.toLowerCase() === String(e).toLowerCase()) || null,
    getUserByUsername: (n) => cache.users.find((u) => u.username.toLowerCase() === String(n).replace(/^@/, "").trim().toLowerCase()) || null,
    getCurrentUser: () => me, getCurrentSessionUid: () => (me ? me.uid : null), setCurrentSessionUid,
    getPosts: () => cache.posts, savePosts, getChats: () => cache.chats, saveChats,
    getNotifs: () => cache.notifs, saveNotifs, pushNotification, getGroups: () => cache.groups,
    signIn, signUp, changePassword, changeEmail,
    reactPost, toggleCommentLike, reportContent, setOnline, saveGroup, sendMessage, publishPost, addComment, getMentionCandidates,
    getStories: () => cache.stories, publishStory, getStoryMedia, markStoryViewed, storyInfo, storyFeedback, deleteStory
  };
})();
