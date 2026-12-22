// Interactive TIA-598-C Splice & Splitter Matrix Modal Workbench

const TIA_598 = [
  { name: 'Biru', hex: '#2563eb' },
  { name: 'Oranye', hex: '#f97316' },
  { name: 'Hijau', hex: '#16a34a' },
  { name: 'Cokelat', hex: '#92400e' },
  { name: 'Abu-abu', hex: '#64748b' },
  { name: 'Putih', hex: '#f1f5f9' },
  { name: 'Merah', hex: '#dc2626' },
  { name: 'Hitam', hex: '#18181b' },
  { name: 'Kuning', hex: '#eab308' },
  { name: 'Ungu', hex: '#9333ea' },
  { name: 'Pink', hex: '#ec4899' },
  { name: 'Aqua', hex: '#06b6d4' },
];

const SPLITTER_LOSS = { '1:2': 3.5, '1:4': 7.2, '1:8': 10.5, '1:16': 13.8, '1:32': 17.2 };

export function coreColorMeta(core) {
  const n = Math.max(1, Number(core) || 1);
  const tube = Math.floor((n - 1) / 12) + 1;
  const idx = ((n - 1) % 12) + 1;
  return { tube, idx, color: TIA_598[(idx - 1) % 12], tubeColor: TIA_598[(tube - 1) % 12] };
}

function epKey(ep) {
  if (!ep) return '';
  if (ep.kind === 'olt_port') return `olt_port:${ep.nodeId}:${ep.port}`;
  if (ep.kind === 'ont_port') return `ont_port:${ep.nodeId}`;
  if (ep.kind === 'cable') return `cable:${ep.cableId}:${ep.core}`;
  if (ep.kind === 'splitter_in') return `splitter_in:${ep.splitterId}`;
  if (ep.kind === 'splitter_out') return `splitter_out:${ep.splitterId}:${ep.port}`;
  return JSON.stringify(ep);
}

function formatEndpoint(ep, project) {
  if (!ep) return '?';
  if (ep.kind === 'olt_port') return `PON Port ${ep.port}`;
  if (ep.kind === 'ont_port') return `ONT Optical Port`;
  if (ep.kind === 'cable') {
    const c = project.cables.find((x) => x.id === ep.cableId);
    const meta = coreColorMeta(ep.core);
    return `${c?.code || ep.cableId} · C${ep.core} (${meta.color.name})`;
  }
  if (ep.kind === 'splitter_in') {
    const s = project.splitters.find((x) => x.id === ep.splitterId);
    return `${s?.name || ep.splitterId} [IN]`;
  }
  if (ep.kind === 'splitter_out') {
    const s = project.splitters.find((x) => x.id === ep.splitterId);
    return `${s?.name || ep.splitterId} [OUT ${ep.port}]`;
  }
  return epKey(ep);
}

export function openSpliceModal({ dialogEl, titleEl, subEl, bodyEl, project, nodeId, onChange }) {
  const node = project.nodes.find((n) => n.id === nodeId);
  if (!node) return;

  let pickedEp = null;
  let spliceMode = 'FUSION'; // FUSION | CONNECTOR

  titleEl.textContent = `Matrix Splice & Splitter — ${node.code}`;
  subEl.textContent = `${node.name} (${node.type}) · Klik 2 endpoint untuk menyambung core/port (Standar TIA-598-C)`;

  const render = () => {
    const connectedCables = project.cables.filter(
      (c) => c.type !== 'DUCT' && (c.fromNodeId === nodeId || c.toNodeId === nodeId),
    );
    const incomingCables = connectedCables.filter((c) => c.toNodeId === nodeId);
    const outgoingCables = connectedCables.filter((c) => c.fromNodeId === nodeId);
    const nodeSplitters = project.splitters.filter((s) => s.nodeId === nodeId);
    const nodeSplices = project.splices.filter((s) => s.nodeId === nodeId);

    const wiredSet = new Set();
    for (const sp of nodeSplices) {
      wiredSet.add(epKey(sp.a));
      wiredSet.add(epKey(sp.b));
    }

    bodyEl.innerHTML = '';

    // Toolbar: splice mode + add splitter + quick auto-splice
    const toolbar = document.createElement('div');
    toolbar.className = 'splice-toolbar';
    toolbar.innerHTML = `
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <span class="muted">Tipe Sambungan:</span>
        <select id="sp-mode-sel">
          <option value="FUSION" ${spliceMode === 'FUSION' ? 'selected' : ''}>Fusion Splice (0.05 dB)</option>
          <option value="CONNECTOR" ${spliceMode === 'CONNECTOR' ? 'selected' : ''}>Patch / Connector (0.30 dB)</option>
        </select>
        ${pickedEp ? `<span class="badge badge-accent">Dipilih: ${escapeHtml(formatEndpoint(pickedEp, project))} — klik tujuan</span>` : '<span class="muted">Pilih port/core pertama untuk mulai menyambung</span>'}
      </div>
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
        <select id="new-spl-ratio">
          <option value="1:4">Splitter 1:4 (7.2 dB)</option>
          <option value="1:8" selected>Splitter 1:8 (10.5 dB)</option>
          <option value="1:16">Splitter 1:16 (13.8 dB)</option>
          <option value="1:2">Splitter 1:2 (3.5 dB)</option>
          <option value="1:32">Splitter 1:32 (17.2 dB)</option>
        </select>
        <button id="btn-add-splitter" class="btn btn-sm" type="button">+ Splitter</button>
        ${incomingCables.length && outgoingCables.length ? '<button id="btn-auto-splice" class="btn btn-sm btn-accent" type="button">Auto-Splice 1:1</button>' : ''}
      </div>
    `;
    bodyEl.append(toolbar);

    toolbar.querySelector('#sp-mode-sel').addEventListener('change', (e) => {
      spliceMode = e.target.value;
    });

    toolbar.querySelector('#btn-add-splitter').addEventListener('click', () => {
      const ratio = toolbar.querySelector('#new-spl-ratio').value;
      const idx = nodeSplitters.length + 1;
      project.splitters.push({
        id: `spl-${Date.now()}`,
        nodeId,
        name: `SPL-${node.code}-${idx} (${ratio})`,
        ratio,
        lossDb: SPLITTER_LOSS[ratio] ?? 10.5,
      });
      onChange();
      render();
    });

    toolbar.querySelector('#btn-auto-splice')?.addEventListener('click', () => {
      const inC = incomingCables[0];
      const outC = outgoingCables[0];
      const count = Math.min(12, inC.cores, outC.cores);
      for (let core = 1; core <= count; core++) {
        const a = { kind: 'cable', cableId: inC.id, core };
        const b = { kind: 'cable', cableId: outC.id, core };
        const exists = nodeSplices.some(
          (s) =>
            (epKey(s.a) === epKey(a) && epKey(s.b) === epKey(b)) ||
            (epKey(s.a) === epKey(b) && epKey(s.b) === epKey(a)),
        );
        if (!exists) {
          project.splices.push({
            id: `sp-${Date.now()}-${core}`,
            nodeId,
            a,
            b,
            type: spliceMode,
            lossDb: spliceMode === 'CONNECTOR' ? 0.3 : 0.05,
          });
        }
      }
      onChange();
      render();
    });

    // Visual SVG Bezier Splice Diagram Strip (shows active connections in TIA-598 fiber colors)
    if (nodeSplices.length > 0) {
      const rowH = 26;
      const svgH = Math.max(66, nodeSplices.length * rowH + 22);
      const svgW = 860;
      const curves = nodeSplices
        .map((sp, i) => {
          const y = 20 + i * rowH;
          const coreNum = sp.a?.core || sp.b?.core || i + 1;
          const stroke = coreColorMeta(coreNum).color.hex;
          const dash = sp.type === 'CONNECTOR' ? '6 3' : '';
          return `
            <text x="12" y="${y + 4}" fill="#e2e8f0" font-size="11" font-family="monospace">${escapeHtml(formatEndpoint(sp.a, project))}</text>
            <circle cx="315" cy="${y}" r="4.5" fill="${stroke}"/>
            <path d="M 320 ${y} C 395 ${y}, 455 ${y}, 530 ${y}" fill="none" stroke="${stroke}" stroke-width="2.6" ${dash ? `stroke-dasharray="${dash}"` : ''}/>
            <rect x="400" y="${y - 9}" width="52" height="17" rx="4" fill="#172133" stroke="#334155"/>
            <text x="426" y="${y + 3}" text-anchor="middle" fill="#94a3b8" font-size="9.5" font-family="monospace">${sp.lossDb}dB</text>
            <circle cx="535" cy="${y}" r="4.5" fill="${stroke}"/>
            <text x="548" y="${y + 4}" fill="#e2e8f0" font-size="11" font-family="monospace">${escapeHtml(formatEndpoint(sp.b, project))}</text>
          `;
        })
        .join('');
      const strip = document.createElement('div');
      strip.className = 'splice-svg-strip';
      strip.innerHTML = `<svg viewBox="0 0 ${svgW} ${svgH}" width="100%" height="${Math.min(220, svgH)}">${curves}</svg>`;
      bodyEl.append(strip);
    }

    // 3-Column Workbench
    const board = document.createElement('div');
    board.className = 'splice-board';

    const leftCol = document.createElement('div');
    leftCol.className = 'splice-col';
    const midCol = document.createElement('div');
    midCol.className = 'splice-col';
    const rightCol = document.createElement('div');
    rightCol.className = 'splice-col';

    const onPickEndpoint = (ep) => {
      if (!pickedEp) {
        pickedEp = ep;
        render();
        return;
      }
      if (epKey(pickedEp) === epKey(ep)) {
        pickedEp = null;
        render();
        return;
      }
      const dup = nodeSplices.some(
        (s) =>
          (epKey(s.a) === epKey(pickedEp) && epKey(s.b) === epKey(ep)) ||
          (epKey(s.a) === epKey(ep) && epKey(s.b) === epKey(pickedEp)),
      );
      if (!dup) {
        project.splices.push({
          id: `sp-${Date.now()}`,
          nodeId,
          a: pickedEp,
          b: ep,
          type: spliceMode,
          lossDb: spliceMode === 'CONNECTOR' ? 0.3 : 0.05,
        });
        onChange();
      }
      pickedEp = null;
      render();
    };

    const makeChip = (ep, label, swatchHex = null) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const k = epKey(ep);
      btn.className = `ep-chip${pickedEp && epKey(pickedEp) === k ? ' picked' : ''}${wiredSet.has(k) ? ' wired' : ''}`;
      btn.innerHTML = `${swatchHex ? `<span class="fiber-swatch" style="background:${swatchHex}"></span>` : ''}<span>${escapeHtml(label)}</span>`;
      btn.addEventListener('click', () => onPickEndpoint(ep));
      return btn;
    };

    // Left: OLT PON Ports + Incoming Cables
    if (node.type === 'OLT') {
      const grp = document.createElement('div');
      grp.className = 'core-group';
      const maxP = Number(node.props?.ponPorts) || 8;
      grp.innerHTML = `<h3 class="core-group-title"><span>OLT PON Ports (Tx ${node.props?.txPowerDbm ?? 5} dBm)</span><span class="muted">${maxP} port</span></h3>`;
      const chips = document.createElement('div');
      chips.className = 'core-chips';
      for (let p = 1; p <= maxP; p++) {
        chips.append(makeChip({ kind: 'olt_port', nodeId, port: p }, `PON 0/1/${p}`, '#ef4444'));
      }
      grp.append(chips);
      leftCol.append(grp);
    }

    const renderCableGroup = (cable, dirLabel, targetCol) => {
      const grp = document.createElement('div');
      grp.className = 'core-group';
      const displayCount = Math.min(cable.cores, 24);
      grp.innerHTML = `<h3 class="core-group-title"><span>${escapeHtml(cable.code)} (${dirLabel})</span><span class="muted">${cable.cores}F</span></h3>`;
      const chips = document.createElement('div');
      chips.className = 'core-chips';
      for (let c = 1; c <= displayCount; c++) {
        const m = coreColorMeta(c);
        chips.append(makeChip({ kind: 'cable', cableId: cable.id, core: c }, `T${m.tube}·C${c} ${m.color.name}`, m.color.hex));
      }
      grp.append(chips);
      if (cable.cores > displayCount) {
        const note = document.createElement('p');
        note.className = 'muted';
        note.style.marginTop = '6px';
        note.textContent = `Menampilkan core 1–${displayCount} dari ${cable.cores}F.`;
        grp.append(note);
      }
      targetCol.append(grp);
    };

    for (const c of incomingCables) renderCableGroup(c, 'Masuk', leftCol);
    if (leftCol.children.length === 0) {
      leftCol.innerHTML = '<div class="core-group"><p class="muted">Belum ada kabel masuk ke node ini. Tarik kabel di peta dan snap ke node ini.</p></div>';
    }

    // Center: Optical Splitters
    if (nodeSplitters.length === 0) {
      midCol.innerHTML = '<div class="core-group"><p class="muted">Tidak ada splitter di node ini. Klik "+ Splitter" di atas untuk menambahkan.</p></div>';
    } else {
      for (const spl of nodeSplitters) {
        const grp = document.createElement('div');
        grp.className = 'core-group';
        const header = document.createElement('h3');
        header.className = 'core-group-title';
        header.innerHTML = `<span>${escapeHtml(spl.name)}</span>`;
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-sm btn-ghost';
        delBtn.textContent = '✕';
        delBtn.title = 'Hapus splitter';
        delBtn.addEventListener('click', () => {
          project.splitters = project.splitters.filter((s) => s.id !== spl.id);
          project.splices = project.splices.filter(
            (sp) => sp.a?.splitterId !== spl.id && sp.b?.splitterId !== spl.id,
          );
          onChange();
          render();
        });
        header.append(delBtn);
        grp.append(header);

        const chips = document.createElement('div');
        chips.className = 'core-chips';
        chips.style.gridTemplateColumns = '1fr';
        chips.append(makeChip({ kind: 'splitter_in', splitterId: spl.id }, `IN (${spl.lossDb} dB)`, '#f59e0b'));
        const outCount = Number(String(spl.ratio).split(':')[1]) || 8;
        for (let p = 1; p <= outCount; p++) {
          chips.append(makeChip({ kind: 'splitter_out', splitterId: spl.id, port: p }, `OUT #${p}`, '#22c55e'));
        }
        grp.append(chips);
        midCol.append(grp);
      }
    }

    // Right: Outgoing Cables + ONT Port
    for (const c of outgoingCables) renderCableGroup(c, 'Keluar', rightCol);
    if (node.type === 'ONT') {
      const grp = document.createElement('div');
      grp.className = 'core-group';
      grp.innerHTML = `<h3 class="core-group-title"><span>ONT Optical Receiver</span><span class="muted">Min ${node.props?.rxThresholdDbm ?? -27} dBm</span></h3>`;
      const chips = document.createElement('div');
      chips.className = 'core-chips';
      chips.append(makeChip({ kind: 'ont_port', nodeId }, `SC/APC Port`, '#38bdf8'));
      grp.append(chips);
      rightCol.append(grp);
    }
    if (rightCol.children.length === 0) {
      rightCol.innerHTML = '<div class="core-group"><p class="muted">Belum ada kabel keluar dari node ini.</p></div>';
    }

    board.append(leftCol, midCol, rightCol);
    bodyEl.append(board);

    // Active Splices List inside this Node
    const listWrap = document.createElement('div');
    listWrap.className = 'splice-list';
    listWrap.innerHTML = `<h3 class="section-title" style="margin-top:6px;">Daftar Sambungan Aktif (${nodeSplices.length})</h3>`;
    if (nodeSplices.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'Belum ada sambungan splice/patch di node ini.';
      listWrap.append(empty);
    } else {
      for (const sp of nodeSplices) {
        const row = document.createElement('div');
        row.className = 'splice-row';
        row.innerHTML = `
          <span>${escapeHtml(formatEndpoint(sp.a, project))} <strong>⇄</strong> ${escapeHtml(formatEndpoint(sp.b, project))}</span>
          <span style="display:flex;align-items:center;gap:8px;">
            <span class="badge badge-status">${sp.type} · ${sp.lossDb} dB</span>
            <button class="btn btn-sm btn-danger" type="button">Hapus</button>
          </span>
        `;
        row.querySelector('button').addEventListener('click', () => {
          project.splices = project.splices.filter((x) => x.id !== sp.id);
          onChange();
          render();
        });
        listWrap.append(row);
      }
    }
    bodyEl.append(listWrap);
  };

  render();
  dialogEl.showModal();
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
