window.FloidChatPlay=(()=>{
  const store=window.FloidStore,ui=window.FloidUI,esc=ui.escapeHTML;
  const by=(id)=>document.getElementById(id),reduce=matchMedia("(prefers-reduced-motion: reduce)");
  const species={cat:["Kucing",50,"#e9a450"],dog:["Anjing",100,"#ad744c"],dragon:["Naga",1000,"#58b98d"]};
  let topic=null,partner=null,group=null,visit=0,roomVersion=0,pet=null,busy=false;
  const stickers={none:"Tanpa aksesori",ribbon:"Pita merah",crown:"Mahkota emas",scarf:"Syal biru"};
  const uid=()=>store.getCurrentSessionUid();
  const rpc=(action,value=null)=>store.openPlusRpc("pet_action",{p_room:topic,p_action:action,p_value:value});

  function drawPet(canvas,p,t){
    if(!canvas||!p?.species||!species[p.species])return;
    const ctx=canvas.getContext("2d");ctx.clearRect(0,0,16,16);
    const fill=(color,x,y,w,h)=>{ctx.fillStyle=color;ctx.fillRect(x,y,w,h);};
    const phase=reduce.matches?0:Math.floor(t/210)%4,dy=phase===1?-1:0,color=species[p.species][2];
    fill("#201a304d",3,14,10,1);
    ctx.save();ctx.translate(0,dy);
    fill("#251e27",4,6,9,7);fill(color,4,6,8,6);fill(color,5,11,7,2);
    fill("#211922",5,12,2,1);fill("#211922",10,12,2,1);
    if(p.species==="cat"){
      fill(color,4,3,3,4);fill(color,9,3,3,4);fill("#f597a7",5,4,1,2);fill("#f597a7",10,4,1,2);
      fill(color,12,9,3,1);fill(color,14,phase===2?7:8,1,2);
    }else if(p.species==="dog"){
      fill("#59392f",2,5,3,5);fill("#59392f",11,5,2,5);fill("#f7ca95",6,9,5,2);
      fill(color,12,10,2,1);fill(color,13,phase===2?7:8,2,2);
    }else{
      fill("#edc165",5,3,1,3);fill("#edc165",10,3,1,3);
      fill("#347a6a",1,8,4,3);fill("#347a6a",12,8,3,3);
      fill("#9adc94",2,phase===2?6:7,2,2);fill("#9adc94",13,phase===2?6:7,2,2);
      fill("#f2d88a",7,10,3,2);
    }
    const blink=Math.floor(t/180)%25===0&&!reduce.matches;
    const fed=Date.now()-Date.parse(p.fed_at)<3600000;
    fill("#1d1625",6,8,1,blink?1:2);fill("#1d1625",10,8,1,blink?1:2);
    fill("#854d56",8,10,fed?2:1,1);
    if(p.xp>=35){fill("#fff2ad",9,5,1,1);fill("#ffdd91",5,11,1,1);}
    if(p.accessory==="ribbon"){fill("#e85079",6,5,5,1);fill("#f3819d",8,4,1,3);}
    else if(p.accessory==="crown"){fill("#e8b64e",5,3,7,2);fill("#ffe69a",5,2,1,2);fill("#ffe69a",8,1,1,2);fill("#ffe69a",11,2,1,2);}
    else if(p.accessory==="scarf"){fill("#72c9de",5,10,7,1);fill("#72c9de",11,11,2,2);}
    if(p.xp>=100){fill("#ffe18d",1,3,3,1);fill("#ffe18d",2,2,1,3);}
    ctx.restore();
  }

  function renderPet(){
    if(!by("petDialog").open)return;
    by("petContent").innerHTML=pet?.species?`<div class="pet-habitat"><canvas id="petSprite" width="16" height="16" aria-label="${species[pet.species][0]}"></canvas></div>
      <h3>${species[pet.species][0]} · ${pet.xp>=100?"Tumbuh dewasa":pet.xp>=35?"Aktif":"Mungil"}</h3><p>${pet.xp} XP · Chat, stiker, dan makan membantu pet tumbuh.</p>
      <button type="button" class="btn-secondary-sm" data-pet-action="feed">Beri makan</button>
      <label>Aksesori <select id="petAccessory">${Object.entries(stickers).map(([k,v])=>`<option value="${k}" ${pet.accessory===k?"selected":""}>${v}</option>`).join("")}</select></label>`
      : `<h3>Adopsi pet bersama</h3><p>Satu pet per ruang. Koin diambil dari akun yang mengadopsi.</p><div class="pet-options">${Object.entries(species).map(([key,[name,price]])=>`<button class="btn-secondary-sm" type="button" data-pet-action="buy" data-species="${key}"><canvas width="16" height="16" data-preview-pet="${key}"></canvas><strong>${name}</strong><span>${price.toLocaleString("id-ID")} koin</span></button>`).join("")}</div>`;
  }
  async function loadPet(report=false){
    if(!topic)return;
    const key=visit;
    try{const result=await rpc("view");if(key===visit){pet=result;renderPet();}}
    catch(error){if(key===visit&&report)by("petContent").textContent=error.message||"Pet belum tersedia.";}
  }

  function room(nextPartner,nextGroup){
    if(partner===nextPartner&&group===nextGroup)return;
    partner=nextPartner;group=nextGroup;roomVersion++;
  }

  document.addEventListener("DOMContentLoaded",()=>{
    by("pickRoomPhoto").onclick=()=>by("roomPhoto").click();
    const picker=by("petRoom");
    picker.onchange=()=>{
      visit++;topic=picker.value;pet=null;
      by("petContent").textContent=topic?"Memuat rumah peliharaan…":"Pilih ruang untuk melanjutkan.";
      void loadPet(true);
    };
    by("openPetShop").onclick=()=>{
      const me=store.getCurrentUser();
      if(!me)return;
      const options=store.getGroups().map(({id,name})=>[`flow-voice:${id}`,name]);
      for(const user of store.getUsers()){
        if(user.uid!==me.uid&&me.following.includes(user.uid)&&user.following.includes(me.uid))
          options.push([`flow-dm:${[me.uid,user.uid].sort().join(":")}`,`DM @${user.username}`]);
      }
      picker.replaceChildren(new Option(options.length?"Pilih ruang":"Belum ada teman mutual atau grup",""));
      options.forEach(([value,label])=>picker.add(new Option(label,value)));
      by("petDialog").showModal();
      if(options.length===1)picker.value=options[0][0];
      picker.onchange();
    };
    by("petDialog").addEventListener("close",()=>{visit++;topic=null;pet=null;});
    by("roomPhoto").onchange=async(event)=>{
      const input=event.target,file=input.files[0],epoch=roomVersion,to=partner,roomId=group;
      if(!file||(!to&&!roomId))return;
      input.disabled=true;
      let image;
      try{
        if(!file.type.startsWith("image/")||file.size>20*1024*1024)throw new Error("Pilih foto maksimal 20 MB.");
        image=await createImageBitmap(file);
        const canvas=document.createElement("canvas");
        let blob;
        for(const max of [720,480,360]){
          const factor=Math.min(1,max/Math.max(image.width,image.height));
          canvas.width=Math.max(1,Math.round(image.width*factor));canvas.height=Math.max(1,Math.round(image.height*factor));
          canvas.getContext("2d").drawImage(image,0,0,canvas.width,canvas.height);
          blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/webp",.72));
          if(blob?.size<=131072)break;
        }
        if(!blob||blob.size>131072)throw new Error("Foto terlalu besar untuk dikirim.");
        if(epoch===roomVersion)await store.sendSticker({groupId:roomId,toUid:to,blob,photo:true});
      }catch(error){if(epoch===roomVersion)ui.toast(error.message,"error");}
      finally{image?.close();input.disabled=false;input.value="";}
    };
    const act=async(button,action,value)=>{
      if(busy||!topic)return;
      busy=true;button.disabled=true;const epoch=visit;
      try{
        if(action==="buy"&&!await ui.askAction({title:`Adopsi ${species[value][0]}?`,description:`Biaya adopsi ${species[value][1].toLocaleString("id-ID")} koin.`,label:"Adopsi"}))return;
        if(epoch!==visit)return;
        const result=await rpc(action,value);
        if(epoch!==visit)return;
        pet=result;renderPet();
        if(action==="buy")await store.refresh("users");
      }catch(error){if(epoch===visit)ui.toast(error.message,"error");}
      finally{busy=false;button.disabled=false;}
    };
    by("petContent").addEventListener("click",(event)=>{
      const button=event.target.closest("[data-pet-action]");
      if(button)void act(button,button.dataset.petAction,button.dataset.species);
    });
    by("petContent").addEventListener("change",(event)=>{
      if(event.target.id==="petAccessory")void act(event.target,"accessory",event.target.value);
    });
    setInterval(()=>{
      if(document.hidden)return;const t=performance.now();
      if(!by("petDialog").open)return;
      drawPet(by("petSprite"),pet,t);
      for(const c of by("petContent").querySelectorAll("[data-preview-pet]"))drawPet(c,{species:c.dataset.previewPet},t);
    },1000/30);
    setInterval(()=>{if(topic&&!document.hidden&&!busy)void loadPet();},12000);
    window.addEventListener("pagehide",()=>room(null,null));
  });
  return {room};
})();
