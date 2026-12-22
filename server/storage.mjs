import { mkdir, readdir, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_CATALOG } from './telecom-engine.mjs';

// shortcut: JSON file store per project for zero-setup MVP; swap to db/postgis_schema.sql in Phase 2 for multi-user + QGIS sync.
export class ProjectStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
  }

  async init() {
    await mkdir(this.dataDir, { recursive: true });
    const files = await this.list();
    if (files.length === 0) {
      await this.save(createDemoProject());
    }
  }

  filePath(id) {
    const safe = String(id).replace(/[^a-zA-Z0-9_-]/g, '');
    if (!safe) throw new Error('Invalid project id');
    return path.join(this.dataDir, `${safe}.json`);
  }

  async list() {
    const entries = await readdir(this.dataDir);
    const summaries = [];
    for (const file of entries) {
      if (!file.endsWith('.json')) continue;
      try {
        const raw = await readFile(path.join(this.dataDir, file), 'utf8');
        const p = JSON.parse(raw);
        summaries.push({
          id: p.id,
          name: p.name,
          workOrderCode: p.workOrderCode || '',
          updatedAt: p.updatedAt,
          nodeCount: (p.nodes || []).length,
          cableCount: (p.cables || []).length,
        });
      } catch {
        // Ignore malformed files in data directory
      }
    }
    summaries.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    return summaries;
  }

  async get(id) {
    const raw = await readFile(this.filePath(id), 'utf8');
    return JSON.parse(raw);
  }

  async save(project) {
    const normalized = {
      ...project,
      workflowState: project.workflowState || 'DRAFT',
      activityLog: Array.isArray(project.activityLog) ? project.activityLog.slice(-100) : [],
      nocTelemetry: project.nocTelemetry && typeof project.nocTelemetry === 'object' ? project.nocTelemetry : {},
      catalog: {
        ...DEFAULT_CATALOG,
        ...(project.catalog || {}),
        unitPrices: { ...DEFAULT_CATALOG.unitPrices, ...(project.catalog?.unitPrices || {}) },
      },
      nodes: Array.isArray(project.nodes) ? project.nodes : [],
      cables: Array.isArray(project.cables) ? project.cables : [],
      splitters: Array.isArray(project.splitters) ? project.splitters : [],
      splices: Array.isArray(project.splices) ? project.splices : [],
      updatedAt: new Date().toISOString(),
    };
    const dest = this.filePath(normalized.id);
    const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, JSON.stringify(normalized, null, 2), 'utf8');
    await rename(tmp, dest);
    return normalized;
  }

  async delete(id) {
    await unlink(this.filePath(id));
  }
}

export function createDemoProject() {
  return {
    id: 'demo-ftth-kemang',
    name: 'FTTH Cluster Kemang — Jakarta Selatan',
    description: 'Desain contoh jaringan FTTH (OLT → Feeder 48F Duct → ODC 1:4 → Distribusi 24F/12F Aerial → ODP 1:8 → Drop 1F → ONT).',
    workOrderCode: 'WO-FTTH-KMG-2026-01',
    workflowState: 'IN_REVIEW',
    activityLog: [
      {
        at: new Date().toISOString(),
        user: 'drafter',
        role: 'DRAFTER',
        action: 'CREATE',
        note: 'Desain awal FTTH Cluster Kemang (4 ONT, 3 ODP, 1 ODC, 1 OLT) siap ditinjau.',
      },
    ],
    nocTelemetry: {},
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    catalog: structuredClone(DEFAULT_CATALOG),
    nodes: [
      {
        id: 'n-olt-1',
        type: 'OLT',
        code: 'OLT-KMG-01',
        name: 'POP Kemang Central Office',
        status: 'AS-BUILT',
        coord: [106.8112, -6.2618],
        props: {
          txPowerDbm: 5.0,
          ponPorts: 8,
          rackUnit: 'Rack A1 / 42U',
          rackEquipment: [
            { id: 'eq-1', uStart: 40, uHeight: 2, kind: 'ROUTER', name: 'Core Metro Router MX-204', status: 'ACTIVE' },
            { id: 'eq-2', uStart: 34, uHeight: 6, kind: 'OLT', name: 'GPON OLT MA5800-X7 (8 PON)', status: 'ACTIVE' },
            { id: 'eq-3', uStart: 30, uHeight: 4, kind: 'ODF', name: 'ODF-01 Feeder 48-Core (SC/APC)', status: 'ACTIVE' },
            { id: 'eq-4', uStart: 24, uHeight: 3, kind: 'RECTIFIER', name: 'DC Rectifier 48V + Battery Backup', status: 'ACTIVE' },
          ],
        },
        photos: [],
        notes: 'GPON OLT Class B+ aktif, terhubung ke ODF-01.',
      },
      {
        id: 'n-mh-1',
        type: 'MANHOLE',
        code: 'MH-KMG-01',
        name: 'Manhole Jl. Kemang Raya Utara',
        status: 'AS-BUILT',
        coord: [106.8124, -6.2616],
        props: { ducts: 4, occupiedDucts: 1 },
        notes: 'HDPE 4-way duct, 1 sub-duct terisi feeder.',
      },
      {
        id: 'n-odc-1',
        type: 'ODC',
        code: 'ODC-KMG-01',
        name: 'ODC Kemang Barat (FDT-144)',
        status: 'CONSTRUCTION',
        coord: [106.8136, -6.2611],
        props: { capacityCores: 144 },
        notes: 'Splitter stage-1 (1:4) melayani 3 klaster ODP.',
      },
      {
        id: 'n-pole-1',
        type: 'POLE',
        code: 'T-01',
        name: 'Tiang Beton 9m #01',
        status: 'CONSTRUCTION',
        coord: [106.8144, -6.2606],
        props: { heightM: 9 },
        notes: '',
      },
      {
        id: 'n-jc-1',
        type: 'CLOSURE',
        code: 'JC-KMG-01',
        name: 'Joint Closure Cabang Timur',
        status: 'CONSTRUCTION',
        coord: [106.8152, -6.2602],
        props: { capacityCores: 48 },
        notes: 'Cabang distribusi 24F ke ODP-01 & ODP-02.',
      },
      {
        id: 'n-pole-2',
        type: 'POLE',
        code: 'T-02',
        name: 'Tiang Beton 7m #02',
        status: 'PLANNING',
        coord: [106.8159, -6.2597],
        props: { heightM: 7 },
        notes: '',
      },
      {
        id: 'n-odp-1',
        type: 'ODP',
        code: 'ODP-KMG-01',
        name: 'ODP Gang Mawar A',
        status: 'PLANNING',
        coord: [106.8165, -6.2594],
        props: { capacityPorts: 8 },
        notes: 'Splitter 1:8 aerial di tiang sudut.',
      },
      {
        id: 'n-odp-2',
        type: 'ODP',
        code: 'ODP-KMG-02',
        name: 'ODP Gang Melati B',
        status: 'PLANNING',
        coord: [106.8157, -6.2614],
        props: { capacityPorts: 8 },
        notes: 'Splitter 1:8 melayani blok selatan.',
      },
      {
        id: 'n-odp-3',
        type: 'ODP',
        code: 'ODP-KMG-03',
        name: 'ODP Kemang Timur C',
        status: 'PLANNING',
        coord: [106.8138, -6.2625],
        props: { capacityPorts: 8 },
        notes: 'Splitter 1:8 cabang langsung dari ODC.',
      },
      {
        id: 'n-ont-1',
        type: 'ONT',
        code: 'ONT-101',
        name: 'Pelanggan — Rumah Jl. Mawar No. 12',
        status: 'PLANNING',
        coord: [106.8171, -6.2591],
        props: { rxThresholdDbm: -27.0, planMbps: 100 },
        notes: 'Drop aerial 1F.',
      },
      {
        id: 'n-ont-2',
        type: 'ONT',
        code: 'ONT-102',
        name: 'Pelanggan — Rumah Jl. Mawar No. 18',
        status: 'PLANNING',
        coord: [106.8169, -6.2598],
        props: { rxThresholdDbm: -27.0, planMbps: 150 },
        notes: 'Drop aerial 1F.',
      },
      {
        id: 'n-ont-3',
        type: 'ONT',
        code: 'ONT-201',
        name: 'Pelanggan — Ruko Melati No. 5',
        status: 'PLANNING',
        coord: [106.8163, -6.2618],
        props: { rxThresholdDbm: -27.0, planMbps: 200 },
        notes: 'Drop bisnis 1F.',
      },
      {
        id: 'n-ont-4',
        type: 'ONT',
        code: 'ONT-301',
        name: 'Pelanggan — Kemang Residence B3',
        status: 'PLANNING',
        coord: [106.8143, -6.2630],
        props: { rxThresholdDbm: -27.0, planMbps: 300 },
        notes: 'Drop aerial 1F.',
      },
    ],
    cables: [
      {
        id: 'c-duct-1',
        type: 'DUCT',
        code: 'DUCT-KMG-01',
        name: 'Conduit HDPE 4-Way OLT → ODC',
        cores: 4,
        installMode: 'UNDERGROUND',
        slackPct: 3,
        status: 'AS-BUILT',
        fromNodeId: 'n-olt-1',
        toNodeId: 'n-odc-1',
        coords: [
          [106.8112, -6.2618],
          [106.8124, -6.2616],
          [106.8136, -6.2611],
        ],
        props: {
          occupiedWays: 1,
          wayAssignments: [
            { way: 1, cableId: 'c-fdr-1', subductColor: '#2563eb', label: 'FDR-KMG-48F-01' },
            null,
            null,
            null,
          ],
        },
        notes: 'Okupansi 1/4 pipa (25%).',
      },
      {
        id: 'c-fdr-1',
        type: 'FEEDER',
        code: 'FDR-KMG-48F-01',
        name: 'Kabel Feeder 48F OLT → ODC',
        cores: 48,
        installMode: 'UNDERGROUND',
        slackPct: 12,
        status: 'AS-BUILT',
        fromNodeId: 'n-olt-1',
        toNodeId: 'n-odc-1',
        coords: [
          [106.8112, -6.2618],
          [106.8124, -6.2616],
          [106.8136, -6.2611],
        ],
        notes: 'Masuk dalam DUCT-KMG-01 Sub-duct #1.',
      },
      {
        id: 'c-dist-1',
        type: 'DISTRIBUTION',
        code: 'DST-KMG-24F-01',
        name: 'Distribusi 24F ODC → JC-01',
        cores: 24,
        installMode: 'AERIAL',
        slackPct: 10,
        status: 'CONSTRUCTION',
        fromNodeId: 'n-odc-1',
        toNodeId: 'n-jc-1',
        coords: [
          [106.8136, -6.2611],
          [106.8144, -6.2606],
          [106.8152, -6.2602],
        ],
        notes: 'Bentangan aerial lewat Tiang T-01.',
      },
      {
        id: 'c-dist-2',
        type: 'DISTRIBUTION',
        code: 'DST-KMG-12F-02',
        name: 'Distribusi 12F JC-01 → ODP-01',
        cores: 12,
        installMode: 'AERIAL',
        slackPct: 10,
        status: 'PLANNING',
        fromNodeId: 'n-jc-1',
        toNodeId: 'n-odp-1',
        coords: [
          [106.8152, -6.2602],
          [106.8159, -6.2597],
          [106.8165, -6.2594],
        ],
        notes: 'Lewat Tiang T-02.',
      },
      {
        id: 'c-dist-3',
        type: 'DISTRIBUTION',
        code: 'DST-KMG-12F-03',
        name: 'Distribusi 12F JC-01 → ODP-02',
        cores: 12,
        installMode: 'AERIAL',
        slackPct: 10,
        status: 'PLANNING',
        fromNodeId: 'n-jc-1',
        toNodeId: 'n-odp-2',
        coords: [
          [106.8152, -6.2602],
          [106.8155, -6.2608],
          [106.8157, -6.2614],
        ],
        notes: '',
      },
      {
        id: 'c-dist-4',
        type: 'DISTRIBUTION',
        code: 'DST-KMG-12F-04',
        name: 'Distribusi 12F ODC → ODP-03',
        cores: 12,
        installMode: 'AERIAL',
        slackPct: 10,
        status: 'PLANNING',
        fromNodeId: 'n-odc-1',
        toNodeId: 'n-odp-3',
        coords: [
          [106.8136, -6.2611],
          [106.8137, -6.2618],
          [106.8138, -6.2625],
        ],
        notes: '',
      },
      {
        id: 'c-drop-1',
        type: 'DROP',
        code: 'DRP-101',
        name: 'Drop 1F ODP-01 → ONT-101',
        cores: 1,
        installMode: 'AERIAL',
        slackPct: 15,
        status: 'PLANNING',
        fromNodeId: 'n-odp-1',
        toNodeId: 'n-ont-1',
        coords: [
          [106.8165, -6.2594],
          [106.8171, -6.2591],
        ],
        notes: '',
      },
      {
        id: 'c-drop-2',
        type: 'DROP',
        code: 'DRP-102',
        name: 'Drop 1F ODP-01 → ONT-102',
        cores: 1,
        installMode: 'AERIAL',
        slackPct: 15,
        status: 'PLANNING',
        fromNodeId: 'n-odp-1',
        toNodeId: 'n-ont-2',
        coords: [
          [106.8165, -6.2594],
          [106.8169, -6.2598],
        ],
        notes: '',
      },
      {
        id: 'c-drop-3',
        type: 'DROP',
        code: 'DRP-201',
        name: 'Drop 1F ODP-02 → ONT-201',
        cores: 1,
        installMode: 'AERIAL',
        slackPct: 15,
        status: 'PLANNING',
        fromNodeId: 'n-odp-2',
        toNodeId: 'n-ont-3',
        coords: [
          [106.8157, -6.2614],
          [106.8163, -6.2618],
        ],
        notes: '',
      },
      {
        id: 'c-drop-4',
        type: 'DROP',
        code: 'DRP-301',
        name: 'Drop 1F ODP-03 → ONT-301',
        cores: 1,
        installMode: 'AERIAL',
        slackPct: 15,
        status: 'PLANNING',
        fromNodeId: 'n-odp-3',
        toNodeId: 'n-ont-4',
        coords: [
          [106.8138, -6.2625],
          [106.8143, -6.2630],
        ],
        notes: '',
      },
    ],
    splitters: [
      { id: 'spl-odc-1', nodeId: 'n-odc-1', name: 'SPL-ODC-1 (1:4)', ratio: '1:4', lossDb: 7.2 },
      { id: 'spl-odp-1', nodeId: 'n-odp-1', name: 'SPL-ODP-01 (1:8)', ratio: '1:8', lossDb: 10.5 },
      { id: 'spl-odp-2', nodeId: 'n-odp-2', name: 'SPL-ODP-02 (1:8)', ratio: '1:8', lossDb: 10.5 },
      { id: 'spl-odp-3', nodeId: 'n-odp-3', name: 'SPL-ODP-03 (1:8)', ratio: '1:8', lossDb: 10.5 },
    ],
    splices: [
      // OLT PON Port 1 -> Feeder Core 1 (Patch Connector)
      {
        id: 'sp-olt-1',
        nodeId: 'n-olt-1',
        a: { kind: 'olt_port', nodeId: 'n-olt-1', port: 1 },
        b: { kind: 'cable', cableId: 'c-fdr-1', core: 1 },
        type: 'CONNECTOR',
        lossDb: 0.3,
      },
      // ODC: Feeder Core 1 -> Splitter 1:4 Input
      {
        id: 'sp-odc-in',
        nodeId: 'n-odc-1',
        a: { kind: 'cable', cableId: 'c-fdr-1', core: 1 },
        b: { kind: 'splitter_in', splitterId: 'spl-odc-1' },
        type: 'FUSION',
        lossDb: 0.05,
      },
      // ODC: Splitter Out 1 -> Dist-1 Core 1 (for ODP-01)
      {
        id: 'sp-odc-out1',
        nodeId: 'n-odc-1',
        a: { kind: 'splitter_out', splitterId: 'spl-odc-1', port: 1 },
        b: { kind: 'cable', cableId: 'c-dist-1', core: 1 },
        type: 'CONNECTOR',
        lossDb: 0.3,
      },
      // ODC: Splitter Out 2 -> Dist-1 Core 2 (for ODP-02)
      {
        id: 'sp-odc-out2',
        nodeId: 'n-odc-1',
        a: { kind: 'splitter_out', splitterId: 'spl-odc-1', port: 2 },
        b: { kind: 'cable', cableId: 'c-dist-1', core: 2 },
        type: 'CONNECTOR',
        lossDb: 0.3,
      },
      // ODC: Splitter Out 3 -> Dist-4 Core 1 (direct to ODP-03)
      {
        id: 'sp-odc-out3',
        nodeId: 'n-odc-1',
        a: { kind: 'splitter_out', splitterId: 'spl-odc-1', port: 3 },
        b: { kind: 'cable', cableId: 'c-dist-4', core: 1 },
        type: 'CONNECTOR',
        lossDb: 0.3,
      },
      // Joint Closure JC-01: Dist-1 Core 1 -> Dist-2 Core 1; Dist-1 Core 2 -> Dist-3 Core 1
      {
        id: 'sp-jc-1',
        nodeId: 'n-jc-1',
        a: { kind: 'cable', cableId: 'c-dist-1', core: 1 },
        b: { kind: 'cable', cableId: 'c-dist-2', core: 1 },
        type: 'FUSION',
        lossDb: 0.05,
      },
      {
        id: 'sp-jc-2',
        nodeId: 'n-jc-1',
        a: { kind: 'cable', cableId: 'c-dist-1', core: 2 },
        b: { kind: 'cable', cableId: 'c-dist-3', core: 1 },
        type: 'FUSION',
        lossDb: 0.05,
      },
      // ODP-01: Dist-2 Core 1 -> Splitter 1:8 -> Drop-1 & Drop-2
      {
        id: 'sp-odp1-in',
        nodeId: 'n-odp-1',
        a: { kind: 'cable', cableId: 'c-dist-2', core: 1 },
        b: { kind: 'splitter_in', splitterId: 'spl-odp-1' },
        type: 'FUSION',
        lossDb: 0.05,
      },
      {
        id: 'sp-odp1-o1',
        nodeId: 'n-odp-1',
        a: { kind: 'splitter_out', splitterId: 'spl-odp-1', port: 1 },
        b: { kind: 'cable', cableId: 'c-drop-1', core: 1 },
        type: 'CONNECTOR',
        lossDb: 0.3,
      },
      {
        id: 'sp-odp1-o2',
        nodeId: 'n-odp-1',
        a: { kind: 'splitter_out', splitterId: 'spl-odp-1', port: 2 },
        b: { kind: 'cable', cableId: 'c-drop-2', core: 1 },
        type: 'CONNECTOR',
        lossDb: 0.3,
      },
      // ODP-02: Dist-3 Core 1 -> Splitter 1:8 -> Drop-3
      {
        id: 'sp-odp2-in',
        nodeId: 'n-odp-2',
        a: { kind: 'cable', cableId: 'c-dist-3', core: 1 },
        b: { kind: 'splitter_in', splitterId: 'spl-odp-2' },
        type: 'FUSION',
        lossDb: 0.05,
      },
      {
        id: 'sp-odp2-o1',
        nodeId: 'n-odp-2',
        a: { kind: 'splitter_out', splitterId: 'spl-odp-2', port: 1 },
        b: { kind: 'cable', cableId: 'c-drop-3', core: 1 },
        type: 'CONNECTOR',
        lossDb: 0.3,
      },
      // ODP-03: Dist-4 Core 1 -> Splitter 1:8 -> Drop-4
      {
        id: 'sp-odp3-in',
        nodeId: 'n-odp-3',
        a: { kind: 'cable', cableId: 'c-dist-4', core: 1 },
        b: { kind: 'splitter_in', splitterId: 'spl-odp-3' },
        type: 'FUSION',
        lossDb: 0.05,
      },
      {
        id: 'sp-odp3-o1',
        nodeId: 'n-odp-3',
        a: { kind: 'splitter_out', splitterId: 'spl-odp-3', port: 1 },
        b: { kind: 'cable', cableId: 'c-drop-4', core: 1 },
        type: 'CONNECTOR',
        lossDb: 0.3,
      },
      // ONT Terminations (Drop Core 1 -> ONT Optical Receiver)
      {
        id: 'sp-ont-1',
        nodeId: 'n-ont-1',
        a: { kind: 'cable', cableId: 'c-drop-1', core: 1 },
        b: { kind: 'ont_port', nodeId: 'n-ont-1' },
        type: 'CONNECTOR',
        lossDb: 0.3,
      },
      {
        id: 'sp-ont-2',
        nodeId: 'n-ont-2',
        a: { kind: 'cable', cableId: 'c-drop-2', core: 1 },
        b: { kind: 'ont_port', nodeId: 'n-ont-2' },
        type: 'CONNECTOR',
        lossDb: 0.3,
      },
      {
        id: 'sp-ont-3',
        nodeId: 'n-ont-3',
        a: { kind: 'cable', cableId: 'c-drop-3', core: 1 },
        b: { kind: 'ont_port', nodeId: 'n-ont-3' },
        type: 'CONNECTOR',
        lossDb: 0.3,
      },
      {
        id: 'sp-ont-4',
        nodeId: 'n-ont-4',
        a: { kind: 'cable', cableId: 'c-drop-4', core: 1 },
        b: { kind: 'ont_port', nodeId: 'n-ont-4' },
        type: 'CONNECTOR',
        lossDb: 0.3,
      },
    ],
  };
}
