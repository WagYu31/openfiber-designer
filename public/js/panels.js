// Right Sidebar Engineering Panels: Trace & Link Budget, OTDR Fault Locator, BOM & Catalog, Export/Import

import { coreColorMeta } from './splice-editor.js';

export function formatIdr(n) {
  return 'Rp ' + Math.round(Number(n) || 0).toLocaleString('id-ID');
}

export function renderTracePanel({ container, circuits, selectedIndex, wavelengthNm, onWavelengthChange, onRefresh, onSelectCircuit, onSendToOtdr }) {
  container.innerHTML = `
    <div class="card">
      <div class="card-header">
        <h3 class="card-title">Fiber Trace &amp; Link Budget</h3>
        <button id="btn-run-trace" class="btn btn-sm btn-accent" type="button">Hitung Ulang</button>
      </div>
      <div class="form-row-2">
        <label class="field">
          <span>Panjang Gelombang</span>
          <select id="trace-wl">
            <option value="1310" ${wavelengthNm === 1310 ? 'selected' : ''}>1310 nm (0.35 dB/km)</option>
            <option value="1490" ${wavelengthNm === 1490 ? 'selected' : ''}>1490 nm (0.25 dB/km)</option>
            <option value="1550" ${wavelengthNm === 1550 ? 'selected' : ''}>1550 nm (0.22 dB/km)</option>
          </select>
        </label>
        <div class="kpi">
          <div class="kpi-label">Sirkuit Terdeteksi</div>
          <div class="kpi-val">${circuits.length}</div>
        </div>
      </div>
    </div>
    <div id="trace-results" style="display:flex;flex-direction:column;gap:8px;"></div>
  `;

  container.querySelector('#trace-wl').addEventListener('change', (e) => onWavelengthChange(Number(e.target.value)));
  container.querySelector('#btn-run-trace').addEventListener('click', onRefresh);

  const list = container.querySelector('#trace-results');
  if (circuits.length === 0) {
    list.innerHTML = `<div class="card"><p class="muted">Belum ada jalur optik yang tersambung dari OLT. Buka <strong>Matrix Splice</strong> pada OLT, ODC, dan ODP untuk menyambung core.</p></div>`;
    return;
  }

  circuits.forEach((c, idx) => {
    const badgeClass = c.budgetStatus === 'PASS' ? 'badge-pass' : c.budgetStatus === 'WARNING' ? 'badge-warn' : 'badge-fail';
    const card = document.createElement('div');
    card.className = `circuit-card${idx === selectedIndex ? ' selected' : ''}`;
    card.innerHTML = `
      <div class="card-header">
        <strong class="mono">${esc(c.startNodeCode)} [PON ${c.ponPort}] → ${esc(c.endNodeCode)}</strong>
        <span class="badge ${badgeClass}">${c.budgetStatus}</span>
      </div>
      <div class="kpi-grid">
        <div class="kpi">
          <div class="kpi-label">Rx Power (Margin)</div>
          <div class="kpi-val">${c.rxPowerDbm} dBm <span class="muted">(${c.marginDb >= 0 ? '+' : ''}${c.marginDb} dB)</span></div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Total Loss / Optik</div>
          <div class="kpi-val">${c.breakdown.totalLossDb} dB · ${c.totalOpticalM} m</div>
        </div>
      </div>
      <div class="muted mono" style="font-size:11px;">
        Tx ${c.txPowerDbm} dBm · Kabel ${c.breakdown.cableLossDb} dB · Splitter ${c.breakdown.splitterLossDb} dB · Splice ${c.breakdown.spliceLossDb} dB · Conn ${c.breakdown.connectorLossDb} dB
      </div>
    `;

    if (idx === selectedIndex) {
      const hops = document.createElement('div');
      hops.className = 'hop-list';
      for (const seg of c.segments) {
        const col = coreColorMeta(seg.core);
        const row = document.createElement('div');
        row.className = 'hop-row';
        row.innerHTML = `
          <span style="display:flex;align-items:center;gap:5px;">
            <span class="fiber-swatch" style="background:${col.color.hex}"></span>
            ${esc(seg.cableCode)} · C${seg.core} (${col.color.name})
          </span>
          <span>${seg.opticalM}m · -${seg.lossDb}dB</span>
        `;
        hops.append(row);
      }
      const otdrBtn = document.createElement('button');
      otdrBtn.type = 'button';
      otdrBtn.className = 'btn btn-sm';
      otdrBtn.style.marginTop = '6px';
      otdrBtn.textContent = 'Simulasi OTDR di Sirkuit Ini →';
      otdrBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        onSendToOtdr(idx);
      });
      hops.append(otdrBtn);
      card.append(hops);
    }

    card.addEventListener('click', () => onSelectCircuit(idx));
    list.append(card);
  });
}

export function renderOtdrPanel({ container, circuits, selectedCircuitIdx, lastFault, onLocate, onClear }) {
  const activeCircuit = circuits[selectedCircuitIdx] || circuits[0];
  const maxOptical = activeCircuit ? Math.round(activeCircuit.totalOpticalM) : 500;
  const defaultDist = lastFault?.otdrMeters ?? Math.round(maxOptical * 0.6);

  container.innerHTML = `
    <div class="card">
      <div class="card-header">
        <h3 class="card-title">OTDR Fault Locator</h3>
        <span class="badge badge-accent">Akurasi Slack</span>
      </div>
      <p class="muted">Masukkan jarak putus kabel (meter optik) dari alat OTDR di OLT untuk menandai perkiraan lokasi gangguan langsung di peta.</p>
      <form id="otdr-form" class="form-stack">
        <label class="field">
          <span>Sirkuit Terukur</span>
          <select id="otdr-circuit">
            ${circuits.length
              ? circuits.map((c, i) => `<option value="${i}" ${i === selectedCircuitIdx ? 'selected' : ''}>${esc(c.startNodeCode)} → ${esc(c.endNodeCode)} (${c.totalOpticalM} m)</option>`).join('')
              : '<option value="">Belum ada sirkuit ter-trace</option>'}
          </select>
        </label>
        <label class="field">
          <span>Jarak Putus dari OTDR (meter optik)</span>
          <div style="display:flex;gap:8px;align-items:center;">
            <input id="otdr-dist" type="number" min="0" max="${Math.max(10, maxOptical)}" step="1" value="${defaultDist}" required />
            <span class="mono muted">/ ${maxOptical} m</span>
          </div>
        </label>
        <input id="otdr-slider" type="range" min="0" max="${Math.max(10, maxOptical)}" value="${Math.min(defaultDist, maxOptical)}" />
        <div class="form-row-2">
          <button class="btn btn-accent" type="submit" ${circuits.length ? '' : 'disabled'}>Tandai Lokasi Putus</button>
          <button id="btn-otdr-clear" class="btn" type="button">Bersihkan Pin</button>
        </div>
      </form>
    </div>
    <div id="otdr-output"></div>
  `;

  const distInput = container.querySelector('#otdr-dist');
  const slider = container.querySelector('#otdr-slider');
  const sel = container.querySelector('#otdr-circuit');

  slider.addEventListener('input', () => { distInput.value = slider.value; });
  distInput.addEventListener('input', () => { slider.value = distInput.value; });

  sel.addEventListener('change', () => {
    const idx = Number(sel.value);
    const c = circuits[idx];
    if (c) {
      const m = Math.round(c.totalOpticalM);
      slider.max = m;
      distInput.max = m;
      const mid = Math.round(m * 0.6);
      slider.value = mid;
      distInput.value = mid;
    }
  });

  container.querySelector('#otdr-form').addEventListener('submit', (e) => {
    e.preventDefault();
    onLocate(Number(sel.value), Number(distInput.value));
  });
  container.querySelector('#btn-otdr-clear').addEventListener('click', onClear);

  const out = container.querySelector('#otdr-output');
  if (lastFault) {
    if (!lastFault.ok) {
      out.innerHTML = `<div class="card"><span class="badge badge-fail">Error</span><p>${esc(lastFault.error)}</p></div>`;
    } else {
      const col = coreColorMeta(lastFault.core);
      out.innerHTML = `
        <div class="card" style="border-color: rgba(239,68,68,0.5);">
          <div class="card-header">
            <strong style="color:#f87171;">⚡ Perkiraan Titik Gangguan</strong>
            <span class="badge badge-fail">${lastFault.otdrMeters} m</span>
          </div>
          <div class="mono" style="font-size:12px;display:flex;flex-direction:column;gap:4px;">
            <div>Kabel: <strong>${esc(lastFault.cableCode)}</strong> · Core #${lastFault.core} (${col.color.name})</div>
            <div>Jarak di lapangan: <strong>${lastFault.estimatedGroundMeters} m</strong></div>
            <div>Koordinat GPS: <strong>${lastFault.coord[1].toFixed(6)}, ${lastFault.coord[0].toFixed(6)}</strong></div>
          </div>
        </div>
      `;
    }
  }
}

export function renderAuditPanel({ container, audit, onRefresh, onFocusIssue }) {
  if (!audit) {
    container.innerHTML = '<div class="card"><p class="muted">Menjalankan audit engineering...</p></div>';
    return;
  }

  const scoreColor = audit.score >= 85 ? '#34d399' : audit.score >= 60 ? '#fbbf24' : '#f87171';
  container.innerHTML = `
    <div class="card">
      <div class="card-header">
        <h3 class="card-title">Audit Engineering FTTH</h3>
        <button id="btn-run-audit" class="btn btn-sm btn-accent" type="button">Cek Ulang</button>
      </div>
      <div class="kpi-grid">
        <div class="kpi">
          <div class="kpi-label">Skor Kualitas Desain</div>
          <div class="kpi-val" style="color:${scoreColor};">${audit.score} / 100</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">Error / Peringatan</div>
          <div class="kpi-val">${audit.errorCount} / ${audit.warningCount}</div>
        </div>
      </div>
      <p class="muted">Memeriksa redaman GPON, ONT terputus, bentangan aerial &gt; 80 m, kapasitas splitter, okupansi duct, dan ujung kabel mengambang.</p>
    </div>
    <div id="audit-issue-list" style="display:flex;flex-direction:column;gap:7px;"></div>
  `;

  container.querySelector('#btn-run-audit').addEventListener('click', onRefresh);
  const list = container.querySelector('#audit-issue-list');

  if (!audit.issues.length) {
    list.innerHTML = '<div class="card" style="border-color:rgba(16,185,129,0.4);"><strong style="color:#34d399;">✓ Desain Lulus Semua Aturan Engineering</strong><p class="muted">Tidak ada error atau peringatan pada topologi dan optical budget saat ini.</p></div>';
    return;
  }

  for (const issue of audit.issues) {
    const card = document.createElement('div');
    card.className = 'circuit-card';
    card.innerHTML = `
      <div class="card-header">
        <strong class="mono">${esc(issue.code)} · ${esc(issue.category)}</strong>
        <span class="badge ${issue.severity === 'ERROR' ? 'badge-fail' : 'badge-warn'}">${esc(issue.severity)}</span>
      </div>
      <p class="muted" style="color:var(--text);">${esc(issue.message)}</p>
    `;
    card.addEventListener('click', () => onFocusIssue(issue));
    list.append(card);
  }
}

export function renderBomPanel({ container, project, bom, onOpenCatalog }) {
  if (!bom) {
    container.innerHTML = '<div class="card"><p class="muted">Memuat BOM...</p></div>';
    return;
  }

  container.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi" style="grid-column: span 2;">
        <div class="kpi-label">Total Estimasi CAPEX (${esc(bom.currency)})</div>
        <div class="kpi-val" style="color:#34d399;">${formatIdr(bom.grandTotal)}</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Panjang Kabel Optik</div>
        <div class="kpi-val">${bom.summary.totalCableOpticalM} m</div>
      </div>
      <div class="kpi">
        <div class="kpi-label">Node / Splice / Splitter</div>
        <div class="kpi-val">${bom.summary.nodeCount} / ${bom.summary.spliceCount} / ${bom.summary.splitterCount}</div>
      </div>
    </div>

    <div class="form-row-2">
      <a class="btn btn-accent" href="/api/projects/${encodeURIComponent(project.id)}/bom-csv" download>Unduh BOM (.CSV)</a>
      <button id="btn-edit-catalog" class="btn" type="button">Edit Harga Satuan</button>
    </div>

    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>Material</th>
            <th class="num">Qty</th>
            <th class="num">Subtotal</th>
          </tr>
        </thead>
        <tbody>
          ${bom.items.map((it) => `
            <tr>
              <td>
                <div style="font-weight:600;">${esc(it.name)}</div>
                <div class="muted mono" style="font-size:10.5px;">${esc(it.code)} · ${formatIdr(it.unitPrice)}/${esc(it.unit)}</div>
              </td>
              <td class="num">${it.qty} ${esc(it.unit)}</td>
              <td class="num">${formatIdr(it.subtotal)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;

  container.querySelector('#btn-edit-catalog').addEventListener('click', onOpenCatalog);
}

export function openExportModal({ dialogEl, bodyEl, project, onImportGeoJson }) {
  const pid = encodeURIComponent(project.id);
  bodyEl.innerHTML = `
    <div class="export-grid">
      <div class="export-card">
        <h3>QGIS / GeoJSON (.geojson)</h3>
        <p class="muted">Format spasial standar EPSG:4326. Tinggal drag-and-drop ke QGIS Desktop.</p>
        <a class="btn btn-accent btn-sm" href="/api/projects/${pid}/geojson" download>Unduh GeoJSON</a>
      </div>
      <div class="export-card">
        <h3>AutoCAD / MicroStation (.dxf)</h3>
        <p class="muted">DXF R12 skala 1:1 meter dengan layer terpisah (OLT, ODC, ODP, Feeder, Duct).</p>
        <a class="btn btn-accent btn-sm" href="/api/projects/${pid}/dxf" download>Unduh DXF</a>
      </div>
      <div class="export-card">
        <h3>Google Earth (.kml)</h3>
        <p class="muted">Folder terpisah Facilities &amp; Fiber lengkap dengan warna jalur kabel.</p>
        <a class="btn btn-sm" href="/api/projects/${pid}/kml" download>Unduh KML</a>
      </div>
      <div class="export-card">
        <h3>Bill of Materials (.csv)</h3>
        <p class="muted">Rekap panjang kabel (+ slack), perangkat, splitter, splice, dan estimasi CAPEX.</p>
        <a class="btn btn-sm" href="/api/projects/${pid}/bom-csv" download>Unduh BOM CSV</a>
      </div>
    </div>

    <div class="card" style="margin-top:14px;">
      <h3 class="card-title">Impor Layer GeoJSON (dari QGIS / Survei Lapangan)</h3>
      <p class="muted">Titik (Point) akan masuk sebagai Node dan garis (LineString) sebagai Kabel ke dalam proyek aktif.</p>
      <div style="display:flex;gap:8px;align-items:center;">
        <input id="geojson-file-input" type="file" accept=".geojson,.json" />
        <button id="btn-do-import" class="btn btn-sm btn-accent" type="button">Impor ke Peta</button>
      </div>
      <p id="import-feedback" class="muted"></p>
    </div>

    <div class="card" style="margin-top:10px;">
      <h3 class="card-title">Plugin QGIS Desktop &amp; PostGIS (Ekosistem Hybrid)</h3>
      <p class="muted">
        1. <strong>Plugin QGIS 2-Arah:</strong> Folder <code>qgis-plugin/openfiber_qgis/</code> siap dipasang di QGIS 3 untuk menarik layer (<em>Pull</em>) &amp; mengirim revisi drafter kembali (<em>Push</em>) ke endpoint <code>/api/projects/${pid}/sync-geojson</code>.<br/>
        2. <strong>PostgreSQL + PostGIS:</strong> Jalankan <code>docker compose up -d</code> untuk mengaktifkan database PostGIS 16 dengan skema <code>db/postgis_schema.sql</code>.
      </p>
    </div>
  `;

  bodyEl.querySelector('#btn-do-import').addEventListener('click', async () => {
    const file = bodyEl.querySelector('#geojson-file-input').files?.[0];
    const fb = bodyEl.querySelector('#import-feedback');
    if (!file) {
      fb.textContent = 'Pilih file .geojson terlebih dahulu.';
      return;
    }
    try {
      const geo = JSON.parse(await file.text());
      const count = onImportGeoJson(geo);
      fb.textContent = `Berhasil mengimpor ${count.nodes} node dan ${count.cables} kabel.`;
    } catch (err) {
      fb.textContent = `Gagal membaca GeoJSON: ${err.message}`;
    }
  });

  dialogEl.showModal();
}

export function openCatalogModal({ dialogEl, bodyEl, project, onSave }) {
  const prices = project.catalog.unitPrices;
  const labels = {
    OLT: 'OLT Chassis / POP (unit)',
    ODC: 'ODC / FDT Cabinet (unit)',
    CLOSURE: 'Joint Closure (unit)',
    ODP: 'ODP / FAT Box (unit)',
    POLE: 'Tiang Beton/Besi (unit)',
    MANHOLE: 'Manhole / Handhole (unit)',
    ONT: 'ONT Pelanggan (unit)',
    FEEDER_PER_M: 'Kabel Feeder (/meter)',
    DISTRIBUTION_PER_M: 'Kabel Distribusi (/meter)',
    DROP_PER_M: 'Kabel Drop (/meter)',
    DUCT_PER_M: 'Duct HDPE (/meter)',
    SPLITTER_1_4: 'Splitter PLC 1:4 (pcs)',
    SPLITTER_1_8: 'Splitter PLC 1:8 (pcs)',
    SPLITTER_1_16: 'Splitter PLC 1:16 (pcs)',
    FUSION_SPLICE: 'Jasa Fusion Splice (/core)',
  };

  bodyEl.innerHTML = `
    <form id="catalog-form" class="form-stack">
      <div class="form-row-2">
        ${Object.entries(labels).map(([k, lbl]) => `
          <label class="field">
            <span>${esc(lbl)}</span>
            <input name="${k}" type="number" min="0" step="1000" value="${prices[k] ?? 0}" />
          </label>
        `).join('')}
      </div>
      <div class="form-actions">
        <button class="btn btn-ghost" type="button" id="btn-cat-cancel">Batal</button>
        <button class="btn btn-accent" type="submit">Simpan Katalog</button>
      </div>
    </form>
  `;

  bodyEl.querySelector('#btn-cat-cancel').addEventListener('click', () => dialogEl.close());
  bodyEl.querySelector('#catalog-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    for (const key of Object.keys(labels)) {
      project.catalog.unitPrices[key] = Number(fd.get(key)) || 0;
    }
    onSave();
    dialogEl.close();
  });

  dialogEl.showModal();
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
