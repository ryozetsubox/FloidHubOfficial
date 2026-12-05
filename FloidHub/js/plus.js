window.FloidPlus = (() => {
  const store=window.FloidStore, ui=window.FloidUI, esc=ui.escapeHTML;
  const by=(id)=>document.getElementById(id);
  const rpc=(name,args)=>store.openPlusRpc(name,args);
  const active=(user=store.getCurrentUser())=>Date.parse(user?.plus?.expires_at)>Date.now();
  const formatDate=(value)=>new Date(value).toLocaleString("id-ID",{timeZone:"Asia/Jakarta",dateStyle:"medium",timeStyle:"short"})+" WIB";
  const number=(value)=>Number(value||0).toLocaleString("id-ID");
  const mark='<img src="assets/icons/floidhub-plus.svg" width="76" height="76" alt="" />';
  const star='<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#edaa20" stroke="#9d5f06" stroke-width="1" d="m12 2 3.1 6.3 7 .9-5.1 4.9 1.3 7L12 17.8l-6.3 3.3 1.3-7L2 9.2l7-.9z"/><path fill="#fff6be" d="m12 5 1.1 4.4L9 11z"/></svg>';
  const chip=(user,preview=false)=>preview||(active(user)&&user.plus.equipped)
    ? `<span class="plus-chip" ${preview?"":`data-expiry="${esc(user.plus.expires_at)}"`}>${star}<b>FloidHub+</b><i aria-hidden="true"></i><i aria-hidden="true"></i></span>` : "";
  const icons={
    premium:'<path d="m3 7 5 4 4-7 4 7 5-4-2 12H5zM7 16h10"/>',
    popular:'<circle cx="9" cy="8" r="3"/><path d="M2 20v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2M16 5a3 3 0 0 1 0 6m3 3a5 5 0 0 1 3 4v2"/>',
    charisma:'<path d="M20.8 5.8a5 5 0 0 0-7 0L12 7.6l-1.8-1.8a5 5 0 0 0-7 7L12 21l8.8-8.2a5 5 0 0 0 0-7z"/>'
  };
  const icon=(name)=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${icons[name]}</svg>`;
  const perks=[
    ["01","1.000 koin saat aktivasi","Bonus masuk otomatis begitu pembayaran terverifikasi."],
    ["02","100 koin setiap hari","Klaim hingga tujuh kali selama paket aktif. Hari klaim mengikuti waktu Jakarta."],
    ["03","Quest harian 2×","Kerjakan 10 quest per hari dengan hadiah 10 koin per quest."],
    ["04","Grup hingga 100 anggota","Berlaku untuk grup yang kamu miliki selama paket aktif. Grup reguler bisa menampung 10 anggota."],
    ["05","Lencana FloidHub+","Pasang lencana bintang emas dari Equipment selama masa aktif."],
    ["06","10 kali ganti nickname","Akun reguler mendapat 5 kali perubahan nama tampilan."]
  ];
  const ranks={premium:["Top Premium","hari tersisa"],popular:["Top Popularitas","pengikut"],charisma:["Top Charisma","like"]};
  let panel,owner,reading=0,busy=false,rankRequest=0;

  function render(){
    const root=by("plusContent"),me=store.getCurrentUser();
    if(!me||!panel)return;
    const enabled=Date.parse(panel.expires)>Date.now();
    const cfg=window.FLOID_PLUS_PAYMENT;
    const qr=typeof cfg.qrisImage==="string" && /^js\/[\w./-]+\.(png|jpe?g|webp)$/i.test(cfg.qrisImage)&&!cfg.qrisImage.includes("..")?cfg.qrisImage:"";
    const paying=by("plusPayment")&&!by("plusPayment").classList.contains("hidden")&&!panel.pending;
    const draft=by("plusOrder")?.elements.reference?.value||"";
    root.innerHTML=`<section class="plus97-hero">
      <div class="plus97-emblem">${mark}<i aria-hidden="true"></i><i aria-hidden="true"></i></div>
      <div class="plus97-intro"><h3>FloidHub<span>+</span></h3><p>Lebih banyak koin untuk koleksimu. Lebih banyak ruang untuk komunitasmu.</p></div>
      <div class="plus97-plan"><div><strong>Rp10.000</strong><small>7 hari · bayar sekali</small></div><button id="revealQris" type="button" class="plus97-buy" aria-expanded="${Boolean(paying)}" ${panel.pending?"disabled":""}>${panel.pending?"Sedang diverifikasi":enabled?"Perpanjang":"Beli dengan QRIS"}</button></div>
    </section>
    <section class="plus97-account"><div><strong>${enabled?"Keanggotaan aktif":"Keanggotaan belum aktif"}</strong><p>${enabled?`Hingga ${formatDate(panel.expires)}`:`${number(panel.activeCount)} member aktif`}</p></div>
    ${enabled?`<button type="button" class="plus97-buy" id="claimPlusDaily" ${panel.dailyReady?"":"disabled"}>${panel.dailyReady?"Klaim 100 koin":"Klaim belum tersedia"}</button>`:""}</section>
    <section id="plusPayment" class="plus97-card ${paying?"":"hidden"}"><h4>Pembayaran QRIS</h4>
      ${qr?`<img class="qris-image" src="${esc(qr)}" alt="QRIS pembayaran ${esc(cfg.merchantName)}" />
        <p>Bayar Rp10.000 ke <strong>${esc(cfg.merchantName)}</strong>. Masukkan referensi dari bukti transaksi setelah pembayaran selesai.</p>
        <form id="plusOrder"><label>Referensi transaksi <input name="reference" value="${esc(draft)}" minlength="6" maxlength="100" required /></label><button class="plus97-buy">Ajukan verifikasi</button></form>`
        :"<p>QRIS belum dikonfigurasi oleh pengelola.</p>"}
    </section>
    <h4 class="plus97-perks-title">Manfaat keanggotaan</h4>
    <section class="plus97-perks">${perks.map(([index,title,body])=>`<article class="plus97-card"><span>${index}</span><div><h4>${title}</h4><p>${body}</p></div></article>`).join("")}</section>
    ${me.isDeveloper||me.isExecutive?`<section class="plus97-card"><h4>Verifikasi pembayaran</h4>
      <p>Cocokkan nominal dan referensi dengan transaksi masuk di DANA.</p>
      ${(panel.queue||[]).length?panel.queue.map(item=>`<article class="plus-order-row"><strong>@${esc(item.name)}</strong>
        <span>${esc(item.reference)} · ${formatDate(item.date)}</span><div>${item.own?"Perlu pemeriksa lain":
        `<button type="button" class="btn-secondary-sm" data-review="${esc(item.id)}" data-approval="yes">Setujui</button>
         <button type="button" class="btn-secondary-sm" data-review="${esc(item.id)}" data-approval="no">Tolak</button>`}</div></article>`).join(""):"<p>Belum ada pengajuan tertunda.</p>"}</section>`:""}`;
  }

  async function refresh(show=false){
    if(show&&!by("plusDialog").open){by("plusContent").textContent="Memuat FloidHub+…";by("plusDialog").showModal();}
    const uid=store.getCurrentSessionUid();
    if(!uid)return;
    if(owner!==uid){owner=uid;panel=null;}
    const serial=++reading;
    try{
      const data=await rpc("plus_panel");
      if(uid!==store.getCurrentSessionUid()||serial!==reading||!data)return;
      panel=data;
      const count=by("plusCount");
      count.textContent=Number(panel.activeCount)>99?"99+":number(panel.activeCount);
      count.classList.toggle("hidden",!panel.activeCount);
      if(by("plusDialog").open)render();
    }catch(error){if(show)by("plusContent").textContent=error.message||"FloidHub+ gagal dimuat.";}
  }

  async function perform(button,name,args,message){
    if(busy)return;
    busy=true;button.disabled=true;
    const uid=store.getCurrentSessionUid();
    try{
      await rpc(name,args);
      if(uid!==store.getCurrentSessionUid())return;
      await Promise.allSettled([store.refresh("users"),refresh()]);
      ui.toast(message,"success");
    }catch(error){ui.toast(error.message,"error");}
    finally{busy=false;button.disabled=false;}
  }

  async function rank(kind){
    const serial=++rankRequest;
    const dialog=by("leaderboardDialog"),list=by("rankList"),status=by("rankStatus");
    if(!dialog.open)dialog.showModal();
    by("rankTabs").innerHTML=Object.entries(ranks).map(([key,[label]])=>
      `<button class="filter-pill" type="button" data-rank="${key}" aria-pressed="${key===kind}">${icon(key)}${label}</button>`).join("");
    list.replaceChildren();status.textContent="Memuat peringkat…";
    try{
      const rows=await rpc("floid_leaderboard",{p_kind:kind});
      if(serial!==rankRequest||!dialog.open)return;
      status.textContent=rows.length?"":"Belum ada pengguna di peringkat ini.";
      list.innerHTML=rows.map((row,index)=>`<li class="rank-row rank-${index+1}"><span class="rank-place">${index+1}</span>
        ${ui.renderAvatar({avatarUrl:row.avatar_url,name:row.name},"sm")}
        <div><b>${esc(row.name)}</b><small>@${esc(row.username)} · ${esc(row.account_id)}</small></div>
        <strong>${number(row.score)} <small>${ranks[kind][1]}</small></strong></li>`).join("");
    }catch(error){if(serial===rankRequest)status.textContent=error.message||"Peringkat gagal dimuat.";}
  }

  function equipment(){
    const me=store.getCurrentUser(),slot=by("plusEquipment");
    slot.innerHTML=active(me)?`<div class="plus-equipment-row">${chip(me,true)}<button type="button" class="btn-secondary-sm gold-action" id="togglePlusChip" aria-pressed="${Boolean(me.plus.equipped)}">${me.plus.equipped?"Lepas lencana":"Pasang lencana"}</button>${me.plus.equipped?'<small class="plus-installed">Terpasang</small>':""}</div>`:"";
  }

  const photos=new IntersectionObserver((entries)=>{
    for(const {target,isIntersecting} of entries)if(isIntersecting){
      photos.unobserve(target);
      store.getPlusPhoto(target.dataset.hdPhoto).then((url)=>{if(target.isConnected)target.src=url;},()=>{target.alt="Foto belum dapat dibuka";});
    }
  });

  document.addEventListener("DOMContentLoaded",()=>{
    by("openPlus").onclick=()=>void refresh(true);
    by("openLeaderboard").onclick=()=>void rank("premium");
    by("rankTabs").onclick=(event)=>{
      const kind=event.target.closest("[data-rank]")?.dataset.rank;
      if(kind&&Object.hasOwn(ranks,kind))void rank(kind);
    };
    by("plusEquipment").onclick=(event)=>{
      const button=event.target.closest("#togglePlusChip");
      if(button)void perform(button,"plus_set_equipped",{p_equipped:button.getAttribute("aria-pressed")==="false"},"Lencana diperbarui.");
    };
    store.onChange((key)=>{if(key==="all"||key==="notifs")void refresh();if(key==="users"||key==="all")equipment();});
    store.ready.then(()=>{void refresh();equipment();});
    setInterval(()=>{
      if(document.hidden||!store.getCurrentSessionUid())return;
      if(!by("plusDialog").open)void refresh();
      document.querySelectorAll(".plus-chip[data-expiry]").forEach((node)=>{if(Date.parse(node.dataset.expiry)<=Date.now())node.remove();});
    },30000);
    by("plusContent").addEventListener("click",async(event)=>{
      const button=event.target.closest("button");
      if(button?.id==="revealQris"){
        const hidden=by("plusPayment").classList.toggle("hidden");
        button.setAttribute("aria-expanded",String(!hidden));
        if(!hidden)by("plusPayment").scrollIntoView({block:"nearest"});
      }
      if(button?.id==="claimPlusDaily")void perform(button,"plus_claim_daily",{},"100 koin ditambahkan.");
      if(button?.dataset.review){
        const approve=button.dataset.approval==="yes";
        const uid=store.getCurrentSessionUid();
        const accepted=await ui.askAction({
          title:approve?"Setujui pembayaran?":"Tolak pengajuan?",
          description:approve?"Pastikan Rp10.000 sudah tercatat di mutasi DANA.":"Pengajuan pembayaran ini akan ditutup.",
          label:approve?"Setujui":"Tolak pengajuan"
        });
        if(accepted&&store.getCurrentSessionUid()===uid)
          void perform(button,"plus_review",{p_order:button.dataset.review,p_approve:approve},"Pengajuan diproses.");
      }
    });
    by("plusContent").addEventListener("submit",(event)=>{
      event.preventDefault();
      if(event.target.id==="plusOrder")void perform(event.submitter,"plus_checkout",{p_ref:new FormData(event.target).get("reference")},"Pembayaran diajukan untuk verifikasi.");
    });
    document.addEventListener("click",(event)=>{if(event.target.closest("[data-open-plus]"))void refresh(true);});
    new MutationObserver((records)=>{
      for(const record of records)for(const node of record.addedNodes)if(node.nodeType===1){
        if(node.matches("[data-hd-photo]"))photos.observe(node);
        node.querySelectorAll("[data-hd-photo]").forEach((image)=>photos.observe(image));
      }
    }).observe(document.body,{childList:true,subtree:true});
  });
  return {active,chip,equipment};
})();
