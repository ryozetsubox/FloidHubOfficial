/**
 * FloidHub — Konfigurasi Utama Aplikasi, EmailJS & Akun Developer
 * ==============================================================
 * Isi kunci EmailJS Anda dari https://dashboard.emailjs.com agar
 * kode OTP benar-benar terkirim ke kotak masuk email setiap pendaftar.
 */

window.FLOID_CONFIG = {
  APP_NAME: "FloidHub",
  STORAGE_KEYS: {
    USERS: "floidhub_final_users_v1",
    POSTS: "floidhub_final_posts_v1",
    CHATS: "floidhub_final_chats_v1",
    NOTIFS: "floidhub_final_notifs_v1",
    SESSION: "floidhub_final_session_v1"
  },

  // Konfigurasi EmailJS (Ganti dengan ID asli dari akun EmailJS Anda)
  EMAILJS: {
    PUBLIC_KEY: "jRxkPe_Zb2hh7aM2H",
    SERVICE_ID: "service_9qsps6k",
    TEMPLATE_OTP_ID: "template_iwgf24m",
    TEMPLATE_REPORT_ID: "template_yb3j5a7"
  },

  // Email tujuan laporan konten (Tersembunyi dari UI pengguna)
  DEVELOPER_REPORT_EMAILS: {
    primaryDevEmail: "ryogetsubo@gmail.com",
    secondaryDevEmail: "ownerdev829@gmail.com"
  },

  // Supabase (Project Settings > API). Anon key aman dipakai di browser karena dilindungi RLS.
  SUPABASE: {
    URL: "https://mnwyvvxucwgcfkiytolx.supabase.co",
    ANON_KEY: "sb_publishable__IzNHde3i6scs8eDJBCUWA_UmEGH03O"
  },

  // Email developer otomatis menjadi akun #1 (lihat supabase/schema.sql). Tidak ada password di kode.
  DEVELOPER_EMAIL: "ryogetsubo@gmail.com",

  // Isi email akun #2, lalu jalankan node supabase/executive.cjs.
  EXECUTIVE_EMAIL: "ownerdev829@gmail.com"
};
