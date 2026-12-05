window.FloidV95 = (() => {
  const store=window.FloidStore, ui=window.FloidUI, esc=ui.escapeHTML;
  const by=(id)=>document.getElementById(id);
  const reduced=matchMedia("(prefers-reduced-motion: reduce)");
  const prefs={
    get(key){try{return localStorage.getItem(key)==="1";}catch{return false;}},
    set(key,value){try{localStorage.setItem(key,value?"1":"0");}catch{}}
  };
  const recent=new Map(), videoUrls=new Map();
  let pickedVideo=null, linked=false, audio, tickerTimer;
  const tickerQueue=[];
  const notes={
    blocked:/\b(?:bunuh diri aja|dasar tolol|dasar goblok|kill yourself|kys)\b/iu,
    links:/https?:\/\/[^\s<>"']+/giu
  };
  function normalized(text){return text.normalize("NFKC").replace(/[\u200B-\u200F\u202A-\u202E]/g,"").toLowerCase().replace(/\s+/g," ").trim();}
  function remember(text,scope){
    const key=`${store.getCurrentSessionUid()}:${scope}:${normalized(text)}`;
    recent.set(key,Date.now());
    if(recent.size>80) recent.delete(recent.keys().next().value);
  }
  function guard(text,scope){
    if(!text) return;
    const value=normalized(text);
    if(notes.blocked.test(value)) throw new Error("Ubah kalimat yang berpotensi merundung sebelum mengirim.");
    if(scope.startsWith("comment") && Date.now()-(recent.get(`${store.getCurrentSessionUid()}:${scope}:${value}`)||0)<60000) {
      throw new Error("Komentar yang sama baru saja dikirim.");
    }
    if(/(.)\1{22,}/u.test(value) || /(?:\b(?:javascript|vbscript)\s*:|\bdata\s*:\s*text\/html)/iu.test(value)) throw new Error("Pesan terdeteksi sebagai spam atau berisi format tautan yang berisiko.");
    for(const raw of text.match(notes.links)||[]){
      const url=new URL(raw);
      if(url.username||url.password||url.hostname.includes("xn--")||/\.(?:exe|scr|apk|bat|msi)$/i.test(url.pathname)){
        throw new Error("Periksa tautan yang berpotensi berbahaya sebelum mengirim.");
      }
    }
  }

  function paintPhoto(canvas,image,effect){
    const ctx=canvas.getContext("2d");
    ctx.filter=effect==="blur"?"blur(2.1px) saturate(.92)":effect==="light"?"brightness(1.12) saturate(1.15) sepia(.15)":"none";
    ctx.drawImage(image,0,0,canvas.width,canvas.height);
    ctx.filter="none";
    if(effect==="grain"){
      let seed=213;
      for(let n=0;n<8500;n++){
        seed=(Math.imul(seed,1664525)+1013904223)>>>0;
        ctx.fillStyle=seed&16?"#ffffff26":"#120d1430";
        ctx.fillRect(seed%canvas.width,(seed>>>11)%canvas.height,1,1);
      }
    }
  }
  async function studio(file,effect,max,output,quality=.82){
    if(!file.type.startsWith("image/") || file.size>20*1024*1024) throw new Error("Pilih foto maksimal 20 MB.");
    const img=await createImageBitmap(file);
    try{
      if(quality>=.98&&(Math.max(img.width,img.height)>8192||img.width*img.height>36000000))throw new Error("Foto Ultra-HD melebihi batas dimensi perangkat.");
      const scale=Math.min(1,max/Math.max(img.width,img.height));
      const cvs=document.createElement("canvas");
      cvs.width=Math.max(1,Math.round(img.width*scale)); cvs.height=Math.max(1,Math.round(img.height*scale));
      paintPhoto(cvs,img,effect);
      if(output==="data") return cvs.toDataURL("image/jpeg",.82);
      const blob=await new Promise((resolve)=>cvs.toBlob(resolve,"image/jpeg",quality));
      if(!blob) throw new Error("Foto gagal diproses.");
      return blob;
    }finally{img.close();}
  }

  const visiblePost=(post,me)=>{
    const author=store.getUserById(post.authorUid);
    return author && (!author.isPrivate || author.uid===me.uid || me.following.includes(author.uid));
  };
  function feed(posts,me,filter){
    const source=store.getPosts();
    const original=posts.filter((post)=>visiblePost(post,me)).map((post)=>({post,at:post.createdAt}));
    const reposts=store.getReposts().flatMap((r)=>{
      const post=source.find((p)=>p.id===r.post_id), who=store.getUserById(r.user_id);
      if(!who||!post||!visiblePost(post,me)||(filter==="following" && who.uid!==me.uid && !me.following.includes(who.uid))) return [];
      return [{post,at:r.created_at,who}];
    });
    return original.concat(reposts).sort((a,b)=>b.at.localeCompare(a.at)).map(({post,who})=>
      who ? `<section class="repost-item"><p><button type="button" class="link-btn" data-stalk-uid="${esc(who.uid)}">@${esc(who.username)}</button> membagikan ulang</p>${ui.renderPostCard(post,me)}</section>` : ui.renderPostCard(post,me)
    ).join("") || '<p class="empty-state-box">Belum ada postingan yang tersedia.</p>';
  }

  let activeReel=null;
  function playReel(video){
    const list=by("reelsList"),scope=list.getBoundingClientRect(),rect=video.getBoundingClientRect();
    if(by("reelsModal").classList.contains("hidden")||!video.isConnected||Math.min(rect.bottom,scope.bottom)-Math.max(rect.top,scope.top)<Math.min(rect.height,scope.height)*.45)return;
    if(activeReel&&activeReel!==video)activeReel.pause();
    activeReel=video;video.muted=true;video.loop=true;
    video.play().catch(()=>{});
  }
  const observer=new IntersectionObserver((entries)=>{
    for(const {target,isIntersecting,intersectionRatio} of entries){
      if(!isIntersecting||intersectionRatio<.45){target.pause();if(activeReel===target)activeReel=null;continue;}
      const reel=Boolean(target.closest("#reelsList"));
      const path=target.dataset.postVideo;
      if(!target.src){
        const old=videoUrls.get(path),value=old?.until>Date.now()?old.value:store.getPostVideo(path);
        videoUrls.set(path,{value,until:Date.now()+14*60*1000});
        if(videoUrls.size>60)videoUrls.delete(videoUrls.keys().next().value);
        value.then((url)=>{
          if(!target.isConnected)return;
          if(reel)target.muted=true;
          target.src=url;
          if(reel)playReel(target);
        },()=>{
          videoUrls.delete(path);target.insertAdjacentText("afterend","Video belum bisa dimuat.");observer.unobserve(target);
        });
      }else if(reel && target!==activeReel)playReel(target);
    }
  },{threshold:[0,.45,.7]});
  function watchVideos(root){
    root.querySelectorAll("video[data-post-video]:not([data-observed])").forEach((video)=>{
      video.dataset.observed=""; observer.observe(video);
    });
  }
  const removed=new MutationObserver((records)=>{
    for(const record of records) for(const node of record.removedNodes){
      if(node.nodeType!==1)continue;
      const videos=node.matches("video[data-observed]")?[node]:node.querySelectorAll("video[data-observed]");
      for(const video of videos) if(!video.isConnected){ video.pause();observer.unobserve(video); delete video.dataset.observed; }

    }
  });
  function renderReels(){
    const me=store.getCurrentUser(),list=by("reelsList");
    if(!me || by("reelsModal").classList.contains("hidden")) return;
    const top=list.scrollTop;
    const retained=new Map([...list.querySelectorAll("video")].map((video)=>[video.dataset.postVideo,video]));
    list.innerHTML=store.getPosts().filter((p)=>p.videoPath&&visiblePost(p,me))
      .map((p)=>`<section class="reel-slide">${ui.renderPostCard(p,me)}</section>`).join("") || "<p class='empty-state-box'>Belum ada Reels.</p>";
    for(const video of list.querySelectorAll("video")){
      const existing=retained.get(video.dataset.postVideo);
      if(existing)video.replaceWith(existing);
    }
    list.scrollTop=top;
    watchVideos(list);
  }
  function resetComposer(editing){
    pickedVideo=null;
    by("postVideoInput").value="";
    by("postVideoName").textContent="";
    by("postVideoLabel").classList.toggle("hidden",editing);
    by("feedPhotoEffect").value="none";
  }
  async function sharePost(id){
    const url=new URL(location.pathname,location.origin);url.searchParams.set("post",id);
    try{
      if(navigator.share) await navigator.share({title:"Postingan FloidHub",url:url.href});
      else {await navigator.clipboard.writeText(url.href);ui.toast("Tautan postingan disalin.","success");}
    }catch(error){if(error.name!=="AbortError")ui.toast("Tautan tidak bisa dibagikan pada perangkat ini.","error");}
  }
  function openDeepLink(profile){
    if(linked) return;
    linked=true;
    const query=new URLSearchParams(location.search);
    const user=store.getUsers().find((u)=>u.accountId===query.get("profil"));
    if(user) profile(user.uid);
    const post=query.get("post");
    if(post){
      const card=document.querySelector(`[data-post-id="${CSS.escape(post)}"]`);
      if(card)card.scrollIntoView({block:"center"});
      else ui.toast("Postingan belum tersedia di berandamu.","warning");
    }
  }

  function messageActions(room,id,own,available){
    return `<details class="message-actions"><summary aria-label="Opsi pesan">⋯</summary><div>
      <button type="button" data-chat-action="hide" data-chat-room="${room}" data-chat-id="${esc(id)}">Hapus dari layar saya</button>
      ${own&&available?`<button type="button" data-chat-action="unsend" data-chat-room="${room}" data-chat-id="${esc(id)}">Batal kirim untuk semua</button>`:""}
    </div></details>`;
  }
  function sound(kind){
    if(!prefs.get("floid-sound")) return;
    const Engine=window.AudioContext||window.webkitAudioContext;
    if(!Engine) return;
    try{
      audio ||= new Engine();
      if(audio.state==="suspended")void audio.resume().catch(()=>{});
      const start=audio.currentTime,osc=audio.createOscillator(),gain=audio.createGain();
      osc.type="sine";osc.frequency.setValueAtTime({like:970,send:660,tab:410}[kind]||410,start);
      gain.gain.setValueAtTime(.028,start);gain.gain.exponentialRampToValueAtTime(.0001,start+.09);
      osc.connect(gain);gain.connect(audio.destination);osc.start(start);osc.stop(start+.1);
    }catch{}
  }
  function ticker(row){
    const user=store.getUserById(row.player_id), item=window.FloidCatalog.items[row.item_id],node=by("gachaTicker");
    if(!user||!item) return;
    const time=new Date(row.created_at).toLocaleTimeString("id-ID",{timeZone:"Asia/Jakarta",hour:"2-digit",minute:"2-digit"});
    tickerQueue.push(`<span>✦ Tarikan langka · @${esc(user.username)} membuka ${esc(item.name)} · ${time} WIB</span>`);
    if(tickerQueue.length>5)tickerQueue.shift();
    if(!tickerTimer)showNextHighlight(node);
  }
  function showNextHighlight(node){
    if(!tickerQueue.length){node.classList.add("hidden");tickerTimer=null;return;}
    node.innerHTML=tickerQueue.shift();
    node.classList.remove("hidden");
    tickerTimer=setTimeout(()=>showNextHighlight(node),10500);
  }

  document.addEventListener("DOMContentLoaded",()=>{
    removed.observe(document.body,{childList:true,subtree:true});
    by("openReels").onclick=()=>{
      by("reelsModal").classList.remove("hidden");
      renderReels();by("reelsModal").querySelector("button").focus();
    };
    const pauseReels=()=>{by("reelsList").querySelectorAll("video").forEach((video)=>video.pause());activeReel=null;};
    new MutationObserver(()=>{if(by("reelsModal").classList.contains("hidden"))pauseReels();})
      .observe(by("reelsModal"),{attributes:true,attributeFilter:["class"]});
    by("postVideoInput").onchange=()=>{
      const file=by("postVideoInput").files[0];pickedVideo=null;
      by("postVideoName").textContent="";
      if(!file)return;
      if(!["video/mp4","video/webm"].includes(file.type)||file.size>25*1024*1024){
        by("postVideoInput").value="";ui.toast("Pilih MP4 atau WebM maksimal 25 MB.","error");return;
      }
      pickedVideo=file;by("postVideoName").textContent=file.name;
    };
    by("microSound").checked=prefs.get("floid-sound");
    by("microSound").onchange=(event)=>{prefs.set("floid-sound",event.target.checked);sound("tab");};
    document.addEventListener("click",async(event)=>{
      const button=event.target.closest("button");if(!button)return;
      if(button.matches("[data-like-post]"))sound("like");
      else if(button.matches(".nav-tab-btn,[data-feed-filter]"))sound("tab");
      const repostId=button.dataset.repost;
      if(repostId && !button.disabled){
        button.disabled=true;
        try{await store.repost(repostId);ui.toast("Repost diperbarui.","success");}
        catch(error){ui.toast(error.message,"error");}
        finally{button.disabled=false;}
      }
      if(button.dataset.chatAction && !button.disabled){
        button.disabled=true;
        const {chatRoom,chatId,chatAction}=button.dataset;
        try{
          await store.manageMessage(chatRoom,chatId,chatAction==="unsend");
          if(chatRoom==="global")window.FloidGlobalChat.messageChanged(chatId,chatAction);
        }catch(error){ui.toast(error.message,"error");}
        finally{button.disabled=false;}
      }
    });
    if(window.PublicKeyCredential&&window.isSecureContext){
      for(const [id,signIn] of [["passkeyLogin",true],["registerPasskey",false]]){
        const button=by(id);button.classList.remove("hidden");
        button.onclick=async()=>{
          button.disabled=true;
          try{
            const user=await store.passkey(signIn);
            if(signIn&&user)document.dispatchEvent(new Event("floidhub-passkey"));
            if(!signIn)ui.toast("Passkey ditambahkan.","success");
          }catch(error){ui.toast(error.message||"Passkey gagal digunakan.","error");}
          finally{button.disabled=false;}
        };
      }
    }
    store.onChange((key,row)=>{
      if(key==="posts")renderReels();
      if(key==="gachaHighlight")ticker(row);
    });
  });
  return {guard,remember,studio,paintPhoto,feed,watchVideos,video:()=>pickedVideo,resetComposer,openDeepLink,sharePost,messageActions,sound};
})();
