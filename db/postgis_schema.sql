-- OpenFiber Designer — PostgreSQL + PostGIS Schema (Phase 2: Multi-User + QGIS Plugin Sync)
-- Compatible with PostgreSQL 14+ and PostGIS 3+. Maps 1:1 to OpenFiber Web Studio JSON data model.

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS projects (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug            TEXT UNIQUE NOT NULL,
    name            TEXT NOT NULL,
    description     TEXT DEFAULT '',
    work_order_code TEXT DEFAULT 'WO-001',
    srid            INTEGER DEFAULT 4326,
    catalog_json    JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Facilities & Equipment Nodes (OLT, ODC, CLOSURE, ODP, POLE, MANHOLE, ONT)
-- Direct QGIS Vector Layer: public.network_nodes
CREATE TABLE IF NOT EXISTS network_nodes (
    id              TEXT PRIMARY KEY,
    project_id      UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    node_type       TEXT NOT NULL CHECK (node_type IN ('OLT', 'ODC', 'CLOSURE', 'ODP', 'POLE', 'MANHOLE', 'ONT')),
    code            TEXT NOT NULL,
    name            TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'PLANNING' CHECK (status IN ('PLANNING', 'CONSTRUCTION', 'AS-BUILT')),
    geom            GEOMETRY(Point, 4326) NOT NULL,
    props           JSONB NOT NULL DEFAULT '{}'::jsonb,
    notes           TEXT DEFAULT '',
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_network_nodes_geom ON network_nodes USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_network_nodes_project ON network_nodes (project_id, node_type);

-- Fiber Cables & Underground Ducts (FEEDER, DISTRIBUTION, DROP, DUCT)
-- Direct QGIS Vector Layer: public.network_cables
CREATE TABLE IF NOT EXISTS network_cables (
    id              TEXT PRIMARY KEY,
    project_id      UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    cable_type      TEXT NOT NULL CHECK (cable_type IN ('FEEDER', 'DISTRIBUTION', 'DROP', 'DUCT')),
    code            TEXT NOT NULL,
    name            TEXT NOT NULL,
    cores           INTEGER NOT NULL DEFAULT 12,
    install_mode    TEXT NOT NULL DEFAULT 'AERIAL' CHECK (install_mode IN ('AERIAL', 'UNDERGROUND')),
    slack_pct       NUMERIC(5,2) NOT NULL DEFAULT 10.0,
    status          TEXT NOT NULL DEFAULT 'PLANNING' CHECK (status IN ('PLANNING', 'CONSTRUCTION', 'AS-BUILT')),
    from_node_id    TEXT REFERENCES network_nodes(id) ON DELETE SET NULL,
    to_node_id      TEXT REFERENCES network_nodes(id) ON DELETE SET NULL,
    geom            GEOMETRY(LineString, 4326) NOT NULL,
    props           JSONB NOT NULL DEFAULT '{}'::jsonb,
    notes           TEXT DEFAULT '',
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_network_cables_geom ON network_cables USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_network_cables_project ON network_cables (project_id, cable_type);

-- Optical Splitters inside ODC / ODP / CLOSURE nodes
CREATE TABLE IF NOT EXISTS optical_splitters (
    id              TEXT PRIMARY KEY,
    project_id      UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    node_id         TEXT NOT NULL REFERENCES network_nodes(id) ON DELETE CASCADE,
    name            TEXT NOT NULL,
    ratio           TEXT NOT NULL CHECK (ratio IN ('1:2', '1:4', '1:8', '1:16', '1:32')),
    loss_db         NUMERIC(5,2) NOT NULL
);

-- Core-to-Core Fusion Splices & Patch Connections inside a node
CREATE TABLE IF NOT EXISTS fiber_splices (
    id              TEXT PRIMARY KEY,
    project_id      UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    node_id         TEXT NOT NULL REFERENCES network_nodes(id) ON DELETE CASCADE,
    endpoint_a      JSONB NOT NULL,
    endpoint_b      JSONB NOT NULL,
    splice_type     TEXT NOT NULL DEFAULT 'FUSION' CHECK (splice_type IN ('FUSION', 'CONNECTOR')),
    loss_db         NUMERIC(5,3) NOT NULL DEFAULT 0.050
);
CREATE INDEX IF NOT EXISTS idx_fiber_splices_node ON fiber_splices (project_id, node_id);

-- Convenience View for QGIS with metric cable length computed directly via PostGIS geography
CREATE OR REPLACE VIEW qgis_cables_view AS
SELECT
    c.id,
    c.project_id,
    c.cable_type,
    c.code,
    c.name,
    c.cores,
    c.install_mode,
    c.slack_pct,
    c.status,
    ROUND(ST_Length(c.geom::geography)::numeric, 2) AS physical_length_m,
    ROUND((ST_Length(c.geom::geography) * (1 + c.slack_pct / 100.0))::numeric, 2) AS optical_length_m,
    c.geom
FROM network_cables c;

-- Multi-user Team Accounts (Phase 2 — persistent on Vercel / Cloud Postgres)
CREATE TABLE IF NOT EXISTS app_users (
    id            TEXT PRIMARY KEY,
    username      TEXT UNIQUE NOT NULL,
    name          TEXT NOT NULL,
    role          TEXT NOT NULL CHECK (role IN ('ADMIN', 'DRAFTER', 'REVIEWER', 'FIELD')),
    password_hash TEXT NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Fallback Field Survey Photo Storage in Postgres (used when Supabase Storage bucket is not configured)
CREATE TABLE IF NOT EXISTS field_photos (
    filename      TEXT PRIMARY KEY,
    mime_type     TEXT NOT NULL,
    data_base64   TEXT NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
