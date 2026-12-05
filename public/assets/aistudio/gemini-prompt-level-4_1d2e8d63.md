# Prompt Gemini — tambah Level 4 saja

Tambahkan **Level 4** ke game Sleigh Rush yang sedang dibangun. Level 1–3 sudah ada; ini penambahan terarah, bukan rebuild.

## Batas perubahan
- Jangan mengubah atau merusak Level 1–3, layar pembuka/title/menu, HUD global, sistem skor/nyawa, progress flow, atau kontrol yang sudah ada.
- Tambahkan Level 4 sebagai level/scene terpisah dan sambungkan ke flow yang ada setelah Level 3 selesai.
- Pertahankan integrasi Netlify Server dan server-side run/score verification yang sudah ada. Jangan menggantinya dengan logic client-only atau Netlify Functions.
- Jangan push atau deploy.

## Referensi gambar
Lampirkan JPG terpisah berikut: `level4-cloud-hazard.jpg`, `level4-icicle-curtain.jpg`, `level4-crosswind-effect.jpg`, `level4-airborne-present.jpg`, dan `level4-aurora-finish-gate.jpg`.
Gunakan tiap JPG hanya sebagai referensi bentuk/material. Latar magenta adalah chroma-key saja: jangan tampilkan magenta di game, jangan pakai JPG sebagai billboard/tekstur, dan jangan gabungkan gambar referensi menjadi scene. Buat/integrasikan aset 3D/VFX yang sesuai dengan gaya game.

## Konsep Level 4 — Aurora Flight
- Setelah Level 3, sleigh meninggalkan hutan melalui tanjakan singkat lalu naik ke langit. Gunakan transisi singkat yang mulus; jangan mengubah layar pembuka.
- Level ini adalah penerbangan lanjutan, bukan pengulangan Level 2: gunakan rute di beberapa lapisan awan, hembusan angin samping, dan pola kado di ketinggian berbeda.
- Target durasi sekitar **70 detik**. Naikkan tantangan lewat pola dan jarak rintangan, bukan lonjakan kecepatan yang membuatnya tidak adil.

## Rintangan, angin, dan collectible
1. **Awan tebal:** awan menjadi penghalang yang harus dihindari dengan menggeser posisi atau ketinggian terbang. Buat siluetnya kontras dan beri jarak reaksi.
2. **Rumbai es gantung:** melekat di bawah tepi awan; pemain harus menghindari ujungnya dengan menggeser posisi atau ketinggian. Hitbox jangan lebih besar dari bentuk es.
3. **Hembusan angin samping:** efek lingkungan, bukan benda yang menabrak. Tampilkan aliran angin/salju ke satu arah sebelum gust aktif. Dorong sleigh secara singkat dan terkendali; selalu beri pemain kesempatan untuk mengoreksi arah.
4. **Kado terbang:** collectible saja, bukan rintangan. Letakkan dalam lengkungan di beberapa ketinggian sehingga pemain memilih jalur untuk mengambilnya.
5. **Gapura aurora:** penanda finish yang dilalui pemain untuk menyelesaikan level; bukan rintangan. Buat cukup lebar untuk sleigh dan tampilkan akhir level setelah pemain melewatinya.

- Gunakan kontrol terbang yang sudah diperkenalkan di Level 2; jangan menciptakan skema kontrol baru yang bentrok. Jelaskan kontrol singkat saat transisi bila perlu. Pastikan keyboard dan mobile tetap didukung.
- Campurkan awan, es, dan gust secara bertahap; jangan menutup semua jalur sekaligus atau membuat pola tanpa jalan aman. Kado selalu mudah dibedakan dari hazard.
- Jaga visual langit/aurora cantik tetapi tidak menutup visibilitas hazard dan kado. Reuse material/geometri, hindari banyak dynamic lights demi performa.

## Integrasi dan uji
- Uji bahwa Level 1–3 tetap berjalan seperti sebelumnya, Level 4 terbuka setelah Level 3, kontrol terbang berfungsi, awan/es memberi collision yang adil, gust memberi dorongan yang dapat dikendalikan, kado menambah skor, dan gapura mengakhiri Level 4.
- Laporkan file yang berubah dan hasil build/test yang benar-benar dijalankan. Berhenti untuk review; jangan push atau deploy.
