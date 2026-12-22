import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import {
  getFiberColor,
  haversineMeters,
  traceFromOlt,
  traceFromNode,
  locateOtdrFault,
  computeBom,
  runEngineeringAudit,
  exportGeoJson,
  exportKml,
  exportDxf,
  exportBomCsv,
} from '../server/telecom-engine.mjs';
import { createDemoProject } from '../server/storage.mjs';
import { createServer } from '../server/index.mjs';
import vercelHandler from '../api/index.mjs';
import {
  autoDesignFtth,
  simulateRoiScenarios,
  generateSimulatedTelemetry,
  analyzeNocOutage,
  checkSalesCoverage,
  calculateCoaxRfCascade,
  calculatePoleLoadingAndProfile,
} from '../server/advanced-engine.mjs';

async function runTests() {
  // 1. Geodesic Haversine sanity check (~111 km per degree latitude)
  const d1deg = haversineMeters([106.8, -6.0], [106.8, -7.0]);
  assert.ok(d1deg > 110500 && d1deg < 112000, `Expected ~111.1 km, got ${d1deg}`);

  // 2. TIA-598-C tube & core color mapping
  const c1 = getFiberColor(1);
  assert.equal(c1.tubeIndex, 1);
  assert.equal(c1.coreColor.en, 'Blue');
  const c13 = getFiberColor(13);
  assert.equal(c13.tubeIndex, 2);
  assert.equal(c13.tubeColor.en, 'Orange');
  assert.equal(c13.coreColor.en, 'Blue');
  const c24 = getFiberColor(24);
  assert.equal(c24.tubeIndex, 2);
  assert.equal(c24.coreColor.en, 'Aqua');

  // 3. End-to-end GPON Trace & Optical Link Budget on Demo Project
  const demo = createDemoProject();
  const circuits = traceFromOlt(demo, 'n-olt-1', { wavelengthNm: 1490 });
  assert.equal(circuits.length, 4, `Expected 4 traced ONT circuits, got ${circuits.length}`);
  for (const c of circuits) {
    assert.equal(c.startNodeCode, 'OLT-KMG-01');
    assert.equal(c.endNodeType, 'ONT');
    assert.equal(c.breakdown.splitterLossDb, 17.7, 'Expected 1:4 (7.2) + 1:8 (10.5) = 17.7 dB');
    assert.equal(c.budgetStatus, 'PASS', `Circuit ${c.endNodeCode} should PASS (Rx=${c.rxPowerDbm} dBm)`);
    assert.ok(c.totalOpticalM > c.totalPhysicalM, 'Optical length must exceed physical due to slack');
    assert.ok(c.rxPowerDbm < -13 && c.rxPowerDbm > -20, `Unexpected Rx power ${c.rxPowerDbm}`);
  }

  // Upstream trace from specific ONT
  const ont1Traces = traceFromNode(demo, 'n-ont-1');
  assert.equal(ont1Traces.length, 1);
  assert.equal(ont1Traces[0].endNodeCode, 'ONT-101');

  // Verify FAIL threshold when OLT Tx Power is severely degraded
  const weakDemo = structuredClone(demo);
  weakDemo.nodes.find((n) => n.id === 'n-olt-1').props.txPowerDbm = -12.0;
  const weakCircuits = traceFromOlt(weakDemo, 'n-olt-1');
  assert.equal(weakCircuits[0].budgetStatus, 'FAIL');

  // 4. OTDR Fault Locator interpolation & bounds check
  const targetCircuit = ont1Traces[0];
  const faultMid = locateOtdrFault(targetCircuit, Math.round(targetCircuit.totalOpticalM * 0.5));
  assert.equal(faultMid.ok, true);
  assert.ok(faultMid.coord[0] > 106.81 && faultMid.coord[0] < 106.82);
  assert.ok(faultMid.coord[1] < -6.25 && faultMid.coord[1] > -6.27);
  assert.ok(faultMid.estimatedGroundMeters < faultMid.otdrMeters);

  const faultOver = locateOtdrFault(targetCircuit, targetCircuit.totalOpticalM + 500);
  assert.equal(faultOver.ok, false);

  // 5. BOM & CAPEX
  const bom = computeBom(demo);
  assert.ok(bom.grandTotal > 50_000_000, 'Expected realistic CAPEX total in IDR');
  assert.equal(bom.summary.nodeCount, demo.nodes.length);
  assert.equal(bom.summary.splitterCount, 4);

  // 6. Exporters (GeoJSON, KML, DXF R12, CSV)
  const geo = exportGeoJson(demo);
  assert.equal(geo.type, 'FeatureCollection');
  assert.equal(geo.features.length, demo.nodes.length + demo.cables.length);

  const kml = exportKml(demo);
  assert.ok(kml.includes('<kml') && kml.includes('OLT-KMG-01') && kml.includes('FDR-KMG-48F-01'));

  const dxf = exportDxf(demo);
  assert.ok(dxf.includes('AC1009') && dxf.includes('POLYLINE') && dxf.includes('CIRCLE') && dxf.includes('EOF'));

  const csv = exportBomCsv(demo);
  assert.ok(csv.includes('Kategori') && csv.includes('TOTAL'));

  // 6b. Automated Engineering QA Audit
  const auditClean = runEngineeringAudit(demo);
  assert.equal(auditClean.errorCount, 0, `Demo project should have 0 audit errors, got ${auditClean.errorCount}`);
  assert.ok(auditClean.score >= 70 && auditClean.score <= 100);

  const badAuditProj = structuredClone(demo);
  badAuditProj.cables.find((c) => c.id === 'c-duct-1').props.wayAssignments = [
    { way: 1, cableId: 'c-fdr-1' },
    { way: 2, cableId: 'c-fdr-1' },
    { way: 3, cableId: 'c-fdr-1' },
    { way: 4, cableId: 'c-fdr-1' },
  ];
  badAuditProj.nodes.push({
    id: 'n-ont-orphan',
    type: 'ONT',
    code: 'ONT-999',
    name: 'Orphan ONT',
    coord: [106.819, -6.26],
  });
  const badAudit = runEngineeringAudit(badAuditProj);
  assert.ok(badAudit.errorCount >= 1, 'Full 4/4 duct must trigger ERROR');
  assert.ok(badAudit.issues.some((i) => i.code === 'ONT-999'), 'Disconnected ONT must be flagged');

  // 6c. Phase 4-6 Direct Engine Tests (Auto-Design, ROI, NOC Root Cause, Coverage, Coax RF, Pole Sag)
  const autoRes = autoDesignFtth(demo, { generateIfEmpty: true, homepassCount: 16, odpRatio: '1:8', odcRatio: '1:4' });
  assert.equal(autoRes.ok, true);
  assert.equal(autoRes.created.odps, 2, '16 homepasses with 1:8 ODP should create 2 ODPs');
  assert.equal(autoRes.created.odcs, 1, '2 ODPs with 1:4 ODC should create 1 ODC');
  assert.equal(autoRes.passedCircuits, autoRes.totalCircuits, 'All auto-designed GPON circuits should PASS');

  const roiRes = simulateRoiScenarios(autoRes.project, { arpuIdr: 300000, takeUpPct: 50 });
  assert.equal(roiRes.scenarios.length, 2);
  assert.ok(roiRes.scenarios[0].paybackMonths > 0 && roiRes.scenarios[1].capex > roiRes.scenarios[0].capex);

  const massTel = generateSimulatedTelemetry(demo, 'MASS_ODP');
  const nocMass = analyzeNocOutage(demo, massTel);
  assert.equal(nocMass.losCount, 2, 'ODP-KMG-01 serves 2 ONTs');
  assert.equal(nocMass.rootCause.type, 'MASS_OUTAGE');
  assert.equal(nocMass.rootCause.suspectCode, 'ODP-KMG-01');

  const cov = checkSalesCoverage(demo, [106.8166, -6.2595], { maxDropMeters: 150 });
  assert.equal(cov.covered, true);
  assert.equal(cov.best.odpCode, 'ODP-KMG-01');
  assert.equal(cov.best.freePorts, 6);

  const rf = calculateCoaxRfCascade({
    nodeOutputDbmv: 42,
    stages: [
      { kind: 'CABLE', cableSpec: 'TRUNK_500', lengthM: 200 },
      { kind: 'AMPLIFIER', gainDb: 24 },
      { kind: 'CABLE', cableSpec: 'RG11', lengthM: 150 },
      { kind: 'TAP', tapValueDb: 23, thruLossDb: 1.5 },
      { kind: 'CABLE', cableSpec: 'RG6', lengthM: 30 },
    ],
  });
  assert.equal(rf.status, 'PASS', `Expected RF PASS, got ${rf.finalSubscriberDbmv} dBmV (${rf.status})`);

  const pole = calculatePoleLoadingAndProfile(demo, 'c-dist-1');
  assert.equal(pole.ok, true);
  assert.ok(pole.maxSagM > 0 && pole.spans.length === 2);

  // 7. End-to-End HTTP API Test on ephemeral port & temp directory
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'openfiber-test-'));
  const tmpProjects = path.join(tmpDir, 'projects');
  const tmpPhotos = path.join(tmpDir, 'photos');
  const tmpUsers = path.join(tmpDir, 'users.json');
  const server = await createServer({ dataDir: tmpProjects, photosDir: tmpPhotos, usersFile: tmpUsers });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    const health = await fetch(`${base}/api/health`).then((r) => r.json());
    assert.equal(health.ok, true);

    // Phase 2 Auth & RBAC + Workflow Approval
    const badLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'wrong' }),
    });
    assert.equal(badLogin.status, 401);

    const adminLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'admin123' }),
    });
    assert.equal(adminLogin.status, 200);
    const adminCookie = adminLogin.headers.get('set-cookie').split(';')[0];

    // Non-admin drafter cannot approve
    const unauthApprove = await fetch(`${base}/api/projects/demo-ftth-kemang/workflow`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: 'APPROVED' }),
    });
    assert.equal(unauthApprove.status, 403);

    // Admin can approve & create user
    const okApprove = await fetch(`${base}/api/projects/demo-ftth-kemang/workflow`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ state: 'APPROVED', note: 'Lulus review teknik' }),
    }).then((r) => r.json());
    assert.equal(okApprove.workflowState, 'APPROVED');

    const newUserRes = await fetch(`${base}/api/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ username: 'teknisi2', name: 'Dodi Lapangan', role: 'FIELD', password: 'field123' }),
    });
    assert.equal(newUserRes.status, 201);

    // Phase 3 PWA assets
    assert.equal((await fetch(`${base}/manifest.webmanifest`)).status, 200);
    assert.equal((await fetch(`${base}/sw.js`)).status, 200);

    const list = await fetch(`${base}/api/projects`).then((r) => r.json());
    assert.equal(list.projects.length, 1);
    assert.equal(list.projects[0].id, 'demo-ftth-kemang');

    const traceApi = await fetch(`${base}/api/projects/demo-ftth-kemang/trace`).then((r) => r.json());
    assert.equal(traceApi.circuits.length, 4);

    const auditApi = await fetch(`${base}/api/projects/demo-ftth-kemang/audit`).then((r) => r.json());
    assert.equal(auditApi.errorCount, 0);

    const otdrApi = await fetch(`${base}/api/projects/demo-ftth-kemang/otdr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ circuitIndex: 0, distanceMeters: 300 }),
    }).then((r) => r.json());
    assert.equal(otdrApi.ok, true);

    // Phase 5 NOC Webhook & Sales Coverage Booking
    const nocHook = await fetch(`${base}/api/projects/demo-ftth-kemang/noc/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        telemetry: {
          'ONT-101': { status: 'LOS', actualRxDbm: -40 },
          'ONT-102': { status: 'LOS', actualRxDbm: -40 },
        },
      }),
    }).then((r) => r.json());
    assert.equal(nocHook.analysis.rootCause.type, 'MASS_OUTAGE');

    const bookRes = await fetch(`${base}/api/projects/demo-ftth-kemang/coverage/book`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ coord: [106.8166, -6.2595], odpId: 'n-odp-1', customerName: 'Kafe Kemang', planMbps: 200 }),
    });
    assert.equal(bookRes.status, 201);

    // Phase 4 Auto-Design & ROI HTTP endpoints
    const autoApi = await fetch(`${base}/api/projects/demo-ftth-kemang/auto-design`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ generateIfEmpty: true, homepassCount: 8, odpRatio: '1:8' }),
    }).then((r) => r.json());
    assert.equal(autoApi.ok, true);

    // Phase 6 Coax RF & Pole Loading HTTP endpoints
    const rfApi = await fetch(`${base}/api/coax-rf`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nodeOutputDbmv: 40, stages: [{ kind: 'TAP', tapValueDb: 34 }] }),
    }).then((r) => r.json());
    assert.equal(rfApi.status, 'PASS');

    const poleApi = await fetch(`${base}/api/projects/demo-ftth-kemang/pole-loading`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cableId: 'c-dist-1' }),
    }).then((r) => r.json());
    assert.equal(poleApi.ok, true);

    // Photo upload + retrieval test (1x1 transparent PNG)
    const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const photoRes = await fetch(`${base}/api/projects/demo-ftth-kemang/photos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nodeId: 'n-odc-1', caption: 'Foto uji', dataUrl: tinyPng }),
    });
    assert.equal(photoRes.status, 201);
    const photoObj = await photoRes.json();
    const imgFetch = await fetch(`${base}${photoObj.url}`);
    assert.equal(imgFetch.status, 200);

    // Two-way QGIS GeoJSON Sync test
    const syncRes = await fetch(`${base}/api/projects/demo-ftth-kemang/sync-geojson`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [106.815, -6.261] },
            properties: { id: 'qgis-pole-1', nodeType: 'POLE', code: 'T-QGIS-01', name: 'Tiang dari QGIS' },
          },
        ],
      }),
    }).then((r) => r.json());
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.upsertedNodes, 1);

    const dxfRes = await fetch(`${base}/api/projects/demo-ftth-kemang/dxf`);
    assert.equal(dxfRes.status, 200);
    assert.ok((await dxfRes.text()).includes('ENTITIES'));

    const htmlRes = await fetch(`${base}/`);
    assert.equal(htmlRes.status, 200);
    assert.ok((await htmlRes.text()).includes('OpenFiber'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(tmpDir, { recursive: true, force: true });
  }

  // 8. Vercel Serverless Handler Smoke Test (with pre-parsed req.body, zero port bind)
  {
    let statusCode = 0;
    let bodyText = '';
    const mockReq = {
      method: 'POST',
      url: '/api/coax-rf',
      headers: { host: 'openfiber.vercel.app', 'x-forwarded-proto': 'https' },
      body: { nodeOutputDbmv: 40, stages: [{ kind: 'TAP', tapValueDb: 34 }] },
    };
    const mockRes = {
      writeHead(code) { statusCode = code; },
      end(chunk) { bodyText = String(chunk || ''); },
    };
    await vercelHandler(mockReq, mockRes);
    assert.equal(statusCode, 200);
    const parsed = JSON.parse(bodyText);
    assert.equal(parsed.status, 'PASS');
  }

  console.log('ALL PHASE 1-6 + VERCEL SERVERLESS TESTS PASSED');
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
