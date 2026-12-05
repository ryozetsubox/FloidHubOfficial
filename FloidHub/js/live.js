window.FloidLive = (() => {
  const store=window.FloidStore, ui=window.FloidUI;
  const by=(id)=>document.getElementById(id);
  let partner,group,channel,connected=false,version=0;
  let mic,audio,voiceTimer,levelsTimer,muted=false;
  const peers=new Map();
  const uid=()=>store.getCurrentSessionUid();
  const status=(text)=>{by("liveInfo").textContent=text;};

  function broadcast(payload){
    if(!channel||!connected)return Promise.resolve();
    return Promise.resolve(channel.send({...payload,from:uid()})).catch(()=>{});
  }
  function dropPeer(id){
    const peer=peers.get(id);if(!peer)return;
    peer.pc.onconnectionstatechange=null;peer.pc.close();
    peer.audio?.remove();peer.source?.disconnect();
    peers.delete(id);renderVoice();
  }
  function cleanup(){
    const old=channel;
    channel=null;connected=false;version++;

    clearInterval(voiceTimer);clearInterval(levelsTimer);
    if(old)void old.close().catch(()=>{});
    [...peers.keys()].forEach(dropPeer);
    mic?.getTracks().forEach((track)=>track.stop());mic=null;
    if(audio)void audio.close().catch(()=>{});audio=null;
    muted=false;
    pulse.local=null;

  }
  function room(nextPartner,nextGroup){
    if(partner===nextPartner&&group===nextGroup)return;
    if(mic)void broadcast({type:"leave"});

    cleanup();
    partner=nextPartner;group=nextGroup;
    by("liveTools").classList.toggle("hidden",!group&&!partner);
    by("voiceToggle").classList.toggle("hidden",!group);
    by("voiceToggle").textContent="Gabung suara";
    by("voiceMembers").replaceChildren();status("");
  }
  function openChannel(topic,receive,ready){
    const token=version;
    channel=store.privateBroadcast(topic,(payload)=>{
      if(token===version&&payload)void Promise.resolve(receive(payload)).catch(()=>{});
    },(state)=>{
      if(token!==version)return;
      connected=state==="SUBSCRIBED";
      if(connected)ready?.();
      else if(["TIMED_OUT","CHANNEL_ERROR","CLOSED"].includes(state))status("Koneksi live terputus. Aktifkan ulang untuk mencoba lagi.");
    });
  }
  function renderVoice(){
    const root=by("voiceMembers");
    if(!mic){root.replaceChildren();return;}
    root.innerHTML=[uid(),...peers.keys()].map((id)=>{
      const user=store.getUserById(id);
      const content=`${ui.renderAvatar(user)}<small>${ui.escapeHTML(user?.name||"Peserta")}</small>`;
      const data=`class="voice-member" data-voice-user="${ui.escapeHTML(id)}"`;
      return id===uid()?`<button type="button" ${data} aria-label="Bisukan mikrofon" aria-pressed="${muted}">${content}</button>`:`<span ${data}>${content}</span>`;
    }).join("");
  }
  function pulse(){
    for(const node of by("voiceMembers").querySelectorAll("[data-voice-user]")){
      const id=node.dataset.voiceUser, analyser=id===uid()?pulse.local:peers.get(id)?.analyser;
      if(!analyser){node.style.removeProperty("--voice-level");continue;}
      const samples=new Uint8Array(analyser.fftSize);
      analyser.getByteTimeDomainData(samples);
      const rms=Math.sqrt(samples.reduce((sum,sample)=>sum+((sample-128)/128)**2,0)/samples.length);
      node.style.setProperty("--voice-level",Math.min(rms*5,.95).toFixed(2));
    }
  }
  function watchAudio(stream,holder){
    if(!audio)return;
    const source=audio.createMediaStreamSource(stream),analyser=audio.createAnalyser();
    analyser.fftSize=128;source.connect(analyser);
    holder.source=source;holder.analyser=analyser;
  }
  async function signal(id,type,value){
    await broadcast({to:id,type,value});
  }
  function ensurePeer(id){
    if(peers.has(id))return peers.get(id);
    if(peers.size>=5)return null;
    const roomVersion=version;
    const ice=window.FLOID_CONFIG.WEBRTC_ICE || [{urls:"stun:stun.l.google.com:19302"}];
    const pc=new RTCPeerConnection({iceServers:ice});
    const peer={pc,candidates:[],lastSeen:Date.now(),offered:false};
    peers.set(id,peer);
    for(const track of mic.getTracks())pc.addTrack(track,mic);
    pc.onicecandidate=({candidate})=>{if(candidate&&version===roomVersion)void signal(id,"ice",candidate.toJSON());};
    pc.ontrack=({streams})=>{
      if(!streams[0]||version!==roomVersion)return;
      if(!peer.audio){
        const el=document.createElement("audio");
        el.autoplay=true;el.srcObject=streams[0];by("liveTools").append(el);peer.audio=el;
        watchAudio(streams[0],peer);
        void el.play().catch(()=>{});
      }
    };
    pc.onconnectionstatechange=()=>{if(["failed","closed"].includes(pc.connectionState))dropPeer(id);};
    renderVoice();return peer;
  }
  async function receiveVoice(data){
    const id=data.from;
    const roomGroup=store.getGroups().find((item)=>item.id===group);
    if(!mic||!roomGroup||id===uid()||![roomGroup.ownerUid,...roomGroup.members].includes(id)||(data.to&&data.to!==uid()))return;
    if(data.type==="leave"){dropPeer(id);return;}
    if(!["hello","present","offer","answer","ice"].includes(data.type))return;
    const peer=ensurePeer(id);if(!peer)return;
    const {pc}=peer;peer.lastSeen=Date.now();
    if(data.type==="hello")void signal(id,"present");
    if(data.type==="hello"||data.type==="present"){
      if(uid()<id&&!peer.offered){
        peer.offered=true;
        await pc.setLocalDescription(await pc.createOffer());
        await signal(id,"offer",pc.localDescription.toJSON());
      }
      return;
    }
    if(data.type==="ice"){
      if(!pc.remoteDescription)peer.candidates.push(data.value);
      else await pc.addIceCandidate(data.value);
      return;
    }
    if((data.type==="offer"&&id<uid())||(data.type==="answer"&&uid()<id)){
      await pc.setRemoteDescription(data.value);
      for(const entry of peer.candidates.splice(0))await pc.addIceCandidate(entry).catch(()=>{});
      if(data.type==="offer"){
        await pc.setLocalDescription(await pc.createAnswer());
        await signal(id,"answer",pc.localDescription.toJSON());
      }
    }
  }
  async function toggleVoice(){
    if(!group)return;
    if(mic){
      void broadcast({type:"leave"});cleanup();renderVoice();status("");
      by("voiceToggle").textContent="Gabung suara";return;
    }
    const token=version,button=by("voiceToggle");
    button.disabled=true;
    try{
      if(!navigator.mediaDevices?.getUserMedia||!window.RTCPeerConnection)throw new Error("Panggilan suara tidak tersedia di browser ini.");
      const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true},video:false});
      if(token!==version){stream.getTracks().forEach((track)=>track.stop());return;}
      mic=stream;
      const Engine=window.AudioContext||window.webkitAudioContext;
      if(Engine){
        audio=new Engine();void audio.resume().catch(()=>{});
        const self={};watchAudio(stream,self);pulse.local=self.analyser;
        levelsTimer=setInterval(pulse,100);
      }
      button.textContent="Keluar suara";renderVoice();status("Menyambungkan suara…");
      openChannel(`flow-voice:${group}`,receiveVoice,()=>{
        status("Ruang suara aktif");void broadcast({type:"hello"});
        clearInterval(voiceTimer);
        voiceTimer=setInterval(()=>{
          for(const [id,peer] of peers)if(Date.now()-peer.lastSeen>14000)dropPeer(id);
          void broadcast({type:"hello"});
        },5000);
      });
    }catch(error){
      if(token===version){cleanup();button.textContent="Gabung suara";status(error.message||"Mikrofon belum tersedia.");}
    }finally{button.disabled=false;}
  }

  document.addEventListener("DOMContentLoaded",()=>{
    by("voiceToggle").onclick=toggleVoice;
    document.addEventListener("click",(event)=>{
      const voiceMember=event.target.closest("[data-voice-user]");
      if(!mic||voiceMember?.dataset.voiceUser!==uid())return;
      muted=!muted;mic.getAudioTracks().forEach((track)=>{track.enabled=!muted;});
      voiceMember.setAttribute("aria-pressed",String(muted));status(muted?"Mikrofon dimatikan":"Mikrofon aktif");
    });
    document.querySelectorAll(".nav-tab-btn").forEach((button)=>button.addEventListener("click",()=>{if(button.dataset.tab!=="chat") room(null,null);}));
    window.addEventListener("pagehide",()=>{if(mic)void broadcast({type:"leave"});cleanup();});
  });
  return {room};
})();
