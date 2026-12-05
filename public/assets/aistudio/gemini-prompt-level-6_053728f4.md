# Prompt Gemini — tambah Level 6 saja

Tambahkan **Level 6: Storm Flight** ke game Sleigh Rush yang sedang berjalan. Level 1–5 sudah ada; ini penambahan terarah, bukan rebuild.

## Batas perubahan
- Jangan mengubah atau merusak Level 1–5, layar pembuka/title/menu, HUD global, kontrol, sistem skor/nyawa, progress flow, atau integrasi Netlify Server yang sudah ada.
- Tambahkan Level 6 sebagai level/scene terpisah dan buka setelah Level 5 selesai.
- **Jangan membuat atau mengunduh gambar/aset baru.** Pakai ulang aset dan logika terbang Level 2/4: awan, es gantung, efek hembusan angin, kado, dan gapura aurora. Variasikan susunan, pencahayaan, dan warna melalui kode.
- Jangan push atau deploy.

## Alur Level 6
- Target durasi sekitar **75 detik**.
- Mulai dengan sleigh keluar dari jalan bersalju Level 5, naik melalui tanjakan yang sudah tersedia, lalu terbang ke langit. Buat transisi darat-ke-udara mulus dan singkat; jangan mengubah Level 5.
- Suasana langit lebih gelap dan berawan daripada Level 4, tetapi tetap terang dan kontras cukup supaya pemain dapat melihat bahaya serta kado dari jauh.
- Setelah bagian badai, berikan segmen aurora yang lebih tenang sebelum pemain melewati gapura aurora dan menyelesaikan level.

## Tantangan gameplay
- Gunakan kontrol terbang yang sudah dipelajari di Level 2/4. Jangan memperkenalkan skema kontrol baru.
- Hembusan angin menyamping yang telah ada di Level 4 menjadi tantangan utama: variasikan arah kiri/kanan, dorong sleigh hanya sebentar, dan izinkan pemain mengoreksi arah dengan kontrol yang ada.
- Sebelum tiap hembusan, tampilkan tanda arah yang jelas (misalnya aliran serpihan salju atau pita angin) dan beri waktu reaksi. Jangan membuat dorongan mendadak yang tak dapat dilawan.
- Pakai ulang awan tebal dan es gantung sebagai rintangan. Kombinasikan secara bertahap dan sedikit lebih rapat daripada Level 4, tetapi selalu sediakan jalur aman; jangan menutup semua ketinggian/jalur sekaligus.
- Kado di udara tetap collectible, bukan hazard. Buat lengkungan kado pada beberapa ketinggian, tetapi jangan letakkan kado tepat di dalam hitbox awan atau es.
- Jangan menambah jenis rintangan baru atau efek badai yang menutupi gameplay.

## Integrasi dan pengujian
- Gunakan flow level dan Netlify Server yang sudah ada; pertahankan session, sequence rintangan, validasi collectible/skor dan penyelesaian level yang diverifikasi server-side. Jangan menggantinya dengan logic client-only atau Netlify Functions.
- Uji bahwa Level 1–5 tidak berubah, Level 6 terbuka setelah Level 5, transisi dari tanjakan ke terbang berfungsi, arah hembusan terbaca dan dapat dilawan, collision awan/es adil, kado dapat dikumpulkan, serta gapura aurora menyelesaikan level.
- Jalankan build/test yang tersedia. Laporkan file yang diubah serta hasil test yang benar-benar dijalankan. Berhenti untuk review; jangan push atau deploy.
