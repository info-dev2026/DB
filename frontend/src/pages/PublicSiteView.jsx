import { Fragment, useState, useEffect, useCallback, useMemo } from 'react';
import { useParams, Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { api } from '../api/api';
import {
  PARAMS,
  HEX,
  SIG_LABEL,
  gradeParameter,
  isDataReceiving,
  formatParamValue,
  groupParamsByStation,
  stripStationPrefix,
  resolveStationName,
  rollup,
} from '../utils/cpcb';
import { getParamTelemetry } from '../utils/telemetry';
import Panel from '../components/UI/Panel';
import TrendLine from '../components/Charts/TrendLine';
import ThemeToggle from '../components/UI/ThemeToggle';

function normalizePublicSite(s) {
  if (!s) return null;
  const rawParams = Array.isArray(s.params) ? s.params : [];
  const isOff = s.enabled === false || s.running === false || s.connectivity === 'grey' || s.signal === 'grey';
  const params = rawParams.map((p) => {
    const k = p.key === 'SO2' ? 'SOX' : p.key;
    const hasVal = p.value !== null && p.value !== undefined && p.value !== '' && p.value !== 'NA' && !isNaN(Number(p.value));
    const sig = isOff ? 'grey' : (hasVal ? gradeParameter({ ...p, key: k, value: Number(p.value) }) : 'grey');
    return {
      ...p,
      key: k,
      stationName: resolveStationName(p, s) || null,
      value: hasVal ? Number(p.value) : null,
      hasReceivedData: hasVal && !isOff,
      signal: sig,
    };
  });
  const effectiveConnectivity = isOff ? 'grey' : 'live';
  const effectiveSignal = isOff ? 'grey' : rollup(params, effectiveConnectivity, s.enabled);
  const { hasNamedStations, groups } = groupParamsByStation(params, { ...s, connectivity: effectiveConnectivity });
  return {
    ...s,
    connectivity: effectiveConnectivity,
    signal: effectiveSignal,
    params,
    hasNamedStations,
    stations: groups,
  };
}

export default function PublicSiteView() {
  const { id } = useParams();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [locked, setLocked] = useState(false);
  const [site, setSite] = useState(null);
  const [passcode, setPasscode] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [unlockedPasscode, setUnlockedPasscode] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [stationFilter, setStationFilter] = useState('all');
  const [now, setNow] = useState(Date.now());

  const shareUrl = useMemo(() => {
    if (typeof window === 'undefined') return '';
    return `${window.location.origin}/view/${encodeURIComponent(id || '')}`;
  }, [id]);

  const fetchSite = useCallback(async (isManual = false) => {
    if (!id) return;
    if (isManual) setRefreshing(true);
    try {
      let res;
      if (unlockedPasscode) {
        res = await api.unlockPublicSite(id, unlockedPasscode);
      } else {
        res = await api.getPublicSite(id);
      }
      setError('');
      if (res?.locked) {
        setLocked(true);
        setSite(res.site || { id, name: id, passwordProtected: true });
      } else if (res?.site) {
        setLocked(false);
        setSite(normalizePublicSite(res.site));
      } else {
        setError('Industry data not available.');
      }
      setNow(Date.now());
    } catch (err) {
      setError(err.message || 'Industry not found.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [id, unlockedPasscode]);

  useEffect(() => {
    setLoading(true);
    setUnlockedPasscode('');
    fetchSite(false);
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-refresh live values every 15s when unlocked/public
  useEffect(() => {
    if (locked || !site) return;
    const interval = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        fetchSite(false);
      }
    }, 15000);
    const ticker = setInterval(() => setNow(Date.now()), 10000);
    return () => {
      clearInterval(interval);
      clearInterval(ticker);
    };
  }, [locked, site, fetchSite]);

  const handleUnlock = async (e) => {
    e?.preventDefault();
    if (!passcode.trim()) {
      toast.error('Enter the industry passcode.');
      return;
    }
    setUnlocking(true);
    try {
      const res = await api.unlockPublicSite(id, passcode.trim());
      if (res?.site) {
        setUnlockedPasscode(passcode.trim());
        setLocked(false);
        setSite(normalizePublicSite(res.site));
        setError('');
        toast.success('Unlocked live industry view.');
      }
    } catch (err) {
      toast.error(err.message || 'Incorrect passcode.');
    } finally {
      setUnlocking(false);
    }
  };

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast.success('Industry URL copied!');
    } catch {
      toast.error('Could not copy URL');
    }
  };

  const stationInfo = useMemo(
    () => groupParamsByStation(site?.params || [], site),
    [site]
  );

  const visibleGroups = useMemo(() => {
    if (!stationInfo.hasNamedStations || stationFilter === 'all') return stationInfo.groups;
    return stationInfo.groups.filter((g) => g.name === stationFilter);
  }, [stationInfo, stationFilter]);

  /* ---------------- Loading ---------------- */
  if (loading) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg)', color: 'var(--ink-2)' }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: 28, marginBottom: 8 }}>📡</div>
          <div style={{ fontWeight: 600 }}>Loading live industry telemetry…</div>
          <div className="mono" style={{ fontSize: 12, color: 'var(--ink-4)', marginTop: 4 }}>{id}</div>
        </div>
      </div>
    );
  }

  /* ---------------- Not found / Error ---------------- */
  if (error && !site) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg)', padding: 20 }}>
        <div style={{ maxWidth: 440, width: '100%', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, padding: 28, textAlign: 'center' }}>
          <div style={{ fontSize: 34, marginBottom: 10 }}>🏭</div>
          <h2 style={{ margin: 0, fontSize: 18, color: 'var(--ink)' }}>Industry Not Found</h2>
          <p style={{ color: 'var(--ink-3)', fontSize: 13, marginTop: 8 }}>{error}</p>
          <Link to="/login" className="btn btn-primary btn-sm" style={{ marginTop: 14, display: 'inline-flex' }}>
            Go to Portal Sign In
          </Link>
        </div>
      </div>
    );
  }

  /* ---------------- Password-Protected Gate ---------------- */
  if (locked) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg)', padding: 20 }}>
        <div style={{ maxWidth: 440, width: '100%', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 16, padding: 28, boxShadow: 'var(--shadow-2)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <img
                src="/logo.jpeg"
                alt="Saaphzone"
                style={{ width: 34, height: 34, borderRadius: 8, objectFit: 'cover' }}
                onError={(e) => { e.currentTarget.style.display = 'none'; }}
              />
              <div>
                <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--ink)' }}>Saaphzone OCEMS</div>
                <div style={{ fontSize: 11, color: 'var(--ink-3)' }}>Protected Industry View</div>
              </div>
            </div>
            <ThemeToggle />
          </div>

          <div style={{ padding: '14px 16px', background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 10, marginBottom: 18 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <span style={{ fontSize: 18 }}>🔒</span>
              <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--ink)' }}>{site?.name || id}</div>
            </div>
            <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>
              Code: <span className="mono" style={{ fontWeight: 600, color: 'var(--ink-2)' }}>{site?.siteCode || id}</span>
              {site?.loc && site.loc !== '—' ? ` · ${site.loc}` : ''}
            </div>
          </div>

          <p style={{ fontSize: 13, color: 'var(--ink-2)', margin: '0 0 14px', lineHeight: 1.55 }}>
            This industry URL is <b>password protected</b> by the Administrator. Enter the industry passcode below to view live values.
          </p>

          <form onSubmit={handleUnlock} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="fg" style={{ margin: 0 }}>
              <label style={{ fontSize: 12, fontWeight: 600 }}>Industry Passcode</label>
              <input
                type="password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Enter passcode"
                autoFocus
                autoComplete="off"
              />
            </div>

            <button type="submit" className="btn btn-primary btn-block" disabled={unlocking}>
              {unlocking ? 'Verifying…' : '🔓 Unlock Live View'}
            </button>
          </form>

          <div style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid var(--border-2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5, color: 'var(--ink-3)' }}>
            <span>Admin can remove password anytime</span>
            <Link to="/login" style={{ color: 'var(--primary)', fontWeight: 600, textDecoration: 'none' }}>
              Portal Sign In →
            </Link>
          </div>
        </div>
      </div>
    );
  }

  /* ---------------- Unlocked / Public Live View ---------------- */
  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg)', padding: '20px clamp(12px, 3vw, 28px) 40px' }}>
      <div style={{ maxWidth: 1280, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 18 }}>
        {/* Top bar */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
            padding: '14px 18px',
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <img
              src="/logo.jpeg"
              alt="Saaphzone"
              style={{ width: 38, height: 38, borderRadius: 9, objectFit: 'cover' }}
              onError={(e) => { e.currentTarget.style.display = 'none'; }}
            />
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h1 style={{ fontSize: 20, fontWeight: 700, margin: 0, color: 'var(--ink)' }}>
                  {site.name}
                </h1>
                <span className="status-pill">
                  <span className={'status-dot ' + site.signal}></span>
                  {SIG_LABEL[site.signal] || site.signal}
                </span>
                <span
                  className="badge"
                  style={{
                    background: site.passwordProtected ? 'rgba(245, 158, 11, 0.14)' : 'rgba(16, 185, 129, 0.14)',
                    color: site.passwordProtected ? '#d97706' : '#059669',
                    border: site.passwordProtected ? '1px solid rgba(245, 158, 11, 0.35)' : '1px solid rgba(16, 185, 129, 0.35)',
                    fontWeight: 600,
                    fontSize: 11,
                  }}
                >
                  {site.passwordProtected ? '🔓 Unlocked with Passcode' : '🌐 Public View (No Password)'}
                </span>
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 4, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <span className="mono" style={{ fontWeight: 600 }}>{site.id}</span>
                {site.sector && site.sector !== '—' && <><span>·</span><span>{site.sector}</span></>}
                {site.loc && site.loc !== '—' && <><span>·</span><span>{site.loc}</span></>}
                {site.spcb && <><span>·</span><span>{site.spcb}</span></>}
                <span>·</span>
                <span>Last feed: <b>{site.lastData || '—'}</b></span>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-ghost btn-sm" onClick={copyUrl} title="Copy this direct URL">
              🔗 Copy URL
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => fetchSite(true)} disabled={refreshing}>
              {refreshing ? 'Refreshing…' : '⚡ Refresh'}
            </button>
            <ThemeToggle />
            <Link to="/login" className="btn btn-ghost btn-sm">
              Portal Login
            </Link>
          </div>
        </div>

        {/* Live Parameters grouped by Analyzer Station */}
        <Panel
          title="Live Monitoring Values"
          hint={
            stationInfo.hasNamedStations
              ? `${stationInfo.groups.length} analyzer station${stationInfo.groups.length === 1 ? '' : 's'} · ${site.params?.length || 0} parameters · auto-refreshes every 15s`
              : `${site.params?.length || 0} parameters · auto-refreshes every 15s`
          }
        >
          {stationInfo.hasNamedStations && stationInfo.groups.length > 1 && (
            <div className="ptm-station-filter-bar">
              <button
                type="button"
                className={`ptm-st-chip ${stationFilter === 'all' ? 'active' : ''}`}
                onClick={() => setStationFilter('all')}
              >
                All Stations ({stationInfo.groups.length})
              </button>
              {stationInfo.groups.map((grp) => (
                <button
                  key={grp.name}
                  type="button"
                  className={`ptm-st-chip ${stationFilter === grp.name ? 'active' : ''}`}
                  onClick={() => setStationFilter(grp.name)}
                >
                  <span className={`status-dot ${grp.signal || 'grey'}`} style={{ width: 6, height: 6 }} />
                  <span>{grp.icon} {grp.name}</span>
                  <span className="ptm-st-chip-count">{grp.params.length}</span>
                </button>
              ))}
            </div>
          )}

          {(!site.params || site.params.length === 0) ? (
            <div className="empty">No parameters configured for this industry.</div>
          ) : (
            <div className="ptm-station-groups">
              {visibleGroups.map((grp) => (
                <div key={grp.name} className={stationInfo.hasNamedStations ? 'ptm-station-group' : ''}>
                  {stationInfo.hasNamedStations && (
                    <div className="ptm-station-header" style={{ cursor: 'default' }}>
                      <div className="ptm-sh-left">
                        <span className="ptm-sh-icon">{grp.icon}</span>
                        <span className="ptm-sh-name">{grp.name}</span>
                        <span className="ptm-sh-meta">
                          {grp.params.length} param{grp.params.length === 1 ? '' : 's'}
                        </span>
                        <span className="status-pill" style={{ fontSize: 10, padding: '1px 7px', height: 20 }}>
                          <span className={`status-dot ${grp.signal || 'grey'}`} />
                          {SIG_LABEL[grp.signal] || grp.signal}
                        </span>
                      </div>
                    </div>
                  )}

                  <div className={stationInfo.hasNamedStations ? 'ptm-station-body' : ''}>
                    <div className="telemetry-grid">
                      {grp.params.map((p, idx) => {
                        const def = PARAMS[p.key] || {};
                        const tel = getParamTelemetry(p, site, now);
                        const isRec = isDataReceiving(p, site);
                        const effectiveSig = isRec ? gradeParameter(p) : 'grey';
                        const sigHex = isRec ? (HEX[effectiveSig] || HEX.green) : 'var(--st-grey)';
                        const stName = resolveStationName(p, site);
                        const rawName = p.name ? String(p.name).replace(/\bSO2\b/gi, 'SOX').replace(/SO₂/g, 'SOX') : (p.key === 'SO2' ? 'SOX' : p.key);
                        const label = stName ? stripStationPrefix(rawName, stName, p.key) : rawName;
                        const valStr = formatParamValue(p, site);
                        const unit = p.unit || def.unit || '';

                        return (
                          <div
                            key={p.pid || idx}
                            className="telemetry-card"
                            style={{ borderTop: `3px solid ${tel.badgeColor}` }}
                          >
                            <div className="telemetry-card-head">
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div className="telemetry-card-title">{label}</div>
                                <div className="telemetry-card-pid">
                                  <span className="mono">{p.key}</span>
                                  {p.pid && <><span> · </span><span className="mono">#{p.pid}</span></>}
                                </div>
                              </div>
                              <span className="status-pill" style={{ fontSize: 9.5, padding: '1px 6px', height: 18, borderColor: sigHex }}>
                                <span className={'status-dot ' + effectiveSig}></span>
                                {SIG_LABEL[effectiveSig] || effectiveSig}
                              </span>
                            </div>

                            <div className="telemetry-card-body">
                              <div>
                                <div className="telemetry-card-val">
                                  {valStr}
                                  {isRec && unit && (
                                    <span style={{ fontSize: 11, fontWeight: 400, color: 'var(--ink-3)', marginLeft: 4 }}>
                                      {unit}
                                    </span>
                                  )}
                                </div>
                                <div style={{ fontSize: 10, color: 'var(--ink-4)', marginTop: 2 }}>
                                  Limit: {def.ph ? `${def.min ?? 6.5}–${p.limit || def.limit}` : `≤ ${p.limit || def.limit} ${unit}`}
                                </div>
                              </div>
                            </div>

                            <div
                              className="telemetry-card-reception"
                              style={{ background: tel.bgSoft, border: `1px solid ${tel.borderColor}` }}
                            >
                              <div className="tcr-header">
                                <span className="tcr-time" style={{ color: 'var(--ink)' }}>{tel.formattedTime}</span>
                                <span className="badge" style={{ background: tel.badgeColor, color: '#fff', fontSize: 8.5, padding: '1px 5px' }}>
                                  {tel.timeAgoStr.toUpperCase()}
                                </span>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>

        {/* Trend chart */}
        {site.params && site.params.length > 0 && (
          <Panel title="15-min Averaged Trends" hint="Latest rolling readings">
            <TrendLine site={site} />
          </Panel>
        )}

        {/* Summary Table */}
        {site.params && site.params.length > 0 && (
          <Panel title="Parameter Readings Table" body="flush">
            <div style={{ overflowX: 'auto' }}>
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Param ID</th>
                    <th>Parameter</th>
                    <th>Type</th>
                    <th>Current Value</th>
                    <th>Limit</th>
                    <th>Last Updated</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleGroups.map((grp) => (
                    <Fragment key={grp.name}>
                      {stationInfo.hasNamedStations && (
                        <tr className="tbl-station-row">
                          <td colSpan={7}>
                            <b>{grp.icon} {grp.name}</b>
                          </td>
                        </tr>
                      )}
                      {grp.params.map((p, idx) => {
                        const def = PARAMS[p.key] || {};
                        const isRec = isDataReceiving(p, site);
                        const effectiveSig = isRec ? gradeParameter(p) : 'grey';
                        const tel = getParamTelemetry(p, site, now);
                        const stName = resolveStationName(p, site);
                        const rawName = p.name ? String(p.name).replace(/\bSO2\b/gi, 'SOX').replace(/SO₂/g, 'SOX') : (p.key === 'SO2' ? 'SOX' : p.key);
                        const label = stName ? stripStationPrefix(rawName, stName, p.key) : rawName;
                        const unit = p.unit || def.unit || '';
                        return (
                          <tr key={p.pid || idx}>
                            <td className="mono">{p.pid}</td>
                            <td><b>{label}</b></td>
                            <td className="mono">{p.key}</td>
                            <td className={'mono ' + (isRec && ['yellow', 'orange', 'red', 'purple'].includes(effectiveSig) ? 'val-exc' : (!isRec ? 'val-na' : ''))}>
                              {formatParamValue(p, site)} {isRec ? unit : ''}
                            </td>
                            <td className="mono">{def.ph ? `${def.min ?? 6.5}–${p.limit || def.limit}` : `≤ ${p.limit || def.limit} ${unit}`}</td>
                            <td className="mono">{tel.formattedTime} ({tel.timeAgoStr})</td>
                            <td>
                              <span className="status-pill">
                                <span className={'status-dot ' + effectiveSig}></span>
                                {SIG_LABEL[effectiveSig] || effectiveSig}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        )}

        <div style={{ textAlign: 'center', fontSize: 11.5, color: 'var(--ink-4)' }}>
          Saaphzone OCEMS Portal · www.saaphzone.com
        </div>
      </div>
    </div>
  );
}
