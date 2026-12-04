# Prompt tambahan Gemini — perbaikan lingkungan jalan saja

Terapkan perubahan **hanya pada lingkungan gameplay di sepanjang jalan**. Jangan membangun ulang game. Jangan mengubah layar pembuka/title/menu, HUD, kamera, kontrol, jalur gameplay, sistem rintangan yang sedang dibuat, skor, atau fitur lain. Pertahankan lebar dan posisi jalan yang sekarang.

Gunakan lima JPG aset terpisah yang saya lampirkan hanya sebagai referensi bentuk/material: `environment-road-segment.jpg`, `environment-house.jpg`, `environment-fence.jpg`, `environment-pine-tree-single.jpg`, dan `environment-christmas-tree-lights.jpg`. Setiap gambar hanya menunjukkan satu aset di atas latar magenta polos. Jangan jadikan gambar-gambar ini sebagai background/tekstur layar atau gabungkan menjadi satu gambar; buat/atur aset 3D masing-masing ke dalam game. Perbaiki bagian jalan dan pinggirannya saja:

- Buat permukaan jalan salju terasa menyatu dan punya kedalaman: packed snow, jejak sleigh yang halus, bayangan lembut, serta snowbank di sisi jalan. Pertahankan jalur tengah tetap lebar dan mudah dibaca.
- Tambahkan rumah-rumah kayu bersalju di **kedua sisi** jalan. Variasikan ukuran, jarak, bentuk atap, dan tingkat dekorasinya; jangan menaruh rumah terlalu dekat hingga menutup pandangan pemain.
- Tambahkan pagar kayu yang mengikuti tepi jalan saja. Pagar tidak boleh melintang, masuk ke jalur bermain, atau tampak seperti rintangan.
- Tambahkan kelompok pohon pinus dengan variasi tinggi dan jarak di sisi jalan, tidak menutupi rintangan atau collectible.
- Tambahkan beberapa pohon Natal hias di pinggir jalan dengan lampu kecil warna-warni (merah, hijau, biru, emas). Buat lampunya **berkedip lembut dan tidak serempak** melalui animasi material emissive/brightness dengan fase berbeda. Hindari banyak point light dinamis agar performa tetap ringan.
- Sesuaikan warna dan tingkat detail dengan gaya 3D game yang sudah ada. Jangan membuat semua rumah/pohon identik; beri variasi, tetapi jangan membuat lingkungan terlalu ramai.
- Optimalkan objek berulang memakai geometry/material reuse atau instancing bila sesuai. Pastikan tetap lancar di desktop dan mobile.

Gambar referensi hanya menunjukkan desain lingkungan; lampu yang terlihat menyala di gambar harus dianimasikan di game. Jangan menambah tipe rintangan, mengubah sistem rintangan yang sedang dikerjakan, atau mengubah fungsi kado sebagai collectible. Setelah selesai, laporkan bagian lingkungan yang diubah dan uji singkat. Jangan push atau deploy.