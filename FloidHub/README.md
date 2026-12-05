# FloidHub — Final v9.7.1

Aplikasi sosial dengan antarmuka responsif untuk perangkat seluler.

## Isi ZIP

```text
FloidHub/
├── index.html          # Halaman utama
├── floidhub.svg         # Ikon situs
├── README.md            # Panduan ini
├── assets/              # Gambar border WebP dan ikon SVG
├── css/                 # Stylesheet aplikasi
├── js/                  # Script aplikasi dan konfigurasi
└── supabase/             # SQL dan executive.cjs
```

Ekstrak seluruh ZIP agar `index.html`, `assets`, `css`, dan `js` tetap berada di dalam folder yang sama. Di Netlify, unggah folder `FloidHub` yang langsung berisi `index.html`. Supabase JS, EmailJS, dan Google Fonts dimuat melalui internet saat halaman dibuka.

Untuk Supabase baru, jalankan file SQL dalam urutan berikut. Jika sudah memakai versi sebelumnya, mulai dari migrasi berikutnya.

1. `schema.sql`
2. `upgrade-v4.sql`
3. `upgrade-v5.sql`
4. `upgrade-v6.sql`
5. `upgrade-v7.1.sql`
6. `upgrade-v8.sql`
7. `upgrade-v8.1.sql`
8. `upgrade-v9.sql`
9. `upgrade-v9.1.sql`
10. `upgrade-v9.2.sql`
11. `upgrade-v9.3.sql`
12. `upgrade-v9.4.sql`
13. `upgrade-v9.5.sql`
14. `upgrade-v9.6.sql`
15. `upgrade-v9.7.sql`

`upgrade-v7.sql` disertakan untuk riwayat versi. `upgrade-v7.1.sql` mencakup migrasi v7.

## Pembaruan dari v9.7

Unggah folder `FloidHub` ke Netlify dengan konfigurasi dan QRIS yang kamu pakai. v9.7.1 tidak menambah migrasi SQL.

## Pembaruan dari v9.6

1. Jalankan `supabase/upgrade-v9.7.sql` di SQL Editor Supabase. Migrasi sebelumnya cukup dijalankan sekali.
2. Pertahankan konfigurasi proyekmu di `js/config.js`. Salin gambar QRIS DANA ke folder `js`, lalu atur jalurnya di `js/plus-config.js`, misalnya `qrisImage: "js/qris-dana.png"`. Isi `merchantName` dengan nama penerima yang tampil saat QRIS dipindai.
3. Unggah folder `FloidHub` yang langsung berisi `index.html` ke Netlify.

## FloidHub+

- Paket Rp10.000 berlaku 7 hari. Pembeli mengajukan referensi setelah membayar. Developer atau Executive mencocokkan transaksi dengan mutasi DANA dan menyetujui pengajuan.
- Bonus 1.000 koin masuk sekali per pengajuan yang disetujui setelah migrasi. Pembelian lama mempertahankan masa aktif dan bisa memperoleh klaim harian untuk paket yang masih berjalan. Perpanjangan menambah tujuh hari dari akhir masa aktif.
- Klaim harian memberi 100 koin, maksimal sekali per tanggal WIB dan tujuh kali per paket selama paket tersebut berjalan. Klaim hari yang terlewat tidak terakumulasi.
- Quest memberi 10 koin per quest untuk anggota aktif dan 5 untuk akun reguler. Lencana FloidHub+ dipasang terpisah di Equipment dan tampil selama keanggotaan aktif.
- Kapasitas grup mengikuti status pemilik. Setelah keanggotaan berakhir, anggota yang sudah bergabung tetap di grup, sementara undangan baru dibatasi sampai grup berada di bawah batas reguler. Pemilik dapat menetapkan satu admin kedua.
- Batas ganti nickname berlaku untuk nama tampilan. Username tetap merupakan identitas terpisah.
- Pembelian dan data lama dipertahankan. Foto Ultra-HD yang sudah terbit masih bisa dilihat. Postingan yang sudah terjadwal tetap diproses pada waktunya.

## Perubahan lainnya

- Leaderboard di Beranda menampilkan sisa hari Premium, pengikut, dan like yang diterima. Akun Developer dan Executive dikecualikan, begitu juga angka boost.
- Penulis komentar dan pemilik postingan dapat menghapus komentar untuk semua pengguna. Balasan tetap tersedia.
- Tab Repost menampilkan kiriman yang masih bisa diakses. Rumah Pet dibuka dari Toko, dengan pilihan DM mutual atau grup. Tombol Foto ada di area Gabung suara pada chat grup.
