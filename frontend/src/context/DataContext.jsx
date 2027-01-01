import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
} from 'react';
import { mockApi } from '../api/mockApi';
import { api as realApi, getApiBase } from '../api/api';
import { connectSocket, onSocket, disconnectSocket } from '../api/socket';
import { useAuth } from './AuthContext';
import {
  getCustomParamName,
  setCustomParamName,
  setCustomParamStation,
  clearCustomParamStations,
  resolveStationName,
  groupParamsByStation,
  gradeParameter,
  rollup,
} from '../utils/cpcb';
import { parseLastDataToMinutes } from '../utils/telemetry';

const DataContext = createContext(null);

/* Must match the flag in AuthContext */
const USE_REAL_BACKEND = true;

function normalizeSite(s) {
  if (!s) return s;
  const rawParams = Array.isArray(s.params) ? s.params : [];

  const keyCounts = {};
  rawParams.forEach((p) => {
    const rawKey = typeof p === 'string' ? p : (p?.key || p?.name || 'PARAM');
    const k = rawKey === 'SO2' ? 'SOX' : rawKey;
    keyCounts[k] = (keyCounts[k] || 0) + 1;
  });

  const keyIndices = {};

  // Check 15-minute silence / offline lapse
  const now = Date.now();
  let elapsedMinutes = 999999;
  if (s.lastSeenAt) {
    const ms = new Date(s.lastSeenAt).getTime();
    if (!isNaN(ms)) {
      elapsedMinutes = Math.max(0, Math.floor((now - ms) / 60000));
    }
  } else if (s.lastData && s.lastData !== 'No data' && s.lastData !== '—') {
    elapsedMinutes = parseLastDataToMinutes(s.lastData);
  } else if (s.createdAt) {
    const ms = new Date(s.createdAt).getTime();
    if (!isNaN(ms)) {
      elapsedMinutes = Math.max(0, Math.floor((now - ms) / 60000));
    }
  }

  // If lastSeenAt wasn't present on site, check individual parameter timestamps
  if (!s.lastSeenAt && elapsedMinutes >= 15 && Array.isArray(rawParams)) {
    let newestParamMs = 0;
    rawParams.forEach((p) => {
      if (typeof p !== 'string' && p?.updatedAt) {
        const pms = new Date(p.updatedAt).getTime();
        if (!isNaN(pms) && pms > newestParamMs) newestParamMs = pms;
      }
    });
    if (newestParamMs > 0) {
      const pElapsed = Math.max(0, Math.floor((now - newestParamMs) / 60000));
      if (pElapsed < elapsedMinutes) elapsedMinutes = pElapsed;
    }
  }

  const hasAnyParamValue = Array.isArray(rawParams) && rawParams.some((p) => {
    if (typeof p === 'string') return false;
    const v = p?.value;
    return v !== null && v !== undefined && v !== '' && v !== 'NA' && !isNaN(Number(v));
  });

  // Mark site offline if no data received in the last 15 minutes
  const isSilent15 = elapsedMinutes >= 15;
  const isSiteOffline =
    s.enabled === false ||
    s.running === false ||
    !hasAnyParamValue ||
    s.connectivity === 'grey' ||
    s.signal === 'grey' ||
    isSilent15;

  const isDelayed15 = false;

  const effectiveConnectivity = isSiteOffline
    ? 'grey'
    : isDelayed15
    ? 'delay'
    : 'live';

  const normalizedParams = rawParams.map((p, idx) => {
    const isString = typeof p === 'string';
    const rawKey = isString ? p : (p?.key || p?.name || `param_${idx + 1}`);
    const k = rawKey === 'SO2' ? 'SOX' : rawKey;
    keyIndices[k] = (keyIndices[k] || 0) + 1;
    const currentIdx = keyIndices[k];
    const hasDuplicates = keyCounts[k] > 1;

    const pid = (!isString && p?.pid) ? p.pid : (isString ? `${k}_${currentIdx}` : (p?.pid || `${k}_${currentIdx}`));
    const customName = getCustomParamName(s.id || s.siteCode, pid);
    const stationName = !isString ? resolveStationName(p, s) : null;

    let displayName = customName || (!isString ? p?.name : null);
    if (!displayName || displayName === k || (!isString && displayName === p?.key)) {
      if (hasDuplicates && !stationName) {
        displayName = `${k} #${currentIdx}`;
      } else {
        displayName = (!isString && p?.name) ? p.name : k;
      }
    }

    if (displayName) {
      displayName = String(displayName).replace(/\bSO2\b/gi, 'SOX').replace(/SO₂/g, 'SOX');
    }

    const val = !isString ? p?.value : null;
    const hasValue =
      val !== null &&
      val !== undefined &&
      val !== '' &&
      val !== 'NA' &&
      !isNaN(Number(val));

    let paramSignal = !isString ? p?.signal : 'grey';
    if (isSiteOffline) {
      paramSignal = 'grey';
    } else if (hasValue) {
      paramSignal = gradeParameter({ ...(isString ? {} : p), key: k, value: Number(val) });
    } else {
      paramSignal = 'grey';
    }

    return {
      ...(isString ? {} : p),
      key: k,
      name: displayName,
      stationName: stationName || null,
      pid: pid ? String(pid).replace(/SO2/gi, 'SOX') : `${k}_${currentIdx}`,
      unit: (!isString && p?.unit) ? p.unit : '',
      value: hasValue ? Number(val) : null,
      signal: paramSignal,
      hasReceivedData: hasValue && !isSiteOffline,
    };
  });

  const effectiveSignal = isSiteOffline
    ? 'grey'
    : rollup(normalizedParams, effectiveConnectivity, s.enabled);

  const { hasNamedStations, groups: stationGroups } = groupParamsByStation(normalizedParams, {
    ...s,
    connectivity: effectiveConnectivity,
  });

  return {
    ...s,
    passwordProtected: s.passwordProtected !== false,
    connectivity: effectiveConnectivity,
    signal: effectiveSignal,
    params: normalizedParams,
    hasNamedStations,
    stations: stationGroups,
  };
}

function normalizeAlert(a) {
  if (!a) return a;
  return {
    ...a,
    param: a.param === 'SO2' ? 'SOX' : a.param,
    reason: a.reason ? String(a.reason).replace(/\bSO2\b/gi, 'SOX').replace(/SO₂/g, 'SOX') : a.reason,
  };
}

export function DataProvider({ children }) {
  const { session } = useAuth();
  const [sites, setSites] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [complaints, setComplaints] = useState([]);
  const [users, setUsers] = useState([]);
  const [creds, setCreds] = useState({});
  const [loading, setLoading] = useState(true);

  const isRefreshingRef = useRef(false);
  const lastFetchTimeRef = useRef(0);

  /* ============================================================
     LOAD ALL DATA (initial fetch & visibility-aware periodic sync)
     ============================================================ */
  const refreshAll = useCallback(async () => {
    if (!session || isRefreshingRef.current) return;
    isRefreshingRef.current = true;
    try {
      if (USE_REAL_BACKEND) {
        try {
          const [s, a, c, u, cr, ppStatuses] = await Promise.all([
            realApi.listSites(),
            realApi.listAlerts(),
            realApi.listComplaints(),
            realApi.listUsers ? realApi.listUsers().catch(() => mockApi.listUsers()) : mockApi.listUsers(),
            mockApi.getCreds(),
            realApi.getPasswordProtectionStatuses ? realApi.getPasswordProtectionStatuses().catch(() => null) : Promise.resolve(null),
          ]);
          const mergedSites = (s || []).map((site) => {
            const code = site.id || site.siteCode;
            if (ppStatuses && code && code in ppStatuses) {
              return normalizeSite({ ...site, passwordProtected: ppStatuses[code] });
            }
            return normalizeSite(site);
          });
          setSites(mergedSites);
          setAlerts((a || []).map(normalizeAlert));
          setComplaints(c);
          if (u) setUsers(u);
          if (cr) setCreds(cr);
          lastFetchTimeRef.current = Date.now();
        } catch (apiErr) {
          console.warn('Real backend fetch failed, falling back to cached/mock data:', apiErr.message);
          const [s, a, c, u, cr] = await Promise.all([
            mockApi.listSites(),
            mockApi.listAlerts(),
            mockApi.listComplaints(),
            mockApi.listUsers(),
            mockApi.getCreds(),
          ]);
          setSites((s || []).map(normalizeSite));
          setAlerts((a || []).map(normalizeAlert));
          setComplaints(c);
          setUsers(u);
          setCreds(cr);
          lastFetchTimeRef.current = Date.now();
        }
      } else {
        const [s, a, c, u, cr] = await Promise.all([
          mockApi.listSites(),
          mockApi.listAlerts(),
          mockApi.listComplaints(),
          mockApi.listUsers(),
          mockApi.getCreds(),
        ]);
        setSites((s || []).map(normalizeSite));
        setAlerts((a || []).map(normalizeAlert));
        setComplaints(c);
        setUsers(u);
        setCreds(cr);
        lastFetchTimeRef.current = Date.now();
      }
    } catch (e) {
      console.warn('refreshAll failed:', e.message);
    } finally {
      isRefreshingRef.current = false;
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    // Initial fetch on mount
    refreshAll();

    // 1. Only poll when the tab is visible to eliminate background tab request amplification
    // 2. Poll every 60s (WebSockets stream live telemetry and alerts in real-time)
    // 3. Automatically refresh when the tab regains focus if >30s have elapsed
    const POLL_INTERVAL = 60000;
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        refreshAll();
      }
    }, POLL_INTERVAL);

    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        const elapsed = Date.now() - (lastFetchTimeRef.current || 0);
        if (elapsed > 30000) {
          refreshAll();
        }
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    return () => {
      clearInterval(interval);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
  }, [refreshAll]);

  /* ============================================================
     SOCKET — real-time event listeners (only in real mode)
     ============================================================ */
  useEffect(() => {
    if (!USE_REAL_BACKEND || !session) return;

    connectSocket(session);

    const off = [
      onSocket('alert:new', (a) =>
        setAlerts((prev) => [normalizeAlert(a), ...prev].slice(0, 200))
      ),
      onSocket('alert:ack', (u) =>
        setAlerts((prev) =>
          prev.map((a) =>
            String(a._id) === String(u.id) || String(a.id) === String(u.id)
              ? { ...a, acknowledged: true }
              : a
          )
        )
      ),
      onSocket('alert:ackAll', (data) =>
        setAlerts((prev) =>
          prev.map((a) =>
            !data?.siteId || a.siteId === data.siteId
              ? { ...a, acknowledged: true }
              : a
          )
        )
      ),
      onSocket('telemetry:reading', (r) => {
        if (!r || !r.siteId || !r.pid) return;
        const isNA = r.value === 'NA' || r.value === null || r.value === undefined;
        const cleanAlphanumeric = (str) => String(str || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

        setSites((prev) =>
          prev.map((s) => {
            const siteMatch =
              (s.id && String(s.id).toUpperCase() === String(r.siteId).toUpperCase()) ||
              (s.siteCode && String(s.siteCode).toUpperCase() === String(r.siteId).toUpperCase()) ||
              (cleanAlphanumeric(s.id) === cleanAlphanumeric(r.siteId)) ||
              (cleanAlphanumeric(s.siteCode) === cleanAlphanumeric(r.siteId));
            if (!siteMatch) return s;

            // Check if there are multiple parameters with the same key on this station
            const paramsWithSameKey = (s.params || []).filter(
              (p) => cleanAlphanumeric(p.key) === cleanAlphanumeric(r.key)
            );
            const hasMultipleOfKey = paramsWithSameKey.length > 1;

            const rPidUp = String(r.pid).trim().toUpperCase();
            const rPidClean = cleanAlphanumeric(rPidUp);
            const sCodeClean = cleanAlphanumeric(s.siteCode || s.id);
            const strippedRPid = sCodeClean ? rPidClean.replace(new RegExp('^' + sCodeClean, 'i'), '') : rPidClean;

            const updatedParams = (s.params || []).map((p) => {
              const pPidUp = String(p.pid || '').trim().toUpperCase();
              const pPidClean = cleanAlphanumeric(pPidUp);
              const strippedPPid = sCodeClean ? pPidClean.replace(new RegExp('^' + sCodeClean, 'i'), '') : pPidClean;

              const exactPid = pPidUp === rPidUp;
              const normPid = pPidClean === rPidClean;
              const prefixMatch = pPidUp.startsWith(rPidUp + '-') || pPidUp.startsWith(rPidUp);
              const suffixMatch = pPidUp.endsWith('-' + rPidUp) || (rPidClean.length > 3 && pPidClean.endsWith(rPidClean));
              const strippedMatch = Boolean(
                strippedRPid && (strippedPPid === strippedRPid || strippedPPid.startsWith(strippedRPid) || strippedPPid.endsWith(strippedRPid))
              );

              // Key match is allowed if there is uniquely 1 parameter of that key on the station
              const allowFuzzy = !hasMultipleOfKey;
              const pKeyClean = cleanAlphanumeric(p.key);
              const keyMatch = allowFuzzy && (
                (p.key && p.key.toUpperCase() === String(r.key || '').toUpperCase()) ||
                (pKeyClean === rPidClean) ||
                (strippedRPid && pKeyClean === strippedRPid)
              );

              const pidMatch = exactPid || normPid || prefixMatch || suffixMatch || strippedMatch || keyMatch;
              if (!pidMatch) return p;

              const history = Array.isArray(p.history) ? [...p.history] : [];
              if (!isNA && !isNaN(Number(r.value))) {
                history.push(Number(r.value));
                if (history.length > 24) history.shift();
              }
              const nextVal = isNA ? null : Number(r.value);
              let nextSig = 'grey';
              if (!isNA) {
                nextSig = gradeParameter({ ...p, value: nextVal });
              }
              return {
                ...p,
                value: nextVal,
                hasReceivedData: !isNA,
                signal: nextSig,
                history,
                updatedAt: r.ts || new Date().toISOString(),
                lastData: 'just now',
                connHrs: isNA ? 4 : 0,
              };
            });
            const effectiveSiteSignal = rollup(updatedParams, 'live', s.enabled);
            return {
              ...s,
              signal: effectiveSiteSignal,
              lastData: 'just now',
              lastSeenAt: r.ts || new Date().toISOString(),
              connectivity: isNA && updatedParams.every((p) => p.signal === 'grey') ? 'grey' : 'live',
              running: true,
              params: updatedParams,
            };
          })
        );
      }),
      onSocket('site:update', (u) =>
        setSites((prev) =>
          prev.map((s) => {
            const cleanAlphanumeric = (str) => String(str || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
            const siteMatch =
              (s.id && String(s.id).toUpperCase() === String(u.siteId).toUpperCase()) ||
              (s.siteCode && String(s.siteCode).toUpperCase() === String(u.siteId).toUpperCase()) ||
              (cleanAlphanumeric(s.id) === cleanAlphanumeric(u.siteId)) ||
              (cleanAlphanumeric(s.siteCode) === cleanAlphanumeric(u.siteId));
            if (!siteMatch) return s;

            return normalizeSite({
              ...s,
              signal: u.signal || s.signal,
              connectivity: u.connectivity || 'live',
              running: u.running !== undefined ? u.running : true,
              passwordProtected: u.passwordProtected !== undefined ? u.passwordProtected : s.passwordProtected,
              params: u.params || s.params,
              lastData: u.lastData || 'just now',
              lastSeenAt: u.lastSeenAt || new Date().toISOString(),
            });
          })
        )
      ),
      onSocket('complaint:new', (c) =>
        setComplaints((prev) => [c, ...prev])
      ),
      onSocket('complaint:update', (u) =>
        setComplaints((prev) =>
          prev.map((c) =>
            c._id === u.id ? { ...c, status: u.status } : c
          )
        )
      ),
      onSocket('device:offline', (d) =>
        setSites((prev) =>
          prev.map((s) => {
            const cleanAlphanumeric = (str) => String(str || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
            const siteMatch =
              (s.id && String(s.id).toUpperCase() === String(d.siteId).toUpperCase()) ||
              (s.siteCode && String(s.siteCode).toUpperCase() === String(d.siteId).toUpperCase()) ||
              (cleanAlphanumeric(s.id) === cleanAlphanumeric(d.siteId)) ||
              (cleanAlphanumeric(s.siteCode) === cleanAlphanumeric(d.siteId));
            return siteMatch
              ? {
                  ...s,
                  connectivity: 'grey',
                  signal: 'grey',
                  params: (s.params || []).map((p) => ({
                    ...p,
                    signal: 'grey',
                  })),
                }
              : s;
          })
        )
      ),
      onSocket('device:online', (d) =>
        setSites((prev) =>
          prev.map((s) => {
            const cleanAlphanumeric = (str) => String(str || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
            const siteMatch =
              (s.id && String(s.id).toUpperCase() === String(d.siteId).toUpperCase()) ||
              (s.siteCode && String(s.siteCode).toUpperCase() === String(d.siteId).toUpperCase()) ||
              (cleanAlphanumeric(s.id) === cleanAlphanumeric(d.siteId)) ||
              (cleanAlphanumeric(s.siteCode) === cleanAlphanumeric(d.siteId));
            return siteMatch ? { ...s, connectivity: 'live', running: true } : s;
          })
        )
      ),
    ];

    return () => {
      off.forEach((fn) => fn());
      disconnectSocket();
    };
  }, [session]);

  /* ============================================================
     MUTATIONS
     ============================================================ */
  const api = USE_REAL_BACKEND ? realApi : mockApi;

  const persistStationMapLocally = (siteId, params = []) => {
    if (!siteId || !Array.isArray(params)) return;
    clearCustomParamStations(siteId);
    params.forEach((p) => {
      if (p?.pid && p?.stationName) {
        setCustomParamStation(siteId, p.pid, p.stationName);
      }
    });
  };

  const createSite = async (body) => {
    persistStationMapLocally(body.id, body.params);
    await api.createSite(body);
    await refreshAll();
  };
  const updateSite = async (id, body) => {
    if (Array.isArray(body?.params)) {
      persistStationMapLocally(id, body.params);
    }
    await api.updateSite(id, body);
    await refreshAll();
  };
  const updateParam = async (siteId, pid, body) => {
    if (body?.name) {
      setCustomParamName(siteId, pid, body.name);
    }
    if (body?.stationName !== undefined) {
      setCustomParamStation(siteId, pid, body.stationName);
    }
    // Optimistic local state update
    setSites((prev) =>
      prev.map((s) => {
        if (s.id === siteId || s.siteCode === siteId) {
          return {
            ...s,
            params: (s.params || []).map((p) => {
              if (p.pid === pid || p._id === pid || p.id === pid) {
                return {
                  ...p,
                  ...body,
                  name: body.name || p.name,
                };
              }
              return p;
            }),
          };
        }
        return s;
      })
    );
    try {
      await api.updateParam(siteId, pid, body);
    } catch (err) {
      console.warn('Backend updateParam notice (name persisted locally):', err.message);
    }
    await refreshAll();
  };
  const deleteSite = async (id) => { await api.deleteSite(id); await refreshAll(); };
  const patchSiteState = async (id, patch) => { await api.patchSiteState(id, patch); await refreshAll(); };
  const setSitePasswordProtection = async (id, body) => {
    const res = await api.setSitePasswordProtection(id, body);
    setSites((prev) =>
      prev.map((s) =>
        s.id === id || s.siteCode === id
          ? {
              ...s,
              passwordProtected: res?.passwordProtected !== undefined ? res.passwordProtected : body.passwordProtected,
              ...(res?.site?.passcode ? { passcode: res.site.passcode } : {}),
            }
          : s
      )
    );
    await refreshAll();
    return res;
  };
  const createComplaint = async (body) => {
    await api.createComplaint(body);
    if (!USE_REAL_BACKEND) await refreshAll();
  };
  const updateComplaint = async (id, patch) => {
    await api.updateComplaint(id, patch);
    if (!USE_REAL_BACKEND) await refreshAll();
  };
  const renewContract = async (body) => { await api.renewContract(body); await refreshAll(); };
  const changePassword = async (body) => {
    await mockApi.changePassword(body);
    await refreshAll();
  };

  const addEngineer = async (data) => {
    if (USE_REAL_BACKEND && realApi.createEngineer) {
      try {
        await realApi.createEngineer(data);
      } catch (err) {
        console.warn('realApi.createEngineer failed, using mockApi fallback:', err.message);
        await mockApi.createEngineer(data);
      }
    } else {
      await mockApi.createEngineer(data);
    }
    await refreshAll();
  };

  const deleteUser = async (id) => {
    if (USE_REAL_BACKEND && realApi.deleteUser) {
      try {
        await realApi.deleteUser(id);
      } catch (err) {
        console.warn('realApi.deleteUser failed, using mockApi fallback:', err.message);
        await mockApi.deleteUser(id);
      }
    } else {
      await mockApi.deleteUser(id);
    }
    await refreshAll();
  };

  const updateUserPassword = async (id, newPassword) => {
    if (USE_REAL_BACKEND && realApi.updateUserPassword) {
      try {
        await realApi.updateUserPassword(id, newPassword);
      } catch (err) {
        console.warn('realApi.updateUserPassword failed, using mockApi fallback:', err.message);
        await mockApi.updateUserPassword(id, newPassword);
      }
    } else {
      await mockApi.updateUserPassword(id, newPassword);
    }
    await refreshAll();
  };

  const ackAlert = async (id) => {
    setAlerts((prev) =>
      prev.map((a) =>
        String(a.id) === String(id) || String(a._id) === String(id)
          ? { ...a, acknowledged: true, ackAt: new Date().toISOString() }
          : a
      )
    );
    try {
      await api.ackAlert(id);
    } catch (err) {
      console.warn('ackAlert failed:', err.message);
      await refreshAll();
    }
  };

  const ackAllAlerts = async (siteId) => {
    setAlerts((prev) =>
      prev.map((a) =>
        !siteId || a.siteId === siteId
          ? { ...a, acknowledged: true, ackAt: new Date().toISOString() }
          : a
      )
    );
    try {
      await api.ackAllAlerts(siteId);
    } catch (err) {
      console.warn('ackAllAlerts failed:', err.message);
      await refreshAll();
    }
  };

  const syncTelemetry = async (siteId) => {
    try {
      const res = await api.syncTelemetry(siteId);
      if (Array.isArray(res)) {
        setSites(res.map(normalizeSite));
      } else if (res && (res.id || res.siteCode)) {
        setSites((prev) =>
          prev.map((s) => (s.id === (res.id || res.siteCode) ? normalizeSite(res) : s))
        );
      } else {
        await refreshAll();
      }
      return res;
    } catch (err) {
      console.warn('syncTelemetry failed:', err.message);
      await refreshAll();
    }
  };

  const divertParameterReading = async (siteId, pid, value) => {
    try {
      if (USE_REAL_BACKEND) {
        const backendRoot = getApiBase().replace(/\/api\/portal\/?$/, '');
        const reqInit = {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-device-key': 'sz_generic_logger_key_2026',
          },
          body: JSON.stringify({
            siteId,
            readings: [{ siteId, pid, value: Number(value), ts: new Date().toISOString() }],
          }),
        };
        await fetch(`${backendRoot}/api/datalogger/readings`, reqInit);
      } else {
        mockApi.divertReading(siteId, pid, value);
        await refreshAll();
      }
    } catch (err) {
      console.warn('divertParameterReading failed:', err.message);
    }
  };

  return (
    <DataContext.Provider
      value={{
        sites,
        alerts,
        complaints,
        users,
        creds,
        loading,
        refreshAll,
        syncTelemetry,
        divertParameterReading,
        createSite,
        updateSite,
        updateParam,
        deleteSite,
        patchSiteState,
        setSitePasswordProtection,
        createComplaint,
        updateComplaint,
        renewContract,
        changePassword,
        addEngineer,
        deleteUser,
        updateUserPassword,
        ackAlert,
        ackAllAlerts,
      }}
    >
      {children}
    </DataContext.Provider>
  );
}

export const useData = () => {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error('useData must be used inside DataProvider');
  return ctx;
};