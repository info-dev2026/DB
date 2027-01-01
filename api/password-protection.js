/* ============================================================
   api/password-protection.js
   Vercel Serverless Function: Admin-only toggle for industry
   password protection (`sites.password_protected` in PostgreSQL).

   - GET  → returns { ok: true, statuses: { [siteCode]: boolean } }
   - PATCH / POST → ADMIN JWT ONLY. Updates password_protected
                    (and optional passcode) directly in PostgreSQL.
   ============================================================ */

const crypto = require('crypto');

let Pool;
try {
  Pool = require('pg').Pool;
} catch (e) {
  try {
    Pool = require('../backend/node_modules/pg').Pool;
  } catch (e2) {
    Pool = require('./backend/node_modules/pg').Pool;
  }
}

const DATABASE_URL =
  process.env.DATABASE_URL ||
  'postgresql://saaphzone_user:2ojnbmErthu0g3WkAjIy0kG3C8x9us5l@dpg-dar1uc8473hc739hmh80-a.ohio-postgres.render.com/saaphzone';

const JWT_SECRET =
  process.env.JWT_SECRET || 'sz_saaphzone_secure_jwt_secret_token_2026';

let pool;
let schemaReady = false;

function getPool() {
  if (!pool) {
    pool = new Pool({
      connectionString: DATABASE_URL,
      ssl: { rejectUnauthorized: false },
      max: 5,
      idleTimeoutMillis: 30000,
    });
  }
  return pool;
}

async function ensureColumn(p) {
  if (schemaReady) return;
  await p.query(`
    ALTER TABLE sites
    ADD COLUMN IF NOT EXISTS password_protected BOOLEAN NOT NULL DEFAULT TRUE;
  `);
  schemaReady = true;
}

function base64UrlDecode(str) {
  let s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Buffer.from(s, 'base64');
}

function verifyJwt(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;

  try {
    const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8'));
    if (header.alg !== 'HS256') return null;

    const data = `${headerB64}.${payloadB64}`;
    const expected = crypto
      .createHmac('sha256', JWT_SECRET)
      .update(data)
      .digest();
    const actual = base64UrlDecode(sigB64);

    if (expected.length !== actual.length) return null;
    if (!crypto.timingSafeEqual(expected, actual)) return null;

    const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8'));
    if (payload.exp && Date.now() >= payload.exp * 1000) return null;
    return payload;
  } catch {
    return null;
  }
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,POST,PATCH,PUT');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization'
  );

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const hdr = req.headers.authorization || req.headers.Authorization || '';
  const token = hdr.startsWith('Bearer ') ? hdr.slice(7).trim() : null;
  const user = verifyJwt(token);

  if (!user) {
    return res.status(401).json({ ok: false, error: 'Authentication required' });
  }

  const p = getPool();

  try {
    await ensureColumn(p);

    /* ---------- GET: status map for authenticated dashboard ---------- */
    if (req.method === 'GET') {
      const result = await p.query(
        'SELECT site_code, password_protected FROM sites;'
      );
      const statuses = {};
      for (const row of result.rows) {
        if (row.site_code) {
          statuses[row.site_code] = row.password_protected !== false;
        }
      }
      return res.status(200).json({ ok: true, statuses });
    }

    /* ---------- PATCH / POST / PUT: ADMIN ONLY ---------- */
    if (req.method === 'PATCH' || req.method === 'POST' || req.method === 'PUT') {
      if (user.role !== 'admin') {
        return res.status(403).json({
          ok: false,
          error: 'Forbidden: Only Administrator can change password protection.',
        });
      }

      const body =
        typeof req.body === 'string'
          ? JSON.parse(req.body || '{}')
          : (req.body || {});
      const url = new URL(req.url, 'http://localhost');
      const siteId = String(
        body.siteId ||
        body.id ||
        req.query?.siteId ||
        url.searchParams.get('siteId') ||
        ''
      ).trim();

      if (!siteId) {
        return res.status(400).json({ ok: false, error: 'siteId is required' });
      }

      let nextProtected;
      if (typeof body.passwordProtected === 'boolean') {
        nextProtected = body.passwordProtected;
      } else if (body.action === 'remove' || body.action === 'disable') {
        nextProtected = false;
      } else if (body.action === 'enable' || body.action === 'protect') {
        nextProtected = true;
      } else {
        return res.status(400).json({
          ok: false,
          error: 'Provide passwordProtected (boolean) or action ("remove" | "enable").',
        });
      }

      const existing = await p.query(
        'SELECT id, site_code, name, passcode, password_protected FROM sites WHERE LOWER(site_code) = LOWER($1) LIMIT 1;',
        [siteId]
      );
      if (!existing.rows.length) {
        return res.status(404).json({ ok: false, error: `Site "${siteId}" not found` });
      }

      const site = existing.rows[0];
      const newPass =
        body.passcode !== undefined && String(body.passcode).trim()
          ? String(body.passcode).trim()
          : null;

      if (newPass && newPass.length < 4) {
        return res.status(400).json({
          ok: false,
          error: 'Passcode must be at least 4 characters.',
        });
      }

      if (newPass) {
        await p.query(
          'UPDATE sites SET password_protected = $1, passcode = $2, updated_at = NOW() WHERE id = $3;',
          [nextProtected, newPass, site.id]
        );
      } else {
        if (nextProtected && (!site.passcode || String(site.passcode).trim().length < 4)) {
          return res.status(400).json({
            ok: false,
            error: 'A passcode (min 4 characters) is required to enable password protection.',
          });
        }
        await p.query(
          'UPDATE sites SET password_protected = $1, updated_at = NOW() WHERE id = $2;',
          [nextProtected, site.id]
        );
      }

      return res.status(200).json({
        ok: true,
        id: site.site_code,
        passwordProtected: nextProtected,
        site: {
          id: site.site_code,
          siteCode: site.site_code,
          name: site.name,
          passwordProtected: nextProtected,
          ...(newPass ? { passcode: newPass } : {}),
        },
      });
    }

    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  } catch (err) {
    console.error('[password-protection API error]:', err);
    return res.status(500).json({ ok: false, error: err.message });
  }
};

module.exports.config = {
  maxDuration: 30,
};
