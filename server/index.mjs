import http from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ProjectStore, createDemoProject } from './storage.mjs';
import { PostgisProjectStore } from './storage-postgis.mjs';
import { AuthManager } from './auth.mjs';
import {
  DEFAULT_CATALOG,
  TIA_598_COLORS,
  SPLITTER_LOSS_DB,
  traceFromOlt,
  traceFromNode,
  locateOtdrFault,
  computeBom,
  runEngineeringAudit,
  exportGeoJson,
  exportKml,
  exportDxf,
  exportBomCsv,
} from './telecom-engine.mjs';
import {
  autoDesignFtth,
  simulateRoiScenarios,
  generateSimulatedTelemetry,
  analyzeNocOutage,
  checkSalesCoverage,
  bookCoverageCustomer,
  calculateCoaxRfCascade,
  calculatePoleLoadingAndProfile,
} from './advanced-engine.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const DATA_DIR = process.env.OPENFIBER_DATA_DIR || path.join(ROOT_DIR, 'data', 'projects');
const PHOTOS_DIR = process.env.OPENFIBER_PHOTOS_DIR || path.join(ROOT_DIR, 'data', 'photos');
const USERS_FILE = process.env.OPENFIBER_USERS_FILE || path.join(ROOT_DIR, 'data', 'users.json');
const PORT = Number(process.env.PORT || 3456);

const VALID_WORKFLOW_STATES = ['DRAFT', 'IN_REVIEW', 'APPROVED', 'CONSTRUCTION', 'AS_BUILT'];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function sendDownload(res, filename, contentType, body) {
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

async function readJsonBody(req) {
  // Handle pre-parsed body on Vercel Serverless Node runtime as well as raw HTTP streams locally
  if (req.body !== undefined && req.body !== null) {
    return typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 10 * 1024 * 1024) throw new Error('Payload too large');
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

function appendLog(project, user, action, note) {
  project.activityLog = Array.isArray(project.activityLog) ? project.activityLog : [];
  project.activityLog.push({
    at: new Date().toISOString(),
    user: user?.username || 'system',
    role: user?.role || 'SYSTEM',
    action,
    note,
  });
}

// Optional Supabase Storage upload via REST API (zero SDK dependencies)
async function uploadToSupabaseStorage({ filename, buf, mimeType }) {
  const baseUrl = process.env.SUPABASE_URL?.replace(/\/$/, '');
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const bucket = process.env.SUPABASE_BUCKET || 'openfiber-photos';
  if (!baseUrl || !serviceKey) return null;

  const uploadUrl = `${baseUrl}/storage/v1/object/${encodeURIComponent(bucket)}/${encodeURIComponent(filename)}`;
  const resp = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${serviceKey}`,
      apikey: serviceKey,
      'Content-Type': mimeType,
      'x-upsert': 'true',
    },
    body: buf,
  });
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Supabase Storage gagal (${resp.status}): ${errText}`);
  }
  return `${baseUrl}/storage/v1/object/public/${encodeURIComponent(bucket)}/${encodeURIComponent(filename)}`;
}

// Reusable HTTP request handler — used by both local Node server and Vercel Serverless (api/index.mjs)
export async function createAppHandler({
  dataDir = DATA_DIR,
  photosDir = PHOTOS_DIR,
  usersFile = USERS_FILE,
  databaseUrl = process.env.DATABASE_URL || '',
  pgPool = null,
} = {}) {
  let store;
  let storageEngine = 'json';
  let pool = pgPool;

  if (databaseUrl || pgPool) {
    store = new PostgisProjectStore(databaseUrl, { pool: pgPool });
    await store.init();
    pool = store.pool;
    storageEngine = 'postgis';
  } else {
    store = new ProjectStore(dataDir);
    await store.init();
    await mkdir(photosDir, { recursive: true });
  }

  const auth = new AuthManager(usersFile, { pool });
  await auth.init();

  return async function handleRequest(req, res) {
    try {
      const host = req.headers.host || 'localhost';
      const url = new URL(req.url, `http://${host}`);
      const pathname = url.pathname;
      const currentUser = auth.getRequestUser(req);
      const isHttps = Boolean(process.env.VERCEL) || req.headers['x-forwarded-proto'] === 'https';

      // Serve uploaded field survey photos (Postgres DB or local disk)
      const photoMatch = pathname.match(/^\/api\/photos\/([a-zA-Z0-9_.-]+)$/);
      if (photoMatch && req.method === 'GET') {
        const safeName = path.basename(photoMatch[1]);
        if (pool) {
          const r = await pool.query('SELECT mime_type, data_base64 FROM field_photos WHERE filename = $1', [safeName]);
          if (!r.rows.length) return sendJson(res, 404, { error: 'Photo not found' });
          const buf = Buffer.from(r.rows[0].data_base64, 'base64');
          res.writeHead(200, { 'Content-Type': r.rows[0].mime_type, 'Cache-Control': 'public, max-age=86400' });
          return res.end(buf);
        }
        const full = path.join(photosDir, safeName);
        if (!full.startsWith(photosDir)) return sendJson(res, 403, { error: 'Forbidden' });
        const buf = await readFile(full);
        const ext = path.extname(safeName).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'image/jpeg', 'Cache-Control': 'public, max-age=3600' });
        return res.end(buf);
      }

      // Health & standards
      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          app: 'OpenFiber Designer',
          version: '2.0.0',
          storageEngine,
          photoStorage: process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
            ? 'supabase-storage'
            : pool ? 'postgres' : 'local-disk',
          runtime: process.env.VERCEL ? 'vercel-serverless' : 'node-server',
        });
      }
      if (req.method === 'GET' && pathname === '/api/standards') {
        return sendJson(res, 200, {
          tia598: TIA_598_COLORS,
          splitterLossDb: SPLITTER_LOSS_DB,
          defaultCatalog: DEFAULT_CATALOG,
        });
      }

      // Phase 2: Auth & Multi-User Management
      if (req.method === 'GET' && pathname === '/api/auth/me') {
        return sendJson(res, 200, { user: currentUser, storageEngine });
      }
      if (req.method === 'POST' && pathname === '/api/auth/login') {
        const body = await readJsonBody(req);
        const user = await auth.authenticate(body.username, body.password);
        if (!user) return sendJson(res, 401, { error: 'Username atau password salah.' });
        const token = auth.signToken(user);
        const secureAttr = isHttps ? '; Secure' : '';
        return sendJson(
          res,
          200,
          { ok: true, user },
          { 'Set-Cookie': `openfiber_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${secureAttr}` },
        );
      }
      if (req.method === 'POST' && pathname === '/api/auth/logout') {
        const secureAttr = isHttps ? '; Secure' : '';
        return sendJson(
          res,
          200,
          { ok: true },
          { 'Set-Cookie': `openfiber_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureAttr}` },
        );
      }
      if (req.method === 'GET' && pathname === '/api/users') {
        return sendJson(res, 200, { users: await auth.listPublicUsers() });
      }
      if (req.method === 'POST' && pathname === '/api/users') {
        if (currentUser.role !== 'ADMIN') {
          return sendJson(res, 403, { error: 'Hanya ADMIN yang dapat menambah pengguna tim.' });
        }
        const body = await readJsonBody(req);
        const created = await auth.createUser(body);
        return sendJson(res, 201, { user: created });
      }

      // Phase 6: Standalone Coax/HFC RF Cascade Calculator
      if (req.method === 'POST' && pathname === '/api/coax-rf') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, calculateCoaxRfCascade(body));
      }

      // List / create projects
      if (req.method === 'GET' && pathname === '/api/projects') {
        return sendJson(res, 200, { projects: await store.list() });
      }
      if (req.method === 'POST' && pathname === '/api/projects') {
        const body = await readJsonBody(req);
        const id = body.id || `proj-${Date.now()}`;
        const proj = {
          id,
          name: body.name || 'Proyek FTTH Baru',
          description: body.description || '',
          workOrderCode: body.workOrderCode || `WO-${new Date().getFullYear()}-${String(Date.now()).slice(-3)}`,
          workflowState: 'DRAFT',
          activityLog: [],
          nocTelemetry: {},
          createdAt: new Date().toISOString(),
          nodes: body.nodes || [],
          cables: body.cables || [],
          splitters: body.splitters || [],
          splices: body.splices || [],
          catalog: body.catalog || structuredClone(DEFAULT_CATALOG),
        };
        appendLog(proj, currentUser, 'CREATE', `Proyek '${proj.name}' dibuat.`);
        const saved = await store.save(proj);
        return sendJson(res, 201, saved);
      }

      // Reset demo project
      if (req.method === 'POST' && pathname === '/api/projects/demo/reset') {
        const demo = await store.save(createDemoProject());
        return sendJson(res, 200, demo);
      }

      // Project-scoped routes: /api/projects/:id[/action[/subAction]]
      const match = pathname.match(/^\/api\/projects\/([a-zA-Z0-9_-]+)(?:\/([a-zA-Z0-9_-]+)(?:\/([a-zA-Z0-9_-]+))?)?$/);
      if (match) {
        const [, projectId, action, subAction] = match;

        if (!action && req.method === 'GET') {
          return sendJson(res, 200, await store.get(projectId));
        }
        if (!action && req.method === 'PUT') {
          const body = await readJsonBody(req);
          const saved = await store.save({ ...body, id: projectId });
          return sendJson(res, 200, saved);
        }
        if (!action && req.method === 'DELETE') {
          await store.delete(projectId);
          return sendJson(res, 200, { deleted: projectId });
        }

        const project = await store.get(projectId);

        // Phase 2: Lifecycle Workflow Approval Transition
        if (action === 'workflow' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const targetState = String(body.state || '').toUpperCase();
          if (!VALID_WORKFLOW_STATES.includes(targetState)) {
            return sendJson(res, 400, { error: 'Status workflow tidak valid.' });
          }
          if (targetState === 'APPROVED' && !['ADMIN', 'REVIEWER'].includes(currentUser.role)) {
            return sendJson(res, 403, { error: 'Hanya REVIEWER atau ADMIN yang dapat menyetujui (APPROVE) desain.' });
          }
          const prev = project.workflowState || 'DRAFT';
          project.workflowState = targetState;
          appendLog(project, currentUser, `WORKFLOW:${prev}->${targetState}`, String(body.note || `Status diubah ke ${targetState}`));
          const saved = await store.save(project);
          return sendJson(res, 200, { ok: true, workflowState: saved.workflowState, activityLog: saved.activityLog });
        }

        // Phase 1 Core Analytics
        if (action === 'bom' && req.method === 'GET') {
          return sendJson(res, 200, computeBom(project));
        }

        if (action === 'audit' && req.method === 'GET') {
          const wavelengthNm = Number(url.searchParams.get('wavelength') || 1490);
          const maxAerialSpanM = Number(url.searchParams.get('maxSpan') || 80);
          return sendJson(res, 200, runEngineeringAudit(project, { wavelengthNm, maxAerialSpanM }));
        }

        if (action === 'trace' && req.method === 'GET') {
          const wavelengthNm = Number(url.searchParams.get('wavelength') || 1490);
          const oltId = url.searchParams.get('oltId');
          const nodeId = url.searchParams.get('nodeId');
          const port = url.searchParams.get('port');

          let circuits = [];
          if (nodeId) {
            circuits = traceFromNode(project, nodeId, { wavelengthNm });
          } else if (oltId) {
            circuits = traceFromOlt(project, oltId, { port: port ? Number(port) : null, wavelengthNm });
          } else {
            for (const olt of (project.nodes || []).filter((n) => n.type === 'OLT')) {
              circuits.push(...traceFromOlt(project, olt.id, { wavelengthNm }));
            }
          }
          return sendJson(res, 200, { wavelengthNm, circuits });
        }

        if (action === 'otdr' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const wavelengthNm = Number(body.wavelengthNm || 1490);
          let circuits = [];
          if (body.endNodeId) {
            circuits = traceFromNode(project, body.endNodeId, { wavelengthNm });
          } else if (body.oltId) {
            circuits = traceFromOlt(project, body.oltId, { wavelengthNm });
          } else {
            for (const olt of (project.nodes || []).filter((n) => n.type === 'OLT')) {
              circuits.push(...traceFromOlt(project, olt.id, { wavelengthNm }));
            }
          }
          const targetCircuit = circuits[Number(body.circuitIndex || 0)] || circuits[0];
          const result = locateOtdrFault(targetCircuit, body.distanceMeters);
          return sendJson(res, result.ok ? 200 : 400, { ...result, circuit: targetCircuit || null });
        }

        // Phase 3: Geotagged Field Survey Photos (3-tier: Supabase Storage -> Postgres -> Local Disk)
        if (action === 'photos' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const { nodeId, caption = '', dataUrl, gpsCoord = null } = body;
          const node = (project.nodes || []).find((n) => n.id === nodeId);
          if (!node) return sendJson(res, 404, { error: 'Node not found' });
          const m = String(dataUrl || '').match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
          if (!m) return sendJson(res, 400, { error: 'Format foto tidak valid (gunakan PNG/JPEG/WebP).' });
          const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
          const mimeType = `image/${ext === 'jpg' ? 'jpeg' : ext}`;
          const filename = `${projectId}_${nodeId}_${Date.now()}.${ext}`.replace(/[^a-zA-Z0-9_.-]/g, '_');
          const buf = Buffer.from(m[2], 'base64');
          if (buf.length > 4 * 1024 * 1024) return sendJson(res, 413, { error: 'Ukuran foto maksimal 4 MB.' });

          let photoUrl = await uploadToSupabaseStorage({ filename, buf, mimeType });
          if (!photoUrl) {
            if (pool) {
              await pool.query(
                'INSERT INTO field_photos (filename, mime_type, data_base64) VALUES ($1, $2, $3) ON CONFLICT (filename) DO UPDATE SET data_base64 = EXCLUDED.data_base64',
                [filename, mimeType, m[2]],
              );
            } else {
              await writeFile(path.join(photosDir, filename), buf);
            }
            photoUrl = `/api/photos/${filename}`;
          }

          const photo = {
            id: `ph-${Date.now()}`,
            url: photoUrl,
            caption: String(caption).slice(0, 160),
            gpsCoord,
            uploadedBy: currentUser.username,
            uploadedAt: new Date().toISOString(),
          };
          node.photos = Array.isArray(node.photos) ? [...node.photos, photo] : [photo];
          appendLog(project, currentUser, 'FIELD_PHOTO', `Unggah foto survei pada ${node.code}.`);
          await store.save(project);
          return sendJson(res, 201, photo);
        }

        // Phase 4: Algorithmic Auto-Design FTTH & ROI Scenarios
        if (action === 'auto-design' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const resAuto = autoDesignFtth(project, body);
          if (!resAuto.ok) return sendJson(res, 400, resAuto);
          appendLog(
            resAuto.project,
            currentUser,
            'AUTO_DESIGN',
            `Auto-Design: +${resAuto.created.odcs} ODC, +${resAuto.created.odps} ODP, +${resAuto.created.cables} kabel untuk ${resAuto.created.homepasses} homepass.`,
          );
          const saved = await store.save(resAuto.project);
          return sendJson(res, 200, { ...resAuto, project: saved });
        }

        if (action === 'roi' && req.method === 'POST') {
          const body = await readJsonBody(req);
          return sendJson(res, 200, simulateRoiScenarios(project, body));
        }

        // Phase 5: Live NOC Monitoring & External OLT Webhook + Sales Coverage
        if (action === 'noc' && !subAction && req.method === 'GET') {
          return sendJson(res, 200, analyzeNocOutage(project));
        }
        if (action === 'noc' && subAction === 'simulate' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const scenario = String(body.scenario || 'NORMAL').toUpperCase();
          project.nocTelemetry = generateSimulatedTelemetry(project, scenario);
          appendLog(project, currentUser, `NOC_SIM:${scenario}`, `Simulasi NOC skenario ${scenario}.`);
          await store.save(project);
          return sendJson(res, 200, {
            scenario,
            telemetry: project.nocTelemetry,
            analysis: analyzeNocOutage(project, project.nocTelemetry),
          });
        }
        if (action === 'noc' && subAction === 'telemetry' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const incoming = body.telemetry || {};
          const byCode = new Map((project.nodes || []).map((n) => [n.code, n.id]));
          project.nocTelemetry = { ...(project.nocTelemetry || {}) };
          for (const [key, val] of Object.entries(incoming)) {
            const targetId = byCode.get(key) || key;
            project.nocTelemetry[targetId] = {
              status: ['ONLINE', 'DEGRADED', 'LOS'].includes(val.status) ? val.status : 'ONLINE',
              actualRxDbm: Number(val.actualRxDbm ?? -18.0),
              tempC: Number(val.tempC ?? 40),
              lastSeen: new Date().toISOString(),
            };
          }
          await store.save(project);
          return sendJson(res, 200, {
            ok: true,
            telemetry: project.nocTelemetry,
            analysis: analyzeNocOutage(project, project.nocTelemetry),
          });
        }

        if (action === 'coverage' && !subAction && req.method === 'POST') {
          const body = await readJsonBody(req);
          if (!Array.isArray(body.coord) || body.coord.length < 2) {
            return sendJson(res, 400, { error: 'Koordinat [lng, lat] wajib diisi.' });
          }
          return sendJson(res, 200, checkSalesCoverage(project, body.coord, body));
        }
        if (action === 'coverage' && subAction === 'book' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const booked = bookCoverageCustomer(project, body);
          if (!booked.ok) return sendJson(res, 400, booked);
          appendLog(
            booked.project,
            currentUser,
            'SALES_BOOKING',
            `Booking ${booked.ont.code} (${booked.ont.name}) ke ${booked.odpCode} Port #${booked.bookedPort}.`,
          );
          const saved = await store.save(booked.project);
          return sendJson(res, 201, { ...booked, project: saved });
        }

        // Phase 6: Aerial Pole Structural Loading & 3D Elevation Clearance Profile
        if (action === 'pole-loading' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const resPole = calculatePoleLoadingAndProfile(project, body.cableId, body);
          return sendJson(res, resPole.ok ? 200 : 400, resPole);
        }

        // Two-way GeoJSON sync endpoint used by QGIS Desktop Plugin
        if (action === 'sync-geojson' && req.method === 'POST') {
          const geo = await readJsonBody(req);
          const features = Array.isArray(geo?.features) ? geo.features : [];
          const nodeById = new Map((project.nodes || []).map((n) => [n.id, n]));
          const cableById = new Map((project.cables || []).map((c) => [c.id, c]));
          let upsertedNodes = 0;
          let upsertedCables = 0;

          for (const f of features) {
            const geom = f?.geometry;
            const p = f?.properties || {};
            if (geom?.type === 'Point' && Array.isArray(geom.coordinates)) {
              const id = p.id || f.id || `qgis-n-${Date.now()}-${upsertedNodes}`;
              const existing = nodeById.get(id);
              nodeById.set(id, {
                id,
                type: ['OLT', 'ODC', 'CLOSURE', 'ODP', 'POLE', 'MANHOLE', 'ONT'].includes(p.nodeType)
                  ? p.nodeType
                  : (existing?.type || 'POLE'),
                code: p.code || existing?.code || `QGIS-${upsertedNodes + 1}`,
                name: p.name || existing?.name || 'Aset QGIS',
                status: p.status || existing?.status || 'PLANNING',
                coord: [Number(geom.coordinates[0]), Number(geom.coordinates[1])],
                props: existing?.props || {},
                photos: existing?.photos || [],
                notes: p.notes ?? existing?.notes ?? '',
              });
              upsertedNodes++;
            } else if (geom?.type === 'LineString' && Array.isArray(geom.coordinates) && geom.coordinates.length >= 2) {
              const id = p.id || f.id || `qgis-c-${Date.now()}-${upsertedCables}`;
              const existing = cableById.get(id);
              cableById.set(id, {
                id,
                type: ['FEEDER', 'DISTRIBUTION', 'DROP', 'DUCT'].includes(p.cableType)
                  ? p.cableType
                  : (existing?.type || 'DISTRIBUTION'),
                code: p.code || existing?.code || `QGIS-C-${upsertedCables + 1}`,
                name: p.name || existing?.name || 'Kabel QGIS',
                cores: Number(p.cores) || existing?.cores || 12,
                installMode: p.installMode || existing?.installMode || 'AERIAL',
                slackPct: Number.isFinite(Number(p.slackPct)) ? Number(p.slackPct) : (existing?.slackPct ?? 10),
                status: p.status || existing?.status || 'PLANNING',
                fromNodeId: p.fromNodeId ?? existing?.fromNodeId ?? null,
                toNodeId: p.toNodeId ?? existing?.toNodeId ?? null,
                coords: geom.coordinates.map(([lng, lat]) => [Number(lng), Number(lat)]),
                props: existing?.props || {},
                notes: p.notes ?? existing?.notes ?? '',
              });
              upsertedCables++;
            }
          }

          project.nodes = [...nodeById.values()];
          project.cables = [...cableById.values()];
          appendLog(project, currentUser, 'QGIS_SYNC', `Sync QGIS: ${upsertedNodes} node & ${upsertedCables} kabel.`);
          await store.save(project);
          return sendJson(res, 200, { ok: true, upsertedNodes, upsertedCables, project });
        }

        // Standard File Exports
        if (action === 'geojson' && req.method === 'GET') {
          const geo = JSON.stringify(exportGeoJson(project), null, 2);
          return sendDownload(res, `${projectId}.geojson`, 'application/geo+json; charset=utf-8', geo);
        }
        if (action === 'kml' && req.method === 'GET') {
          return sendDownload(res, `${projectId}.kml`, 'application/vnd.google-earth.kml+xml; charset=utf-8', exportKml(project));
        }
        if (action === 'dxf' && req.method === 'GET') {
          return sendDownload(res, `${projectId}.dxf`, 'application/dxf; charset=utf-8', exportDxf(project));
        }
        if (action === 'bom-csv' && req.method === 'GET') {
          return sendDownload(res, `${projectId}-bom.csv`, 'text/csv; charset=utf-8', exportBomCsv(project));
        }
      }

      // Static frontend files (for local server; on Vercel, public/ is served directly by CDN)
      let reqPath = pathname === '/' ? '/index.html' : pathname;
      const safePath = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, '');
      const fullPath = path.join(PUBLIC_DIR, safePath);
      if (!fullPath.startsWith(PUBLIC_DIR)) return sendJson(res, 403, { error: 'Forbidden' });
      try {
        const content = await readFile(fullPath);
        const ext = path.extname(fullPath);
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        return res.end(content);
      } catch {
        return sendJson(res, 404, { error: 'Not found' });
      }
    } catch (err) {
      const status = err.code === 'ENOENT' ? 404 : err.message === 'Payload too large' ? 413 : 500;
      return sendJson(res, status, { error: err.message || 'Internal Server Error' });
    }
  };
}

export async function createServer(options = {}) {
  const handler = await createAppHandler(options);
  return http.createServer(handler);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = await createServer();
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`OpenFiber Designer running at http://127.0.0.1:${PORT} (storage=${process.env.DATABASE_URL ? 'postgis' : 'json'})`);
  });
}
