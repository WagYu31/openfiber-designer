// Zero-dependency Multi-User Auth & RBAC (scrypt password hashing + HMAC-SHA256 signed session cookie)
// Supports both local JSON file storage and stateless PostgreSQL (`app_users`) for Vercel + Supabase/Neon.

import crypto from 'node:crypto';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';

export const ROLES = ['ADMIN', 'DRAFTER', 'REVIEWER', 'FIELD'];

export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  const [salt, expected] = String(stored || '').split(':');
  if (!salt || !expected) return false;
  const actual = crypto.scryptSync(String(password), salt, 32).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expected, 'hex'));
}

function defaultSeedUsers() {
  return [
    { id: 'u-admin', username: 'admin', name: 'Budi (Admin)', role: 'ADMIN', passwordHash: hashPassword('admin123') },
    { id: 'u-drafter', username: 'drafter', name: 'Sari (Drafter GIS)', role: 'DRAFTER', passwordHash: hashPassword('drafter123') },
    { id: 'u-reviewer', username: 'reviewer', name: 'Andi (QA Reviewer)', role: 'REVIEWER', passwordHash: hashPassword('reviewer123') },
    { id: 'u-field', username: 'lapangan', name: 'Rizky (Teknisi Lapangan)', role: 'FIELD', passwordHash: hashPassword('lapangan123') },
  ];
}

export class AuthManager {
  constructor(
    usersFile,
    { secret = process.env.OPENFIBER_SESSION_SECRET || 'openfiber-local-dev-secret-change-me', pool = null } = {},
  ) {
    this.usersFile = usersFile;
    this.secret = secret;
    this.pool = pool;
    this.users = [];
  }

  async init() {
    if (this.pool) {
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS app_users (
          id TEXT PRIMARY KEY,
          username TEXT UNIQUE NOT NULL,
          name TEXT NOT NULL,
          role TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      const { rows } = await this.pool.query('SELECT id, username, name, role, password_hash AS "passwordHash" FROM app_users');
      if (rows.length === 0) {
        const seed = defaultSeedUsers();
        for (const u of seed) {
          await this.pool.query(
            'INSERT INTO app_users (id, username, name, role, password_hash) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (username) DO NOTHING',
            [u.id, u.username, u.name, u.role, u.passwordHash],
          );
        }
        this.users = seed;
      } else {
        this.users = rows;
      }
      return;
    }

    await mkdir(path.dirname(this.usersFile), { recursive: true });
    try {
      const raw = await readFile(this.usersFile, 'utf8');
      this.users = JSON.parse(raw);
    } catch {
      this.users = defaultSeedUsers();
      await this._persistFile();
    }
  }

  async _persistFile() {
    const tmp = `${this.usersFile}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, JSON.stringify(this.users, null, 2), 'utf8');
    await rename(tmp, this.usersFile);
  }

  async listPublicUsers() {
    if (this.pool) {
      const { rows } = await this.pool.query('SELECT id, username, name, role FROM app_users ORDER BY created_at ASC');
      return rows;
    }
    return this.users.map(({ id, username, name, role }) => ({ id, username, name, role }));
  }

  async authenticate(username, password) {
    const clean = String(username || '').toLowerCase().trim();
    let u = null;
    if (this.pool) {
      const { rows } = await this.pool.query(
        'SELECT id, username, name, role, password_hash AS "passwordHash" FROM app_users WHERE LOWER(username) = $1 LIMIT 1',
        [clean],
      );
      u = rows[0] || null;
    } else {
      u = this.users.find((x) => x.username.toLowerCase() === clean) || null;
    }
    if (!u || !verifyPassword(password, u.passwordHash)) return null;
    return { id: u.id, username: u.username, name: u.name, role: u.role };
  }

  async createUser({ username, name, role, password }) {
    const cleanUser = String(username || '').toLowerCase().trim().replace(/[^a-z0-9._-]/g, '');
    if (!cleanUser || !password || password.length < 4) {
      throw new Error('Username dan password minimal 4 karakter wajib diisi.');
    }
    if (!ROLES.includes(role)) throw new Error('Role tidak valid.');

    const user = {
      id: `u-${Date.now()}`,
      username: cleanUser,
      name: String(name || cleanUser).trim(),
      role,
      passwordHash: hashPassword(password),
    };

    if (this.pool) {
      const existing = await this.pool.query('SELECT 1 FROM app_users WHERE username = $1', [cleanUser]);
      if (existing.rows.length) throw new Error('Username sudah terdaftar.');
      await this.pool.query(
        'INSERT INTO app_users (id, username, name, role, password_hash) VALUES ($1, $2, $3, $4, $5)',
        [user.id, user.username, user.name, user.role, user.passwordHash],
      );
    } else {
      if (this.users.some((u) => u.username === cleanUser)) throw new Error('Username sudah terdaftar.');
      this.users.push(user);
      await this._persistFile();
    }
    return { id: user.id, username: user.username, name: user.name, role: user.role };
  }

  signToken(user) {
    const payload = Buffer.from(
      JSON.stringify({ id: user.id, username: user.username, name: user.name, role: user.role, exp: Date.now() + 7 * 86400_000 }),
    ).toString('base64url');
    const sig = crypto.createHmac('sha256', this.secret).update(payload).digest('base64url');
    return `${payload}.${sig}`;
  }

  verifyToken(token) {
    if (!token || !token.includes('.')) return null;
    const [payload, sig] = token.split('.');
    const expected = crypto.createHmac('sha256', this.secret).update(payload).digest('base64url');
    if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
      return null;
    }
    try {
      const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      if (data.exp && Date.now() > data.exp) return null;
      return data;
    } catch {
      return null;
    }
  }

  getRequestUser(req) {
    const cookieHeader = req.headers.cookie || '';
    const match = cookieHeader.match(/(?:^|;\s*)openfiber_session=([^;]+)/);
    const verified = match ? this.verifyToken(match[1]) : null;
    if (verified) return verified;
    return { id: 'u-drafter', username: 'drafter', name: 'Sari (Drafter GIS)', role: 'DRAFTER', implicit: true };
  }
}
