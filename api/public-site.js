/* ============================================================
   api/public-site.js
   Vercel Serverless Function: Direct public URL endpoint for
   industries whose password protection was removed by Admin.

   - GET  ?siteId=X         → returns live values if unprotected, or locked state
   - POST { siteId, passcode } → verifies passcode & unlocks live values
   Never exposes sensitive fields (passcode, logger_key, email, phone, contact, notify_emails).
   ============================================================ */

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

let bcrypt = null;
try {
  bcrypt = require('bcryptjs');
} catch {
  try {
    bcrypt = require('../backend/node_modules/bcryptjs');
  } catch {}
}

const DATABASE_URL =
  process.env.DATABASE_URL ||
  'postgresql://saaphzone_user:2ojnbmErthu0g3WkAjIy0kG3C8x9us5l@dpg-dar1uc8473hc739hmh80-a.ohio-postgres.render.com/saaphzone';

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

async function ensureColumns(p) {
  if (schemaReady) return;
  await p.query(`
    ALTER TABLE sites
    ADD COLUMN IF NOT EXISTS password_protected BOOLEAN NOT NULL DEFAULT TRUE;
  `);
  await p.query(`
    ALTER TABLE params
    ADD COLUMN IF NOT EXISTS station_name VARCHAR(150) DEFAULT NULL;
  `);
  schemaReady = true;
}

function gradeSimple(p) {
  const val = p.value != null && !isNaN(Number(p.value)) ? Number(p.value) : NaN;
  if (isNaN(val)) return 'grey';
  const k = String(p.key || '').toUpperCase();
  if (k === 'PM') {
    if (val >= 50) return 'red';
    if (val >= 45) return 'yellow';
    return 'green';
  }
  if (k === 'COD') {
    if (val >= 250) return 'red';
    if (val >= 200) return 'yellow';
    return 'green';
  }
  if (k === 'BOD') {
    if (val >= 30) return 'red';
    if (val >= 25) return 'yellow';
    return 'green';
  }
  if (k === 'TSS') {
    if (val >= 100) return 'red';
    if (val >= 95) return 'yellow';
    return 'green';
  }
  if (k === 'PH') {
    if (val < 4 || val > 12) return 'purple';
    if (val >= 9 || val < 5.5) return 'red';
    if ((val >= 8 && val < 9) || (val >= 5.5 && val < 6.5)) return 'yellow';
    return 'green';
  }
  const lim = Number(p.limit) || 100;
  if (val >= lim) return 'red';
  if (val >= lim * 0.9) return 'yellow';
  return 'green';
}

const RANK = { grey: 0, green: 1, delay: 2, yellow: 3, orange: 4, red: 5, purple: 6 };

function rollup(params, connectivity, enabled) {
  if (enabled === false || connectivity === 'grey') return 'grey';
  const active = (params || []).filter((x) => x && x.signal && x.signal !== 'grey');
  if (!active.length) return 'grey';
  let worst = 'green';
  for (const x of active) {
    if ((RANK[x.signal] || 0) > (RANK[worst] || 0)) worst = x.signal;
  }
  return worst;
}

function buildPublicSite(siteRow, paramRows) {
  const mappedParams = (paramRows || []).map((p) => {
    const hasVal = p.value != null && !isNaN(Number(p.value));
    const sig = hasVal ? (p.signal && p.signal !== 'grey' ? gradeSimple(p) : gradeSimple(p)) : 'grey';
    return {
      _id: String(p.id),
      key: p.key,
      name: p.name || p.key,
      stationName: p.station_name || null,
      pid: p.pid,
      unit: p.unit || '',
      limit: p.limit != null ? Number(p.limit) : 0,
      min: p.min != null ? Number(p.min) : null,
      value: hasVal ? Number(p.value) : null,
      hasReceivedData: hasVal,
      phVal: p.ph_val != null ? Number(p.ph_val) : null,
      signal: sig,
      history: Array.isArray(p.history) ? p.history : [],
      updatedAt: hasVal ? (siteRow.last_seen_at || p.updated_at || null) : null,
      lastData: hasVal ? (siteRow.last_data || 'just now') : 'No data',
    };
  });

  const now = Date.now();
  const lastSeenMs = siteRow.last_seen_at ? new Date(siteRow.last_seen_at).getTime() : 0;
  let elapsedMin = lastSeenMs > 0 ? Math.floor((now - lastSeenMs) / 60000) : 999999;

  if (lastSeenMs === 0) {
    if (siteRow.last_data && siteRow.last_data.includes('just now')) {
      elapsedMin = 0;
    } else if (siteRow.last_data && siteRow.last_data !== 'No data' && siteRow.last_data !== '—') {
      const hMatch = siteRow.last_data.match(/(\d+)\s*h/);
      const mMatch = siteRow.last_data.match(/(\d+)\s*m/);
      let mins = 0;
      if (hMatch) mins += parseInt(hMatch[1], 10) * 60;
      if (mMatch) mins += parseInt(mMatch[1], 10);
      if (mins > 0) elapsedMin = mins;
    } else if (siteRow.created_at) {
      const cMs = new Date(siteRow.created_at).getTime();
      if (!isNaN(cMs)) elapsedMin = Math.floor((now - cMs) / 60000);
    }
  }

  const hasAny = mappedParams.some((x) => x.hasReceivedData);
  const isOffline =
    siteRow.enabled === false ||
    siteRow.running === false ||
    !hasAny ||
    siteRow.connectivity === 'grey' ||
    siteRow.signal === 'grey' ||
    elapsedMin >= 15;

  const effectiveConnectivity = isOffline ? 'grey' : 'live';
  const finalParams = isOffline
    ? mappedParams.map((x) => ({ ...x, signal: 'grey', hasReceivedData: false }))
    : mappedParams;
  const effectiveSignal = isOffline ? 'grey' : rollup(finalParams, effectiveConnectivity, siteRow.enabled);

  const stMap = new Map();
  finalParams.forEach((x) => {
    const sn = x.stationName && String(x.stationName).trim();
    if (!sn) return;
    if (!stMap.has(sn)) stMap.set(sn, { name: sn, params: [] });
    stMap.get(sn).params.push(x);
  });
  const stations = Array.from(stMap.values()).map((st) => ({
    name: st.name,
    paramCount: st.params.length,
    signal: isOffline ? 'grey' : rollup(st.params, effectiveConnectivity, siteRow.enabled),
    pids: st.params.map((x) => x.pid),
  }));

  return {
    id: siteRow.site_code,
    siteCode: siteRow.site_code,
    name: siteRow.name,
    deviceType: siteRow.device_type || 'Gas analyzer',
    sector: siteRow.sector,
    loc: siteRow.loc,
    spcb: siteRow.spcb,
    category: siteRow.category,
    ganga: siteRow.ganga,
    connectivity: effectiveConnectivity,
    enabled: siteRow.enabled,
    running: siteRow.running,
    lastData: siteRow.last_data,
    lastSeenAt: siteRow.last_seen_at,
    signal: effectiveSignal,
    passwordProtected: siteRow.password_protected !== false,
    createdAt: siteRow.created_at,
    updatedAt: siteRow.updated_at,
    params: finalParams,
    stations,
  };
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,POST');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization'
  );

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const p = getPool();

  try {
    await ensureColumns(p);

    const url = new URL(req.url, 'http://localhost');
    const body =
      req.method === 'POST'
        ? (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {}))
        : {};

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

    const siteRes = await p.query(
      'SELECT * FROM sites WHERE LOWER(site_code) = LOWER($1) LIMIT 1;',
      [siteId]
    );
    if (!siteRes.rows.length) {
      return res.status(404).json({ ok: false, error: 'Industry not found' });
    }

    const siteRow = siteRes.rows[0];
    const isProtected = siteRow.password_protected !== false;

    if (req.method === 'GET') {
      if (isProtected) {
        return res.status(200).json({
          ok: true,
          locked: true,
          passwordProtected: true,
          site: {
            id: siteRow.site_code,
            siteCode: siteRow.site_code,
            name: siteRow.name,
            sector: siteRow.sector,
            loc: siteRow.loc,
            spcb: siteRow.spcb,
            passwordProtected: true,
          },
        });
      }

      const paramsRes = await p.query(
        'SELECT * FROM params WHERE site_code = $1 ORDER BY id ASC;',
        [siteRow.site_code]
      );
      return res.status(200).json({
        ok: true,
        locked: false,
        passwordProtected: false,
        site: buildPublicSite(siteRow, paramsRes.rows),
      });
    }

    if (req.method === 'POST') {
      if (isProtected) {
        const passcode = String(body.passcode || '').trim();
        if (!passcode) {
          return res.status(400).json({ ok: false, error: 'Passcode is required' });
        }
        let ok = false;
        if (
          bcrypt &&
          siteRow.passcode &&
          (siteRow.passcode.startsWith('$2a$') || siteRow.passcode.startsWith('$2b$'))
        ) {
          ok = await bcrypt.compare(passcode, siteRow.passcode);
        } else {
          ok = siteRow.passcode === passcode;
        }
        if (!ok) {
          return res.status(401).json({ ok: false, error: 'Incorrect industry passcode' });
        }
      }

      const paramsRes = await p.query(
        'SELECT * FROM params WHERE site_code = $1 ORDER BY id ASC;',
        [siteRow.site_code]
      );
      return res.status(200).json({
        ok: true,
        locked: false,
        passwordProtected: isProtected,
        site: buildPublicSite(siteRow, paramsRes.rows),
      });
    }

    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  } catch (err) {
    console.error('[public-site API error]:', err);
    return res.status(500).json({ ok: false, error: err.message });
  }
};

module.exports.config = {
  maxDuration: 30,
};
