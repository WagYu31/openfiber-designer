// Advanced Telecom Engineering Engines — Phases 4, 5, and 6:
// - Phase 4: Algorithmic Auto-FTTH Network Design (Clustering ODP/ODC/Cables/Splices) + ROI/Payback Simulator
// - Phase 5: Live NOC Monitoring & Mass-Outage Root Cause Analysis + Sales Coverage Checker & Port Booking
// - Phase 6: Coax/HFC RF Cascade Calculator (dBmV) + Aerial Pole Structural Load, Catenary Sag & Elevation Clearance

import {
  SPLITTER_LOSS_DB,
  haversineMeters,
  polylineLengthMeters,
  splitterPortCount,
  traceFromOlt,
  computeBom,
} from './telecom-engine.mjs';

// ============================================================================
// PHASE 4: ALGORITHMIC AUTO-DESIGN FTTH & ROI SCENARIO SIMULATOR
// ============================================================================

export function generateSampleHomepasses(centerCoord, count = 16) {
  const [cLng, cLat] = centerCoord;
  const homes = [];
  const cols = Math.ceil(Math.sqrt(count));
  const spacingLng = 0.00042; // ~46 m
  const spacingLat = 0.00038; // ~42 m
  for (let i = 0; i < count; i++) {
    const r = Math.floor(i / cols);
    const col = i % cols;
    const jitterLng = ((i * 37) % 11 - 5) * 0.000018;
    const jitterLat = ((i * 53) % 11 - 5) * 0.000018;
    homes.push({
      id: `n-hp-${Date.now()}-${i + 1}`,
      type: 'ONT',
      code: `HP-${String(i + 1).padStart(3, '0')}`,
      name: `Homepass Blok ${String.fromCharCode(65 + r)}-${col + 1}`,
      status: 'PLANNING',
      coord: [
        round6(cLng + (col - cols / 2 + 0.5) * spacingLng + jitterLng),
        round6(cLat + (r - Math.ceil(count / cols) / 2 + 0.5) * spacingLat + jitterLat),
      ],
      props: { rxThresholdDbm: -27.0, planMbps: 100 },
      photos: [],
      notes: 'Titik homepass untuk Auto-Design.',
    });
  }
  return homes;
}

// Greedy geographic clustering of points into groups of size <= maxPerCluster within maxRadiusM
function clusterPoints(points, maxPerCluster, maxRadiusM) {
  const remaining = [...points];
  const clusters = [];

  while (remaining.length > 0) {
    // Seed cluster with northernmost/westernmost remaining point for deterministic tidy layout
    remaining.sort((a, b) => (a.coord[1] - b.coord[1]) || (a.coord[0] - b.coord[0]));
    const seed = remaining.shift();
    const group = [seed];

    // Sort remaining by distance to seed
    const candidates = remaining
      .map((p) => ({ p, d: haversineMeters(seed.coord, p.coord) }))
      .filter((x) => x.d <= maxRadiusM * 1.8)
      .sort((a, b) => a.d - b.d);

    for (const cand of candidates) {
      if (group.length >= maxPerCluster) break;
      const idx = remaining.indexOf(cand.p);
      if (idx !== -1) {
        group.push(cand.p);
        remaining.splice(idx, 1);
      }
    }

    const avgLng = group.reduce((s, p) => s + p.coord[0], 0) / group.length;
    const avgLat = group.reduce((s, p) => s + p.coord[1], 0) / group.length;
    clusters.push({
      centroid: [round6(avgLng), round6(avgLat)],
      members: group,
    });
  }

  return clusters;
}

export function autoDesignFtth(
  project,
  {
    odpRatio = '1:8',
    odcRatio = '1:4',
    maxDropMeters = 120,
    installMode = 'AERIAL',
    generateIfEmpty = false,
    homepassCount = 16,
  } = {},
) {
  const next = structuredClone(project);
  next.nodes = next.nodes || [];
  next.cables = next.cables || [];
  next.splitters = next.splitters || [];
  next.splices = next.splices || [];

  // Ensure at least one OLT exists
  let olt = next.nodes.find((n) => n.type === 'OLT');
  if (!olt) {
    olt = {
      id: `n-olt-auto-${Date.now()}`,
      type: 'OLT',
      code: 'OLT-AUTO-01',
      name: 'POP Auto-Design',
      status: 'PLANNING',
      coord: [106.8112, -6.2618],
      props: { txPowerDbm: 5.0, ponPorts: 8, rackUnit: 'Rack A1 / 42U' },
      photos: [],
      notes: 'Dibuat oleh Auto-Design FTTH.',
    };
    next.nodes.push(olt);
  }

  // Find ONTs not yet connected to any cable
  const connectedNodeIds = new Set();
  for (const c of next.cables) {
    if (c.fromNodeId) connectedNodeIds.add(c.fromNodeId);
    if (c.toNodeId) connectedNodeIds.add(c.toNodeId);
  }

  let unservedOnts = next.nodes.filter((n) => n.type === 'ONT' && !connectedNodeIds.has(n.id));
  if (unservedOnts.length === 0 && generateIfEmpty) {
    const sampleCenter = [olt.coord[0] + 0.0028, olt.coord[1] + 0.0014];
    const generated = generateSampleHomepasses(sampleCenter, homepassCount);
    next.nodes.push(...generated);
    unservedOnts = generated;
  }

  if (unservedOnts.length === 0) {
    return {
      ok: false,
      error: 'Tidak ada titik ONT / Homepass bebas yang perlu didesain. Tambah titik ONT dulu atau centang "Buat Homepass Contoh".',
    };
  }

  const odpMax = splitterPortCount(odpRatio);
  const odcMax = splitterPortCount(odcRatio);
  const ts = Date.now();
  const created = { odcs: 0, odps: 0, cables: 0, splices: 0, homepasses: unservedOnts.length };

  // 1. Cluster Homepasses into ODPs
  const odpClusters = clusterPoints(unservedOnts, odpMax, maxDropMeters);
  const odpNodes = [];
  const existingOdpCount = next.nodes.filter((n) => n.type === 'ODP').length;

  odpClusters.forEach((cl, idx) => {
    const num = existingOdpCount + idx + 1;
    const odpId = `n-odp-auto-${ts}-${num}`;
    const splId = `spl-odp-auto-${ts}-${num}`;
    const odp = {
      id: odpId,
      type: 'ODP',
      code: `ODP-AUTO-${String(num).padStart(2, '0')}`,
      name: `ODP Auto Cluster #${num} (${cl.members.length}/${odpMax} HP)`,
      status: 'PLANNING',
      coord: cl.centroid,
      props: { capacityPorts: odpMax },
      photos: [],
      notes: 'Penempatan otomatis berdasarkan centroid cluster homepass.',
    };
    next.nodes.push(odp);
    next.splitters.push({
      id: splId,
      nodeId: odpId,
      name: `SPL-${odp.code} (${odpRatio})`,
      ratio: odpRatio,
      lossDb: SPLITTER_LOSS_DB[odpRatio] ?? 10.5,
    });
    created.odps++;

    // Draw Drop 1F cable & wire splitter out -> drop -> ont_port for every homepass
    cl.members.forEach((hp, pIdx) => {
      const dropId = `c-drp-auto-${ts}-${num}-${pIdx + 1}`;
      next.cables.push({
        id: dropId,
        type: 'DROP',
        code: `DRP-${odp.code}-${pIdx + 1}`,
        name: `Drop 1F ${odp.code} → ${hp.code}`,
        cores: 1,
        installMode,
        slackPct: 15,
        status: 'PLANNING',
        fromNodeId: odpId,
        toNodeId: hp.id,
        coords: [odp.coord, hp.coord],
        props: {},
        notes: 'Auto-Design Drop.',
      });
      next.splices.push(
        {
          id: `sp-auto-odp-${ts}-${num}-${pIdx + 1}`,
          nodeId: odpId,
          a: { kind: 'splitter_out', splitterId: splId, port: pIdx + 1 },
          b: { kind: 'cable', cableId: dropId, core: 1 },
          type: 'CONNECTOR',
          lossDb: 0.3,
        },
        {
          id: `sp-auto-ont-${ts}-${num}-${pIdx + 1}`,
          nodeId: hp.id,
          a: { kind: 'cable', cableId: dropId, core: 1 },
          b: { kind: 'ont_port', nodeId: hp.id },
          type: 'CONNECTOR',
          lossDb: 0.3,
        },
      );
      created.cables++;
      created.splices += 2;
    });

    odpNodes.push({ node: odp, splitterId: splId });
  });

  // 2. Cluster ODPs into ODCs
  const odcClusters = clusterPoints(
    odpNodes.map((o) => ({ coord: o.node.coord, ref: o })),
    odcMax,
    600,
  );
  const existingOdcCount = next.nodes.filter((n) => n.type === 'ODC').length;

  // Find next free OLT PON port
  const usedPonPorts = new Set(
    next.splices
      .filter((s) => s.nodeId === olt.id)
      .map((s) => (s.a?.kind === 'olt_port' ? s.a.port : s.b?.kind === 'olt_port' ? s.b.port : null))
      .filter(Boolean),
  );
  let nextPon = 1;
  const pickPon = () => {
    while (usedPonPorts.has(nextPon)) nextPon++;
    usedPonPorts.add(nextPon);
    if (nextPon > (olt.props?.ponPorts || 8)) {
      olt.props = { ...(olt.props || {}), ponPorts: nextPon };
    }
    return nextPon;
  };

  odcClusters.forEach((cl, idx) => {
    const num = existingOdcCount + idx + 1;
    const odcId = `n-odc-auto-${ts}-${num}`;
    const odcSplId = `spl-odc-auto-${ts}-${num}`;
    // Place ODC slightly pulled toward the OLT for shorter Feeder
    const odcCoord = [
      round6(cl.centroid[0] * 0.78 + olt.coord[0] * 0.22),
      round6(cl.centroid[1] * 0.78 + olt.coord[1] * 0.22),
    ];
    const odc = {
      id: odcId,
      type: 'ODC',
      code: `ODC-AUTO-${String(num).padStart(2, '0')}`,
      name: `ODC Auto Area #${num}`,
      status: 'PLANNING',
      coord: odcCoord,
      props: { capacityCores: 144 },
      photos: [],
      notes: 'Auto-Design FDT Cabinet.',
    };
    next.nodes.push(odc);
    next.splitters.push({
      id: odcSplId,
      nodeId: odcId,
      name: `SPL-${odc.code} (${odcRatio})`,
      ratio: odcRatio,
      lossDb: SPLITTER_LOSS_DB[odcRatio] ?? 7.2,
    });
    created.odcs++;

    // Feeder 48F OLT -> ODC
    const fdrId = `c-fdr-auto-${ts}-${num}`;
    const ponPort = pickPon();
    next.cables.push({
      id: fdrId,
      type: 'FEEDER',
      code: `FDR-AUTO-48F-${num}`,
      name: `Feeder 48F ${olt.code} → ${odc.code}`,
      cores: 48,
      installMode,
      slackPct: 12,
      status: 'PLANNING',
      fromNodeId: olt.id,
      toNodeId: odcId,
      coords: [olt.coord, odcCoord],
      props: {},
      notes: 'Auto-Design Feeder.',
    });
    created.cables++;

    if (installMode === 'UNDERGROUND') {
      next.cables.push({
        id: `c-duct-auto-${ts}-${num}`,
        type: 'DUCT',
        code: `DUCT-AUTO-4W-${num}`,
        name: `Conduit HDPE 4-Way ${olt.code} → ${odc.code}`,
        cores: 4,
        installMode: 'UNDERGROUND',
        slackPct: 3,
        status: 'PLANNING',
        fromNodeId: olt.id,
        toNodeId: odcId,
        coords: [olt.coord, odcCoord],
        props: {
          occupiedWays: 1,
          wayAssignments: [{ way: 1, cableId: fdrId, subductColor: '#2563eb', label: `FDR-AUTO-48F-${num}` }, null, null, null],
        },
        notes: 'Auto-Design Duct.',
      });
      created.cables++;
    }

    next.splices.push(
      {
        id: `sp-auto-olt-${ts}-${num}`,
        nodeId: olt.id,
        a: { kind: 'olt_port', nodeId: olt.id, port: ponPort },
        b: { kind: 'cable', cableId: fdrId, core: 1 },
        type: 'CONNECTOR',
        lossDb: 0.3,
      },
      {
        id: `sp-auto-odc-in-${ts}-${num}`,
        nodeId: odcId,
        a: { kind: 'cable', cableId: fdrId, core: 1 },
        b: { kind: 'splitter_in', splitterId: odcSplId },
        type: 'FUSION',
        lossDb: 0.05,
      },
    );
    created.splices += 2;

    // Distribution 12F ODC -> each ODP
    cl.members.forEach((m, oIdx) => {
      const { node: odp, splitterId: odpSplId } = m.ref;
      const dstId = `c-dst-auto-${ts}-${num}-${oIdx + 1}`;
      next.cables.push({
        id: dstId,
        type: 'DISTRIBUTION',
        code: `DST-AUTO-12F-${num}-${oIdx + 1}`,
        name: `Distribusi 12F ${odc.code} → ${odp.code}`,
        cores: 12,
        installMode,
        slackPct: 10,
        status: 'PLANNING',
        fromNodeId: odcId,
        toNodeId: odp.id,
        coords: [odcCoord, odp.coord],
        props: {},
        notes: 'Auto-Design Distribution.',
      });
      next.splices.push(
        {
          id: `sp-auto-odc-out-${ts}-${num}-${oIdx + 1}`,
          nodeId: odcId,
          a: { kind: 'splitter_out', splitterId: odcSplId, port: oIdx + 1 },
          b: { kind: 'cable', cableId: dstId, core: 1 },
          type: 'CONNECTOR',
          lossDb: 0.3,
        },
        {
          id: `sp-auto-odp-in-${ts}-${num}-${oIdx + 1}`,
          nodeId: odp.id,
          a: { kind: 'cable', cableId: dstId, core: 1 },
          b: { kind: 'splitter_in', splitterId: odpSplId },
          type: 'FUSION',
          lossDb: 0.05,
        },
      );
      created.cables++;
      created.splices += 2;
    });
  });

  const circuits = traceFromOlt(next, olt.id);
  const bom = computeBom(next);
  return {
    ok: true,
    created,
    passedCircuits: circuits.filter((c) => c.budgetStatus === 'PASS').length,
    totalCircuits: circuits.length,
    grandTotalIdr: bom.grandTotal,
    project: next,
  };
}

export function simulateRoiScenarios(project, { arpuIdr = 285000, takeUpPct = 45, opexPct = 28 } = {}) {
  const bom = computeBom(project);
  const totalHomepass = Math.max(1, (project.nodes || []).filter((n) => n.type === 'ONT').length);
  const odpPorts = (project.splitters || [])
    .filter((s) => (project.nodes || []).some((n) => n.id === s.nodeId && n.type === 'ODP'))
    .reduce((sum, s) => sum + splitterPortCount(s.ratio), 0);
  const capacityHomepass = Math.max(totalHomepass, odpPorts);

  const activeSubscribers = Math.max(1, Math.round(capacityHomepass * (takeUpPct / 100)));
  const monthlyRevenue = activeSubscribers * arpuIdr;
  const monthlyNetProfit = Math.max(1, Math.round(monthlyRevenue * (1 - opexPct / 100)));

  const aerialCapex = bom.grandTotal;
  const undergroundCapex = Math.round(bom.grandTotal * 1.48); // Civil trenching + HDPE duct + manhole overhead

  const buildScenario = (label, capex, reliability) => {
    const paybackMonths = round2(capex / monthlyNetProfit);
    const roi3YearPct = round2(((monthlyNetProfit * 36 - capex) / Math.max(1, capex)) * 100);
    return { label, capex, paybackMonths, roi3YearPct, reliability };
  };

  return {
    capacityHomepass,
    activeSubscribers,
    arpuIdr,
    takeUpPct,
    monthlyRevenue,
    monthlyNetProfit,
    scenarios: [
      buildScenario('Skenario A — Aerial (Tiang Udara / Eksisting)', aerialCapex, 'Cepat digelar, CAPEX rendah'),
      buildScenario('Skenario B — Underground (Full Duct HDPE)', undergroundCapex, 'Tahan cuaca/gangguan, CAPEX +48%'),
    ],
  };
}

// ============================================================================
// PHASE 5: LIVE NOC MONITORING, MASS-OUTAGE ROOT CAUSE & SALES COVERAGE
// ============================================================================

export function generateSimulatedTelemetry(project, scenario = 'NORMAL') {
  const telemetry = {};
  const olts = (project.nodes || []).filter((n) => n.type === 'OLT');
  const circuits = olts.flatMap((o) => traceFromOlt(project, o.id));
  const now = new Date().toISOString();

  // Identify a distribution node / ODP to fail for mass-outage simulation
  const firstOdp = (project.nodes || []).find((n) => n.type === 'ODP');
  const firstJc = (project.nodes || []).find((n) => n.type === 'CLOSURE');

  for (const c of circuits) {
    if (c.endNodeType !== 'ONT') continue;
    let status = 'ONLINE';
    let actualRxDbm = round2(c.rxPowerDbm - 0.35);

    if (scenario === 'MASS_ODP' && firstOdp && c.nodeIds.includes(firstOdp.id)) {
      status = 'LOS';
      actualRxDbm = -40.0;
    } else if (scenario === 'MASS_CLOSURE' && firstJc && c.nodeIds.includes(firstJc.id)) {
      status = 'LOS';
      actualRxDbm = -40.0;
    } else if (scenario === 'SINGLE_DROP' && c.endNodeId === circuits[0]?.endNodeId) {
      status = 'LOS';
      actualRxDbm = -40.0;
    } else if (scenario === 'DEGRADED' && c.endNodeId === circuits[0]?.endNodeId) {
      status = 'DEGRADED';
      actualRxDbm = -27.4;
    }

    telemetry[c.endNodeId] = {
      status,
      actualRxDbm,
      tempC: status === 'LOS' ? 0 : 41.5,
      lastSeen: now,
    };
  }
  return telemetry;
}

export function analyzeNocOutage(project, telemetryInput = null) {
  const telemetry = telemetryInput || project.nocTelemetry || {};
  const nodeMap = new Map((project.nodes || []).map((n) => [n.id, n]));
  const olts = (project.nodes || []).filter((n) => n.type === 'OLT');
  const circuits = olts.flatMap((o) => traceFromOlt(project, o.id));

  const ontStates = [];
  const losCircuits = [];

  for (const c of circuits) {
    if (c.endNodeType !== 'ONT') continue;
    const t = telemetry[c.endNodeId] || { status: 'ONLINE', actualRxDbm: c.rxPowerDbm };
    ontStates.push({
      nodeId: c.endNodeId,
      code: c.endNodeCode,
      status: t.status,
      actualRxDbm: t.actualRxDbm,
      expectedRxDbm: c.rxPowerDbm,
      pathNodeIds: c.nodeIds,
      cableIds: c.cableIds,
    });
    if (t.status === 'LOS') losCircuits.push(c);
  }

  let rootCause = null;
  if (losCircuits.length === 1) {
    const lc = losCircuits[0];
    rootCause = {
      type: 'SINGLE_SUBSCRIBER',
      severity: 'WARNING',
      suspectNodeId: lc.endNodeId,
      suspectCode: lc.endNodeCode,
      affectedCount: 1,
      summary: `Gangguan tunggal pada ${lc.endNodeCode} (cek kabel drop terakhir atau adaptor ONT).`,
    };
  } else if (losCircuits.length >= 2) {
    // Deepest common ancestor node across all LOS circuits (excluding OLT unless all OLT customers down)
    const commonNodes = losCircuits[0].nodeIds.filter((nid) =>
      losCircuits.every((c) => c.nodeIds.includes(nid)),
    );
    const deepestId = commonNodes[commonNodes.length - 1] || losCircuits[0].startNodeId;
    const suspect = nodeMap.get(deepestId);
    rootCause = {
      type: 'MASS_OUTAGE',
      severity: 'CRITICAL',
      suspectNodeId: deepestId,
      suspectCode: suspect?.code || deepestId,
      suspectType: suspect?.type || 'NODE',
      affectedCount: losCircuits.length,
      summary: `GANGGUAN MASSAL (${losCircuits.length} ONT LOS bersamaan) — titik dugaan utama: ${suspect?.code || deepestId} (${suspect?.type || 'NODE'}) atau kabel upstream menuju node tersebut!`,
    };
  }

  return {
    onlineCount: ontStates.filter((x) => x.status === 'ONLINE').length,
    degradedCount: ontStates.filter((x) => x.status === 'DEGRADED').length,
    losCount: losCircuits.length,
    ontStates,
    rootCause,
  };
}

export function checkSalesCoverage(project, targetCoord, { maxDropMeters = 150, wavelengthNm = 1490 } = {}) {
  const odps = (project.nodes || []).filter((n) => n.type === 'ODP');
  const olts = (project.nodes || []).filter((n) => n.type === 'OLT');
  const allCircuits = olts.flatMap((o) => traceFromOlt(project, o.id, { wavelengthNm }));

  const candidates = [];
  for (const odp of odps) {
    const distM = round2(haversineMeters(targetCoord, odp.coord));
    const spl = (project.splitters || []).find((s) => s.nodeId === odp.id);
    const totalPorts = spl ? splitterPortCount(spl.ratio) : Number(odp.props?.capacityPorts || 8);

    const usedPorts = new Set();
    if (spl) {
      for (const sp of project.splices || []) {
        if (sp.a?.kind === 'splitter_out' && sp.a.splitterId === spl.id) usedPorts.add(sp.a.port);
        if (sp.b?.kind === 'splitter_out' && sp.b.splitterId === spl.id) usedPorts.add(sp.b.port);
      }
    }
    const freePorts = Math.max(0, totalPorts - usedPorts.size);
    let nextFreePort = null;
    for (let p = 1; p <= totalPorts; p++) {
      if (!usedPorts.has(p)) { nextFreePort = p; break; }
    }

    // Estimate Rx power using any existing circuit passing through this ODP
    const refCircuit = allCircuits.find((c) => c.nodeIds.includes(odp.id));
    const estDropLoss = round2(((distM * 1.15) / 1000) * 0.25 + 0.6); // drop fiber + 2 connectors
    const estRxDbm = refCircuit ? round2(refCircuit.rxPowerDbm - 0.1) : round2(5.0 - 18.5 - estDropLoss);

    candidates.push({
      odpId: odp.id,
      odpCode: odp.code,
      odpName: odp.name,
      odpCoord: odp.coord,
      splitterId: spl?.id || null,
      distanceMeters: distM,
      totalPorts,
      freePorts,
      nextFreePort,
      estimatedRxDbm: estRxDbm,
      covered: distM <= maxDropMeters && freePorts > 0,
    });
  }

  candidates.sort((a, b) => a.distanceMeters - b.distanceMeters);
  const best = candidates.find((c) => c.covered) || candidates[0] || null;
  return {
    covered: Boolean(best?.covered),
    maxDropMeters,
    targetCoord,
    best,
    candidates: candidates.slice(0, 5),
  };
}

export function bookCoverageCustomer(project, { coord, customerName, planMbps = 100, odpId }) {
  const next = structuredClone(project);
  const odp = next.nodes.find((n) => n.id === odpId && n.type === 'ODP');
  if (!odp) return { ok: false, error: 'ODP tidak ditemukan.' };
  const spl = next.splitters.find((s) => s.nodeId === odp.id);
  if (!spl) return { ok: false, error: 'ODP belum memiliki splitter aktif.' };

  const totalPorts = splitterPortCount(spl.ratio);
  const used = new Set();
  for (const sp of next.splices) {
    if (sp.a?.kind === 'splitter_out' && sp.a.splitterId === spl.id) used.add(sp.a.port);
    if (sp.b?.kind === 'splitter_out' && sp.b.splitterId === spl.id) used.add(sp.b.port);
  }
  let freePort = null;
  for (let p = 1; p <= totalPorts; p++) {
    if (!used.has(p)) { freePort = p; break; }
  }
  if (!freePort) return { ok: false, error: `Semua port di ${odp.code} sudah penuh.` };

  const ontNum = next.nodes.filter((n) => n.type === 'ONT').length + 1;
  const ts = Date.now();
  const ontId = `n-ont-bk-${ts}`;
  const dropId = `c-drp-bk-${ts}`;
  const ont = {
    id: ontId,
    type: 'ONT',
    code: `ONT-${String(ontNum + 100)}`,
    name: customerName || `Pelanggan Baru #${ontNum}`,
    status: 'PLANNING',
    coord: [round6(coord[0]), round6(coord[1])],
    props: { rxThresholdDbm: -27.0, planMbps: Number(planMbps) || 100 },
    photos: [],
    notes: `Booking otomatis dari Sales Coverage ke ${odp.code} Port #${freePort}.`,
  };
  next.nodes.push(ont);
  next.cables.push({
    id: dropId,
    type: 'DROP',
    code: `DRP-${ont.code}`,
    name: `Drop 1F ${odp.code} → ${ont.code}`,
    cores: 1,
    installMode: 'AERIAL',
    slackPct: 15,
    status: 'PLANNING',
    fromNodeId: odp.id,
    toNodeId: ontId,
    coords: [odp.coord, ont.coord],
    props: {},
    notes: 'Booking Sales Coverage.',
  });
  next.splices.push(
    {
      id: `sp-bk-odp-${ts}`,
      nodeId: odp.id,
      a: { kind: 'splitter_out', splitterId: spl.id, port: freePort },
      b: { kind: 'cable', cableId: dropId, core: 1 },
      type: 'CONNECTOR',
      lossDb: 0.3,
    },
    {
      id: `sp-bk-ont-${ts}`,
      nodeId: ontId,
      a: { kind: 'cable', cableId: dropId, core: 1 },
      b: { kind: 'ont_port', nodeId: ontId },
      type: 'CONNECTOR',
      lossDb: 0.3,
    },
  );
  return { ok: true, ont, bookedPort: freePort, odpCode: odp.code, project: next };
}

// ============================================================================
// PHASE 6: COAX / HFC RF CASCADE CALCULATOR & POLE LOADING / 3D ELEVATION PROFILE
// ============================================================================

const COAX_ATTEN_DB_PER_100M_750MHZ = {
  'TRUNK_750': 4.1,
  'TRUNK_500': 6.0,
  'RG11': 11.9,
  'RG6': 18.5,
};

export function calculateCoaxRfCascade({ nodeOutputDbmv = 42.0, stages = [] } = {}) {
  let level = Number(nodeOutputDbmv);
  const trace = [{ name: 'Optical Node RF Out', kind: 'NODE', deltaDb: 0, levelDbmv: round2(level) }];

  for (const st of stages) {
    if (st.kind === 'CABLE') {
      const rate = COAX_ATTEN_DB_PER_100M_750MHZ[st.cableSpec] ?? 6.0;
      const loss = round2((Number(st.lengthM || 0) / 100) * rate);
      level = round2(level - loss);
      trace.push({ name: `${st.name || st.cableSpec} (${st.lengthM}m)`, kind: 'CABLE', deltaDb: -loss, levelDbmv: level });
    } else if (st.kind === 'AMPLIFIER') {
      const gain = Number(st.gainDb || 24);
      level = round2(level + gain);
      trace.push({ name: st.name || 'Line Extender Amp', kind: 'AMPLIFIER', deltaDb: +gain, levelDbmv: level });
    } else if (st.kind === 'TAP') {
      const tapVal = Number(st.tapValueDb || 23);
      const thruLoss = Number(st.thruLossDb || 1.5);
      const thruDbmv = round2(level - thruLoss);
      level = round2(level - tapVal);
      trace.push({
        name: `${st.name || 'Multi-Tap'} (-${tapVal}dB tap / -${thruLoss}dB thru)`,
        kind: 'TAP',
        deltaDb: -tapVal,
        levelDbmv: level,
        thruDbmv,
      });
    }
  }

  const finalRx = level;
  // DOCSIS 3.0/3.1 downstream Rx window at subscriber modem: -7 to +15 dBmV (optimal 0 to +10 dBmV)
  let status = 'PASS';
  if (finalRx < -7 || finalRx > 15) status = 'FAIL';
  else if (finalRx < 0 || finalRx > 10) status = 'WARNING';

  return {
    frequencyMhz: 750,
    finalSubscriberDbmv: round2(finalRx),
    docsisWindow: '0 s/d +10 dBmV (batas -7 s/d +15 dBmV)',
    status,
    trace,
  };
}

export function calculatePoleLoadingAndProfile(
  project,
  cableId,
  { poleHeightM = 7.0, attachHeightM = 6.2, tensionN = 1200, windSpeedKmh = 70, cableWeightKgPerM = 0.14 } = {},
) {
  const cable = (project.cables || []).find((c) => c.id === cableId);
  if (!cable || !cable.coords || cable.coords.length < 2) {
    return { ok: false, error: 'Kabel tidak ditemukan atau tidak memiliki geometri.' };
  }

  const g = 9.81;
  const wPerM = cableWeightKgPerM * g; // N/m vertical weight
  const windPressurePa = 0.613 * (windSpeedKmh / 3.6) ** 2; // standard aerodynamic pressure
  const cableDiameterM = cable.cores >= 48 ? 0.015 : cable.cores >= 12 ? 0.011 : 0.006;
  const windLoadPerM = windPressurePa * cableDiameterM; // N/m horizontal wind load
  const resultantLoadPerM = Math.hypot(wPerM, windLoadPerM);

  const spans = [];
  let maxSagM = 0;
  let minGroundClearanceM = attachHeightM;

  for (let i = 1; i < cable.coords.length; i++) {
    const lenM = round2(haversineMeters(cable.coords[i - 1], cable.coords[i]));
    // Parabolic approximation of catenary sag: s = (w * L^2) / (8 * T)
    const sagM = round2((resultantLoadPerM * lenM * lenM) / (8 * Math.max(200, tensionN)));
    const clearanceM = round2(attachHeightM - sagM);
    if (sagM > maxSagM) maxSagM = sagM;
    if (clearanceM < minGroundClearanceM) minGroundClearanceM = clearanceM;

    spans.push({
      spanIndex: i,
      lengthM: lenM,
      sagM,
      groundClearanceM: clearanceM,
      horizontalPoleLoadN: round2(windLoadPerM * lenM),
      safeGround: clearanceM >= 5.0, // Standar clearance jalan 5.0 m
    });
  }

  // Simulated safe PLN low-voltage power line clearance check (power line assumed at +1.4m above telecom attach)
  const plnClearanceM = 1.4;
  const status = minGroundClearanceM < 4.5 ? 'FAIL' : minGroundClearanceM < 5.0 ? 'WARNING' : 'PASS';

  return {
    ok: true,
    cableCode: cable.code,
    totalLengthM: polylineLengthMeters(cable.coords),
    poleHeightM,
    attachHeightM,
    tensionN,
    windSpeedKmh,
    maxSagM,
    minGroundClearanceM,
    plnClearanceM,
    status,
    spans,
  };
}

function round2(n) { return Math.round(n * 100) / 100; }
function round6(n) { return Math.round(n * 1e6) / 1e6; }
