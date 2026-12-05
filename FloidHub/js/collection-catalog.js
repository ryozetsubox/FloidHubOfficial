/* Item IDs and tiers match the Supabase gacha migrations. */
window.FloidCatalog = (() => {
  const frames = [
    ["linen","Linen","#ddd5c5","1px solid","Border gading tipis."],
    ["copper","Copper","#ce875d","3px double","Dua garis tembaga hangat."],
    ["mist","Silver Mist","#b9c7d9","2px dashed","Ruas perak dengan nada dingin."],
    ["jade","Jade","#6db395","2px solid","Garis hijau giok."],
    ["indigo","Indigo","#9299dd","3px double","Border nila dua lapis."],
    ["sakura","Sakura","#e5a4bb","2px dotted","Titik kelopak berwarna merah muda."],
    ["cinder","Cinder","#db6460","2px dashed","Ruas merah bara."],
    ["noir","Noir","#7d8291","3px double","Grafit dengan garis kembar."],
    ["citrine","Citrine","#e6bf66","2px solid","Garis kuning sitrin."],
    ["tide","Tide","#65bccc","2px dotted","Titik pirus seperti riak air."]
  ];
  const illustratedFrames = [
    ["pixel-inferno","Pixel Inferno","#f49b45","50% 47%","Rare","Api merah dan emas dengan tekstur piksel."],
    ["comic-pop","Comic Pop","#fba8c0","50% 2%","Common","Letupan komik putih di atas titik merah muda."],
    ["chrome-star","Chrome Star","#aebfdb","50% 18%","Common","Pendar perak dan bintang krom bernuansa biru."],
    ["crimson-swell","Crimson Swell","#eec891","50% 0%","Common","Ombak merah dengan buih berwarna gading."],
    ["scarlet-web","Scarlet Web","#e46b61","50% 50%","Common","Jaring gelap di atas tekstur merah."],
    ["red-nebula","Red Nebula","#de5272","50% 47%","Common","Awan nebula merah dengan taburan bintang."],
    ["blackhole","Blackhole","#ec9a58","50% 42%","Epic","Pusaran hitam dengan kilau bara yang mengorbit."],
    ["prism-rift","Prism Rift","#ee78ff","50% 68%","Epic","Cahaya magenta dan toska melintas di celah prisma."],
    ["amethyst-void","Amethyst Void","#ac72ff","50% 48%","Epic","Pecahan kristal dengan denyut ungu dari pusat kehampaan."],
    ["glacial-shatter","Glacial Shatter","#9cecff","50% 42%","Epic","Lapisan es tebal dengan serpihan kristal biru yang melayang."],
    ["blood-ravens","Blood Ravens","#ff527b","50% 82%","Epic","Tiga gagak kecil mengepak di tengah aura merah kehitaman."],
    ["prismatic-weave","Prismatic Weave","#f899ff","50% 51%","Epic","Dua tali cahaya pelangi yang saling melilit."],
    ["azure-thunderstar","Azure Thunderstar","#5fe8ff","50% 50%","Epic","Bintang biru dengan sambaran petir dan percikan listrik."],
    ["argent-sigil","Argent Sigil","#f0f0ff","50% 50%","Rare","Lingkaran perak dengan bintang dan mata panah.","argent"],
    ["astral-koi","Astral Koi","#a2c7ff","50% 50%","Rare","Sepasang koi biru pastel dan gelembung rasi bintang.","koi"],
    ["moonlit-kitsune","Moonlit Kitsune","#e9b5aa","50% 50%","Rare","Rubah putih, sulur merah muda, dan bulan sabit keemasan.","kitsune"],
    ["garnet-wings","Garnet Wings","#e25d84","50% 50%","Rare","Sayap gelap dengan permata garnet dan aksen perak.","garnet"],
    ["crimson-hour","Crimson Hour","#ff5f78","50% 50%","Rare","Jam gading dikelilingi cahaya merah dan kelopak.","crimson"],
    ["midnight-chronograph","Midnight Chronograph","#9698ff","61% 49%","Legendary","Jam safir berangka Romawi dengan jarum panah berputar."]
  ];
  const badges = [
    ["afterglow","Afterglow","#d69974","✺","Sisa cahaya setelah senja."],
    ["daybreak","Daybreak","#e4c575","☼","Untuk yang menyambut pagi."],
    ["atlas","Atlas","#a6a7d7","◇","Tanda para penjelajah."],
    ["lucky-leaf","Lucky Leaf","#86b795","✤","Selembar harapan baik."],
    ["soloist","Soloist","#caa4d6","♪","Untuk yang punya irama sendiri."],
    ["mariner","Mariner","#83c5d7","≈","Tanda pelaut yang merindukan ombak."],
    ["nightshift","Nightshift","#b2b6da","☾","Untuk penghuni jam larut."],
    ["trailblazer","Trailblazer","#e19781","⌁","Jejak pertama di jalur baru."],
    ["kindred","Kindred","#d4a8b8","♥","Untuk yang selalu punya ruang untuk teman."],
    ["freebird","Freebird","#d1cbc1","⌃","Tanda jiwa bebas."]
  ];
  const eventIds = ["popular", "charisma"];
  const items = Object.fromEntries([
    ["astral-deluge",{ name:"Astral Deluge",kind:"frame",tier:"Legendary",pool:true,
      color:"#efc4ff",description:"Nebula violet berlapis dengan hujan meteor keemasan." }],
    ["popular",{ name:"Popular",kind:"badge",tier:"Event",description:"Raih 100 pengikut asli, lalu klaim di Notifikasi." }],
    ["charisma",{ name:"Charisma",kind:"badge",tier:"Event",symbol:"♥",description:"Kumpulkan 100 kredit like dari postingan, lalu klaim di Notifikasi." }],
    ...frames.map(([id,name,color,edge,description]) => [id,{name,color,edge,description,kind:"frame",pool:true}]),
    ...illustratedFrames.map(([id,name,color,position,tier,description,ornament]) =>
      [id,{name,color,position,tier,description,ornament,kind:"frame",pool:true,art:`assets/frames/${id}.webp`}]),
    ...badges.map(([id,name,color,symbol,description]) => [id,{name,color,symbol,description,kind:"badge",pool:true}]),
    ["ember",{ name:"Ember",color:"#ed4357",edge:"2px solid",kind:"frame",description:"Border merah dari Equipment v6." }],
    ["starboy",{ name:"Starboy",color:"#bcc3d1",symbol:"★",kind:"badge",description:"Badge orang tampan" }],
    ["developer",{ name:"Developer",kind:"badge",absolute:true,description:"Lencana khusus Developer FloidHub." }],
    ["executive",{ name:"Executive",kind:"badge",absolute:true,description:"Lencana khusus Executive FloidHub." }]
  ]);
  return Object.freeze({
    items: Object.freeze(items),
    eventIds: Object.freeze(eventIds),
    poolIds: Object.freeze({frame:[...frames,...illustratedFrames].map(([id])=>id).concat("astral-deluge"),badge:badges.map(([id])=>id)})
  });
})();
