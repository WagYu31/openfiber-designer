// Drop-in PostgreSQL + PostGIS Storage Adapter (Supabase, Neon, or Docker PostGIS)
// Auto-initializes PostGIS tables on first cold start so deploying on Vercel + Supabase/Neon is zero-hassle.

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CATALOG } from './telecom-engine.mjs';
import { createDemoProject } from './storage.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_FILE = path.resolve(__dirname, '../db/postgis_schema.sql');

export class PostgisProjectStore {
  constructor(connectionString, { pool = null } = {}) {
    this.connectionString = connectionString;
    this.pool = pool;
  }

  async init() {
    if (!this.pool) {
      let pg;
      try {
        pg = await import('pg');
      } catch {
        throw new Error('DATABASE_URL disetel tetapi paket npm "pg" belum terpasang. Jalankan: npm install pg');
      }
      const Pool = pg.default?.Pool || pg.Pool;
      // Strip channel_binding query param (Neon default) for broad node-postgres TLS compatibility
      let cleanUrl = this.connectionString;
      try {
        const parsed = new URL(this.connectionString);
        parsed.searchParams.delete('channel_binding');
        cleanUrl = parsed.toString();
      } catch { /* keep original */ }
      const isCloud = /supabase|neon|amazonaws|render|railway|sslmode=require/i.test(cleanUrl);
      this.pool = new Pool({
        connectionString: cleanUrl,
        max: 5,
        ...(isCloud ? { ssl: { rejectUnauthorized: false } } : {}),
      });
    }

    // Bootstrap schema idempotently so fresh Supabase / Neon databases work immediately on first deploy
    const rawDdl = await readFile(SCHEMA_FILE, 'utf8');
    // Run extension statements gracefully in case cloud provider manages extensions in a separate schema
    try { await this.pool.query('CREATE EXTENSION IF NOT EXISTS postgis'); } catch { /* already enabled via dashboard */ }
    try { await this.pool.query('CREATE EXTENSION IF NOT EXISTS pgcrypto'); } catch { /* gen_random_uuid built-in on PG14+ */ }
    const tableDdl = rawDdl.replace(/^\s*CREATE EXTENSION[^\n]*;\s*$/gim, '');
    await this.pool.query(tableDdl);

    const { rows } = await this.pool.query('SELECT COUNT(*)::int AS cnt FROM projects');
    if (rows[0].cnt === 0) {
      await this.save(createDemoProject());
    }
  }

  async list() {
    const { rows } = await this.pool.query(`
      SELECT p.slug AS id, p.name, p.work_order_code AS "workOrderCode", p.updated_at AS "updatedAt",
             (SELECT COUNT(*)::int FROM network_nodes n WHERE n.project_id = p.id) AS "nodeCount",
             (SELECT COUNT(*)::int FROM network_cables c WHERE c.project_id = p.id) AS "cableCount"
      FROM projects p
      ORDER BY p.updated_at DESC
    `);
    return rows;
  }

  async get(slug) {
    const pRes = await this.pool.query('SELECT * FROM projects WHERE slug = $1', [slug]);
    if (!pRes.rows.length) {
      const err = new Error('Project not found');
      err.code = 'ENOENT';
      throw err;
    }
    const p = pRes.rows[0];
    const [nodesR, cablesR, splittersR, splicesR] = await Promise.all([
      this.pool.query(`SELECT id, node_type AS type, code, name, status, ST_X(geom) AS lng, ST_Y(geom) AS lat, props, notes FROM network_nodes WHERE project_id = $1`, [p.id]),
      this.pool.query(`SELECT id, cable_type AS type, code, name, cores, install_mode AS "installMode", slack_pct::float AS "slackPct", status, from_node_id AS "fromNodeId", to_node_id AS "toNodeId", ST_AsGeoJSON(geom)::json AS geojson, props, notes FROM network_cables WHERE project_id = $1`, [p.id]),
      this.pool.query(`SELECT id, node_id AS "nodeId", name, ratio, loss_db::float AS "lossDb" FROM optical_splitters WHERE project_id = $1`, [p.id]),
      this.pool.query(`SELECT id, node_id AS "nodeId", endpoint_a AS a, endpoint_b AS b, splice_type AS type, loss_db::float AS "lossDb" FROM fiber_splices WHERE project_id = $1`, [p.id]),
    ]);

    const meta = p.catalog_json || {};
    return {
      id: p.slug,
      name: p.name,
      description: p.description || '',
      workOrderCode: p.work_order_code || '',
      workflowState: meta._workflowState || 'DRAFT',
      activityLog: meta._activityLog || [],
      nocTelemetry: meta._nocTelemetry || {},
      catalog: { ...DEFAULT_CATALOG, ...(meta.catalog || {}) },
      nodes: nodesR.rows.map((r) => ({
        id: r.id,
        type: r.type,
        code: r.code,
        name: r.name,
        status: r.status,
        coord: [r.lng, r.lat],
        props: r.props || {},
        photos: r.props?._photos || [],
        notes: r.notes || '',
      })),
      cables: cablesR.rows.map((r) => ({
        id: r.id,
        type: r.type,
        code: r.code,
        name: r.name,
        cores: r.cores,
        installMode: r.installMode,
        slackPct: r.slackPct,
        status: r.status,
        fromNodeId: r.fromNodeId,
        toNodeId: r.toNodeId,
        coords: r.geojson?.coordinates || [],
        props: r.props || {},
        notes: r.notes || '',
      })),
      splitters: splittersR.rows,
      splices: splicesR.rows,
      updatedAt: p.updated_at,
    };
  }

  async save(project) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const catalogBlob = {
        catalog: project.catalog || DEFAULT_CATALOG,
        _workflowState: project.workflowState || 'DRAFT',
        _activityLog: Array.isArray(project.activityLog) ? project.activityLog.slice(-100) : [],
        _nocTelemetry: project.nocTelemetry || {},
      };
      const up = await client.query(
        `INSERT INTO projects (slug, name, description, work_order_code, catalog_json, updated_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, NOW())
         ON CONFLICT (slug) DO UPDATE SET
           name = EXCLUDED.name,
           description = EXCLUDED.description,
           work_order_code = EXCLUDED.work_order_code,
           catalog_json = EXCLUDED.catalog_json,
           updated_at = NOW()
         RETURNING id`,
        [project.id, project.name, project.description || '', project.workOrderCode || '', JSON.stringify(catalogBlob)],
      );
      const projectUuid = up.rows[0].id;

      await client.query('DELETE FROM fiber_splices WHERE project_id = $1', [projectUuid]);
      await client.query('DELETE FROM optical_splitters WHERE project_id = $1', [projectUuid]);
      await client.query('DELETE FROM network_cables WHERE project_id = $1', [projectUuid]);
      await client.query('DELETE FROM network_nodes WHERE project_id = $1', [projectUuid]);

      for (const n of project.nodes || []) {
        const propsWithPhotos = { ...(n.props || {}), _photos: n.photos || [] };
        await client.query(
          `INSERT INTO network_nodes (id, project_id, node_type, code, name, status, geom, props, notes)
           VALUES ($1, $2, $3, $4, $5, $6, ST_SetSRID(ST_MakePoint($7, $8), 4326), $9::jsonb, $10)`,
          [n.id, projectUuid, n.type, n.code, n.name, n.status || 'PLANNING', n.coord[0], n.coord[1], JSON.stringify(propsWithPhotos), n.notes || ''],
        );
      }

      for (const c of project.cables || []) {
        if (!c.coords || c.coords.length < 2) continue;
        const lineGeo = JSON.stringify({ type: 'LineString', coordinates: c.coords });
        await client.query(
          `INSERT INTO network_cables (id, project_id, cable_type, code, name, cores, install_mode, slack_pct, status, from_node_id, to_node_id, geom, props, notes)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, ST_SetSRID(ST_GeomFromGeoJSON($12), 4326), $13::jsonb, $14)`,
          [c.id, projectUuid, c.type, c.code, c.name, c.cores, c.installMode || 'AERIAL', c.slackPct ?? 10, c.status || 'PLANNING', c.fromNodeId || null, c.toNodeId || null, lineGeo, JSON.stringify(c.props || {}), c.notes || ''],
        );
      }

      for (const s of project.splitters || []) {
        await client.query(
          `INSERT INTO optical_splitters (id, project_id, node_id, name, ratio, loss_db)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [s.id, projectUuid, s.nodeId, s.name, s.ratio, s.lossDb],
        );
      }

      for (const sp of project.splices || []) {
        await client.query(
          `INSERT INTO fiber_splices (id, project_id, node_id, endpoint_a, endpoint_b, splice_type, loss_db)
           VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7)`,
          [sp.id, projectUuid, sp.nodeId, JSON.stringify(sp.a), JSON.stringify(sp.b), sp.type || 'FUSION', sp.lossDb ?? 0.05],
        );
      }

      await client.query('COMMIT');
      return { ...project, updatedAt: new Date().toISOString() };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async delete(slug) {
    await this.pool.query('DELETE FROM projects WHERE slug = $1', [slug]);
  }
}
