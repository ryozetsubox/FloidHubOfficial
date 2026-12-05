// Menghasilkan perintah untuk SQL Editor. Tidak memerlukan API key atau password.
global.window = {};
require("../js/config.js");
const email = window.FLOID_CONFIG.EXECUTIVE_EMAIL?.trim();
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error("Isi EXECUTIVE_EMAIL di js/config.js dengan alamat yang valid.");
  process.exit(1);
}
const literal = email.replace(/'/g, "''");
console.log(`select public.assign_executive('${literal}');`);
