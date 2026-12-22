# OpenFiber Designer — Pro FTTH Web GIS & Hybrid QGIS Suite

Software desain jaringan Fiber Optic / FTTH (terinspirasi **Bentley OpenComms Designer**) yang menggabungkan **Web GIS Studio** dengan **Plugin QGIS Desktop** dan skema **PostgreSQL/PostGIS**.

## Cara Menjalankan

```bash
cd /Users/wagyua5/.gemini/antigravity/scratch/openfiber-designer
npm start
```

Buka browser di **http://127.0.0.1:3456**.

## Menjalankan Tes Otomatis

```bash
npm test
```

## Fitur Lengkap

### 1. Peta GIS & Alat CAD Interaktif
- **Multi-Basemap**: Dark Map, OpenStreetMap, Satelit Esri, dan CAD Grid Offline.
- **Edit Belokan (*Vertex*) Kabel**: Klik kabel → seret titik putih untuk memindahkan belokan, seret titik biru muda di tengah untuk menambah belokan baru, klik-kanan belokan tengah untuk menghapus.
- **Undo / Redo (`Cmd/Ctrl+Z`, `Cmd/Ctrl+Shift+Z`)** hingga 40 langkah.
- **Cari Lokasi & Aset**: Lompat cepat ke nama jalan/kecamatan (Nominatim), koordinat `lat, lng`, atau kode aset proyek.
- **Auto-Route Ikut Jalan**: Centang **Ikut Jalan** saat menarik kabel agar jalur otomatis mengikuti rute jalan raya (OSRM).
- **Anti-Tumpuk Label**: Dekluter otomatis label peta agar teks tidak bertumpuk saat zoom out.

### 2. Modul Engineering Telecom (OpenComms-Inspired)
- **Matrix Splice & Splitter (TIA-598-C)**: Visual kurva SVG warna serat standar 12-tube/12-core, splitter `1:2` s/d `1:32`, dan *Auto-Splice 1:1*.
- **Inside Plant (ISP) — Rack 42U & ODF**: Elevasi rak server di POP/OLT dengan patching langsung **PON Port ↔ ODF Core** dan manajemen perangkat rak.
- **Penampang Duct / Conduit**: Visual SVG lubang pipa bawah tanah (`2/4/6/8-Way`), alokasi kabel per sub-duct, dan perhitungan otomatis % okupansi.
- **Fiber Trace & Optical Link Budget (GPON)**: Pelacakan sirkuit *end-to-end* + animasi jalur optik + validasi status **PASS / WARNING / FAIL**.
- **OTDR Fault Locator**: Masukkan jarak putus (meter optik) untuk menandai titik GPS lokasi gangguan di peta.
- **Audit Engineering Otomatis (Tab Audit)**: Validasi skor desain (redaman GPON, ONT terputus, bentangan aerial > 60 m, splitter penuh, okupansi duct penuh, kabel tidak ter-snap).
- **Foto Survei Lapangan**: Unggah & tampilkan foto lokasi per tiang/ODP/ODC/manhole.
- **Cetak Gambar Kerja PDF**: Lembar cetak teknik (A4/A3 Landscape) lengkap dengan kop proyek, arah utara, legenda simbol, dan ringkasan BOM.
- **BOM & Estimasi CAPEX (IDR)** + katalog harga satuan yang bisa diedit.

### 3. Ekosistem Hybrid QGIS & PostGIS
- **Ekspor/Impor Standar**: GeoJSON (QGIS), DXF R12 skala 1:1 meter (AutoCAD/MicroStation), KML (Google Earth), CSV BOM.
- **Plugin QGIS 3 (`qgis-plugin/openfiber_qgis/`)**: Sinkronisasi 2 arah **Pull & Push** langsung ke server OpenFiber Web Studio.
- **PostgreSQL + PostGIS (`docker-compose.yml` + `db/postgis_schema.sql`)**: Siap dijalankan untuk skala multi-user dengan `docker compose up -d`.
