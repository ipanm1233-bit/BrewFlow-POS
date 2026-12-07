# Panduan Akun Client & Karyawan (BrewFlow POS)

Dokumen ini untuk membagi akses sistem ke client/karyawan tanpa memberikan
akun Owner pribadi.

---

## 1. Peran dan akses

| Fitur | Owner | Manager | Head Barista | Kasir |
|---|---:|---:|---:|---:|
| POS / transaksi | ✅ | ✅ | ✅ | ✅ |
| Lihat katalog & foto | ✅ | ✅ | ✅ | ✅ |
| Ubah menu & harga | ✅ | ✅ | ❌ | ❌ |
| Lihat HPP & harga beli | ✅ | ✅ | ❌ | ❌ |
| Kelola inventori | ✅ | ✅ | ❌ | ❌ |
| Stock opname | ✅ | ✅ | ✅ | ❌ |
| Data karyawan & gaji | ✅ | ❌ | ❌ | ❌ |
| Laporan keuangan | ✅ | ✅ | ❌ | ❌ |
| Pengaturan toko | ✅ | ✅ | ❌ | ❌ |
| WhatsApp & notifikasi | ✅ | ✅ | ❌ | ❌ |
| Hapus menu | ✅ | ✅ | ❌ | ❌ |

**Rekomendasi:**

- **Client yang hanya memakai POS** → buat akun **Kasir**.
- **Client yang mengelola operasional** → buat akun **Manager**.
- **Client adalah pemilik bisnis** → boleh **Owner**, tetapi jangan dibagikan ke staf.

---

## 2. Membuat akun baru

1. Login sebagai Owner.
2. Buka **Data Karyawan**.
3. Klik **Tambah Karyawan**.
4. Isi:
   - Nama lengkap
   - Email (opsional, untuk notifikasi)
   - Username (huruf kecil, tanpa spasi)
   - Role: `Kasir` / `Manager` / `Owner`
   - Password minimal 8 karakter
   - Status: **Aktif**
5. Simpan.
6. Test login di **perangkat terpisah** (bukan perangkat Owner).

Setiap akun harus punya username dan password sendiri. Jangan berbagi satu akun
untuk beberapa orang karena audit log menjadi tidak akurat.

---

## 3. Memberi akses ke client

Jika client hanya perlu mencoba/memakai POS:

1. Buat akun role **Kasir** atau **Manager**.
2. Kirim:
   - URL aplikasi: `https://brewflow-pos.vercel.app`
   - Username
   - Password sementara
3. Minta client mengganti password setelah login pertama (jika fitur tersedia),
   atau minta mereka menghubungi Anda untuk reset.
4. Jangan memberikan akses dashboard Supabase, GitHub, atau Vercel.

Jika client perlu melihat laporan keuangan, gunakan **Manager**.
Jika client perlu melihat gaji karyawan, gunakan **Owner** — pertimbangkan risikonya.

---

## 4. Mencabut akses

Saat karyawan/client selesai:

1. Buka **Data Karyawan**.
2. Ubah status menjadi **Nonaktif**, atau hapus akun.
3. Jalankan **Revoke Semua Sesi** agar token yang masih aktif langsung mati.
4. Ganti password akun tersebut jika masih digunakan.

---

## 5. Keamanan akun

- Gunakan password panjang dan unik, minimal 12 karakter untuk Owner.
- Jangan mengirim password lewat chat/WhatsApp permanen; gunakan pesan sementara.
- Aktifkan 2FA di akun **Google**, **Supabase**, **GitHub**, dan **Vercel**.
- Di Supabase → Authentication → Providers → Email:
  - Matikan **Allow new users to sign up**.
  - Biarkan **Confirm email** aktif.
- Backup data secara rutin (lihat `docs/BACKUP_GOOGLE_SHEETS.md`).
- Jika ada pergantian staf, lakukan **Revoke Semua Sesi** dan ganti password Owner.

---

## 6. Hal yang tidak boleh diberikan ke client

- `service_role` key Supabase
- Akses SQL Editor / Table Editor
- Akses repo GitHub
- Akses dashboard Vercel
- Password Owner pribadi

Client cukup memakai **aplikasi POS** dengan akun sesuai peran.
