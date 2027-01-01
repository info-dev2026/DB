/* ============================================================
   routes/portal/public.routes.js
   Public direct URL access for industries whose password protection
   has been removed by the Administrator.
   - If passwordProtected === false → returns live telemetry values directly
   - If passwordProtected === true  → returns locked status (NO values leaked)
   - POST /:id/unlock validates passcode when locked
   ============================================================ */

const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { Site, Param, sequelize } = require('../../models');
const { gradeParameter, rollup } = require('../../services/cpcbEngine');

function toPublicSiteJSON(site) {
  if (!site) return null;
  const plain = site.toJSON ? site.toJSON() : site;

  const mappedParams = (plain.params || []).map((p) => {
    const hasValue = p.value != null && !isNaN(Number(p.value));
    const paramSig = hasValue ? gradeParameter(p) : 'grey';
    return {
      _id: String(p.id),
      key: p.key,
      name: p.name || p.key,
      stationName: p.stationName || p.station_name || null,
      pid: p.pid,
      unit: p.unit || '',
      limit: p.limit != null ? Number(p.limit) : 0,
      min: p.min != null ? Number(p.min) : null,
      value: hasValue ? Number(p.value) : null,
      hasReceivedData: hasValue,
      phVal: p.phVal != null ? Number(p.phVal) : null,
      signal: paramSig,
      history: Array.isArray(p.history) ? p.history : [],
      updatedAt: hasValue ? (plain.lastSeenAt || p.updatedAt || null) : null,
      lastData: hasValue ? (plain.lastData || 'just now') : 'No data',
    };
  });

  const now = Date.now();
  const lastSeenMs = plain.lastSeenAt ? new Date(plain.lastSeenAt).getTime() : 0;
  let elapsedMin = lastSeenMs > 0 ? Math.floor((now - lastSeenMs) / 60000) : 999999;

  if (lastSeenMs === 0) {
    if (plain.lastData && plain.lastData.includes('just now')) {
      elapsedMin = 0;
    } else if (plain.lastData && plain.lastData !== 'No data' && plain.lastData !== '—') {
      const hMatch = plain.lastData.match(/(\d+)\s*h/);
      const mMatch = plain.lastData.match(/(\d+)\s*m/);
      let mins = 0;
      if (hMatch) mins += parseInt(hMatch[1], 10) * 60;
      if (mMatch) mins += parseInt(mMatch[1], 10);
      if (mins > 0) elapsedMin = mins;
    } else if (plain.createdAt) {
      const cMs = new Date(plain.createdAt).getTime();
      if (!isNaN(cMs)) elapsedMin = Math.floor((now - cMs) / 60000);
    }
  }

  const hasAnyParamData = mappedParams.some((p) => p.hasReceivedData);
  const isOffline15 =
    plain.enabled === false ||
    plain.running === false ||
    !hasAnyParamData ||
    plain.connectivity === 'grey' ||
    plain.signal === 'grey' ||
    elapsedMin >= 15;

  const effectiveConnectivity = isOffline15 ? 'grey' : 'live';
  const finalParams = isOffline15
    ? mappedParams.map((p) => ({ ...p, signal: 'grey', hasReceivedData: false }))
    : mappedParams;
  const effectiveSignal = isOffline15
    ? 'grey'
    : rollup(finalParams, effectiveConnectivity, plain.enabled);

  // Group stations summary
  const stationMap = new Map();
  finalParams.forEach((p) => {
    const sName = p.stationName && String(p.stationName).trim();
    if (!sName) return;
    if (!stationMap.has(sName)) {
      stationMap.set(sName, { name: sName, params: [] });
    }
    stationMap.get(sName).params.push(p);
  });
  const stations = Array.from(stationMap.values()).map((st) => ({
    name: st.name,
    paramCount: st.params.length,
    signal: isOffline15 ? 'grey' : rollup(st.params, effectiveConnectivity, plain.enabled),
    pids: st.params.map((p) => p.pid),
  }));

  // Deliberately omit sensitive fields: passcode, loggerKey, email, phone, contact, notifyEmails
  return {
    id: plain.siteCode,
    siteCode: plain.siteCode,
    name: plain.name,
    deviceType: plain.deviceType || plain.device_type || 'Gas analyzer',
    sector: plain.sector,
    loc: plain.loc,
    spcb: plain.spcb,
    category: plain.category,
    ganga: plain.ganga,
    connectivity: effectiveConnectivity,
    enabled: plain.enabled,
    running: plain.running,
    lastData: plain.lastData,
    lastSeenAt: plain.lastSeenAt,
    signal: effectiveSignal,
    passwordProtected: plain.passwordProtected !== false,
    createdAt: plain.createdAt,
    updatedAt: plain.updatedAt,
    params: finalParams,
    stations,
  };
}

async function findSiteByCodeInsensitive(code) {
  const cleanCode = String(code || '').trim();
  if (!cleanCode) return null;
  return Site.findOne({
    where: sequelize.where(
      sequelize.fn('lower', sequelize.col('site_code')),
      cleanCode.toLowerCase()
    ),
    include: [{ model: Param, as: 'params' }],
  });
}

/* ------------------------------------------------------------
   GET /api/portal/public/sites/:id
   Public endpoint for direct industry URL (/view/:id or /industry/:id)
   ------------------------------------------------------------ */
router.get('/sites/:id', async (req, res, next) => {
  try {
    const site = await findSiteByCodeInsensitive(req.params.id);
    if (!site) {
      return res.status(404).json({ ok: false, error: 'Industry not found' });
    }

    const isProtected = site.passwordProtected !== false;

    if (isProtected) {
      return res.json({
        ok: true,
        locked: true,
        passwordProtected: true,
        site: {
          id: site.siteCode,
          siteCode: site.siteCode,
          name: site.name,
          sector: site.sector,
          loc: site.loc,
          spcb: site.spcb,
          passwordProtected: true,
        },
      });
    }

    return res.json({
      ok: true,
      locked: false,
      passwordProtected: false,
      site: toPublicSiteJSON(site),
    });
  } catch (e) {
    next(e);
  }
});

/* ------------------------------------------------------------
   POST /api/portal/public/sites/:id/unlock
   Allows viewing a password-protected industry URL after entering its passcode
   ------------------------------------------------------------ */
router.post('/sites/:id/unlock', async (req, res, next) => {
  try {
    const site = await findSiteByCodeInsensitive(req.params.id);
    if (!site) {
      return res.status(404).json({ ok: false, error: 'Industry not found' });
    }

    if (site.passwordProtected === false) {
      return res.json({
        ok: true,
        locked: false,
        passwordProtected: false,
        site: toPublicSiteJSON(site),
      });
    }

    const passcode = String(req.body?.passcode || '').trim();
    if (!passcode) {
      return res.status(400).json({ ok: false, error: 'Passcode is required' });
    }

    let ok = false;
    if (site.passcode && (site.passcode.startsWith('$2a$') || site.passcode.startsWith('$2b$'))) {
      ok = await bcrypt.compare(passcode, site.passcode);
    } else {
      ok = site.passcode === passcode;
    }

    if (!ok) {
      return res.status(401).json({ ok: false, error: 'Incorrect industry passcode' });
    }

    return res.json({
      ok: true,
      locked: false,
      passwordProtected: true,
      site: toPublicSiteJSON(site),
    });
  } catch (e) {
    next(e);
  }
});

module.exports = router;
