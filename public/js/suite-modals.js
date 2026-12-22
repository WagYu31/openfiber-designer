// OpenFiber Enterprise Suite Modals (Phases 2, 3, 4, 5, and 6)

import { formatIdr } from './panels.js';

const OFFLINE_QUEUE_KEY = 'openfiber_offline_field_queue_v1';

// ============================================================================
// PHASE 2: MULTI-USER AUTH, RBAC, WORKFLOW APPROVAL & ACTIVITY LOG
// ============================================================================
export async function openTeamWorkflowModal({ dialogEl, titleEl, subEl, bodyEl, api, state, onUserChanged, onProjectUpdated }) {
  titleEl.textContent = 'Fase 2 — Tim Multi-User, Approval Workflow & Histori';
  subEl.textContent = `Engine penyimpanan: ${state.storageEngine.toUpperCase()} · Akun aktif: ${state.user?.name || 'drafter'} (${state.user?.role || 'DRAFTER'})`;

  const render = async () => {
    const [{ users }, proj] = await Promise.all([
      api('/api/users'),
      api(`/api/projects/${encodeURIComponent(state.project.id)}`),
    ]);
    state.project.workflowState = proj.workflowState || 'DRAFT';
    state.project.activityLog = proj.activityLog || [];

    const stages = ['DRAFT', 'IN_REVIEW', 'APPROVED', 'CONSTRUCTION', 'AS_BUILT'];
    const curIdx = Math.max(0, stages.indexOf(state.project.workflowState));
    const canApprove = ['ADMIN', 'REVIEWER'].includes(state.user?.role);
    const isAdmin = state.user?.role === 'ADMIN';

    bodyEl.innerHTML = `
      <div class="card" style="margin-bottom:12px;">
        <div class="card-header">
          <h3 class="card-title">Alur Approval Proyek: ${esc(state.project.name)}</h3>
          <span class="badge badge-accent">${esc(state.project.workflowState)}</span>
        </div>
        <div class="workflow-stepper">
          ${stages.map((s, idx) => `<div class="wf-step ${idx < curIdx ? 'done' : idx === curIdx ? 'active' : ''}">${s.replace('_', ' ')}</div>`).join('')}
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:4px;">
          <input id="wf-note" type="text" placeholder="Catatan perubahan status / review..." style="flex:1;min-width:200px;" />
          <button class="btn btn-sm wf-go" data-state="DRAFT" type="button">Kembalikan Draft</button>
          <button class="btn btn-sm wf-go" data-state="IN_REVIEW" type="button">Ajukan Review</button>
          <button class="btn btn-sm btn-accent wf-go" data-state="APPROVED" type="button" ${canApprove ? '' : 'disabled title="Hanya Reviewer/Admin"'}>Approve Desain</button>
          <button class="btn btn-sm wf-go" data-state="CONSTRUCTION" type="button">Mulai Konstruksi</button>
          <button class="btn btn-sm wf-go" data-state="AS_BUILT" type="button">Tandai As-Built</button>
        </div>
        <span id="wf-msg" class="muted"></span>
      </div>

      <div class="suite-grid-2">
        <div class="form-stack">
          <div class="card">
            <h3 class="card-title">Login / Ganti Akun Tim</h3>
            <p class="muted">Akun demo bawaan: <code>admin/admin123</code>, <code>drafter/drafter123</code>, <code>reviewer/reviewer123</code>, <code>lapangan/lapangan123</code>.</p>
            <form id="login-form" class="form-stack">
              <div class="form-row-2">
                <label class="field"><span>Username</span><input name="username" required value="${esc(state.user?.username || 'admin')}" /></label>
                <label class="field"><span>Password</span><input name="password" type="password" required placeholder="••••••" /></label>
              </div>
              <div style="display:flex;gap:8px;align-items:center;">
                <button class="btn btn-accent btn-sm" type="submit">Masuk / Ganti Akun</button>
                <span id="login-msg" class="muted"></span>
              </div>
            </form>
          </div>

          <div class="card">
            <div class="card-header">
              <h3 class="card-title">Daftar Anggota Tim (${users.length})</h3>
              <span class="badge badge-status">${esc(state.storageEngine.toUpperCase())}</span>
            </div>
            <div class="log-list">
              ${users.map((u) => `<div class="log-row" style="display:flex;justify-content:space-between;"><span><strong>${esc(u.name)}</strong> <span class="muted">(@${esc(u.username)})</span></span><span class="badge badge-status">${esc(u.role)}</span></div>`).join('')}
            </div>
            ${isAdmin ? `
              <form id="add-user-form" class="form-stack" style="margin-top:8px;padding-top:8px;border-top:1px solid var(--border);">
                <strong style="font-size:12px;">+ Tambah Anggota (Admin)</strong>
                <div class="form-row-2">
                  <input name="username" required placeholder="username" />
                  <input name="name" required placeholder="Nama Lengkap" />
                </div>
                <div class="form-row-2">
                  <select name="role">
                    <option value="DRAFTER">DRAFTER</option>
                    <option value="REVIEWER">REVIEWER</option>
                    <option value="FIELD">FIELD (Lapangan)</option>
                    <option value="ADMIN">ADMIN</option>
                  </select>
                  <input name="password" type="password" required placeholder="Password (min 4)" />
                </div>
                <button class="btn btn-sm btn-accent" type="submit">Tambah Pengguna</button>
              </form>
            ` : '<p class="muted" style="margin-top:4px;">Login sebagai <code>admin</code> untuk menambah anggota tim baru.</p>'}
          </div>
        </div>

        <div class="card">
          <h3 class="card-title">Log Aktivitas &amp; Histori Revisi (${state.project.activityLog.length})</h3>
          <div class="log-list" style="max-height:360px;">
            ${[...state.project.activityLog].reverse().map((l) => `
              <div class="log-row">
                <div style="display:flex;justify-content:space-between;gap:6px;">
                  <strong>${esc(l.action)}</strong>
                  <span class="muted mono">${new Date(l.at).toLocaleString('id-ID')}</span>
                </div>
                <div>${esc(l.note)}</div>
                <div class="muted">oleh @${esc(l.user)} (${esc(l.role)})</div>
              </div>
            `).join('') || '<p class="muted">Belum ada catatan aktivitas.</p>'}
          </div>
        </div>
      </div>
    `;

    bodyEl.querySelectorAll('.wf-go').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const msg = bodyEl.querySelector('#wf-msg');
        try {
          const note = bodyEl.querySelector('#wf-note').value.trim();
          const res = await api(`/api/projects/${encodeURIComponent(state.project.id)}/workflow`, {
            method: 'POST',
            body: JSON.stringify({ state: btn.dataset.state, note }),
          });
          state.project.workflowState = res.workflowState;
          state.project.activityLog = res.activityLog;
          onProjectUpdated();
          await render();
        } catch (err) {
          msg.textContent = err.message;
        }
      });
    });

    bodyEl.querySelector('#login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const msg = bodyEl.querySelector('#login-msg');
      try {
        const res = await api('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ username: fd.get('username'), password: fd.get('password') }),
        });
        onUserChanged(res.user);
        msg.textContent = `Berhasil masuk sebagai ${res.user.name} (${res.user.role})`;
        await render();
      } catch (err) {
        msg.textContent = err.message;
      }
    });

    bodyEl.querySelector('#add-user-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      await api('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          username: fd.get('username'),
          name: fd.get('name'),
          role: fd.get('role'),
          password: fd.get('password'),
        }),
      });
      await render();
    });
  };

  await render();
  dialogEl.showModal();
}

// ============================================================================
// PHASE 3: FIELD SURVEY MODE (PWA OFFLINE QUEUE, LIVE GPS, QR ASSET TAGS)
// ============================================================================
export function openFieldSurveyModal({ dialogEl, titleEl, subEl, bodyEl, state, map, onAddNode, onSelectNode }) {
  titleEl.textContent = 'Fase 3 — Mode Lapangan (PWA Offline, GPS & Label QR)';
  subEl.textContent = `Status jaringan: ${navigator.onLine ? 'ONLINE' : 'OFFLINE'} · Survei lapangan tahan offline & cetak stiker QR aset`;

  const loadQueue = () => {
    try { return JSON.parse(localStorage.getItem(OFFLINE_QUEUE_KEY) || '[]'); } catch { return []; }
  };
  const saveQueue = (q) => localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(q));

  let selectedQrNodeId = state.project.nodes[0]?.id || '';

  const render = () => {
    const queue = loadQueue();
    const gps = map.gpsCoord || map.center;
    const qrNode = state.project.nodes.find((n) => n.id === selectedQrNodeId) || state.project.nodes[0];

    bodyEl.innerHTML = `
      <div class="suite-grid-2">
        <div class="form-stack">
          <div class="card">
            <div class="card-header">
              <h3 class="card-title">GPS Live &amp; Input Survei Cepat</h3>
              <span class="badge ${navigator.onLine ? 'badge-pass' : 'badge-warn'}">${navigator.onLine ? 'ONLINE' : 'OFFLINE'}</span>
            </div>
            <div class="mono muted" style="font-size:12px;">Posisi aktif: <strong>Lat ${gps[1].toFixed(6)}, Lng ${gps[0].toFixed(6)}</strong></div>
            <div class="form-row-2">
              <button id="btn-gps-real" class="btn btn-sm btn-accent" type="button">📍 Ambil GPS Perangkat</button>
              <button id="btn-gps-sim" class="btn btn-sm" type="button">Simulasi GPS di Area Peta</button>
            </div>
            <form id="field-capture-form" class="form-stack" style="margin-top:6px;">
              <div class="form-row-2">
                <label class="field">
                  <span>Jenis Aset Survei</span>
                  <select name="type">
                    <option value="POLE">Tiang (Pole)</option>
                    <option value="ODP">ODP / FAT</option>
                    <option value="MANHOLE">Manhole / Handhole</option>
                    <option value="ONT">Homepass / Rumah</option>
                    <option value="CLOSURE">Joint Closure</option>
                  </select>
                </label>
                <label class="field">
                  <span>Mode Simpan</span>
                  <select name="mode">
                    <option value="DIRECT">Langsung ke Peta</option>
                    <option value="QUEUE">Simpan ke Antrean Offline</option>
                  </select>
                </label>
              </div>
              <label class="field"><span>Catatan Survei Lapangan</span><input name="notes" placeholder="Contoh: Tiang beton 7m depan masjid, kondisi baik" /></label>
              <button class="btn btn-accent btn-sm" type="submit">+ Catat Titik di Posisi GPS</button>
            </form>
            <span id="gps-msg" class="muted"></span>
          </div>

          <div class="card">
            <div class="card-header">
              <h3 class="card-title">Antrean Sinkronisasi Offline (${queue.length})</h3>
              <button id="btn-sync-queue" class="btn btn-sm btn-accent" type="button" ${queue.length ? '' : 'disabled'}>Sinkron Semua</button>
            </div>
            ${queue.length === 0
              ? '<p class="muted">Tidak ada data survei tertunda. Data survei saat tidak ada sinyal akan masuk ke sini.</p>'
              : `<div class="log-list">${queue.map((item) => `<div class="log-row"><strong>${esc(item.type)}</strong> · Lat ${item.coord[1].toFixed(5)}, Lng ${item.coord[0].toFixed(5)}<div class="muted">${esc(item.notes || '-')}</div></div>`).join('')}</div>`}
          </div>
        </div>

        <div class="form-stack">
          <div class="card">
            <h3 class="card-title">Cetak Label QR / Identitas Aset Lapangan</h3>
            <label class="field">
              <span>Pilih Aset untuk Label</span>
              <select id="qr-node-sel">
                ${state.project.nodes.map((n) => `<option value="${esc(n.id)}" ${n.id === qrNode?.id ? 'selected' : ''}>${esc(n.code)} — ${esc(n.name)} (${n.type})</option>`).join('')}
              </select>
            </label>
            ${qrNode ? `
              <div class="qr-card">
                ${renderDeterministicQrSvg(`OFD:${state.project.id}:${qrNode.code}`)}
                <div style="font-size:12px;">
                  <div style="font-weight:800;font-size:14px;">${esc(qrNode.code)}</div>
                  <div>${esc(qrNode.name)}</div>
                  <div class="mono" style="font-size:10.5px;color:#475569;margin-top:4px;">OFD:${esc(state.project.id)}:${esc(qrNode.code)}</div>
                  <div class="mono" style="font-size:10.5px;color:#475569;">${qrNode.coord[1].toFixed(5)}, ${qrNode.coord[0].toFixed(5)}</div>
                </div>
              </div>
            ` : ''}
          </div>

          <div class="card">
            <h3 class="card-title">Scan / Lookup Kode Label Aset</h3>
            <p class="muted">Tempel hasil scan QR scanner (mis. <code>OFD:demo-ftth-kemang:ODP-KMG-01</code> atau <code>ODP-KMG-01</code>) untuk langsung membuka aset di peta.</p>
            <div style="display:flex;gap:6px;">
              <input id="qr-scan-input" type="text" placeholder="OFD:...:ODP-KMG-01" style="flex:1;" />
              <button id="btn-qr-lookup" class="btn btn-sm btn-accent" type="button">Buka Aset</button>
            </div>
            <span id="qr-lookup-msg" class="muted"></span>
          </div>
        </div>
      </div>
    `;

    bodyEl.querySelector('#btn-gps-real').addEventListener('click', () => {
      const msg = bodyEl.querySelector('#gps-msg');
      if (!navigator.geolocation) { msg.textContent = 'Browser tidak mendukung GPS.'; return; }
      msg.textContent = 'Mengambil lokasi GPS...';
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          map.setGpsCoord([pos.coords.longitude, pos.coords.latitude], { pan: true });
          render();
        },
        (err) => { msg.textContent = `GPS gagal (${err.message}). Gunakan tombol "Simulasi GPS".`; },
        { enableHighAccuracy: true, timeout: 6000 },
      );
    });

    bodyEl.querySelector('#btn-gps-sim').addEventListener('click', () => {
      const jitter = [(Math.random() - 0.5) * 0.0012, (Math.random() - 0.5) * 0.0012];
      map.setGpsCoord([map.center[0] + jitter[0], map.center[1] + jitter[1]], { pan: true });
      render();
    });

    bodyEl.querySelector('#field-capture-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const type = String(fd.get('type'));
      const mode = String(fd.get('mode'));
      const notes = String(fd.get('notes') || '').trim();
      const coord = map.gpsCoord || map.center;
      if (mode === 'QUEUE' || !navigator.onLine) {
        const q = loadQueue();
        q.push({ type, coord, notes, capturedAt: new Date().toISOString() });
        saveQueue(q);
      } else {
        onAddNode(type, coord, notes);
      }
      render();
    });

    bodyEl.querySelector('#btn-sync-queue').addEventListener('click', () => {
      const q = loadQueue();
      for (const item of q) onAddNode(item.type, item.coord, item.notes);
      saveQueue([]);
      render();
    });

    bodyEl.querySelector('#qr-node-sel')?.addEventListener('change', (e) => {
      selectedQrNodeId = e.target.value;
      render();
    });

    bodyEl.querySelector('#btn-qr-lookup').addEventListener('click', () => {
      const raw = bodyEl.querySelector('#qr-scan-input').value.trim();
      const code = raw.includes(':') ? raw.split(':').pop() : raw;
      const found = state.project.nodes.find((n) => n.code.toLowerCase() === code.toLowerCase());
      if (!found) {
        bodyEl.querySelector('#qr-lookup-msg').textContent = `Kode '${code}' tidak ditemukan di proyek aktif.`;
        return;
      }
      dialogEl.close();
      onSelectNode(found);
    });
  };

  render();
  dialogEl.showModal();
}

// ============================================================================
// PHASE 4: ALGORITHMIC AUTO-DESIGN FTTH & ROI SCENARIO SIMULATOR
// ============================================================================
export async function openAutoDesignModal({ dialogEl, titleEl, subEl, bodyEl, api, state, onProjectReplaced }) {
  titleEl.textContent = 'Fase 4 — Auto-Design FTTH & Simulasi ROI Bisnis';
  subEl.textContent = 'Klasterisasi otomatis Homepass → ODP → ODC → Kabel & Splice end-to-end + perbandingan skenario CAPEX/Payback';

  let lastAutoRes = null;
  let lastRoi = await api(`/api/projects/${encodeURIComponent(state.project.id)}/roi`, {
    method: 'POST',
    body: JSON.stringify({ arpuIdr: 285000, takeUpPct: 45, opexPct: 28 }),
  });

  const render = () => {
    bodyEl.innerHTML = `
      <div class="suite-grid-2">
        <div class="card">
          <h3 class="card-title">Auto-Design Jaringan FTTH (1-Klik)</h3>
          <p class="muted">Mengelompokkan titik ONT/Homepass yang belum terhubung secara geografis, menempatkan ODP &amp; ODC optimal, menarik kabel Feeder/Distribusi/Drop, dan menyambung seluruh splice secara otomatis.</p>
          <form id="auto-design-form" class="form-stack">
            <div class="form-row-2">
              <label class="field">
                <span>Splitter ODP</span>
                <select name="odpRatio">
                  <option value="1:8" selected>1:8 (8 Rumah/ODP)</option>
                  <option value="1:16">1:16 (16 Rumah/ODP)</option>
                </select>
              </label>
              <label class="field">
                <span>Splitter ODC</span>
                <select name="odcRatio">
                  <option value="1:4" selected>1:4 (4 ODP/ODC)</option>
                  <option value="1:8">1:8 (8 ODP/ODC)</option>
                </select>
              </label>
            </div>
            <div class="form-row-2">
              <label class="field"><span>Maks Jarak Drop (m)</span><input name="maxDropMeters" type="number" value="120" min="40" max="300" /></label>
              <label class="field">
                <span>Mode Instalasi</span>
                <select name="installMode">
                  <option value="AERIAL">AERIAL (Tiang Udara)</option>
                  <option value="UNDERGROUND">UNDERGROUND (+ Duct HDPE)</option>
                </select>
              </label>
            </div>
            <div class="form-row-2">
              <label class="layer-row"><input name="generateIfEmpty" type="checkbox" checked /> Buat Homepass contoh bila kosong</label>
              <label class="field"><span>Jumlah Homepass Contoh</span><input name="homepassCount" type="number" min="4" max="64" value="16" /></label>
            </div>
            <button class="btn btn-accent" type="submit">⚡ Jalankan Auto-Design FTTH</button>
          </form>
          <div id="auto-feedback" style="margin-top:6px;">
            ${lastAutoRes ? (lastAutoRes.ok
              ? `<div class="card" style="border-color:rgba(16,185,129,0.5);">
                  <strong style="color:#34d399;">✓ Auto-Design Selesai!</strong>
                  <div class="mono" style="font-size:12px;">
                    +${lastAutoRes.created.odcs} ODC · +${lastAutoRes.created.odps} ODP · +${lastAutoRes.created.cables} Kabel · +${lastAutoRes.created.splices} Splice<br/>
                    Sirkuit GPON PASS: <strong>${lastAutoRes.passedCircuits}/${lastAutoRes.totalCircuits}</strong> · CAPEX Total: <strong>${formatIdr(lastAutoRes.grandTotalIdr)}</strong>
                  </div>
                </div>`
              : `<p style="color:#f87171;">${esc(lastAutoRes.error)}</p>`) : ''}
          </div>
        </div>

        <div class="card">
          <h3 class="card-title">Simulasi Skenario Bisnis &amp; ROI (3 Tahun)</h3>
          <form id="roi-form" class="form-stack">
            <div class="form-row-2">
              <label class="field"><span>ARPU Bulanan (Rp)</span><input name="arpuIdr" type="number" step="5000" value="${lastRoi.arpuIdr}" /></label>
              <label class="field"><span>Target Take-Up (%)</span><input name="takeUpPct" type="number" min="5" max="100" value="${lastRoi.takeUpPct}" /></label>
            </div>
            <button class="btn btn-sm" type="submit">Hitung Ulang ROI</button>
          </form>

          <div class="kpi-grid" style="margin-top:4px;">
            <div class="kpi"><div class="kpi-label">Kapasitas Homepass / Aktif</div><div class="kpi-val">${lastRoi.capacityHomepass} / ${lastRoi.activeSubscribers}</div></div>
            <div class="kpi"><div class="kpi-label">Laba Bersih / Bulan</div><div class="kpi-val" style="color:#34d399;">${formatIdr(lastRoi.monthlyNetProfit)}</div></div>
          </div>

          <div class="form-stack" style="margin-top:4px;">
            ${lastRoi.scenarios.map((sc) => `
              <div class="card" style="background:var(--bg-panel);">
                <strong>${esc(sc.label)}</strong>
                <div class="muted">${esc(sc.reliability)}</div>
                <div class="mono" style="font-size:12px;margin-top:4px;">
                  CAPEX: <strong>${formatIdr(sc.capex)}</strong><br/>
                  Balik Modal (Payback): <strong>${sc.paybackMonths} bulan</strong> · ROI 3 Tahun: <strong style="color:${sc.roi3YearPct >= 0 ? '#34d399' : '#f87171'};">${sc.roi3YearPct}%</strong>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      </div>
    `;

    bodyEl.querySelector('#auto-design-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        const res = await api(`/api/projects/${encodeURIComponent(state.project.id)}/auto-design`, {
          method: 'POST',
          body: JSON.stringify({
            odpRatio: fd.get('odpRatio'),
            odcRatio: fd.get('odcRatio'),
            maxDropMeters: Number(fd.get('maxDropMeters')),
            installMode: fd.get('installMode'),
            generateIfEmpty: fd.get('generateIfEmpty') === 'on',
            homepassCount: Number(fd.get('homepassCount')),
          }),
        });
        lastAutoRes = res;
        onProjectReplaced(res.project);
        lastRoi = await api(`/api/projects/${encodeURIComponent(state.project.id)}/roi`, {
          method: 'POST',
          body: JSON.stringify({ arpuIdr: lastRoi.arpuIdr, takeUpPct: lastRoi.takeUpPct }),
        });
        render();
      } catch (err) {
        lastAutoRes = { ok: false, error: err.message };
        render();
      }
    });

    bodyEl.querySelector('#roi-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      lastRoi = await api(`/api/projects/${encodeURIComponent(state.project.id)}/roi`, {
        method: 'POST',
        body: JSON.stringify({ arpuIdr: Number(fd.get('arpuIdr')), takeUpPct: Number(fd.get('takeUpPct')) }),
      });
      render();
    });
  };

  render();
  dialogEl.showModal();
}

// ============================================================================
// PHASE 5: LIVE NOC MONITORING, ROOT CAUSE & SALES COVERAGE + BOOKING
// ============================================================================
export async function openNocCoverageModal({
  dialogEl, titleEl, subEl, bodyEl, api, state, map, initialCoverage = null, onProjectReplaced, onPickCoverageOnMap,
}) {
  titleEl.textContent = 'Fase 5 — NOC Real-Time Monitoring & Cek Coverage Sales';
  subEl.textContent = 'Status ONT live (Webhook OLT / Simulator), deteksi gangguan massal otomatis, dan booking port ODP';

  let noc = await api(`/api/projects/${encodeURIComponent(state.project.id)}/noc`);
  let coverage = initialCoverage || map.coverageResult;

  const render = () => {
    const center = coverage?.targetCoord || map.center;
    bodyEl.innerHTML = `
      <div class="suite-grid-2">
        <!-- NOC Live Monitoring -->
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">NOC Monitoring &amp; Deteksi Gangguan Massal</h3>
            <button id="btn-noc-clear" class="btn btn-sm btn-ghost" type="button">Sembunyikan di Peta</button>
          </div>
          <div class="kpi-grid" style="grid-template-columns:repeat(3,1fr);">
            <div class="kpi"><div class="kpi-label">ONLINE</div><div class="kpi-val" style="color:#34d399;">${noc.onlineCount}</div></div>
            <div class="kpi"><div class="kpi-label">DEGRADED</div><div class="kpi-val" style="color:#fbbf24;">${noc.degradedCount}</div></div>
            <div class="kpi"><div class="kpi-label">LOS / PUTUS</div><div class="kpi-val" style="color:#f87171;">${noc.losCount}</div></div>
          </div>

          <div style="display:flex;gap:5px;flex-wrap:wrap;">
            <button class="btn btn-sm noc-sim" data-sc="NORMAL" type="button">Normal</button>
            <button class="btn btn-sm btn-danger noc-sim" data-sc="MASS_ODP" type="button">Simulasi Putus ODP</button>
            <button class="btn btn-sm btn-danger noc-sim" data-sc="MASS_CLOSURE" type="button">Simulasi Putus Closure</button>
            <button class="btn btn-sm noc-sim" data-sc="SINGLE_DROP" type="button">Putus 1 Drop</button>
            <button class="btn btn-sm noc-sim" data-sc="DEGRADED" type="button">Redaman Buruk</button>
          </div>

          ${noc.rootCause ? `
            <div class="card" style="border-color:${noc.rootCause.severity === 'CRITICAL' ? 'rgba(239,68,68,0.65)' : 'rgba(245,158,11,0.6)'};background:var(--bg-panel);">
              <strong style="color:${noc.rootCause.severity === 'CRITICAL' ? '#f87171' : '#fbbf24'};">⚠ ${esc(noc.rootCause.type)}</strong>
              <p style="margin:0;font-size:12px;">${esc(noc.rootCause.summary)}</p>
            </div>
          ` : '<p class="muted">Semua ONT beroperasi normal dalam batas redaman GPON.</p>'}

          <div class="table-wrap" style="max-height:170px;">
            <table class="data-table">
              <thead><tr><th>ONT</th><th>Status</th><th class="num">Rx Aktual</th></tr></thead>
              <tbody>
                ${noc.ontStates.map((o) => `
                  <tr>
                    <td class="mono">${esc(o.code)}</td>
                    <td><span class="badge ${o.status === 'ONLINE' ? 'badge-pass' : o.status === 'DEGRADED' ? 'badge-warn' : 'badge-fail'}">${o.status}</span></td>
                    <td class="num">${o.actualRxDbm} dBm</td>
                  </tr>
                `).join('') || '<tr><td colspan="3" class="muted">Belum ada sirkuit ONT aktif.</td></tr>'}
              </tbody>
            </table>
          </div>
          <p class="muted" style="font-size:11px;">Webhook OLT (ZTE/Huawei/Fiberhome): <code>POST /api/projects/${esc(state.project.id)}/noc/telemetry</code></p>
        </div>

        <!-- Sales Coverage & 1-Click Booking -->
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Cek Coverage Sales &amp; Booking Port</h3>
            <button id="btn-pick-cov-map" class="btn btn-sm btn-accent" type="button">🎯 Pilih di Peta</button>
          </div>
          <form id="cov-check-form" class="form-stack">
            <div class="form-row-2">
              <label class="field"><span>Latitude Calon Pelanggan</span><input name="lat" type="number" step="0.000001" value="${center[1].toFixed(6)}" required /></label>
              <label class="field"><span>Longitude</span><input name="lng" type="number" step="0.000001" value="${center[0].toFixed(6)}" required /></label>
            </div>
            <div class="form-row-2">
              <label class="field"><span>Radius Drop Maks (m)</span><input name="maxDropMeters" type="number" value="${coverage?.maxDropMeters || 150}" min="30" max="400" /></label>
              <button class="btn btn-accent" type="submit" style="align-self:end;">Cek Ketersediaan ODP</button>
            </div>
          </form>

          ${coverage ? `
            <div class="card" style="background:var(--bg-panel);border-color:${coverage.covered ? 'rgba(16,185,129,0.5)' : 'rgba(239,68,68,0.5)'};">
              <div class="card-header">
                <strong style="color:${coverage.covered ? '#34d399' : '#f87171'};">${coverage.covered ? '✓ LOKASI TERCOVER' : '✕ DI LUAR COVERAGE / PORT PENUH'}</strong>
                ${coverage.best ? `<span class="mono muted">${coverage.best.distanceMeters} m</span>` : ''}
              </div>
              ${coverage.best ? `
                <div class="mono" style="font-size:12px;">
                  ODP Terdekat: <strong>${esc(coverage.best.odpCode)}</strong> · Sisa Port: <strong>${coverage.best.freePorts}/${coverage.best.totalPorts}</strong> · Est. Rx: <strong>${coverage.best.estimatedRxDbm} dBm</strong>
                </div>
              ` : '<p class="muted">Belum ada ODP pada proyek ini.</p>'}
              ${coverage.covered ? `
                <form id="cov-book-form" class="form-stack" style="margin-top:6px;padding-top:8px;border-top:1px solid var(--border);">
                  <div class="form-row-2">
                    <input name="customerName" required placeholder="Nama Pelanggan / Alamat" />
                    <select name="planMbps">
                      <option value="50">Paket 50 Mbps</option>
                      <option value="100" selected>Paket 100 Mbps</option>
                      <option value="200">Paket 200 Mbps</option>
                    </select>
                  </div>
                  <button class="btn btn-accent btn-sm" type="submit">✓ Booking Port #${coverage.best.nextFreePort} &amp; Pasang ONT</button>
                </form>
              ` : ''}
              <span id="book-msg" class="muted"></span>
            </div>
          ` : ''}
        </div>
      </div>
    `;

    bodyEl.querySelectorAll('.noc-sim').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const res = await api(`/api/projects/${encodeURIComponent(state.project.id)}/noc/simulate`, {
          method: 'POST',
          body: JSON.stringify({ scenario: btn.dataset.sc }),
        });
        noc = res.analysis;
        map.setNocAnalysis(noc);
        render();
      });
    });

    bodyEl.querySelector('#btn-noc-clear').addEventListener('click', () => {
      map.setNocAnalysis(null);
    });

    bodyEl.querySelector('#btn-pick-cov-map').addEventListener('click', () => {
      dialogEl.close();
      onPickCoverageOnMap();
    });

    bodyEl.querySelector('#cov-check-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      coverage = await api(`/api/projects/${encodeURIComponent(state.project.id)}/coverage`, {
        method: 'POST',
        body: JSON.stringify({
          coord: [Number(fd.get('lng')), Number(fd.get('lat'))],
          maxDropMeters: Number(fd.get('maxDropMeters')),
        }),
      });
      map.setCoverageResult(coverage);
      render();
    });

    bodyEl.querySelector('#cov-book-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const res = await api(`/api/projects/${encodeURIComponent(state.project.id)}/coverage/book`, {
        method: 'POST',
        body: JSON.stringify({
          coord: coverage.targetCoord,
          odpId: coverage.best.odpId,
          customerName: fd.get('customerName'),
          planMbps: Number(fd.get('planMbps')),
        }),
      });
      onProjectReplaced(res.project);
      map.setCoverageResult(null);
      coverage = null;
      noc = await api(`/api/projects/${encodeURIComponent(state.project.id)}/noc`);
      bodyEl.querySelector('#book-msg').textContent = `Berhasil booking ${res.ont.code} ke ${res.odpCode} Port #${res.bookedPort}!`;
      setTimeout(() => render(), 600);
    });
  };

  map.setNocAnalysis(noc);
  render();
  dialogEl.showModal();
}

// ============================================================================
// PHASE 6: COAX / HFC RF CASCADE & AERIAL POLE LOADING / 3D ELEVATION PROFILE
// ============================================================================
export async function openRfPoleModal({ dialogEl, titleEl, subEl, bodyEl, api, state }) {
  titleEl.textContent = 'Fase 6 — Modul Coax/HFC RF & Analisis Beban Tiang (Sag / Elevasi)';
  subEl.textContent = 'Kalkulator RF Cascade 750 MHz (DOCSIS) serta simulasi lendutan kabel udara, beban angin, & clearance jalan';

  let rfParams = { nodeOutputDbmv: 42, trunkLenM: 220, ampGainDb: 24, distLenM: 160, tapDb: 23, dropLenM: 35 };
  let rfRes = await calcRf(api, rfParams);

  const aerialCables = (state.project.cables || []).filter((c) => c.type !== 'DUCT');
  let poleCableId = aerialCables[0]?.id || '';
  let poleParams = { poleHeightM: 7.0, attachHeightM: 6.2, tensionN: 1200, windSpeedKmh: 70 };
  let poleRes = poleCableId
    ? await api(`/api/projects/${encodeURIComponent(state.project.id)}/pole-loading`, {
        method: 'POST',
        body: JSON.stringify({ cableId: poleCableId, ...poleParams }),
      })
    : null;

  const render = () => {
    bodyEl.innerHTML = `
      <div class="suite-grid-2">
        <!-- Coax / HFC RF Cascade -->
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Coax / HFC RF Cascade (750 MHz)</h3>
            <span class="badge ${rfRes.status === 'PASS' ? 'badge-pass' : rfRes.status === 'WARNING' ? 'badge-warn' : 'badge-fail'}">${rfRes.finalSubscriberDbmv} dBmV · ${rfRes.status}</span>
          </div>
          <form id="rf-form" class="form-stack">
            <div class="form-row-2">
              <label class="field"><span>Node RF Out (dBmV)</span><input name="nodeOutputDbmv" type="number" step="0.5" value="${rfParams.nodeOutputDbmv}" /></label>
              <label class="field"><span>Trunk .500 (m)</span><input name="trunkLenM" type="number" value="${rfParams.trunkLenM}" /></label>
            </div>
            <div class="form-row-2">
              <label class="field"><span>Amplifier Gain (dB)</span><input name="ampGainDb" type="number" value="${rfParams.ampGainDb}" /></label>
              <label class="field"><span>Dist RG-11 (m)</span><input name="distLenM" type="number" value="${rfParams.distLenM}" /></label>
            </div>
            <div class="form-row-2">
              <label class="field"><span>Multi-Tap Loss (dB)</span><input name="tapDb" type="number" value="${rfParams.tapDb}" /></label>
              <label class="field"><span>Drop RG-6 (m)</span><input name="dropLenM" type="number" value="${rfParams.dropLenM}" /></label>
            </div>
            <button class="btn btn-sm btn-accent" type="submit">Hitung Sinyal RF</button>
          </form>
          <div class="chart-box">${renderRfChartSvg(rfRes)}</div>
          <div class="muted mono" style="font-size:11px;">Standar DOCSIS: ${esc(rfRes.docsisWindow)}</div>
        </div>

        <!-- Pole Structural Load & Catenary Elevation Profile -->
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Beban Tiang, Lendutan (Sag) &amp; Profil Elevasi</h3>
            ${poleRes?.ok ? `<span class="badge ${poleRes.status === 'PASS' ? 'badge-pass' : poleRes.status === 'WARNING' ? 'badge-warn' : 'badge-fail'}">Min Clear ${poleRes.minGroundClearanceM} m · ${poleRes.status}</span>` : ''}
          </div>
          <form id="pole-form" class="form-stack">
            <label class="field">
              <span>Pilih Rute Kabel</span>
              <select name="cableId">
                ${aerialCables.map((c) => `<option value="${esc(c.id)}" ${c.id === poleCableId ? 'selected' : ''}>${esc(c.code)} (${c.cores}F · ${c.installMode})</option>`).join('') || '<option value="">Belum ada kabel</option>'}
              </select>
            </label>
            <div class="form-row-2">
              <label class="field"><span>Tinggi Tiang / Tambat (m)</span>
                <div style="display:flex;gap:5px;">
                  <input name="poleHeightM" type="number" step="0.5" value="${poleParams.poleHeightM}" />
                  <input name="attachHeightM" type="number" step="0.1" value="${poleParams.attachHeightM}" />
                </div>
              </label>
              <label class="field"><span>Tension (N) / Angin (km/j)</span>
                <div style="display:flex;gap:5px;">
                  <input name="tensionN" type="number" step="100" value="${poleParams.tensionN}" />
                  <input name="windSpeedKmh" type="number" step="5" value="${poleParams.windSpeedKmh}" />
                </div>
              </label>
            </div>
            <button class="btn btn-sm btn-accent" type="submit" ${aerialCables.length ? '' : 'disabled'}>Analisis Sag &amp; Clearance</button>
          </form>

          ${poleRes?.ok ? `
            <div class="chart-box">${renderPoleElevationSvg(poleRes)}</div>
            <div class="mono muted" style="font-size:11.5px;">
              Maks Sag: <strong>${poleRes.maxSagM} m</strong> · Clearance Jalan Min: <strong>${poleRes.minGroundClearanceM} m</strong> (Std ≥ 5.0 m) · Jarak Aman PLN: <strong>${poleRes.plnClearanceM} m</strong>
            </div>
          ` : '<p class="muted">Pilih kabel untuk menampilkan profil elevasi tiang & lendutan.</p>'}
        </div>
      </div>
    `;

    bodyEl.querySelector('#rf-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      rfParams = {
        nodeOutputDbmv: Number(fd.get('nodeOutputDbmv')),
        trunkLenM: Number(fd.get('trunkLenM')),
        ampGainDb: Number(fd.get('ampGainDb')),
        distLenM: Number(fd.get('distLenM')),
        tapDb: Number(fd.get('tapDb')),
        dropLenM: Number(fd.get('dropLenM')),
      };
      rfRes = await calcRf(api, rfParams);
      render();
    });

    bodyEl.querySelector('#pole-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      poleCableId = String(fd.get('cableId'));
      poleParams = {
        poleHeightM: Number(fd.get('poleHeightM')),
        attachHeightM: Number(fd.get('attachHeightM')),
        tensionN: Number(fd.get('tensionN')),
        windSpeedKmh: Number(fd.get('windSpeedKmh')),
      };
      poleRes = await api(`/api/projects/${encodeURIComponent(state.project.id)}/pole-loading`, {
        method: 'POST',
        body: JSON.stringify({ cableId: poleCableId, ...poleParams }),
      });
      render();
    });
  };

  render();
  dialogEl.showModal();
}

async function calcRf(api, p) {
  return api('/api/coax-rf', {
    method: 'POST',
    body: JSON.stringify({
      nodeOutputDbmv: p.nodeOutputDbmv,
      stages: [
        { kind: 'CABLE', cableSpec: 'TRUNK_500', lengthM: p.trunkLenM, name: 'Trunk .500' },
        { kind: 'AMPLIFIER', gainDb: p.ampGainDb, name: 'LE Amp' },
        { kind: 'CABLE', cableSpec: 'RG11', lengthM: p.distLenM, name: 'Dist RG-11' },
        { kind: 'TAP', tapValueDb: p.tapDb, thruLossDb: 1.5, name: '4-Way Tap' },
        { kind: 'CABLE', cableSpec: 'RG6', lengthM: p.dropLenM, name: 'Drop RG-6' },
      ],
    }),
  });
}

function renderRfChartSvg(rfRes) {
  const w = 420;
  const h = 155;
  const padL = 34, padR = 16, padT = 16, padB = 26;
  const pts = rfRes.trace;
  const minY = -10, maxY = 55;
  const mapY = (v) => padT + ((maxY - Math.max(minY, Math.min(maxY, v))) / (maxY - minY)) * (h - padT - padB);
  const mapX = (i) => padL + (i / Math.max(1, pts.length - 1)) * (w - padL - padR);

  const yOptTop = mapY(10);
  const yOptBot = mapY(0);
  const pathD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${mapX(i).toFixed(1)} ${mapY(p.levelDbmv).toFixed(1)}`).join(' ');

  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}">
    <rect x="${padL}" y="${yOptTop}" width="${w - padL - padR}" height="${yOptBot - yOptTop}" fill="rgba(16,185,129,0.16)"/>
    <line x1="${padL}" y1="${yOptBot}" x2="${w - padR}" y2="${yOptBot}" stroke="#22c55e" stroke-dasharray="3 3" stroke-width="1"/>
    <path d="${pathD}" fill="none" stroke="#38bdf8" stroke-width="2.5"/>
    ${pts.map((p, i) => `
      <circle cx="${mapX(i).toFixed(1)}" cy="${mapY(p.levelDbmv).toFixed(1)}" r="4" fill="#0ea5e9" stroke="#fff" stroke-width="1.2"/>
      <text x="${mapX(i).toFixed(1)}" y="${(mapY(p.levelDbmv) - 7).toFixed(1)}" text-anchor="middle" fill="#e2e8f0" font-size="9" font-family="monospace">${p.levelDbmv}</text>
      <text x="${mapX(i).toFixed(1)}" y="${h - 8}" text-anchor="middle" fill="#94a3b8" font-size="8.5" font-family="monospace">${p.kind.slice(0, 4)}</text>
    `).join('')}
  </svg>`;
}

function renderPoleElevationSvg(poleRes) {
  const w = 420;
  const h = 155;
  const groundY = 132;
  const maxH = Math.max(8, poleRes.poleHeightM + 1.5);
  const scaleY = (groundY - 18) / maxH;
  const yOf = (meters) => groundY - meters * scaleY;

  const spans = poleRes.spans.slice(0, 5);
  const xStep = (w - 50) / Math.max(1, spans.length);
  const safe5mY = yOf(5.0);
  const attachY = yOf(poleRes.attachHeightM);
  const poleTopY = yOf(poleRes.poleHeightM);

  let els = `
    <line x1="15" y1="${groundY}" x2="${w - 15}" y2="${groundY}" stroke="#64748b" stroke-width="2"/>
    <line x1="15" y1="${safe5mY.toFixed(1)}" x2="${w - 15}" y2="${safe5mY.toFixed(1)}" stroke="#f59e0b" stroke-dasharray="4 3" stroke-width="1.2"/>
    <text x="${w - 18}" y="${(safe5mY - 4).toFixed(1)}" text-anchor="end" fill="#fbbf24" font-size="8.5" font-family="monospace">Clearance 5.0m</text>
  `;

  for (let i = 0; i <= spans.length; i++) {
    const x = 25 + i * xStep;
    els += `<line x1="${x.toFixed(1)}" y1="${groundY}" x2="${x.toFixed(1)}" y2="${poleTopY.toFixed(1)}" stroke="#cbd5e1" stroke-width="3"/>`;
    els += `<text x="${x.toFixed(1)}" y="${groundY + 13}" text-anchor="middle" fill="#94a3b8" font-size="8.5" font-family="monospace">T${i + 1}</text>`;
  }

  spans.forEach((sp, i) => {
    const x1 = 25 + i * xStep;
    const x2 = 25 + (i + 1) * xStep;
    const xm = (x1 + x2) / 2;
    const lowY = yOf(sp.groundClearanceM);
    // Quadratic Bezier control point for parabolic catenary sag
    const ctrlY = 2 * lowY - attachY;
    const stroke = sp.safeGround ? '#38bdf8' : '#ef4444';
    els += `<path d="M ${x1.toFixed(1)} ${attachY.toFixed(1)} Q ${xm.toFixed(1)} ${ctrlY.toFixed(1)} ${x2.toFixed(1)} ${attachY.toFixed(1)}" fill="none" stroke="${stroke}" stroke-width="2.4"/>`;
    els += `<text x="${xm.toFixed(1)}" y="${(lowY - 5).toFixed(1)}" text-anchor="middle" fill="${stroke}" font-size="8.5" font-family="monospace">${sp.lengthM}m (sag ${sp.sagM}m)</text>`;
  });

  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}">${els}</svg>`;
}

// Crisp deterministic visual QR-style matrix for asset sticker labels (zero external dependency)
function renderDeterministicQrSvg(text) {
  const n = 15;
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  let rects = '';
  const isFinder = (r, c) =>
    (r < 4 && c < 4) || (r < 4 && c >= n - 4) || (r >= n - 4 && c < 4);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      let on = false;
      if (isFinder(r, c)) {
        const lr = r < 4 ? r : r - (n - 4);
        const lc = c < 4 ? c : c - (n - 4);
        on = lr === 0 || lr === 3 || lc === 0 || lc === 3 || (lr === 1 && lc === 1) || (lr === 2 && lc === 2) || (lr === 1 && lc === 2) || (lr === 2 && lc === 1);
      } else {
        hash ^= (r * 31 + c * 17);
        hash = Math.imul(hash, 16777619);
        on = ((hash >>> 0) % 2) === 0;
      }
      if (on) rects += `<rect x="${c * 5}" y="${r * 5}" width="5" height="5" fill="#0f172a"/>`;
    }
  }
  return `<svg width="75" height="75" viewBox="0 0 ${n * 5} ${n * 5}" style="flex:none;">${rects}</svg>`;
}

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
