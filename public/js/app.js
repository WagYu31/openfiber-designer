import { FtthMapEngine, polylineLengthMeters, haversineMeters } from './map-engine.js';
import { openSpliceModal } from './splice-editor.js';
import {
  renderTracePanel,
  renderOtdrPanel,
  renderAuditPanel,
  renderBomPanel,
  openExportModal,
  openCatalogModal,
} from './panels.js';
import { openIspRackModal, openDuctModal, openPrintSheetModal } from './isp-duct-modals.js';
import {
  openTeamWorkflowModal,
  openFieldSurveyModal,
  openAutoDesignModal,
  openNocCoverageModal,
  openRfPoleModal,
} from './suite-modals.js';

const state = {
  projects: [],
  project: null,
  selection: null,
  activeTab: 'inspector',
  role: 'DRAFTER',
  user: { username: 'drafter', name: 'Sari (Drafter GIS)', role: 'DRAFTER' },
  storageEngine: 'json',
  wavelengthNm: 1490,
  circuits: [],
  selectedCircuitIdx: -1,
  lastOtdrFault: null,
  audit: null,
  bom: null,
  saveTimer: null,
  undoStack: [],
  redoStack: [],
};

const el = {
  projectSelect: document.getElementById('project-select'),
  workflowBadge: document.getElementById('workflow-badge'),
  btnSuiteTeam: document.getElementById('btn-suite-team'),
  btnUndo: document.getElementById('btn-undo'),
  btnRedo: document.getElementById('btn-redo'),
  saveStatus: document.getElementById('save-status'),
  toolBanner: document.getElementById('tool-banner'),
  coordReadout: document.getElementById('coord-readout'),
  zoomReadout: document.getElementById('zoom-readout'),
  scaleReadout: document.getElementById('scale-readout'),
  woReadout: document.getElementById('wo-readout'),
  auditPill: document.getElementById('audit-pill'),
  searchInput: document.getElementById('map-search-input'),
  searchResults: document.getElementById('map-search-results'),
  tabInspector: document.getElementById('tab-inspector'),
  tabTrace: document.getElementById('tab-trace'),
  tabOtdr: document.getElementById('tab-otdr'),
  tabAudit: document.getElementById('tab-audit'),
  tabBom: document.getElementById('tab-bom'),
  spliceDialog: document.getElementById('splice-dialog'),
  spliceTitle: document.getElementById('splice-dialog-title'),
  spliceSub: document.getElementById('splice-dialog-sub'),
  spliceBody: document.getElementById('splice-dialog-body'),
  ispDialog: document.getElementById('isp-dialog'),
  ispTitle: document.getElementById('isp-dialog-title'),
  ispSub: document.getElementById('isp-dialog-sub'),
  ispBody: document.getElementById('isp-dialog-body'),
  ductDialog: document.getElementById('duct-dialog'),
  ductTitle: document.getElementById('duct-dialog-title'),
  ductSub: document.getElementById('duct-dialog-sub'),
  ductBody: document.getElementById('duct-dialog-body'),
  printDialog: document.getElementById('print-dialog'),
  printBody: document.getElementById('print-dialog-body'),
  printRoot: document.getElementById('print-sheet-root'),
  exportDialog: document.getElementById('export-dialog'),
  exportBody: document.getElementById('export-dialog-body'),
  newProjDialog: document.getElementById('new-project-dialog'),
  newProjForm: document.getElementById('new-project-form'),
  catalogDialog: document.getElementById('catalog-dialog'),
  catalogBody: document.getElementById('catalog-dialog-body'),
  suiteDialog: document.getElementById('suite-dialog'),
  suiteTitle: document.getElementById('suite-dialog-title'),
  suiteSub: document.getElementById('suite-dialog-sub'),
  suiteBody: document.getElementById('suite-dialog-body'),
};

function canEditGeometry() {
  return state.role === 'DRAFTER' || state.role === 'ADMIN';
}

function pushUndoSnapshot() {
  if (!state.project) return;
  state.undoStack.push(JSON.stringify(state.project));
  if (state.undoStack.length > 40) state.undoStack.shift();
  state.redoStack = [];
  syncHistoryButtons();
}

function syncHistoryButtons() {
  el.btnUndo.disabled = state.undoStack.length === 0;
  el.btnRedo.disabled = state.redoStack.length === 0;
}

function performUndo() {
  if (!state.undoStack.length) return;
  state.redoStack.push(JSON.stringify(state.project));
  state.project = JSON.parse(state.undoStack.pop());
  map.setProject(state.project, { fit: false });
  syncHistoryButtons();
  commitProjectChange({ skipHistory: true });
  renderInspector();
}

function performRedo() {
  if (!state.redoStack.length) return;
  state.undoStack.push(JSON.stringify(state.project));
  state.project = JSON.parse(state.redoStack.pop());
  map.setProject(state.project, { fit: false });
  syncHistoryButtons();
  commitProjectChange({ skipHistory: true });
  renderInspector();
}

// Street-following auto-route via public OSRM API (falls back gracefully to straight line offline)
async function routeAlongStreet(fromCoord, toCoord) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${fromCoord[0]},${fromCoord[1]};${toCoord[0]},${toCoord[1]}?overview=full&geometries=geojson`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return [fromCoord, toCoord];
    const data = await res.json();
    const coords = data?.routes?.[0]?.geometry?.coordinates;
    if (Array.isArray(coords) && coords.length >= 2) {
      // Pin exact start & end so snapping to nodes remains 100% exact
      coords[0] = [...fromCoord];
      coords[coords.length - 1] = [...toCoord];
      return coords;
    }
  } catch {
    // Offline fallback
  } finally {
    clearTimeout(timer);
  }
  return [fromCoord, toCoord];
}

let dragSnapshotTaken = false;

const map = new FtthMapEngine({
  viewportEl: document.getElementById('map-viewport'),
  tileLayerEl: document.getElementById('tile-layer'),
  gridLayerEl: document.getElementById('cad-grid-layer'),
  vectorLayerEl: document.getElementById('vector-layer'),
  callbacks: {
    onPointerCoord: ([lng, lat]) => {
      el.coordReadout.textContent = `Lat ${lat.toFixed(5)}, Lng ${lng.toFixed(5)}`;
    },
    onViewportStats: ({ zoom, scaleMeters }) => {
      el.zoomReadout.textContent = `Z ${zoom.toFixed(1)}`;
      el.scaleReadout.textContent = `Skala: ${scaleMeters >= 1000 ? (scaleMeters / 1000).toFixed(2) + ' km' : scaleMeters + ' m'}`;
    },
    onSelect: (sel) => {
      state.selection = sel;
      map.setSelection(sel);
      if (sel) {
        switchTab('inspector');
        if (window.innerWidth <= 1024) {
          document.querySelector('.sidebar-right')?.classList.add('drawer-open');
          document.querySelector('.sidebar-left')?.classList.remove('drawer-open');
          const bd = document.getElementById('drawer-backdrop');
          if (bd) bd.hidden = false;
        }
      }
      renderInspector();
    },
    onRouteSegment: routeAlongStreet,
    onCreateNode: (nodeType, coord) => {
      if (!canEditGeometry()) return alertRoleNotice();
      pushUndoSnapshot();
      const count = state.project.nodes.filter((n) => n.type === nodeType).length + 1;
      const prefix = { OLT: 'OLT', ODC: 'ODC', CLOSURE: 'JC', ODP: 'ODP', POLE: 'T', MANHOLE: 'MH', ONT: 'ONT' }[nodeType] || nodeType;
      const node = {
        id: `n-${nodeType.toLowerCase()}-${Date.now()}`,
        type: nodeType,
        code: `${prefix}-${String(count).padStart(2, '0')}`,
        name: `${nodeType} Baru #${count}`,
        status: 'PLANNING',
        coord: [round6(coord[0]), round6(coord[1])],
        props: defaultNodeProps(nodeType),
        photos: [],
        notes: '',
      };
      state.project.nodes.push(node);
      state.selection = { kind: 'node', id: node.id };
      map.setSelection(state.selection);
      commitProjectChange({ skipHistory: true });
      renderInspector();
    },
    onCreateCable: (draft) => {
      if (!canEditGeometry()) return alertRoleNotice();
      pushUndoSnapshot();
      const count = state.project.cables.filter((c) => c.type === draft.type).length + 1;
      const prefix = { FEEDER: 'FDR', DISTRIBUTION: 'DST', DROP: 'DRP', DUCT: 'DUCT' }[draft.type] || 'CBL';
      const cable = {
        id: `c-${draft.type.toLowerCase()}-${Date.now()}`,
        type: draft.type,
        code: `${prefix}-${draft.cores}${draft.type === 'DUCT' ? 'W' : 'F'}-${String(count).padStart(2, '0')}`,
        name: `${draft.type} ${draft.cores}${draft.type === 'DUCT' ? '-Way' : 'F'} #${count}`,
        cores: draft.cores,
        installMode: draft.type === 'DUCT' || draft.type === 'FEEDER' ? 'UNDERGROUND' : 'AERIAL',
        slackPct: draft.type === 'DUCT' ? 3 : draft.type === 'DROP' ? 15 : 10,
        status: 'PLANNING',
        fromNodeId: draft.fromNodeId,
        toNodeId: draft.toNodeId,
        coords: draft.coords.map(([lng, lat]) => [round6(lng), round6(lat)]),
        props: draft.type === 'DUCT' ? { occupiedWays: 0, wayAssignments: Array(draft.cores).fill(null) } : {},
        notes: '',
      };
      state.project.cables.push(cable);
      state.selection = { kind: 'cable', id: cable.id };
      setActiveTool('select');
      map.setSelection(state.selection);
      commitProjectChange({ skipHistory: true });
      renderInspector();
    },
    onMoveNodeLive: (nodeId, prevCoord, newCoord) => {
      if (!canEditGeometry()) return;
      if (!dragSnapshotTaken) {
        pushUndoSnapshot();
        dragSnapshotTaken = true;
      }
      const node = state.project.nodes.find((n) => n.id === nodeId);
      if (!node) return;
      const rounded = [round6(newCoord[0]), round6(newCoord[1])];
      node.coord = rounded;
      for (const cable of state.project.cables) {
        if (!cable.coords?.length) continue;
        if (cable.fromNodeId === nodeId) cable.coords[0] = [...rounded];
        if (cable.toNodeId === nodeId) cable.coords[cable.coords.length - 1] = [...rounded];
        for (let i = 1; i < cable.coords.length - 1; i++) {
          if (haversineMeters(cable.coords[i], prevCoord) < 2) {
            cable.coords[i] = [...rounded];
          }
        }
      }
    },
    onMoveNodeCommit: () => {
      dragSnapshotTaken = false;
      if (!canEditGeometry()) return;
      commitProjectChange({ skipHistory: true });
      renderInspector();
    },
    onCableGeometryCommit: () => {
      if (!canEditGeometry()) return;
      commitProjectChange();
      renderInspector();
    },
    onCoveragePick: async (coord) => {
      const cov = await api(`/api/projects/${encodeURIComponent(state.project.id)}/coverage`, {
        method: 'POST',
        body: JSON.stringify({ coord, maxDropMeters: 150 }),
      });
      map.setCoverageResult(cov);
      setActiveTool('select');
      openNocCoverageModal({
        dialogEl: el.suiteDialog,
        titleEl: el.suiteTitle,
        subEl: el.suiteSub,
        bodyEl: el.suiteBody,
        api,
        state,
        map,
        initialCoverage: cov,
        onProjectReplaced: handleReplacedProject,
        onPickCoverageOnMap: () => setActiveTool('coverage'),
      });
    },
    onCancelTool: () => setActiveTool('select'),
  },
});

function alertRoleNotice() {
  el.toolBanner.textContent = `Mode Role ${state.role}: ubah Role ke "Drafter" di kanan atas untuk mengedit geometri peta.`;
}

function defaultNodeProps(type) {
  if (type === 'OLT') return { txPowerDbm: 5.0, ponPorts: 8, rackUnit: 'Rack A1 / 42U' };
  if (type === 'POLE') return { heightM: 7 };
  if (type === 'MANHOLE') return { ducts: 4, occupiedDucts: 1 };
  if (type === 'ONT') return { rxThresholdDbm: -27.0, planMbps: 100 };
  return {};
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function syncUserUi() {
  state.role = state.user?.role || 'DRAFTER';
  el.btnSuiteTeam.textContent = `👤 ${state.user?.username || 'drafter'} (${state.role})`;
  if (state.project) {
    el.workflowBadge.textContent = (state.project.workflowState || 'DRAFT').replace('_', ' ');
  }
}

async function handleReplacedProject(nextProject) {
  state.project = nextProject;
  map.setProject(state.project, { fit: true });
  syncUserUi();
  updateLayerCounts();
  renderInspector();
  await refreshAnalytics();
}

async function init() {
  bindStaticControls();
  bindSearchBar();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  try {
    const me = await api('/api/auth/me');
    state.user = me.user;
    state.storageEngine = me.storageEngine || 'json';
    syncUserUi();
  } catch {
    syncUserUi();
  }
  await loadProjectList();
  if (state.projects.length > 0) {
    await loadProject(state.projects[0].id);
  }
}

async function loadProjectList() {
  const { projects } = await api('/api/projects');
  state.projects = projects;
  el.projectSelect.innerHTML =
    projects.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('') +
    '<option value="__NEW__">+ Buat Proyek / Lokasi Baru...</option>';
}

async function loadProject(projectId) {
  state.project = await api(`/api/projects/${encodeURIComponent(projectId)}`);
  el.projectSelect.value = state.project.id;
  el.woReadout.textContent = state.project.workOrderCode || state.project.id;
  syncUserUi();
  state.selection = null;
  state.selectedCircuitIdx = -1;
  state.lastOtdrFault = null;
  state.undoStack = [];
  state.redoStack = [];
  syncHistoryButtons();
  map.setTracedCircuit(null);
  map.setOtdrFault(null);
  map.setNocAnalysis(null);
  map.setCoverageResult(null);
  map.setSelection(null);
  map.setProject(state.project, { fit: true });
  updateLayerCounts();
  renderInspector();
  await refreshAnalytics();
}

function commitProjectChange({ skipHistory = false } = {}) {
  if (!skipHistory) syncHistoryButtons();
  updateLayerCounts();
  map.renderVectors();
  el.saveStatus.textContent = 'Menyimpan...';
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(async () => {
    try {
      await api(`/api/projects/${encodeURIComponent(state.project.id)}`, {
        method: 'PUT',
        body: JSON.stringify(state.project),
      });
      el.saveStatus.textContent = 'Tersimpan';
      await refreshAnalytics();
    } catch (err) {
      el.saveStatus.textContent = `Gagal simpan: ${err.message}`;
    }
  }, 220);
}

async function refreshAnalytics() {
  if (!state.project) return;
  const pid = encodeURIComponent(state.project.id);
  const [traceRes, bomRes, auditRes] = await Promise.all([
    api(`/api/projects/${pid}/trace?wavelength=${state.wavelengthNm}`),
    api(`/api/projects/${pid}/bom`),
    api(`/api/projects/${pid}/audit?wavelength=${state.wavelengthNm}`),
  ]);
  state.circuits = traceRes.circuits || [];
  state.bom = bomRes;
  state.audit = auditRes;

  // Update Audit Tab Alert Pill
  const totalIssues = (auditRes?.errorCount || 0) + (auditRes?.warningCount || 0);
  el.auditPill.hidden = totalIssues === 0;
  el.auditPill.textContent = String(totalIssues);
  el.auditPill.classList.toggle('has-error', (auditRes?.errorCount || 0) > 0);

  if (state.selectedCircuitIdx >= state.circuits.length) state.selectedCircuitIdx = -1;
  map.setTracedCircuit(state.selectedCircuitIdx >= 0 ? state.circuits[state.selectedCircuitIdx] : null);
  if (!state.selection) renderInspector();
  renderActiveEngineeringTabs();
}

function renderActiveEngineeringTabs() {
  renderTracePanel({
    container: el.tabTrace,
    circuits: state.circuits,
    selectedIndex: state.selectedCircuitIdx,
    wavelengthNm: state.wavelengthNm,
    onWavelengthChange: async (wl) => {
      state.wavelengthNm = wl;
      await refreshAnalytics();
    },
    onRefresh: refreshAnalytics,
    onSelectCircuit: (idx) => {
      state.selectedCircuitIdx = state.selectedCircuitIdx === idx ? -1 : idx;
      map.setTracedCircuit(state.selectedCircuitIdx >= 0 ? state.circuits[state.selectedCircuitIdx] : null);
      renderActiveEngineeringTabs();
    },
    onSendToOtdr: (idx) => {
      state.selectedCircuitIdx = idx;
      map.setTracedCircuit(state.circuits[idx]);
      switchTab('otdr');
      renderActiveEngineeringTabs();
    },
  });

  renderOtdrPanel({
    container: el.tabOtdr,
    circuits: state.circuits,
    selectedCircuitIdx: Math.max(0, state.selectedCircuitIdx),
    lastFault: state.lastOtdrFault,
    onLocate: async (circuitIndex, distanceMeters) => {
      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(state.project.id)}/otdr`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ circuitIndex, distanceMeters, wavelengthNm: state.wavelengthNm }),
        });
        const data = await res.json();
        state.lastOtdrFault = data;
        state.selectedCircuitIdx = circuitIndex;
        map.setTracedCircuit(state.circuits[circuitIndex] || null);
        map.setOtdrFault(data.ok ? data : null);
        renderActiveEngineeringTabs();
      } catch (err) {
        state.lastOtdrFault = { ok: false, error: err.message };
        renderActiveEngineeringTabs();
      }
    },
    onClear: () => {
      state.lastOtdrFault = null;
      map.setOtdrFault(null);
      renderActiveEngineeringTabs();
    },
  });

  renderAuditPanel({
    container: el.tabAudit,
    audit: state.audit,
    onRefresh: refreshAnalytics,
    onFocusIssue: (issue) => {
      if (issue.targetKind === 'node') {
        const n = state.project.nodes.find((x) => x.id === issue.targetId);
        if (n) {
          state.selection = { kind: 'node', id: n.id };
          map.setSelection(state.selection);
          map.panTo(n.coord, 17.2);
          switchTab('inspector');
          renderInspector();
        }
      } else if (issue.targetKind === 'cable') {
        const c = state.project.cables.find((x) => x.id === issue.targetId);
        if (c && c.coords?.length) {
          state.selection = { kind: 'cable', id: c.id };
          map.setSelection(state.selection);
          map.panTo(c.coords[Math.floor(c.coords.length / 2)], 17);
          switchTab('inspector');
          renderInspector();
        }
      }
    },
  });

  renderBomPanel({
    container: el.tabBom,
    project: state.project,
    bom: state.bom,
    onOpenCatalog: () => {
      openCatalogModal({
        dialogEl: el.catalogDialog,
        bodyEl: el.catalogBody,
        project: state.project,
        onSave: () => {
          pushUndoSnapshot();
          commitProjectChange({ skipHistory: true });
        },
      });
    },
  });
}

function renderInspector() {
  const c = el.tabInspector;
  if (!state.project) return;

  if (!state.selection) {
    const p = state.project;
    const totalFiberM = Math.round(
      p.cables.filter((x) => x.type !== 'DUCT').reduce((s, x) => s + polylineLengthMeters(x.coords), 0),
    );
    const passCount = state.circuits.filter((x) => x.budgetStatus === 'PASS').length;
    const auditScore = state.audit ? `${state.audit.score}/100` : '...';
    c.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">${esc(p.name)}</h3>
          <span class="badge badge-status">${esc(p.workOrderCode || 'WO')}</span>
        </div>
        <p class="muted">${esc(p.description || 'Klik node atau kabel untuk edit belokan (vertex), rack ISP, penampang duct, atau splice.')}</p>
        <div class="kpi-grid">
          <div class="kpi"><div class="kpi-label">Total Node</div><div class="kpi-val">${p.nodes.length}</div></div>
          <div class="kpi"><div class="kpi-label">Kabel Fisik</div><div class="kpi-val">${totalFiberM} m</div></div>
          <div class="kpi"><div class="kpi-label">Sirkuit PASS</div><div class="kpi-val" style="color:#34d399;">${passCount}/${state.circuits.length}</div></div>
          <div class="kpi"><div class="kpi-label">Skor Audit QA</div><div class="kpi-val">${auditScore}</div></div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Daftar Aset Jaringan</h3>
          <span class="muted">${p.nodes.length} node</span>
        </div>
        <div class="asset-list" id="quick-asset-list"></div>
      </div>
    `;

    const list = c.querySelector('#quick-asset-list');
    for (const node of p.nodes) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'asset-item';
      btn.innerHTML = `<span class="dot dot-${node.type.toLowerCase()}"></span><strong>${esc(node.code)}</strong><span class="muted">${esc(node.type)}</span><span class="asset-meta">${esc(node.status || 'PLANNING')}</span>`;
      btn.addEventListener('click', () => {
        state.selection = { kind: 'node', id: node.id };
        map.setSelection(state.selection);
        map.panTo(node.coord, 17);
        renderInspector();
      });
      list.append(btn);
    }
    return;
  }

  if (state.selection.kind === 'node') {
    const node = state.project.nodes.find((n) => n.id === state.selection.id);
    if (!node) {
      state.selection = null;
      return renderInspector();
    }
    const spliceCount = state.project.splices.filter((s) => s.nodeId === node.id).length;
    const splitterCount = state.project.splitters.filter((s) => s.nodeId === node.id).length;
    const canSplice = ['OLT', 'ODC', 'CLOSURE', 'ODP', 'ONT'].includes(node.type);
    const connectedDuct = state.project.cables.find(
      (x) => x.type === 'DUCT' && (x.fromNodeId === node.id || x.toNodeId === node.id || x.coords?.some((pt) => haversineMeters(pt, node.coord) < 5)),
    );
    const photos = Array.isArray(node.photos) ? node.photos : [];

    c.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div style="display:flex;align-items:center;gap:7px;">
            <span class="dot dot-${node.type.toLowerCase()}"></span>
            <h3 class="card-title">${esc(node.code)}</h3>
          </div>
          <span class="badge badge-accent">${esc(node.type)}</span>
        </div>

        <div class="form-row-2">
          ${canSplice ? `<button id="btn-open-splice" class="btn btn-accent btn-sm" type="button">Matrix Splice (${spliceCount})</button>` : ''}
          ${node.type === 'OLT' ? `<button id="btn-open-isp" class="btn btn-sm" type="button">Rack ISP / ODF</button>` : ''}
          ${canSplice && node.type !== 'OLT' ? `<button id="btn-trace-node" class="btn btn-sm" type="button">Trace Sirkuit</button>` : ''}
          ${node.type === 'MANHOLE' && connectedDuct ? `<button id="btn-open-duct-mh" class="btn btn-accent btn-sm tool-span-2" type="button">Penampang Duct (${esc(connectedDuct.code)})</button>` : ''}
        </div>

        <form id="node-edit-form" class="form-stack">
          <div class="form-row-2">
            <label class="field"><span>Kode Aset</span><input name="code" value="${esc(node.code)}" required /></label>
            <label class="field">
              <span>Status Work Order</span>
              <select name="status">
                <option value="PLANNING" ${node.status === 'PLANNING' ? 'selected' : ''}>PLANNING</option>
                <option value="CONSTRUCTION" ${node.status === 'CONSTRUCTION' ? 'selected' : ''}>CONSTRUCTION</option>
                <option value="AS-BUILT" ${node.status === 'AS-BUILT' ? 'selected' : ''}>AS-BUILT</option>
              </select>
            </label>
          </div>
          <label class="field"><span>Nama / Lokasi</span><input name="name" value="${esc(node.name)}" required /></label>
          <div class="form-row-2">
            <label class="field"><span>Latitude</span><input name="lat" type="number" step="0.000001" value="${node.coord[1]}" /></label>
            <label class="field"><span>Longitude</span><input name="lng" type="number" step="0.000001" value="${node.coord[0]}" /></label>
          </div>
          ${node.type === 'OLT' ? `
            <div class="form-row-2">
              <label class="field"><span>Tx Power (dBm)</span><input name="txPowerDbm" type="number" step="0.1" value="${node.props?.txPowerDbm ?? 5.0}" /></label>
              <label class="field"><span>Jumlah PON Port</span><input name="ponPorts" type="number" min="1" max="32" value="${node.props?.ponPorts ?? 8}" /></label>
            </div>
          ` : ''}
          ${node.type === 'ONT' ? `
            <label class="field"><span>Sensitivitas Min Rx (dBm)</span><input name="rxThresholdDbm" type="number" step="0.5" value="${node.props?.rxThresholdDbm ?? -27.0}" /></label>
          ` : ''}
          ${node.type === 'POLE' ? `
            <label class="field"><span>Tinggi Tiang (meter)</span><input name="heightM" type="number" min="5" max="15" value="${node.props?.heightM ?? 7}" /></label>
          ` : ''}
          <label class="field"><span>Catatan Engineering</span><textarea name="notes" rows="2">${esc(node.notes || '')}</textarea></label>
          <div class="muted mono" style="font-size:11px;">Splitter di node: ${splitterCount} · Splice aktif: ${spliceCount}</div>
          <div class="form-row-2">
            <button class="btn btn-accent" type="submit">Simpan Perubahan</button>
            <button id="btn-del-node" class="btn btn-danger" type="button" ${canEditGeometry() ? '' : 'disabled'}>Hapus Node</button>
          </div>
        </form>
      </div>

      <!-- Field Survey Photo Attachments -->
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Foto Survei Lapangan (${photos.length})</h3>
        </div>
        ${photos.length ? `
          <div class="photo-grid">
            ${photos.map((ph) => `
              <div class="photo-card">
                <a href="${esc(ph.url)}" target="_blank" rel="noopener"><img src="${esc(ph.url)}" alt="${esc(ph.caption || node.code)}" /></a>
                <div class="photo-cap">${esc(ph.caption || 'Foto survei')}</div>
              </div>
            `).join('')}
          </div>
        ` : '<p class="muted">Belum ada foto lokasi. Unggah foto tiang/ODP/manhole dari lapangan.</p>'}
        <div style="display:flex;flex-direction:column;gap:6px;">
          <input id="photo-caption" type="text" placeholder="Keterangan foto (mis. Tampak depan ODP)..." />
          <div style="display:flex;gap:6px;">
            <input id="photo-file" type="file" accept="image/png,image/jpeg,image/webp" style="flex:1;" />
            <button id="btn-upload-photo" class="btn btn-sm btn-accent" type="button">Unggah</button>
          </div>
          <span id="photo-status" class="muted"></span>
        </div>
      </div>
    `;

    c.querySelector('#btn-open-splice')?.addEventListener('click', () => {
      openSpliceModal({
        dialogEl: el.spliceDialog,
        titleEl: el.spliceTitle,
        subEl: el.spliceSub,
        bodyEl: el.spliceBody,
        project: state.project,
        nodeId: node.id,
        onChange: () => {
          commitProjectChange();
          renderInspector();
        },
      });
    });

    c.querySelector('#btn-open-isp')?.addEventListener('click', () => {
      openIspRackModal({
        dialogEl: el.ispDialog,
        titleEl: el.ispTitle,
        subEl: el.ispSub,
        bodyEl: el.ispBody,
        project: state.project,
        nodeId: node.id,
        onChange: () => {
          commitProjectChange();
          renderInspector();
        },
      });
    });

    c.querySelector('#btn-open-duct-mh')?.addEventListener('click', () => {
      openDuctModal({
        dialogEl: el.ductDialog,
        titleEl: el.ductTitle,
        subEl: el.ductSub,
        bodyEl: el.ductBody,
        project: state.project,
        ductCableId: connectedDuct.id,
        onChange: () => {
          commitProjectChange();
          renderInspector();
        },
      });
    });

    c.querySelector('#btn-trace-node')?.addEventListener('click', async () => {
      await refreshAnalytics();
      const idx = state.circuits.findIndex((x) => x.endNodeId === node.id || x.nodeIds.includes(node.id));
      state.selectedCircuitIdx = idx >= 0 ? idx : 0;
      map.setTracedCircuit(state.circuits[state.selectedCircuitIdx] || null);
      switchTab('trace');
      renderActiveEngineeringTabs();
    });

    c.querySelector('#btn-upload-photo')?.addEventListener('click', async () => {
      const file = c.querySelector('#photo-file').files?.[0];
      const cap = c.querySelector('#photo-caption').value.trim();
      const st = c.querySelector('#photo-status');
      if (!file) { st.textContent = 'Pilih file gambar terlebih dahulu.'; return; }
      st.textContent = 'Mengunggah foto...';
      try {
        const dataUrl = await fileToDataUrl(file);
        const uploaded = await api(`/api/projects/${encodeURIComponent(state.project.id)}/photos`, {
          method: 'POST',
          body: JSON.stringify({ nodeId: node.id, caption: cap, dataUrl }),
        });
        node.photos = Array.isArray(node.photos) ? [...node.photos, uploaded] : [uploaded];
        renderInspector();
      } catch (err) {
        st.textContent = `Gagal unggah: ${err.message}`;
      }
    });

    c.querySelector('#node-edit-form').addEventListener('submit', (e) => {
      e.preventDefault();
      pushUndoSnapshot();
      const fd = new FormData(e.target);
      node.code = String(fd.get('code')).trim() || node.code;
      node.name = String(fd.get('name')).trim() || node.name;
      node.status = String(fd.get('status'));
      node.notes = String(fd.get('notes') || '');
      const newLat = Number(fd.get('lat'));
      const newLng = Number(fd.get('lng'));
      if (canEditGeometry() && Number.isFinite(newLat) && Number.isFinite(newLng)) {
        const prev = [...node.coord];
        node.coord = [round6(newLng), round6(newLat)];
        dragSnapshotTaken = true;
        map.cb.onMoveNodeLive(node.id, prev, node.coord);
        dragSnapshotTaken = false;
      }
      node.props = node.props || {};
      if (fd.has('txPowerDbm')) node.props.txPowerDbm = Number(fd.get('txPowerDbm'));
      if (fd.has('ponPorts')) node.props.ponPorts = Number(fd.get('ponPorts'));
      if (fd.has('rxThresholdDbm')) node.props.rxThresholdDbm = Number(fd.get('rxThresholdDbm'));
      if (fd.has('heightM')) node.props.heightM = Number(fd.get('heightM'));
      commitProjectChange({ skipHistory: true });
      renderInspector();
    });

    c.querySelector('#btn-del-node').addEventListener('click', () => {
      if (!canEditGeometry()) return;
      pushUndoSnapshot();
      state.project.nodes = state.project.nodes.filter((n) => n.id !== node.id);
      state.project.splitters = state.project.splitters.filter((s) => s.nodeId !== node.id);
      state.project.splices = state.project.splices.filter((s) => s.nodeId !== node.id);
      for (const cab of state.project.cables) {
        if (cab.fromNodeId === node.id) cab.fromNodeId = null;
        if (cab.toNodeId === node.id) cab.toNodeId = null;
      }
      state.selection = null;
      map.setSelection(null);
      commitProjectChange({ skipHistory: true });
      renderInspector();
    });
    return;
  }

  if (state.selection.kind === 'cable') {
    const cable = state.project.cables.find((x) => x.id === state.selection.id);
    if (!cable) {
      state.selection = null;
      return renderInspector();
    }
    const physM = polylineLengthMeters(cable.coords);
    const slackPct = cable.slackPct ?? 10;
    const optM = Math.round(physM * (1 + slackPct / 100) * 100) / 100;
    const loss1490 = Math.round(((optM / 1000) * 0.25) * 1000) / 1000;
    const fromN = state.project.nodes.find((n) => n.id === cable.fromNodeId);
    const toN = state.project.nodes.find((n) => n.id === cable.toNodeId);
    const ductOcc = cable.type === 'DUCT'
      ? (Array.isArray(cable.props?.wayAssignments) ? cable.props.wayAssignments.filter(Boolean).length : Number(cable.props?.occupiedWays || 0))
      : 0;

    c.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">${esc(cable.code)}</h3>
          <span class="badge badge-accent">${esc(cable.type)}</span>
        </div>

        ${cable.type === 'DUCT' ? `
          <button id="btn-open-duct" class="btn btn-accent btn-sm" type="button">Buka Penampang Duct (${ductOcc}/${cable.cores} Terisi)</button>
        ` : ''}

        <div class="kpi-grid">
          <div class="kpi"><div class="kpi-label">Panjang Fisik</div><div class="kpi-val">${physM} m</div></div>
          <div class="kpi"><div class="kpi-label">Optik (+${slackPct}%)</div><div class="kpi-val">${optM} m</div></div>
        </div>
        <div class="muted mono" style="font-size:11px;">
          ${cable.type !== 'DUCT' ? `Redaman 1490nm: <strong>${loss1490} dB</strong> · ` : ''}Koneksi: ${esc(fromN?.code || 'Bebas')} → ${esc(toN?.code || 'Bebas')} · ${cable.coords.length} titik belokan
        </div>
        <p class="muted" style="font-size:11px;">Tip CAD: seret titik putih untuk mengubah jalur, seret titik biru muda di tengah untuk menambah belokan, klik-kanan titik tengah untuk menghapus belokan.</p>

        <form id="cable-edit-form" class="form-stack">
          <div class="form-row-2">
            <label class="field"><span>Kode Kabel</span><input name="code" value="${esc(cable.code)}" required /></label>
            <label class="field">
              <span>${cable.type === 'DUCT' ? 'Jumlah Sub-Duct' : 'Kapasitas Core'}</span>
              <select name="cores">
                ${(cable.type === 'DUCT' ? [2, 4, 6, 8] : [1, 2, 4, 6, 12, 24, 48, 96, 144]).map((n) => `<option value="${n}" ${Number(cable.cores) === n ? 'selected' : ''}>${n}${cable.type === 'DUCT' ? '-Way' : ' Core'}</option>`).join('')}
              </select>
            </label>
          </div>
          <label class="field"><span>Nama / Uraian</span><input name="name" value="${esc(cable.name)}" required /></label>
          <div class="form-row-2">
            <label class="field">
              <span>Mode Instalasi</span>
              <select name="installMode">
                <option value="AERIAL" ${cable.installMode === 'AERIAL' ? 'selected' : ''}>AERIAL (Udara)</option>
                <option value="UNDERGROUND" ${cable.installMode === 'UNDERGROUND' ? 'selected' : ''}>UNDERGROUND (Duct)</option>
              </select>
            </label>
            <label class="field"><span>Slack (%)</span><input name="slackPct" type="number" min="0" max="50" step="1" value="${slackPct}" /></label>
          </div>
          <label class="field">
            <span>Status Work Order</span>
            <select name="status">
              <option value="PLANNING" ${cable.status === 'PLANNING' ? 'selected' : ''}>PLANNING</option>
              <option value="CONSTRUCTION" ${cable.status === 'CONSTRUCTION' ? 'selected' : ''}>CONSTRUCTION</option>
              <option value="AS-BUILT" ${cable.status === 'AS-BUILT' ? 'selected' : ''}>AS-BUILT</option>
            </select>
          </label>
          <label class="field"><span>Catatan</span><textarea name="notes" rows="2">${esc(cable.notes || '')}</textarea></label>
          <div class="form-row-2">
            <button class="btn btn-accent" type="submit">Simpan</button>
            <button id="btn-del-cable" class="btn btn-danger" type="button" ${canEditGeometry() ? '' : 'disabled'}>Hapus Kabel</button>
          </div>
        </form>
      </div>
    `;

    c.querySelector('#btn-open-duct')?.addEventListener('click', () => {
      openDuctModal({
        dialogEl: el.ductDialog,
        titleEl: el.ductTitle,
        subEl: el.ductSub,
        bodyEl: el.ductBody,
        project: state.project,
        ductCableId: cable.id,
        onChange: () => {
          commitProjectChange();
          renderInspector();
        },
      });
    });

    c.querySelector('#cable-edit-form').addEventListener('submit', (e) => {
      e.preventDefault();
      pushUndoSnapshot();
      const fd = new FormData(e.target);
      cable.code = String(fd.get('code')).trim() || cable.code;
      cable.name = String(fd.get('name')).trim() || cable.name;
      cable.cores = Number(fd.get('cores')) || cable.cores;
      cable.installMode = String(fd.get('installMode'));
      cable.slackPct = Number(fd.get('slackPct'));
      cable.status = String(fd.get('status'));
      cable.notes = String(fd.get('notes') || '');
      commitProjectChange({ skipHistory: true });
      renderInspector();
    });

    c.querySelector('#btn-del-cable').addEventListener('click', () => {
      if (!canEditGeometry()) return;
      pushUndoSnapshot();
      state.project.cables = state.project.cables.filter((x) => x.id !== cable.id);
      state.project.splices = state.project.splices.filter(
        (sp) => sp.a?.cableId !== cable.id && sp.b?.cableId !== cable.id,
      );
      state.selection = null;
      map.setSelection(null);
      commitProjectChange({ skipHistory: true });
      renderInspector();
    });
  }
}

function bindSearchBar() {
  let geoTimer = null;

  const renderHits = (hits) => {
    if (!hits.length) {
      el.searchResults.hidden = true;
      el.searchResults.innerHTML = '';
      return;
    }
    el.searchResults.innerHTML = '';
    for (const h of hits) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'search-hit';
      btn.innerHTML = `<strong>${esc(h.title)}</strong><span class="muted">${esc(h.sub)}</span>`;
      btn.addEventListener('click', () => {
        map.panTo(h.coord, h.zoom || 17);
        if (h.select) {
          state.selection = h.select;
          map.setSelection(h.select);
          switchTab('inspector');
          renderInspector();
        }
        el.searchResults.hidden = true;
      });
      el.searchResults.append(btn);
    }
    el.searchResults.hidden = false;
  };

  el.searchInput.addEventListener('input', () => {
    const q = el.searchInput.value.trim();
    clearTimeout(geoTimer);
    if (!q) return renderHits([]);

    const hits = [];

    // 1. Direct "lat, lng" coordinates
    const coordMatch = q.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (coordMatch) {
      const lat = Number(coordMatch[1]);
      const lng = Number(coordMatch[2]);
      if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        hits.push({ title: `Lompat ke Koordinat`, sub: `Lat ${lat}, Lng ${lng}`, coord: [lng, lat], zoom: 17.5 });
      }
    }

    // 2. Local project assets
    const low = q.toLowerCase();
    for (const n of state.project?.nodes || []) {
      if (n.code.toLowerCase().includes(low) || n.name.toLowerCase().includes(low)) {
        hits.push({
          title: `${n.code} — ${n.name}`,
          sub: `Aset Proyek (${n.type})`,
          coord: n.coord,
          zoom: 17.5,
          select: { kind: 'node', id: n.id },
        });
      }
    }
    renderHits(hits.slice(0, 6));

    // 3. Online OSM Nominatim place search (debounced)
    if (q.length >= 3 && !coordMatch) {
      geoTimer = setTimeout(async () => {
        try {
          const res = await fetch(
            `https://nominatim.openstreetmap.org/search?format=json&limit=4&q=${encodeURIComponent(q)}`,
          );
          if (!res.ok) return;
          const places = await res.json();
          const combined = [
            ...hits.slice(0, 3),
            ...places.map((pl) => ({
              title: pl.display_name.split(',')[0],
              sub: pl.display_name,
              coord: [Number(pl.lon), Number(pl.lat)],
              zoom: 16.5,
            })),
          ];
          renderHits(combined);
        } catch {
          // Offline — local hits remain visible
        }
      }, 420);
    }
  });

  document.addEventListener('click', (e) => {
    if (!document.getElementById('map-search-wrap').contains(e.target)) {
      el.searchResults.hidden = true;
    }
  });
}

function setActiveTool(tool) {
  map.setTool(tool);
  document.querySelectorAll('.tool-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tool === tool);
  });

  if (tool === 'select') {
    el.toolBanner.textContent = 'Mode Pilih · Klik kabel untuk edit belokan (vertex), seret node untuk geser, scroll untuk zoom.';
  } else if (tool === 'measure') {
    el.toolBanner.textContent = 'Mode Ukur Jarak · Klik titik-titik di peta · Double-klik / Esc untuk selesai.';
  } else if (tool === 'coverage') {
    el.toolBanner.textContent = 'Cek Coverage Sales · Klik lokasi rumah calon pelanggan di peta untuk cek ODP terdekat & booking port.';
  } else if (tool.startsWith('node:')) {
    el.toolBanner.textContent = `Tambah ${tool.split(':')[1]} · Klik lokasi di peta untuk menempatkan aset · Esc untuk batal.`;
  } else if (tool.startsWith('cable:')) {
    const [, t, c] = tool.split(':');
    el.toolBanner.textContent = `Tarik ${t} (${c}${t === 'DUCT' ? '-Way' : 'F'})${map.autoRoute ? ' [Ikut Jalan]' : ''} · Klik node awal (snap otomatis) lalu tujuan · Double-klik untuk selesai.`;
  }
}

function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll('.tab-btn').forEach((b) => {
    const active = b.dataset.tab === tabName;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.tab-pane').forEach((p) => {
    p.classList.toggle('active', p.id === `tab-${tabName}`);
  });
}

function updateLayerCounts() {
  if (!state.project) return;
  const counts = { DUCT: 0, FEEDER: 0, DISTRIBUTION: 0, DROP: 0, FACILITIES: 0, EQUIPMENT: 0 };
  for (const c of state.project.cables) {
    if (counts[c.type] !== undefined) counts[c.type]++;
  }
  for (const n of state.project.nodes) {
    if (n.type === 'POLE' || n.type === 'MANHOLE') counts.FACILITIES++;
    else counts.EQUIPMENT++;
  }
  for (const [k, v] of Object.entries(counts)) {
    const node = document.getElementById(`cnt-${k}`);
    if (node) node.textContent = String(v);
  }
}

function bindStaticControls() {
  // Responsive Drawer & Sidebar Toggles (zero map squeezing on split-screen / tablet / mobile)
  const workspaceEl = document.querySelector('.workspace');
  const leftPanel = document.querySelector('.sidebar-left');
  const rightPanel = document.querySelector('.sidebar-right');
  const backdrop = document.getElementById('drawer-backdrop');
  const isCompactViewport = () => window.innerWidth <= 1024;

  const closeDrawers = () => {
    leftPanel.classList.remove('drawer-open');
    rightPanel.classList.remove('drawer-open');
    backdrop.hidden = true;
  };

  document.getElementById('btn-toggle-left').addEventListener('click', () => {
    if (isCompactViewport()) {
      const open = leftPanel.classList.toggle('drawer-open');
      rightPanel.classList.remove('drawer-open');
      backdrop.hidden = !open;
    } else {
      workspaceEl.classList.toggle('hide-left');
      setTimeout(() => map.scheduleRender(), 190);
    }
  });

  document.getElementById('btn-toggle-right').addEventListener('click', () => {
    if (isCompactViewport()) {
      const open = rightPanel.classList.toggle('drawer-open');
      leftPanel.classList.remove('drawer-open');
      backdrop.hidden = !open;
    } else {
      workspaceEl.classList.toggle('hide-right');
      setTimeout(() => map.scheduleRender(), 190);
    }
  });

  backdrop.addEventListener('click', closeDrawers);

  document.querySelectorAll('.tool-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      setActiveTool(btn.dataset.tool);
      if (isCompactViewport()) closeDrawers();
    });
  });

  document.getElementById('toggle-autoroute').addEventListener('change', (e) => {
    map.setAutoRoute(e.target.checked);
    setActiveTool(map.tool);
  });

  document.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
      map.setBasemap(btn.dataset.basemap);
    });
  });

  document.querySelectorAll('#layer-controls input[type="checkbox"]').forEach((cb) => {
    cb.addEventListener('change', () => map.setLayerVisible(cb.dataset.layer, cb.checked));
  });

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  el.projectSelect.addEventListener('change', () => {
    if (el.projectSelect.value === '__NEW__') {
      if (state.project) el.projectSelect.value = state.project.id;
      el.newProjDialog.showModal();
      return;
    }
    loadProject(el.projectSelect.value);
  });

  // Enterprise Suite Modals (Phases 2-6)
  el.btnSuiteTeam.addEventListener('click', () => {
    openTeamWorkflowModal({
      dialogEl: el.suiteDialog,
      titleEl: el.suiteTitle,
      subEl: el.suiteSub,
      bodyEl: el.suiteBody,
      api,
      state,
      onUserChanged: (user) => {
        state.user = user;
        syncUserUi();
        if (!canEditGeometry()) setActiveTool('select');
        renderInspector();
      },
      onProjectUpdated: () => syncUserUi(),
    });
  });

  document.getElementById('btn-suite-field').addEventListener('click', () => {
    openFieldSurveyModal({
      dialogEl: el.suiteDialog,
      titleEl: el.suiteTitle,
      subEl: el.suiteSub,
      bodyEl: el.suiteBody,
      state,
      map,
      onAddNode: (type, coord, notes) => {
        pushUndoSnapshot();
        const count = state.project.nodes.filter((n) => n.type === type).length + 1;
        const prefix = { OLT: 'OLT', ODC: 'ODC', CLOSURE: 'JC', ODP: 'ODP', POLE: 'T', MANHOLE: 'MH', ONT: 'HP' }[type] || type;
        state.project.nodes.push({
          id: `n-fld-${Date.now()}-${count}`,
          type,
          code: `${prefix}-F${String(count).padStart(2, '0')}`,
          name: `Survei ${type} #${count}`,
          status: 'AS-BUILT',
          coord: [round6(coord[0]), round6(coord[1])],
          props: defaultNodeProps(type),
          photos: [],
          notes: notes || 'Dicatat dari Mode Lapangan GPS.',
        });
        commitProjectChange({ skipHistory: true });
        renderInspector();
      },
      onSelectNode: (node) => {
        state.selection = { kind: 'node', id: node.id };
        map.setSelection(state.selection);
        map.panTo(node.coord, 17.5);
        switchTab('inspector');
        renderInspector();
      },
    });
  });

  document.getElementById('btn-suite-auto').addEventListener('click', () => {
    openAutoDesignModal({
      dialogEl: el.suiteDialog,
      titleEl: el.suiteTitle,
      subEl: el.suiteSub,
      bodyEl: el.suiteBody,
      api,
      state,
      onProjectReplaced: handleReplacedProject,
    });
  });

  document.getElementById('btn-suite-noc').addEventListener('click', () => {
    openNocCoverageModal({
      dialogEl: el.suiteDialog,
      titleEl: el.suiteTitle,
      subEl: el.suiteSub,
      bodyEl: el.suiteBody,
      api,
      state,
      map,
      onProjectReplaced: handleReplacedProject,
      onPickCoverageOnMap: () => setActiveTool('coverage'),
    });
  });

  document.getElementById('btn-suite-rf').addEventListener('click', () => {
    openRfPoleModal({
      dialogEl: el.suiteDialog,
      titleEl: el.suiteTitle,
      subEl: el.suiteSub,
      bodyEl: el.suiteBody,
      api,
      state,
    });
  });

  el.btnUndo.addEventListener('click', performUndo);
  el.btnRedo.addEventListener('click', performRedo);

  document.getElementById('btn-new-project').addEventListener('click', () => el.newProjDialog.showModal());
  document.getElementById('btn-reset-demo').addEventListener('click', async () => {
    await api('/api/projects/demo/reset', { method: 'POST' });
    await loadProjectList();
    await loadProject('demo-ftth-kemang');
  });
  document.getElementById('btn-quick-trace').addEventListener('click', async () => {
    switchTab('trace');
    if (window.innerWidth <= 1024) {
      document.querySelector('.sidebar-right')?.classList.add('drawer-open');
      document.querySelector('.sidebar-left')?.classList.remove('drawer-open');
      const bd = document.getElementById('drawer-backdrop');
      if (bd) bd.hidden = false;
    }
    await refreshAnalytics();
    if (state.circuits.length > 0 && state.selectedCircuitIdx < 0) {
      state.selectedCircuitIdx = 0;
      map.setTracedCircuit(state.circuits[0]);
      renderActiveEngineeringTabs();
    }
  });
  document.getElementById('btn-print-modal').addEventListener('click', () => {
    openPrintSheetModal({
      dialogEl: el.printDialog,
      bodyEl: el.printBody,
      printRootEl: el.printRoot,
      project: state.project,
      bom: state.bom,
      mapEngine: map,
      role: state.role,
    });
  });
  document.getElementById('btn-do-print').addEventListener('click', () => {
    el.printDialog.close();
    setTimeout(() => window.print(), 120);
  });
  document.getElementById('btn-export-modal').addEventListener('click', () => {
    openExportModal({
      dialogEl: el.exportDialog,
      bodyEl: el.exportBody,
      project: state.project,
      onImportGeoJson: importGeoJsonIntoProject,
    });
  });
  document.getElementById('btn-theme-toggle').addEventListener('click', () => {
    const html = document.documentElement;
    html.dataset.theme = html.dataset.theme === 'dark' ? 'light' : 'dark';
  });

  document.getElementById('btn-zoom-in').addEventListener('click', () => map.zoomBy(0.8));
  document.getElementById('btn-zoom-out').addEventListener('click', () => map.zoomBy(-0.8));
  document.getElementById('btn-fit-bounds').addEventListener('click', () => map.fitBounds());

  document.querySelectorAll('[data-close-dialog]').forEach((btn) => {
    btn.addEventListener('click', () => document.getElementById(btn.dataset.closeDialog)?.close());
  });
  document.querySelectorAll('dialog.modal').forEach((dlg) => {
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) dlg.close();
    });
  });

  // New Project Modal: custom location search, Google Maps Lat,Lng paste, preset sync, map center & GPS
  const npPreset = document.getElementById('new-proj-preset');
  const npLat = document.getElementById('new-proj-lat');
  const npLng = document.getElementById('new-proj-lng');
  const npQuery = document.getElementById('new-proj-loc-query');
  const npResults = document.getElementById('new-proj-loc-results');
  const npStatus = document.getElementById('new-proj-loc-status');

  npPreset.addEventListener('change', () => {
    const [pLng, pLat] = npPreset.value.split(',').map(Number);
    npLat.value = pLat.toFixed(6);
    npLng.value = pLng.toFixed(6);
    npStatus.textContent = `Koordinat disetel ke ${npPreset.options[npPreset.selectedIndex].text}.`;
  });

  // Auto-split when user pastes "lat, lng" directly from Google Maps into Latitude box
  npLat.addEventListener('input', () => {
    const m = npLat.value.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (m) {
      npLat.value = m[1];
      npLng.value = m[2];
      npStatus.textContent = `Koordinat Google Maps terdeteksi: Lat ${m[1]}, Lng ${m[2]}.`;
    }
  });

  document.getElementById('btn-new-proj-mapcenter').addEventListener('click', () => {
    npLat.value = map.center[1].toFixed(6);
    npLng.value = map.center[0].toFixed(6);
    npStatus.textContent = `Menggunakan posisi tengah peta saat ini (${npLat.value}, ${npLng.value}).`;
  });

  document.getElementById('btn-new-proj-gps').addEventListener('click', () => {
    if (!navigator.geolocation) { npStatus.textContent = 'Browser tidak mendukung GPS.'; return; }
    npStatus.textContent = 'Mengambil koordinat GPS...';
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        npLat.value = pos.coords.latitude.toFixed(6);
        npLng.value = pos.coords.longitude.toFixed(6);
        npStatus.textContent = `GPS ditemukan: ${npLat.value}, ${npLng.value}.`;
      },
      (err) => { npStatus.textContent = `Gagal ambil GPS: ${err.message}`; },
      { enableHighAccuracy: true, timeout: 6000 },
    );
  });

  const runNewProjectLocationSearch = async () => {
    const q = npQuery.value.trim();
    if (!q) return;
    // Allow direct "lat, lng" search too
    const cm = q.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (cm) {
      npLat.value = cm[1];
      npLng.value = cm[2];
      npResults.hidden = true;
      npStatus.textContent = `Koordinat disetel ke Lat ${cm[1]}, Lng ${cm[2]}.`;
      return;
    }
    npStatus.textContent = `Mencari "${q}"...`;
    try {
      const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(q)}`);
      const places = await res.json();
      if (!places.length) {
        npResults.hidden = true;
        npStatus.textContent = `Lokasi "${q}" tidak ditemukan. Coba tambah nama kota/kabupaten atau tempel koordinat Google Maps.`;
        return;
      }
      npResults.innerHTML = '';
      for (const pl of places) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'search-hit';
        btn.innerHTML = `<strong>${esc(pl.display_name.split(',')[0])}</strong><span class="muted">${esc(pl.display_name)}</span>`;
        btn.addEventListener('click', () => {
          npLat.value = Number(pl.lat).toFixed(6);
          npLng.value = Number(pl.lon).toFixed(6);
          npQuery.value = pl.display_name.split(',').slice(0, 2).join(',');
          npResults.hidden = true;
          npStatus.textContent = `Lokasi dipilih: ${pl.display_name.split(',').slice(0, 2).join(',')} (${npLat.value}, ${npLng.value}).`;
        });
        npResults.append(btn);
      }
      npResults.hidden = false;
      npStatus.textContent = `Ditemukan ${places.length} lokasi — klik salah satu hasil di atas.`;
    } catch {
      npStatus.textContent = 'Pencarian online gagal (offline). Gunakan preset kota atau ketik koordinat Lat, Lng manual.';
    }
  };

  document.getElementById('btn-new-proj-search').addEventListener('click', runNewProjectLocationSearch);
  npQuery.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      runNewProjectLocationSearch();
    }
  });

  el.newProjForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const lat = Number(String(fd.get('lat')).replace(',', '.'));
    const lng = Number(String(fd.get('lng')).replace(',', '.'));
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      npStatus.textContent = 'Koordinat Latitude/Longitude tidak valid.';
      return;
    }
    const created = await api('/api/projects', {
      method: 'POST',
      body: JSON.stringify({
        name: String(fd.get('name')).trim(),
        workOrderCode: String(fd.get('workOrderCode')).trim() || undefined,
        nodes: [
          {
            id: `n-olt-${Date.now()}`,
            type: 'OLT',
            code: 'OLT-01',
            name: 'POP Utama',
            status: 'PLANNING',
            coord: [round6(lng), round6(lat)],
            props: defaultNodeProps('OLT'),
            photos: [],
            notes: 'Titik awal desain jaringan.',
          },
        ],
      }),
    });
    el.newProjDialog.close();
    el.newProjForm.reset();
    npResults.hidden = true;
    await loadProjectList();
    await loadProject(created.id);
  });

  window.addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea, select')) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) performRedo();
      else performUndo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      performRedo();
      return;
    }
    if (e.key === 'v' || e.key === 'V') setActiveTool('select');
    if (e.key === 'm' || e.key === 'M') setActiveTool('measure');
    if (e.key === 'f' || e.key === 'F') map.fitBounds();
  });
}

function importGeoJsonIntoProject(geo) {
  pushUndoSnapshot();
  const features = Array.isArray(geo?.features) ? geo.features : [];
  let nodesAdded = 0;
  let cablesAdded = 0;
  for (const f of features) {
    const geom = f?.geometry;
    const p = f?.properties || {};
    if (geom?.type === 'Point' && Array.isArray(geom.coordinates)) {
      const nodeType = ['OLT', 'ODC', 'CLOSURE', 'ODP', 'POLE', 'MANHOLE', 'ONT'].includes(p.nodeType)
        ? p.nodeType
        : 'POLE';
      state.project.nodes.push({
        id: `imp-n-${Date.now()}-${nodesAdded}`,
        type: nodeType,
        code: p.code || `IMP-${nodesAdded + 1}`,
        name: p.name || `Imported ${nodeType}`,
        status: p.status || 'PLANNING',
        coord: [round6(geom.coordinates[0]), round6(geom.coordinates[1])],
        props: defaultNodeProps(nodeType),
        photos: [],
        notes: p.notes || 'Imported via GeoJSON',
      });
      nodesAdded++;
    } else if (geom?.type === 'LineString' && Array.isArray(geom.coordinates) && geom.coordinates.length >= 2) {
      const cableType = ['FEEDER', 'DISTRIBUTION', 'DROP', 'DUCT'].includes(p.cableType)
        ? p.cableType
        : 'DISTRIBUTION';
      state.project.cables.push({
        id: `imp-c-${Date.now()}-${cablesAdded}`,
        type: cableType,
        code: p.code || `IMP-C-${cablesAdded + 1}`,
        name: p.name || `Imported ${cableType}`,
        cores: Number(p.cores) || 12,
        installMode: p.installMode || 'AERIAL',
        slackPct: Number(p.slackPct) || 10,
        status: p.status || 'PLANNING',
        fromNodeId: null,
        toNodeId: null,
        coords: geom.coordinates.map(([lng, lat]) => [round6(lng), round6(lat)]),
        props: {},
        notes: p.notes || 'Imported via GeoJSON',
      });
      cablesAdded++;
    }
  }
  commitProjectChange({ skipHistory: true });
  map.fitBounds();
  renderInspector();
  return { nodes: nodesAdded, cables: cablesAdded };
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Gagal membaca file gambar'));
    reader.readAsDataURL(file);
  });
}

function round6(n) { return Math.round(n * 1e6) / 1e6; }
function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

init();
