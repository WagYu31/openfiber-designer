// Core FTTH Telecom Engineering Engine (shared by API, tests, and exporters)

export const TIA_598_COLORS = [
  { index: 1, name: 'Biru', en: 'Blue', hex: '#2563eb', text: '#ffffff' },
  { index: 2, name: 'Oranye', en: 'Orange', hex: '#f97316', text: '#ffffff' },
  { index: 3, name: 'Hijau', en: 'Green', hex: '#16a34a', text: '#ffffff' },
  { index: 4, name: 'Cokelat', en: 'Brown', hex: '#92400e', text: '#ffffff' },
  { index: 5, name: 'Abu-abu', en: 'Slate', hex: '#64748b', text: '#ffffff' },
  { index: 6, name: 'Putih', en: 'White', hex: '#f1f5f9', text: '#0f172a' },
  { index: 7, name: 'Merah', en: 'Red', hex: '#dc2626', text: '#ffffff' },
  { index: 8, name: 'Hitam', en: 'Black', hex: '#18181b', text: '#f8fafc' },
  { index: 9, name: 'Kuning', en: 'Yellow', hex: '#eab308', text: '#0f172a' },
  { index: 10, name: 'Ungu', en: 'Violet', hex: '#9333ea', text: '#ffffff' },
  { index: 11, name: 'Pink', en: 'Rose', hex: '#ec4899', text: '#ffffff' },
  { index: 12, name: 'Aqua', en: 'Aqua', hex: '#06b6d4', text: '#0f172a' },
];

export const SPLITTER_LOSS_DB = {
  '1:2': 3.5,
  '1:4': 7.2,
  '1:8': 10.5,
  '1:16': 13.8,
  '1:32': 17.2,
};

export const ATTENUATION_DB_PER_KM = {
  1310: 0.35,
  1490: 0.25,
  1550: 0.22,
};

export const DEFAULT_CATALOG = {
  currency: 'IDR',
  wavelengthNm: 1490,
  fusionSpliceLossDb: 0.05,
  connectorLossDb: 0.30,
  gponClassBPlusMinRxDbm: -28.0,
  gponWarningRxDbm: -25.0,
  unitPrices: {
    OLT: 45000000,
    ODC: 12500000,
    CLOSURE: 850000,
    ODP: 1350000,
    POLE: 1650000,
    MANHOLE: 6500000,
    ONT: 450000,
    FEEDER_PER_M: 18500,
    DISTRIBUTION_PER_M: 11500,
    DROP_PER_M: 2800,
    DUCT_PER_M: 42000,
    SPLITTER_1_4: 220000,
    SPLITTER_1_8: 310000,
    SPLITTER_1_16: 520000,
    SPLITTER_OTHER: 250000,
    FUSION_SPLICE: 45000,
  },
};

export function getFiberColor(coreNumber) {
  const n = Math.max(1, Math.floor(Number(coreNumber) || 1));
  const tubeIndex = Math.floor((n - 1) / 12) + 1;
  const coreInTube = ((n - 1) % 12) + 1;
  const tubeColor = TIA_598_COLORS[(tubeIndex - 1) % 12];
  const coreColor = TIA_598_COLORS[(coreInTube - 1) % 12];
  return {
    core: n,
    tubeIndex,
    coreInTube,
    tubeColor,
    coreColor,
    label: `T${tubeIndex} (${tubeColor.name}) · C${coreInTube} (${coreColor.name})`,
  };
}

export function haversineMeters(coordA, coordB) {
  const [lng1, lat1] = coordA;
  const [lng2, lat2] = coordB;
  const R = 6371008.8;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function polylineLengthMeters(coords) {
  if (!Array.isArray(coords) || coords.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    total += haversineMeters(coords[i - 1], coords[i]);
  }
  return total;
}

export function cableMetrics(cable) {
  const physicalM = polylineLengthMeters(cable.coords);
  const slackPct = Number.isFinite(Number(cable.slackPct)) ? Number(cable.slackPct) : 10;
  const opticalM = physicalM * (1 + slackPct / 100);
  return {
    physicalM: round2(physicalM),
    opticalM: round2(opticalM),
    slackPct,
  };
}

export function endpointKey(ep) {
  if (!ep || typeof ep !== 'object') return '';
  switch (ep.kind) {
    case 'olt_port':
      return `olt_port:${ep.nodeId}:${ep.port}`;
    case 'ont_port':
      return `ont_port:${ep.nodeId}`;
    case 'cable':
      return `cable:${ep.cableId}:${ep.core}`;
    case 'splitter_in':
      return `splitter_in:${ep.splitterId}`;
    case 'splitter_out':
      return `splitter_out:${ep.splitterId}:${ep.port}`;
    default:
      return JSON.stringify(ep);
  }
}

export function splitterPortCount(ratio) {
  const parts = String(ratio || '1:8').split(':');
  return Math.max(2, Number(parts[1]) || 8);
}

// Build full per-core optical graph across all nodes, cables, splitters, and splices.
function buildOpticalGraph(project, wavelengthNm = 1490) {
  const catalog = { ...DEFAULT_CATALOG, ...(project.catalog || {}) };
  const attenPerKm = ATTENUATION_DB_PER_KM[wavelengthNm] ?? ATTENUATION_DB_PER_KM[1490];
  const nodeMap = new Map((project.nodes || []).map((n) => [n.id, n]));
  const cableMap = new Map((project.cables || []).map((c) => [c.id, c]));
  const splitterMap = new Map((project.splitters || []).map((s) => [s.id, s]));

  // Graph vertex key: `${nodeId}|${endpointKey(ep)}`
  const adj = new Map();
  const addEdge = (u, v, meta) => {
    if (!adj.has(u)) adj.set(u, []);
    adj.get(u).push({ to: v, meta });
  };

  // 1. Splices & patch connections inside each node (undirected)
  for (const sp of project.splices || []) {
    if (!sp.nodeId || !sp.a || !sp.b) continue;
    const u = `${sp.nodeId}|${endpointKey(sp.a)}`;
    const v = `${sp.nodeId}|${endpointKey(sp.b)}`;
    const defaultLoss = sp.type === 'CONNECTOR' ? catalog.connectorLossDb : catalog.fusionSpliceLossDb;
    const lossDb = Number.isFinite(Number(sp.lossDb)) ? Number(sp.lossDb) : defaultLoss;
    const node = nodeMap.get(sp.nodeId);
    const meta = {
      kind: 'splice',
      spliceType: sp.type || 'FUSION',
      spliceId: sp.id,
      nodeId: sp.nodeId,
      nodeCode: node?.code || sp.nodeId,
      lossDb,
      physicalM: 0,
      opticalM: 0,
    };
    addEdge(u, v, meta);
    addEdge(v, u, meta);
  }

  // 2. Passive optical splitters inside nodes (downstream: in -> out_k)
  for (const spl of project.splitters || []) {
    const lossDb = Number.isFinite(Number(spl.lossDb))
      ? Number(spl.lossDb)
      : (SPLITTER_LOSS_DB[spl.ratio] ?? 10.5);
    const ports = splitterPortCount(spl.ratio);
    const node = nodeMap.get(spl.nodeId);
    const inKey = `${spl.nodeId}|${endpointKey({ kind: 'splitter_in', splitterId: spl.id })}`;
    for (let p = 1; p <= ports; p++) {
      const outKey = `${spl.nodeId}|${endpointKey({ kind: 'splitter_out', splitterId: spl.id, port: p })}`;
      const meta = {
        kind: 'splitter',
        splitterId: spl.id,
        splitterName: spl.name,
        ratio: spl.ratio,
        port: p,
        nodeId: spl.nodeId,
        nodeCode: node?.code || spl.nodeId,
        lossDb,
        physicalM: 0,
        opticalM: 0,
      };
      addEdge(inKey, outKey, meta);
    }
  }

  // 3. Fiber cable core transmission between fromNodeId and toNodeId
  for (const cable of project.cables || []) {
    if (cable.type === 'DUCT') continue;
    if (!cable.fromNodeId || !cable.toNodeId) continue;
    const metrics = cableMetrics(cable);
    const lossDb = round3((metrics.opticalM / 1000) * attenPerKm);
    const cores = Math.max(1, Number(cable.cores) || 1);

    for (let core = 1; core <= cores; core++) {
      const epKey = endpointKey({ kind: 'cable', cableId: cable.id, core });
      const u = `${cable.fromNodeId}|${epKey}`;
      const v = `${cable.toNodeId}|${epKey}`;
      addEdge(u, v, {
        kind: 'cable',
        cableId: cable.id,
        cableCode: cable.code,
        cableType: cable.type,
        core,
        direction: 'forward',
        fromNodeId: cable.fromNodeId,
        toNodeId: cable.toNodeId,
        physicalM: metrics.physicalM,
        opticalM: metrics.opticalM,
        slackPct: metrics.slackPct,
        lossDb,
      });
      addEdge(v, u, {
        kind: 'cable',
        cableId: cable.id,
        cableCode: cable.code,
        cableType: cable.type,
        core,
        direction: 'reverse',
        fromNodeId: cable.toNodeId,
        toNodeId: cable.fromNodeId,
        physicalM: metrics.physicalM,
        opticalM: metrics.opticalM,
        slackPct: metrics.slackPct,
        lossDb,
      });
    }
  }

  return { adj, nodeMap, cableMap, splitterMap, catalog, attenPerKm };
}

function summarizeTracePath(startVertex, steps, { nodeMap, cableMap, catalog, wavelengthNm }) {
  const [startNodeId, startEp] = startVertex.split('|');
  const startNode = nodeMap.get(startNodeId);
  const txPowerDbm = Number.isFinite(Number(startNode?.props?.txPowerDbm))
    ? Number(startNode.props.txPowerDbm)
    : 5.0;

  let totalPhysicalM = 0;
  let totalOpticalM = 0;
  let cableLossDb = 0;
  let spliceLossDb = 0;
  let connectorLossDb = 0;
  let splitterLossDb = 0;
  let spliceCount = 0;
  let connectorCount = 0;
  const cableIds = [];
  const nodeIds = [startNodeId];
  const segments = [];

  for (const step of steps) {
    const m = step.meta;
    if (m.kind === 'cable') {
      totalPhysicalM += m.physicalM;
      totalOpticalM += m.opticalM;
      cableLossDb += m.lossDb;
      cableIds.push(m.cableId);
      const cable = cableMap.get(m.cableId);
      const coords = cable?.coords ? (m.direction === 'forward' ? cable.coords : [...cable.coords].reverse()) : [];
      segments.push({
        cableId: m.cableId,
        cableCode: m.cableCode,
        core: m.core,
        physicalM: m.physicalM,
        opticalM: m.opticalM,
        slackPct: m.slackPct,
        lossDb: m.lossDb,
        coords,
      });
      if (nodeIds[nodeIds.length - 1] !== m.toNodeId) nodeIds.push(m.toNodeId);
    } else if (m.kind === 'splice') {
      if (m.spliceType === 'CONNECTOR') {
        connectorLossDb += m.lossDb;
        connectorCount += 1;
      } else {
        spliceLossDb += m.lossDb;
        spliceCount += 1;
      }
    } else if (m.kind === 'splitter') {
      splitterLossDb += m.lossDb;
    }
  }

  const totalLossDb = round2(cableLossDb + spliceLossDb + connectorLossDb + splitterLossDb);
  const rxPowerDbm = round2(txPowerDbm - totalLossDb);

  const endVertex = steps.length ? steps[steps.length - 1].to : startVertex;
  const [endNodeId] = endVertex.split('|');
  const endNode = nodeMap.get(endNodeId);
  const minRx = Number.isFinite(Number(endNode?.props?.rxThresholdDbm))
    ? Number(endNode.props.rxThresholdDbm)
    : catalog.gponClassBPlusMinRxDbm;
  const warnRx = catalog.gponWarningRxDbm;

  let budgetStatus = 'PASS';
  if (rxPowerDbm < minRx) budgetStatus = 'FAIL';
  else if (rxPowerDbm < warnRx) budgetStatus = 'WARNING';

  return {
    startNodeId,
    startNodeCode: startNode?.code || startNodeId,
    startEndpoint: startEp,
    endNodeId,
    endNodeCode: endNode?.code || endNodeId,
    endNodeType: endNode?.type || 'UNKNOWN',
    wavelengthNm,
    txPowerDbm: round2(txPowerDbm),
    rxPowerDbm,
    minRxDbm: round2(minRx),
    marginDb: round2(rxPowerDbm - minRx),
    budgetStatus,
    totalPhysicalM: round2(totalPhysicalM),
    totalOpticalM: round2(totalOpticalM),
    breakdown: {
      cableLossDb: round2(cableLossDb),
      spliceLossDb: round2(spliceLossDb),
      connectorLossDb: round2(connectorLossDb),
      splitterLossDb: round2(splitterLossDb),
      totalLossDb,
      spliceCount,
      connectorCount,
    },
    cableIds,
    nodeIds,
    segments,
    hops: steps.map((s) => s.meta),
  };
}

// Trace all end-to-end circuits from an OLT (specific port or all ports).
export function traceFromOlt(project, oltNodeId, { port = null, wavelengthNm = 1490 } = {}) {
  const ctx = buildOpticalGraph(project, wavelengthNm);
  const olt = ctx.nodeMap.get(oltNodeId);
  if (!olt) return [];

  const maxPorts = Math.max(1, Number(olt.props?.ponPorts) || 8);
  const ports = port ? [Number(port)] : Array.from({ length: maxPorts }, (_, i) => i + 1);
  const results = [];

  for (const p of ports) {
    const startVertex = `${oltNodeId}|${endpointKey({ kind: 'olt_port', nodeId: oltNodeId, port: p })}`;
    if (!ctx.adj.has(startVertex)) continue;

    // DFS enumerating simple paths from OLT PON port to terminal endpoints (ONT or active open end)
    const stack = [{ vertex: startVertex, visited: new Set([startVertex]), steps: [] }];
    while (stack.length) {
      const curr = stack.pop();
      let neighbors = (ctx.adj.get(curr.vertex) || []).filter((e) => !curr.visited.has(e.to));
      const isOnt = curr.vertex.includes('|ont_port:');

      // At a splitter input, follow only wired output ports (ignore spare/empty ports);
      // if no output port is wired yet, treat the splitter itself as an open-end ODP/ODC trace.
      if (curr.vertex.includes('|splitter_in:')) {
        const wiredOutputs = neighbors.filter((e) => (ctx.adj.get(e.to) || []).length > 0);
        neighbors = wiredOutputs;
      }

      if (isOnt || (neighbors.length === 0 && curr.steps.some((s) => s.meta.kind === 'cable'))) {
        results.push({
          ponPort: p,
          ...summarizeTracePath(startVertex, curr.steps, { ...ctx, wavelengthNm }),
        });
        continue;
      }

      for (const edge of neighbors) {
        const nextVisited = new Set(curr.visited);
        nextVisited.add(edge.to);
        stack.push({
          vertex: edge.to,
          visited: nextVisited,
          steps: [...curr.steps, edge],
        });
      }
    }
  }

  return results;
}

// Trace upstream from an ONT (or any node) back to its serving OLT.
export function traceFromNode(project, nodeId, { wavelengthNm = 1490 } = {}) {
  const olts = (project.nodes || []).filter((n) => n.type === 'OLT');
  const matches = [];
  for (const olt of olts) {
    const all = traceFromOlt(project, olt.id, { wavelengthNm });
    for (const circuit of all) {
      if (circuit.endNodeId === nodeId || circuit.nodeIds.includes(nodeId)) {
        matches.push(circuit);
      }
    }
  }
  // Prefer exact terminal matches first
  matches.sort((a, b) => Number(b.endNodeId === nodeId) - Number(a.endNodeId === nodeId));
  return matches;
}

// Interpolate exact GPS location along a traced circuit given OTDR optical distance (meters) from OLT.
export function locateOtdrFault(circuit, otdrMeters) {
  const targetOpticalM = Number(otdrMeters);
  if (!circuit || !Array.isArray(circuit.segments) || circuit.segments.length === 0) {
    return { ok: false, error: 'Sirkuit tidak memiliki segmen kabel.' };
  }
  if (!Number.isFinite(targetOpticalM) || targetOpticalM < 0) {
    return { ok: false, error: 'Jarak OTDR harus berupa angka >= 0 meter.' };
  }
  if (targetOpticalM > circuit.totalOpticalM) {
    return {
      ok: false,
      error: `Jarak OTDR (${targetOpticalM} m) melebihi panjang optik sirkuit (${circuit.totalOpticalM} m).`,
    };
  }

  let accOptical = 0;
  let accPhysical = 0;
  for (const seg of circuit.segments) {
    if (targetOpticalM <= accOptical + seg.opticalM + 1e-6) {
      const remainOptical = Math.max(0, targetOpticalM - accOptical);
      const slackFactor = 1 + (seg.slackPct ?? 10) / 100;
      const targetPhysicalInSeg = remainOptical / slackFactor;
      const coord = interpolatePolyline(seg.coords, targetPhysicalInSeg);
      return {
        ok: true,
        otdrMeters: round2(targetOpticalM),
        estimatedGroundMeters: round2(accPhysical + targetPhysicalInSeg),
        cableId: seg.cableId,
        cableCode: seg.cableCode,
        core: seg.core,
        coord,
      };
    }
    accOptical += seg.opticalM;
    accPhysical += seg.physicalM;
  }

  const lastSeg = circuit.segments[circuit.segments.length - 1];
  return {
    ok: true,
    otdrMeters: round2(targetOpticalM),
    estimatedGroundMeters: circuit.totalPhysicalM,
    cableId: lastSeg.cableId,
    cableCode: lastSeg.cableCode,
    core: lastSeg.core,
    coord: lastSeg.coords[lastSeg.coords.length - 1],
  };
}

function interpolatePolyline(coords, distMeters) {
  if (!coords || coords.length === 0) return [0, 0];
  if (coords.length === 1 || distMeters <= 0) return coords[0];
  let walked = 0;
  for (let i = 1; i < coords.length; i++) {
    const segLen = haversineMeters(coords[i - 1], coords[i]);
    if (walked + segLen >= distMeters && segLen > 0) {
      const t = (distMeters - walked) / segLen;
      return [
        round6(coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * t),
        round6(coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * t),
      ];
    }
    walked += segLen;
  }
  return coords[coords.length - 1];
}

// Compute Bill of Materials (BOM) & CAPEX estimate
export function computeBom(project) {
  const catalog = {
    ...DEFAULT_CATALOG,
    ...(project.catalog || {}),
    unitPrices: { ...DEFAULT_CATALOG.unitPrices, ...(project.catalog?.unitPrices || {}) },
  };
  const prices = catalog.unitPrices;
  const items = [];

  // Nodes grouped by type
  const nodeLabels = {
    OLT: 'OLT Chassis / POP Equipment',
    ODC: 'ODC / FDT Cabinet',
    CLOSURE: 'Joint Closure (Splice Box)',
    ODP: 'ODP / FAT Wall/Pole Box',
    POLE: 'Tiang Beton / Besi Aerial',
    MANHOLE: 'Manhole / Handhole Underground',
    ONT: 'ONT Subscriber Terminal',
  };
  const nodeCounts = {};
  for (const n of project.nodes || []) {
    nodeCounts[n.type] = (nodeCounts[n.type] || 0) + 1;
  }
  for (const [type, qty] of Object.entries(nodeCounts)) {
    const unitPrice = prices[type] || 0;
    items.push({
      category: 'Equipment & Facilities',
      code: `MAT-${type}`,
      name: nodeLabels[type] || type,
      qty,
      unit: 'unit',
      unitPrice,
      subtotal: qty * unitPrice,
    });
  }

  // Cables grouped by type + core count
  const cableGroups = new Map();
  for (const c of project.cables || []) {
    const key = `${c.type}:${c.cores}:${c.installMode || 'AERIAL'}`;
    const m = cableMetrics(c);
    const prev = cableGroups.get(key) || {
      type: c.type,
      cores: c.cores,
      installMode: c.installMode || 'AERIAL',
      physicalM: 0,
      opticalM: 0,
      count: 0,
    };
    prev.physicalM += m.physicalM;
    prev.opticalM += m.opticalM;
    prev.count += 1;
    cableGroups.set(key, prev);
  }
  for (const g of cableGroups.values()) {
    const unitPrice = prices[`${g.type}_PER_M`] || 0;
    const qtyM = Math.ceil(g.opticalM);
    items.push({
      category: g.type === 'DUCT' ? 'Underground Duct' : 'Fiber Optic Cable',
      code: g.type === 'DUCT' ? `DUCT-${g.cores}WAY` : `FO-${g.type}-${g.cores}F`,
      name:
        g.type === 'DUCT'
          ? `HDPE Conduit ${g.cores}-Way (Underground)`
          : `Kabel ${g.type} ${g.cores} Core (${g.installMode}, incl. slack)`,
      qty: qtyM,
      unit: 'm',
      physicalM: round2(g.physicalM),
      unitPrice,
      subtotal: qtyM * unitPrice,
    });
  }

  // Splitters grouped by ratio
  const splGroups = {};
  for (const s of project.splitters || []) {
    splGroups[s.ratio] = (splGroups[s.ratio] || 0) + 1;
  }
  for (const [ratio, qty] of Object.entries(splGroups)) {
    const priceKey = `SPLITTER_${ratio.replace(':', '_')}`;
    const unitPrice = prices[priceKey] ?? prices.SPLITTER_OTHER;
    items.push({
      category: 'Passive Optical',
      code: `SPL-${ratio.replace(':', 'X')}`,
      name: `PLC Passive Optical Splitter ${ratio}`,
      qty,
      unit: 'pcs',
      unitPrice,
      subtotal: qty * unitPrice,
    });
  }

  // Fusion splices
  const fusionCount = (project.splices || []).filter((s) => (s.type || 'FUSION') === 'FUSION').length;
  if (fusionCount > 0) {
    items.push({
      category: 'Splicing & Labor',
      code: 'SVC-FUSION',
      name: 'Jasa Fusion Splicing + Protection Sleeve',
      qty: fusionCount,
      unit: 'core',
      unitPrice: prices.FUSION_SPLICE,
      subtotal: fusionCount * prices.FUSION_SPLICE,
    });
  }

  const grandTotal = items.reduce((sum, item) => sum + item.subtotal, 0);
  const totalCablePhysicalM = round2(
    (project.cables || [])
      .filter((c) => c.type !== 'DUCT')
      .reduce((s, c) => s + cableMetrics(c).physicalM, 0),
  );
  const totalCableOpticalM = round2(
    (project.cables || [])
      .filter((c) => c.type !== 'DUCT')
      .reduce((s, c) => s + cableMetrics(c).opticalM, 0),
  );

  return {
    currency: catalog.currency,
    items,
    grandTotal,
    summary: {
      nodeCount: (project.nodes || []).length,
      cableCount: (project.cables || []).filter((c) => c.type !== 'DUCT').length,
      ductCount: (project.cables || []).filter((c) => c.type === 'DUCT').length,
      splitterCount: (project.splitters || []).length,
      spliceCount: (project.splices || []).length,
      totalCablePhysicalM,
      totalCableOpticalM,
    },
  };
}

// Export to standard GeoJSON FeatureCollection (directly drag-and-drop into QGIS)
export function exportGeoJson(project) {
  const features = [];

  for (const n of project.nodes || []) {
    features.push({
      type: 'Feature',
      id: n.id,
      geometry: { type: 'Point', coordinates: n.coord },
      properties: {
        featureClass: 'node',
        id: n.id,
        nodeType: n.type,
        code: n.code,
        name: n.name,
        status: n.status || 'PLANNING',
        notes: n.notes || '',
        ...(n.props || {}),
      },
    });
  }

  for (const c of project.cables || []) {
    const m = cableMetrics(c);
    features.push({
      type: 'Feature',
      id: c.id,
      geometry: { type: 'LineString', coordinates: c.coords },
      properties: {
        featureClass: 'cable',
        id: c.id,
        cableType: c.type,
        code: c.code,
        name: c.name,
        cores: c.cores,
        installMode: c.installMode || 'AERIAL',
        slackPct: m.slackPct,
        physicalLengthM: m.physicalM,
        opticalLengthM: m.opticalM,
        fromNodeId: c.fromNodeId || null,
        toNodeId: c.toNodeId || null,
        status: c.status || 'PLANNING',
        notes: c.notes || '',
      },
    });
  }

  return {
    type: 'FeatureCollection',
    name: project.name,
    metadata: {
      generator: 'OpenFiber Designer',
      projectId: project.id,
      workOrderCode: project.workOrderCode || '',
      exportedAt: new Date().toISOString(),
    },
    features,
  };
}

// Export to KML (Google Earth & QGIS)
export function exportKml(project) {
  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const styles = [
    ['FEEDER', 'ff2626dc', 4],
    ['DISTRIBUTION', 'fff6823b', 3],
    ['DROP', 'ff5ec522', 2],
    ['DUCT', 'ff08b3ea', 5],
  ]
    .map(
      ([id, color, width]) => `    <Style id="line-${id}">
      <LineStyle><color>${color}</color><width>${width}</width></LineStyle>
    </Style>`,
    )
    .join('\n');

  const nodePlacemarks = (project.nodes || [])
    .map(
      (n) => `      <Placemark>
        <name>${esc(n.code)} - ${esc(n.name)}</name>
        <description>${esc(`Type: ${n.type} | Status: ${n.status || 'PLANNING'}${n.notes ? ' | ' + n.notes : ''}`)}</description>
        <Point><coordinates>${n.coord[0]},${n.coord[1]},0</coordinates></Point>
      </Placemark>`,
    )
    .join('\n');

  const cablePlacemarks = (project.cables || [])
    .map((c) => {
      const m = cableMetrics(c);
      const coordStr = c.coords.map(([lng, lat]) => `${lng},${lat},0`).join(' ');
      return `      <Placemark>
        <name>${esc(c.code)} (${c.cores}F)</name>
        <description>${esc(`${c.type} | ${c.installMode || 'AERIAL'} | Fisik: ${m.physicalM}m | Optik: ${m.opticalM}m`)}</description>
        <styleUrl>#line-${c.type}</styleUrl>
        <LineString><tessellate>1</tessellate><coordinates>${coordStr}</coordinates></LineString>
      </Placemark>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${esc(project.name)}</name>
${styles}
    <Folder>
      <name>Facilities &amp; Nodes</name>
${nodePlacemarks}
    </Folder>
    <Folder>
      <name>Fiber Cables &amp; Ducts</name>
${cablePlacemarks}
    </Folder>
  </Document>
</kml>
`;
}

// Export to AutoCAD / MicroStation / QGIS compatible ASCII DXF R12 (metric 1:1 meters from project origin)
export function exportDxf(project) {
  const allCoords = [];
  for (const n of project.nodes || []) allCoords.push(n.coord);
  for (const c of project.cables || []) {
    for (const pt of c.coords || []) allCoords.push(pt);
  }
  const originLng = allCoords.length ? allCoords[0][0] : 106.8133;
  const originLat = allCoords.length ? allCoords[0][1] : -6.2608;
  const metersPerDegLat = 111132.92;
  const metersPerDegLng = 111319.49 * Math.cos((originLat * Math.PI) / 180);

  const toXY = ([lng, lat]) => [
    round3((lng - originLng) * metersPerDegLng),
    round3((lat - originLat) * metersPerDegLat),
  ];

  const layerColors = {
    OLT: 1,          // Red
    ODC: 30,         // Orange
    CLOSURE: 6,      // Magenta
    ODP: 3,          // Green
    POLE: 7,         // White
    MANHOLE: 4,      // Cyan
    ONT: 5,          // Blue
    FEEDER: 1,
    DISTRIBUTION: 5,
    DROP: 3,
    DUCT: 2,         // Yellow
    LABELS: 7,
  };

  const lines = [
    '0', 'SECTION',
    '2', 'HEADER',
    '9', '$ACADVER', '1', 'AC1009',
    '9', '$INSUNITS', '70', '6', // Meters
    '0', 'ENDSEC',
    '0', 'SECTION',
    '2', 'TABLES',
    '0', 'TABLE',
    '2', 'LAYER',
    '70', String(Object.keys(layerColors).length),
  ];

  for (const [layer, color] of Object.entries(layerColors)) {
    lines.push('0', 'LAYER', '2', layer, '70', '0', '62', String(color), '6', 'CONTINUOUS');
  }

  lines.push('0', 'ENDTAB', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES');

  for (const c of project.cables || []) {
    if (!c.coords || c.coords.length < 2) continue;
    const layer = layerColors[c.type] ? c.type : 'DISTRIBUTION';
    lines.push('0', 'POLYLINE', '8', layer, '66', '1', '70', '0');
    for (const pt of c.coords) {
      const [x, y] = toXY(pt);
      lines.push('0', 'VERTEX', '8', layer, '10', String(x), '20', String(y), '30', '0.0');
    }
    lines.push('0', 'SEQEND', '8', layer);
  }

  for (const n of project.nodes || []) {
    const layer = layerColors[n.type] ? n.type : 'POLE';
    const [x, y] = toXY(n.coord);
    const radius = n.type === 'OLT' ? 5.0 : n.type === 'ODC' ? 3.5 : n.type === 'ODP' ? 2.5 : 1.5;
    lines.push(
      '0', 'CIRCLE',
      '8', layer,
      '10', String(x), '20', String(y), '30', '0.0',
      '40', String(radius),
    );
    lines.push(
      '0', 'TEXT',
      '8', 'LABELS',
      '10', String(round3(x + radius + 1.5)), '20', String(round3(y + 1.0)), '30', '0.0',
      '40', '2.5',
      '1', String(n.code || n.name).replace(/[\r\n]+/g, ' '),
    );
  }

  lines.push('0', 'ENDSEC', '0', 'EOF', '');
  return lines.join('\n');
}

export function exportBomCsv(project) {
  const bom = computeBom(project);
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [
    ['Kategori', 'Kode Material', 'Uraian', 'Qty', 'Satuan', `Harga Satuan (${bom.currency})`, `Subtotal (${bom.currency})`],
    ...bom.items.map((it) => [it.category, it.code, it.name, it.qty, it.unit, it.unitPrice, it.subtotal]),
    ['TOTAL', '', `Total Estimasi CAPEX (${project.name})`, '', '', '', bom.grandTotal],
  ];
  return rows.map((r) => r.map(esc).join(',')).join('\n') + '\n';
}

// Automated Telecom Engineering QA / Design Audit (OpenComms-style validation rules)
export function runEngineeringAudit(project, { wavelengthNm = 1490, maxAerialSpanM = 80 } = {}) {
  const issues = [];
  const nodeMap = new Map((project.nodes || []).map((n) => [n.id, n]));

  // 1. Check GPON optical link budgets across all OLTs
  const allCircuits = [];
  for (const olt of (project.nodes || []).filter((n) => n.type === 'OLT')) {
    allCircuits.push(...traceFromOlt(project, olt.id, { wavelengthNm }));
  }
  const tracedOntIds = new Set();
  for (const c of allCircuits) {
    if (c.endNodeType === 'ONT') tracedOntIds.add(c.endNodeId);
    if (c.budgetStatus === 'FAIL') {
      issues.push({
        severity: 'ERROR',
        category: 'Optical Budget',
        targetKind: 'node',
        targetId: c.endNodeId,
        code: c.endNodeCode,
        message: `Redaman melewati batas GPON (${c.rxPowerDbm} dBm < ${c.minRxDbm} dBm, margin ${c.marginDb} dB).`,
      });
    } else if (c.budgetStatus === 'WARNING') {
      issues.push({
        severity: 'WARNING',
        category: 'Optical Budget',
        targetKind: 'node',
        targetId: c.endNodeId,
        code: c.endNodeCode,
        message: `Margin daya tipis (${c.rxPowerDbm} dBm, sisa margin ${c.marginDb} dB).`,
      });
    }
  }

  // 2. Check disconnected ONTs
  for (const ont of (project.nodes || []).filter((n) => n.type === 'ONT')) {
    if (!tracedOntIds.has(ont.id)) {
      issues.push({
        severity: 'WARNING',
        category: 'Konektivitas',
        targetKind: 'node',
        targetId: ont.id,
        code: ont.code,
        message: 'ONT belum terhubung optik end-to-end ke OLT (cek kabel drop / splice / splitter).',
      });
    }
  }

  // 3. Check cable spans & dangling endpoints & duct occupancy
  for (const cable of project.cables || []) {
    if (cable.type === 'DUCT') {
      const ways = Math.max(1, Number(cable.cores) || 4);
      const assigned = Array.isArray(cable.props?.wayAssignments)
        ? cable.props.wayAssignments.filter(Boolean).length
        : Number(cable.props?.occupiedWays || 0);
      const pct = Math.round((assigned / ways) * 100);
      if (pct >= 100) {
        issues.push({
          severity: 'ERROR',
          category: 'Kapasitas Duct',
          targetKind: 'cable',
          targetId: cable.id,
          code: cable.code,
          message: `Duct penuh (${assigned}/${ways} pipa terisi, 100%). Tambah duct paralel.`,
        });
      } else if (pct >= 75) {
        issues.push({
          severity: 'WARNING',
          category: 'Kapasitas Duct',
          targetKind: 'cable',
          targetId: cable.id,
          code: cable.code,
          message: `Okupansi duct tinggi (${assigned}/${ways} pipa, ${pct}%).`,
        });
      }
      continue;
    }

    if (!cable.fromNodeId || !cable.toNodeId) {
      issues.push({
        severity: 'WARNING',
        category: 'Topologi',
        targetKind: 'cable',
        targetId: cable.id,
        code: cable.code,
        message: 'Salah satu ujung kabel tidak tersambung (snap) ke node manapun.',
      });
    }

    // Check aerial span length between consecutive vertices
    if ((cable.installMode || 'AERIAL') === 'AERIAL' && Array.isArray(cable.coords)) {
      let maxSeg = 0;
      for (let i = 1; i < cable.coords.length; i++) {
        const d = haversineMeters(cable.coords[i - 1], cable.coords[i]);
        if (d > maxSeg) maxSeg = d;
      }
      if (maxSeg > maxAerialSpanM) {
        issues.push({
          severity: 'WARNING',
          category: 'Bentangan Aerial',
          targetKind: 'cable',
          targetId: cable.id,
          code: cable.code,
          message: `Bentangan udara terpanjang ${Math.round(maxSeg)} m melebihi standar ${maxAerialSpanM} m — disarankan tambah tiang antara.`,
        });
      }
    }
  }

  // 4. Check splitter output utilization
  for (const spl of project.splitters || []) {
    const totalOut = splitterPortCount(spl.ratio);
    const usedOut = new Set();
    for (const sp of project.splices || []) {
      if (sp.a?.kind === 'splitter_out' && sp.a.splitterId === spl.id) usedOut.add(sp.a.port);
      if (sp.b?.kind === 'splitter_out' && sp.b.splitterId === spl.id) usedOut.add(sp.b.port);
    }
    const node = nodeMap.get(spl.nodeId);
    if (usedOut.size >= totalOut) {
      issues.push({
        severity: 'ERROR',
        category: 'Kapasitas Splitter',
        targetKind: 'node',
        targetId: spl.nodeId,
        code: node?.code || spl.name,
        message: `${spl.name} sudah penuh (${usedOut.size}/${totalOut} port terpakai).`,
      });
    } else if (usedOut.size / totalOut >= 0.75) {
      issues.push({
        severity: 'WARNING',
        category: 'Kapasitas Splitter',
        targetKind: 'node',
        targetId: spl.nodeId,
        code: node?.code || spl.name,
        message: `${spl.name} mendekati penuh (${usedOut.size}/${totalOut} port terpakai).`,
      });
    }
  }

  const errorCount = issues.filter((i) => i.severity === 'ERROR').length;
  const warningCount = issues.filter((i) => i.severity === 'WARNING').length;
  return {
    passed: errorCount === 0,
    score: Math.max(0, 100 - errorCount * 20 - warningCount * 6),
    errorCount,
    warningCount,
    issues,
  };
}

function round2(n) {
  return Math.round(n * 100) / 100;
}
function round3(n) {
  return Math.round(n * 1000) / 1000;
}
function round6(n) {
  return Math.round(n * 1e6) / 1e6;
}
