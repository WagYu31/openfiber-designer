// OpenComms-grade Engineering Modals:
// 1. Inside Plant (ISP) 42U Rack / ODF / OLT Elevation & Patching
// 2. Underground Duct / Conduit Multi-Way SVG Cross-Section
// 3. Engineering Drawing Sheet Print Layout (PDF / A4 / A3 Landscape)

import { coreColorMeta } from './splice-editor.js';
import { formatIdr } from './panels.js';

const SUBDUCT_COLORS = ['#2563eb', '#f97316', '#16a34a', '#eab308', '#a855f7', '#06b6d4', '#ec4899', '#ef4444'];

export function openIspRackModal({ dialogEl, titleEl, subEl, bodyEl, project, nodeId, onChange }) {
  const node = project.nodes.find((n) => n.id === nodeId);
  if (!node) return;
  node.props = node.props || {};
  if (!Array.isArray(node.props.rackEquipment)) {
    node.props.rackEquipment = [
      { id: 'eq-r1', uStart: 40, uHeight: 2, kind: 'ROUTER', name: 'Core Metro Router', status: 'ACTIVE' },
      { id: 'eq-o1', uStart: 34, uHeight: 6, kind: 'OLT', name: `${node.code} GPON OLT (${node.props.ponPorts || 8} PON)`, status: 'ACTIVE' },
      { id: 'eq-odf1', uStart: 30, uHeight: 4, kind: 'ODF', name: 'ODF-01 Feeder Termination', status: 'ACTIVE' },
      { id: 'eq-pwr1', uStart: 24, uHeight: 3, kind: 'RECTIFIER', name: 'DC Rectifier 48V', status: 'ACTIVE' },
    ];
  }

  let selectedPonPort = null;
  titleEl.textContent = `Inside Plant (ISP) — ${node.code}`;
  subEl.textContent = `${node.name} · Elevasi Rack 42U, Patching PON Port ↔ ODF Feeder (tersambung langsung ke peta OSP)`;

  const render = () => {
    const feeders = project.cables.filter(
      (c) => c.type !== 'DUCT' && (c.fromNodeId === nodeId || c.toNodeId === nodeId),
    );
    const nodeSplices = project.splices.filter((s) => s.nodeId === nodeId);
    const maxPon = Math.max(1, Number(node.props.ponPorts) || 8);

    // Map active patches: ponPort -> splice
    const ponPatchMap = new Map();
    const corePatchMap = new Map();
    for (const sp of nodeSplices) {
      if (sp.a?.kind === 'olt_port' && sp.b?.kind === 'cable') {
        ponPatchMap.set(sp.a.port, sp);
        corePatchMap.set(`${sp.b.cableId}:${sp.b.core}`, { port: sp.a.port, splice: sp });
      } else if (sp.b?.kind === 'olt_port' && sp.a?.kind === 'cable') {
        ponPatchMap.set(sp.b.port, sp);
        corePatchMap.set(`${sp.a.cableId}:${sp.a.core}`, { port: sp.b.port, splice: sp });
      }
    }

    const sortedEq = [...node.props.rackEquipment].sort((a, b) => (b.uStart || 0) - (a.uStart || 0));

    bodyEl.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.className = 'isp-layout';

    // Left: Authentic 42U Rack Cabinet Elevation
    const cabinet = document.createElement('div');
    cabinet.className = 'rack-cabinet';
    cabinet.innerHTML = `
      <div class="rack-header">
        <span>${esc(node.props.rackUnit || 'RACK A1 · 42U')}</span>
        <span>TX ${node.props.txPowerDbm ?? 5.0} dBm</span>
      </div>
    `;

    for (const eq of sortedEq) {
      const slot = document.createElement('div');
      slot.className = 'rack-slot';
      const uTop = eq.uStart || 1;
      const uBot = Math.max(1, uTop - (eq.uHeight || 2) + 1);
      slot.innerHTML = `<div class="rack-u">U${uTop}<br/>-<br/>U${uBot}</div>`;

      const box = document.createElement('div');
      box.className = `rack-unit-box kind-${eq.kind}`;
      box.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
          <strong style="font-size:12px;">${esc(eq.name)}</strong>
          <span style="display:flex;align-items:center;gap:4px;">
            <span class="badge badge-status">${esc(eq.kind)} · ${eq.uHeight}U</span>
            <button class="btn btn-sm btn-ghost eq-del" type="button" title="Hapus perangkat">✕</button>
          </span>
        </div>
      `;
      box.querySelector('.eq-del').addEventListener('click', () => {
        node.props.rackEquipment = node.props.rackEquipment.filter((x) => x.id !== eq.id);
        onChange();
        render();
      });

      if (eq.kind === 'OLT') {
        const strip = document.createElement('div');
        strip.className = 'led-strip';
        for (let p = 1; p <= maxPon; p++) {
          const patched = ponPatchMap.has(p);
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `port-led${patched ? ' active' : ''}${selectedPonPort === p ? ' picked' : ''}`;
          btn.textContent = `PON ${p}`;
          btn.title = patched ? 'Aktif tersambung ke ODF Feeder' : 'Klik untuk patch ke core ODF';
          btn.addEventListener('click', () => {
            selectedPonPort = selectedPonPort === p ? null : p;
            render();
          });
          strip.append(btn);
        }
        box.append(strip);
      }

      if (eq.kind === 'ODF') {
        const strip = document.createElement('div');
        strip.className = 'led-strip';
        if (feeders.length === 0) {
          strip.innerHTML = '<span class="muted">Belum ada kabel Feeder masuk ke POP ini.</span>';
        } else {
          const cable = feeders[0];
          const showN = Math.min(cable.cores, 16);
          for (let c = 1; c <= showN; c++) {
            const key = `${cable.id}:${c}`;
            const hit = corePatchMap.get(key);
            const col = coreColorMeta(c);
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `port-led${hit ? ' active' : ''}`;
            btn.style.borderBottom = `2px solid ${col.color.hex}`;
            btn.textContent = hit ? `C${c}←P${hit.port}` : `C${c}`;
            btn.title = `${cable.code} Core #${c} (${col.color.name})`;
            btn.addEventListener('click', () => {
              if (!selectedPonPort) return;
              // Replace any previous patch on this PON port
              project.splices = project.splices.filter(
                (s) =>
                  !(
                    s.nodeId === nodeId &&
                    ((s.a?.kind === 'olt_port' && s.a.port === selectedPonPort) ||
                      (s.b?.kind === 'olt_port' && s.b.port === selectedPonPort))
                  ),
              );
              project.splices.push({
                id: `sp-isp-${Date.now()}`,
                nodeId,
                a: { kind: 'olt_port', nodeId, port: selectedPonPort },
                b: { kind: 'cable', cableId: cable.id, core: c },
                type: 'CONNECTOR',
                lossDb: 0.3,
              });
              selectedPonPort = null;
              onChange();
              render();
            });
            strip.append(btn);
          }
        }
        box.append(strip);
      }

      slot.append(box);
      cabinet.append(slot);
    }

    // Right: Patching Control + Add Equipment Form
    const side = document.createElement('div');
    side.className = 'form-stack';
    side.innerHTML = `
      <div class="card">
        <h3 class="card-title">Patching PON ↔ ODF Feeder</h3>
        <p class="muted">
          ${selectedPonPort
            ? `<strong>PON ${selectedPonPort} dipilih</strong> — klik salah satu port <strong>C1..C16</strong> pada panel ODF di rak kiri untuk menyambung patch cord SC/APC.`
            : 'Klik tombol <strong>PON 1..8</strong> di chassis OLT sebelah kiri, lalu klik port core di <strong>ODF</strong> untuk membuat sambungan patch cord.'}
        </p>
        <div class="splice-list" style="margin-top:4px;">
          ${[...ponPatchMap.entries()].length === 0
            ? '<p class="muted">Belum ada patch cord aktif di POP ini.</p>'
            : [...ponPatchMap.entries()].map(([p, sp]) => {
                const cEp = sp.a.kind === 'cable' ? sp.a : sp.b;
                const cab = project.cables.find((x) => x.id === cEp.cableId);
                const col = coreColorMeta(cEp.core);
                return `<div class="splice-row">
                  <span>PON 0/1/${p} ⇄ ${esc(cab?.code || cEp.cableId)} · C${cEp.core} (${col.color.name})</span>
                  <button class="btn btn-sm btn-danger unpatch-btn" data-sp="${esc(sp.id)}" type="button">Lepas</button>
                </div>`;
              }).join('')}
        </div>
      </div>

      <div class="card">
        <h3 class="card-title">Tambah Perangkat ke Rack 42U</h3>
        <form id="isp-add-eq" class="form-stack">
          <div class="form-row-2">
            <label class="field">
              <span>Tipe Perangkat</span>
              <select name="kind">
                <option value="ODF">ODF Patch Panel</option>
                <option value="OLT">OLT Chassis</option>
                <option value="ROUTER">Router / Switch</option>
                <option value="RECTIFIER">Rectifier / UPS</option>
              </select>
            </label>
            <label class="field">
              <span>Posisi U / Tinggi (U)</span>
              <div style="display:flex;gap:6px;">
                <input name="uStart" type="number" min="1" max="42" value="18" title="Posisi U atas" />
                <input name="uHeight" type="number" min="1" max="12" value="2" title="Tinggi U" />
              </div>
            </label>
          </div>
          <label class="field">
            <span>Nama Perangkat</span>
            <input name="name" required placeholder="Contoh: ODF-02 Backup 48-Core" />
          </label>
          <button class="btn btn-accent btn-sm" type="submit">+ Pasang ke Rack</button>
        </form>
      </div>
    `;

    side.querySelectorAll('.unpatch-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        project.splices = project.splices.filter((s) => s.id !== btn.dataset.sp);
        onChange();
        render();
      });
    });

    side.querySelector('#isp-add-eq').addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      node.props.rackEquipment.push({
        id: `eq-${Date.now()}`,
        kind: String(fd.get('kind')),
        uStart: Math.max(1, Math.min(42, Number(fd.get('uStart')) || 18)),
        uHeight: Math.max(1, Math.min(12, Number(fd.get('uHeight')) || 2)),
        name: String(fd.get('name')).trim(),
        status: 'ACTIVE',
      });
      onChange();
      render();
    });

    wrap.append(cabinet, side);
    bodyEl.append(wrap);
  };

  render();
  dialogEl.showModal();
}

export function openDuctModal({ dialogEl, titleEl, subEl, bodyEl, project, ductCableId, onChange }) {
  const duct = project.cables.find((c) => c.id === ductCableId && c.type === 'DUCT');
  if (!duct) return;

  const ways = Math.max(2, Number(duct.cores) || 4);
  duct.props = duct.props || {};
  if (!Array.isArray(duct.props.wayAssignments) || duct.props.wayAssignments.length !== ways) {
    const prev = Array.isArray(duct.props.wayAssignments) ? duct.props.wayAssignments : [];
    duct.props.wayAssignments = Array.from({ length: ways }, (_, i) => prev[i] || null);
  }

  titleEl.textContent = `Penampang Duct — ${duct.code}`;
  subEl.textContent = `${duct.name} · ${ways}-Way HDPE Conduit · Kelola penempatan kabel & okupansi sub-duct`;

  const render = () => {
    const assignments = duct.props.wayAssignments;
    const occupied = assignments.filter(Boolean).length;
    const occPct = Math.round((occupied / ways) * 100);
    duct.props.occupiedWays = occupied;

    const fiberCables = project.cables.filter((c) => c.type !== 'DUCT');

    // Compute circular cross-section SVG layout (2 columns x rows)
    const cols = ways <= 4 ? 2 : ways <= 6 ? 3 : 4;
    const rows = Math.ceil(ways / cols);
    const cell = 72;
    const pad = 26;
    const svgW = cols * cell + pad * 2;
    const svgH = rows * cell + pad * 2;

    let circlesSvg = `<rect x="8" y="8" width="${svgW - 16}" height="${svgH - 16}" rx="14" fill="#1e293b" stroke="#64748b" stroke-width="3"/>`;
    for (let i = 0; i < ways; i++) {
      const rIdx = Math.floor(i / cols);
      const cIdx = i % cols;
      const cx = pad + cIdx * cell + cell / 2;
      const cy = pad + rIdx * cell + cell / 2;
      const slot = assignments[i];
      const subColor = SUBDUCT_COLORS[i % SUBDUCT_COLORS.length];

      // Outer HDPE pipe
      circlesSvg += `<circle cx="${cx}" cy="${cy}" r="28" fill="#0f172a" stroke="${subColor}" stroke-width="4"/>`;
      if (slot) {
        // Occupied fiber cable core inside sub-duct
        circlesSvg += `<circle cx="${cx}" cy="${cy}" r="14" fill="#ef4444" stroke="#ffffff" stroke-width="2"/>`;
        circlesSvg += `<text x="${cx}" y="${cy + 3}" text-anchor="middle" fill="#ffffff" font-size="8.5" font-weight="700" font-family="monospace">#${i + 1}</text>`;
      } else {
        circlesSvg += `<circle cx="${cx}" cy="${cy}" r="12" fill="none" stroke="#475569" stroke-width="1.5" stroke-dasharray="3 3"/>`;
        circlesSvg += `<text x="${cx}" y="${cy + 4}" text-anchor="middle" fill="#94a3b8" font-size="10" font-family="monospace">#${i + 1}</text>`;
      }
    }

    bodyEl.innerHTML = `
      <div class="duct-layout">
        <div class="duct-svg-box">
          <svg width="${svgW}" height="${svgH}" viewBox="0 0 ${svgW} ${svgH}">${circlesSvg}</svg>
          <div style="margin-top:10px;text-align:center;">
            <span class="badge ${occPct >= 100 ? 'badge-fail' : occPct >= 75 ? 'badge-warn' : 'badge-pass'}">
              Okupansi: ${occupied}/${ways} Pipa (${occPct}%)
            </span>
          </div>
        </div>
        <div class="form-stack">
          <div class="card">
            <h3 class="card-title">Alokasi Kabel per Lubang Pipa (Sub-Duct)</h3>
            ${assignments.map((slot, i) => `
              <div style="display:grid;grid-template-columns:84px 1fr;gap:8px;align-items:center;">
                <span class="mono" style="display:flex;align-items:center;gap:6px;">
                  <span class="fiber-swatch" style="background:${SUBDUCT_COLORS[i % SUBDUCT_COLORS.length]}"></span>
                  Way #${i + 1}
                </span>
                <select class="duct-way-sel" data-way="${i}">
                  <option value="">— Kosong (Spare) —</option>
                  ${fiberCables.map((c) => `<option value="${esc(c.id)}" ${slot?.cableId === c.id ? 'selected' : ''}>${esc(c.code)} (${c.cores}F · ${c.type})</option>`).join('')}
                </select>
              </div>
            `).join('')}
          </div>
        </div>
      </div>
    `;

    bodyEl.querySelectorAll('.duct-way-sel').forEach((sel) => {
      sel.addEventListener('change', () => {
        const idx = Number(sel.dataset.way);
        const cableId = sel.value;
        if (!cableId) {
          duct.props.wayAssignments[idx] = null;
        } else {
          const cab = fiberCables.find((x) => x.id === cableId);
          duct.props.wayAssignments[idx] = {
            way: idx + 1,
            cableId,
            subductColor: SUBDUCT_COLORS[idx % SUBDUCT_COLORS.length],
            label: cab?.code || cableId,
          };
        }
        duct.props.occupiedWays = duct.props.wayAssignments.filter(Boolean).length;
        onChange();
        render();
      });
    });
  };

  render();
  dialogEl.showModal();
}

export function openPrintSheetModal({ dialogEl, bodyEl, printRootEl, project, bom, mapEngine, role }) {
  const svgMarkup = mapEngine.exportVectorSnapshotSvg();
  const scaleMeters = Math.round(mapEngine.metersPerPixel() * 90);
  const dateStr = new Date().toLocaleDateString('id-ID', { year: 'numeric', month: 'long', day: 'numeric' });
  const totalFiberM = bom?.summary?.totalCableOpticalM ?? 0;
  const grandTotal = bom ? formatIdr(bom.grandTotal) : '-';

  const sheetHtml = `
    <div class="drawing-sheet">
      <div class="drawing-frame">${svgMarkup}</div>
      <div class="title-block">
        <div>
          <h3>${esc(project.name)}</h3>
          <div><strong>Work Order:</strong> ${esc(project.workOrderCode || '-')}</div>
          <div><strong>Tanggal Cetak:</strong> ${esc(dateStr)} · <strong>Peran:</strong> ${esc(role)}</div>
          <div><strong>Koordinat Pusat:</strong> ${mapEngine.center[1].toFixed(5)}, ${mapEngine.center[0].toFixed(5)} · <strong>Skala Visual:</strong> ±${scaleMeters} m</div>
        </div>
        <div>
          <strong>LEGENDA SIMBOL FTTH</strong>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:3px;margin-top:4px;">
            <span>● Merah: OLT / Feeder</span>
            <span>■ Oranye: ODC / FDT</span>
            <span>◆ Ungu: Joint Closure</span>
            <span>■ Hijau: ODP / Drop</span>
            <span>● Abu: Tiang / Biru: Dist</span>
            <span>□ Cyan: Manhole / ONT</span>
          </div>
        </div>
        <div>
          <strong>RINGKASAN DESAIN &amp; BOM</strong>
          <div style="margin-top:4px;">Total Node: <strong>${project.nodes.length}</strong> · Kabel: <strong>${project.cables.length}</strong></div>
          <div>Panjang Optik: <strong>${totalFiberM} m</strong></div>
          <div>Estimasi CAPEX: <strong>${esc(grandTotal)}</strong></div>
          <div style="font-size:10px;color:#475569;margin-top:3px;">Generated by OpenFiber Designer</div>
        </div>
      </div>
    </div>
  `;

  bodyEl.innerHTML = sheetHtml;
  printRootEl.innerHTML = sheetHtml;
  dialogEl.showModal();
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
