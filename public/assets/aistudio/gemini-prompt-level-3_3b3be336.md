# Prompt Gemini — tambah Level 3 saja

Tambahkan **Level 3** ke game Sleigh Rush yang sedang dibangun. Level 1 dan Level 2 sudah ada; ini penambahan terarah, bukan rebuild.

## Batas perubahan
- Jangan mengubah, merombak, atau merusak Level 1, Level 2, layar pembuka/title/menu, HUD, kontrol global, sistem skor/nyawa, atau Netlify Server yang sudah ada.
- Tambahkan Level 3 sebagai modul/scene terpisah dan sambungkan ke progres level yang sudah ada. Level 3 terbuka setelah Level 2 selesai.
- Jangan push atau deploy.

## Konsep Level 3: Pine Forest Run
- Mulai dengan transisi singkat: Santa turun dari langit, mendarat mulus di jalan bersalju, lalu melanjutkan lari melalui hutan pinus.
- Target durasi sekitar **65 detik**. Gunakan kamera dan kontrol runner yang sama dengan Level 1.
- Buat jalan tiga lajur melewati hutan pinus bersalju dengan beberapa tikungan kiri dan kanan yang lembut. Bentuk jalur dan kamera harus berubah mulus; jangan membuat belokan mendadak, membuat lajur menghilang, atau menggeser pemain tanpa kendali.
- Pertahankan jalan jelas terlihat, dengan jejak sleigh, snowbank, dan jarak pandang cukup. Variasikan kerapatan pinus untuk memberi kesan bergerak lebih dalam ke hutan. Jangan menambahkan rumah atau dekorasi yang menutupi lintasan.

## Boneka salju dekoratif
Gunakan dua gambar referensi terpisah yang saya lampirkan:
- `level3-snowman-lights-classic.jpg`
- `level3-snowman-lights-playful.jpg`

Gambar JPG berlatar magenta dan hanya menjadi referensi bentuk. Jangan tampilkan latar magenta, jangan gunakan JPG sebagai billboard/tekstur, dan jangan menggabungkan keduanya menjadi satu gambar. Buat atau integrasikan dua variasi boneka salju 3D dengan lampu warna-warni sebagai dekorasi yang sesekali muncul di **pinggir luar jalan**, di belakang batas/snowbank. Boneka salju ini **bukan rintangan**: tidak boleh masuk ke lajur, punya collision, mengurangi nyawa, atau menghalangi collectible. Lampunya boleh berkedip lembut dengan fase berbeda dan biaya performa rendah.

## Rintangan dan tingkat kesulitan
- Pakai kembali **rintangan dan perilaku yang sama seperti Level 1**; jangan menambah tipe rintangan baru di Level 3.
- Boneka salju yang menjadi rintangan di Level 1 tetap mengikuti aturan Level 1. Bedakan tampilannya dari boneka salju dekoratif di pinggir jalan: dekorasi harus berada di luar lintasan dan tidak memiliki hitbox.
- Tikungan adalah variasi utama Level 3. Mulai dengan tikungan lebar, lalu tambahkan pola rintangan Level 1 secara bertahap. Jangan menempatkan rintangan pada bagian tikungan yang membuat pemain tidak bisa melihat atau menghindarinya tepat waktu.
- Kado tetap collectible saja. Pertahankan jalur aman dan waktu reaksi yang wajar.

## Integrasi dan pemeriksaan
- Gunakan flow/progress dan Netlify Server yang sudah dipakai game; jangan mengganti logic server dengan skor client-only atau Netlify Functions.
- Uji bahwa Level 1 dan 2 tetap berjalan seperti sebelumnya, Level 3 terbuka setelah Level 2, transisi langit-ke-hutan berjalan mulus, kontrol tetap terasa konsisten di tikungan, boneka salju pinggir jalan hanya dekorasi, dan rintangan Level 1 tetap berfungsi.
- Laporkan file yang diubah serta hasil uji singkat. Berhenti untuk review; jangan deploy atau push.
