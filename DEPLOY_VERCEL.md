# Panduan Deploy Gratis: Vercel + Supabase (atau Neon)

OpenFiber Designer sudah dikonfigurasi penuh untuk **Vercel Serverless** (`vercel.json` + `api/index.mjs`) dan otomatis membuat seluruh tabel **PostGIS** saat pertama kali dibuka.

---

## Langkah 1 — Siapkan Database PostGIS Gratis (Pilih Salah Satu)

### Opsi A: Supabase (Disarankan — dapat PostGIS 500 MB + Storage Foto 1 GB)
1. Daftar gratis di **https://supabase.com** → klik **New Project** (pilih region terdekat: **Singapore**).
2. Di menu kiri Supabase: **Database → Extensions** → cari `postgis` → klik **Enable**.
3. Ambil *Connection String*: klik **Connect** (atas) → pilih **Session Pooler** (IPv4 compatible untuk Vercel) → salin URL `postgresql://...` dan ganti `[YOUR-PASSWORD]` dengan password database Anda.
4. *(Opsional — untuk Storage Foto 1 GB)*:
   - Menu **Storage → New bucket** → nama: `openfiber-photos` → centang **Public bucket**.
   - Ambil `Project URL` dan `service_role` key dari **Settings → API**. *(Kalau dilewati, foto otomatis tetap tersimpan aman di database Postgres).*

### Opsi B: Neon Postgres (Paling Cepat — Tidak Pernah Pause 7 Hari)
1. Daftar gratis di **https://neon.tech** (atau langsung tambah dari **Vercel Marketplace → Storage → Neon**).
2. Buat project (region **Singapore**). PostGIS otomatis aktif saat OpenFiber pertama kali boot (`CREATE EXTENSION IF NOT EXISTS postgis`).
3. Salin `DATABASE_URL` (*Pooled connection*).

---

## Langkah 2 — Push ke GitHub & Deploy ke Vercel (Gratis)

1. Inisialisasi Git dan upload folder `/Users/wagyua5/.gemini/antigravity/scratch/openfiber-designer` ke repository GitHub Anda:
   ```bash
   cd /Users/wagyua5/.gemini/antigravity/scratch/openfiber-designer
   git init
   git add .
   git commit -m "Initial OpenFiber Designer v2.0"
   ```
   *(Buat repo baru di GitHub, lalu `git remote add origin ... && git push -u origin main`.)*
2. Buka **https://vercel.com** → klik **Add New → Project** → pilih repo GitHub Anda.
3. Di bagian **Environment Variables**, masukkan:
   - `DATABASE_URL` = *(paste connection string Supabase atau Neon)*
   - `OPENFIBER_SESSION_SECRET` = *(isi string acak panjang, misal `of-secret-2026-kemang-9x8k2m7p4q`)*
   - *(Opsional jika pakai Supabase Storage)*: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_BUCKET=openfiber-photos`
4. Klik **Deploy**! Dalam ~30 detik aplikasi langsung online di `https://nama-app.vercel.app`.

---

## Langkah 3 — Verifikasi & Koneksi QGIS Desktop

1. Buka `https://nama-app.vercel.app/api/health` → pastikan muncul:
   `"storageEngine": "postgis"`, `"runtime": "vercel-serverless"`.
2. **Menghubungkan QGIS Desktop:**
   - **Cara 1 (Plugin OpenFiber QGIS):** Buka Plugin **OpenFiber Designer Sync** di QGIS → ganti URL server menjadi `https://nama-app.vercel.app` → klik **Pull** / **Push**.
   - **Cara 2 (Direct PostGIS Layer):** Di QGIS Browser → **PostgreSQL → New Connection** → masukkan host/database/user/password dari Supabase/Neon → tabel `network_nodes`, `network_cables`, dan `qgis_cables_view` langsung tampil sebagai layer live!
