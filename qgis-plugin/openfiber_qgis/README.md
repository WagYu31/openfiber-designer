# Plugin QGIS Desktop — OpenFiber Designer Sync

Plugin QGIS 3 untuk sinkronisasi 2 arah (**Pull & Push**) antara **QGIS Desktop** dan **OpenFiber Designer Web Studio**.

## Cara Memasang di QGIS 3 (macOS / Windows / Linux)

1. Pastikan server OpenFiber Designer sedang berjalan (`npm start` → `http://127.0.0.1:3456`).
2. Salin (atau symlink) folder `openfiber_qgis/` ke direktori plugin QGIS Anda:
   - **macOS:** `~/Library/Application Support/QGIS/QGIS3/profiles/default/python/plugins/openfiber_qgis`
   - **Windows:** `%APPDATA%\QGIS\QGIS3\profiles\default\python\plugins\openfiber_qgis`
   - **Linux:** `~/.local/share/QGIS/QGIS3/profiles/default/python/plugins/openfiber_qgis`
3. Buka QGIS → menu **Plugins → Manage and Install Plugins → Installed** → centang **OpenFiber Designer Sync**.
4. Klik tombol **Pull Proyek dari OpenFiber Web** untuk memuat layer `OpenFiber_Nodes` & `OpenFiber_Cables` lengkap dengan simbologi warna FTTH.
5. Edit geometri atau tambah titik/kabel di QGIS dengan fitur CAD/snapping penuh, lalu klik **Push Revisi ke OpenFiber Web** untuk menyinkronkan kembali ke browser!
