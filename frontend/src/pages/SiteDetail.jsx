import { Fragment, useState, useEffect, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useData } from '../context/DataContext';
import { useAuth } from '../context/AuthContext';
import {
  SIG_LABEL,
  pidFor,
  gradeParameter,
  isDataReceiving,
  formatParamValue,
  groupParamsByStation,
  stripStationPrefix,
  resolveStationName,
  buildStationParamName,
} from '../utils/cpcb';
import { getParamTelemetry } from '../utils/telemetry';
import Panel from '../components/UI/Panel';
import TrendLine from '../components/Charts/TrendLine';
import ParameterTelemetryMonitor from '../components/UI/ParameterTelemetryMonitor';
import AddStationModal from '../components/Stations/AddStationModal';
import Modal from '../components/UI/Modal';
import toast from 'react-hot-toast';
import { api } from '../api/api';

export default function SiteDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { session } = useAuth();
  const { sites, refreshAll, syncTelemetry, updateParam, updateSite, setSitePasswordProtection } = useData();
  const [now, setNow] = useState(Date.now());
  const [refreshing, setRefreshing] = useState(false);
  const [editParam, setEditParam] = useState(null);
  const [savingParam, setSavingParam] = useState(false);
  const [stationModal, setStationModal] = useState(null); // null | { targetStationName: string | null }
  const [cpcbStatus, setCpcbStatus] = useState(null);
  const [togglingPwd, setTogglingPwd] = useState(false);
  const isAdmin = session?.role === 'admin';

  // 10-second ticker to dynamically update elapsed times
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 10000);
    return () => clearInterval(t);
  }, []);

  const site = sites.find((s) => s.id === id);

  const stationGroupsInfo = useMemo(
    () => groupParamsByStation(site?.params || [], site),
    [site]
  );

  const siteKey = site?.siteCode || site?.id;

  useEffect(() => {
    if (!siteKey) return;
    if (api && api.getBoardConfigs) {
      api.getBoardConfigs(siteKey).then((res) => {
        const cpcb = res?.boards?.find((b) => b.boardCode === 'CPCB');
        if (cpcb) setCpcbStatus(cpcb);
      }).catch(() => {});
    }
  }, [siteKey]);

  if (!site) return <div className="empty">Site not found.</div>;

  const back = () => {
    if (session?.role === 'industry') navigate('/mysite');
    else if (session?.role === 'monitoring') navigate('/monitoring');
    else navigate(-1);
  };

  const flagged = site.params.filter((p) =>
    ['yellow', 'orange', 'red', 'purple'].includes(p.signal)
  ).length;

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      if (syncTelemetry && site?.id) {
        await syncTelemetry(site.id);
      } else if (refreshAll) {
        await refreshAll();
      }
      setNow(Date.now());
      toast.success('⚡ Telemetry synced · Immediate data updated');
    } catch (e) {
      toast.error('Failed to sync telemetry data');
    } finally {
      setRefreshing(false);
    }
  };

  const publicUrl = `${window.location.origin}/view/${encodeURIComponent(site.id)}`;

  const handleTogglePasswordProtection = async () => {
    if (!isAdmin) return;
    const isProtected = site.passwordProtected !== false;
    const nextProtected = !isProtected;
    if (!nextProtected) {
      const ok = window.confirm(
        `Remove password protection for "${site.name}" (${site.id})?\n\nAnyone opening this URL will directly see its live values:\n${publicUrl}`
      );
      if (!ok) return;
    }
    setTogglingPwd(true);
    try {
      await setSitePasswordProtection(site.id, { passwordProtected: nextProtected });
      toast.success(
        nextProtected
          ? 'Password protection enabled for this industry.'
          : `Password removed! Open URL: ${publicUrl}`
      );
    } catch (e) {
      toast.error(e.message || 'Failed to update password protection');
    } finally {
      setTogglingPwd(false);
    }
  };

  const handleCopyPublicUrl = async () => {
    try {
      await navigator.clipboard.writeText(publicUrl);
      toast.success('Direct industry URL copied!');
    } catch {
      toast.success(`URL: ${publicUrl}`);
    }
  };

  return (
    <>
      <div className="back-btn" onClick={back}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="15 18 9 12 15 6" />
        </svg>
        Back
      </div>

      {/* Header */}
      <div className="detail-head">
        <div>
          <div className="dh-name">
            {site.name}
            {site.deviceType && site.deviceType !== site.name && (
              <span className="badge" style={{ verticalAlign: 'middle', marginLeft: 8, background: 'var(--primary-soft)', color: 'var(--primary)', border: '1px solid var(--primary-glow)' }}>
                {site.deviceType}
              </span>
            )}
          </div>
          <div className="dh-meta">
            <span className="mono">{site.id}</span>
            <span>·</span>
            <span>{site.sector || '—'}</span>
            <span>·</span>
            <span>{site.loc || '—'}</span>
            <span>·</span>
            <span>{site.spcb || '—'}</span>
            {site.ganga && (
              <span className="badge" style={{ background: 'var(--accent)' }}>
                GPI Ganga
              </span>
            )}
          </div>
          <div className="dh-meta">
            <span>
              <b style={{ color: 'var(--ink-2)', fontWeight: 500 }}>Contact:</b>{' '}
              {site.contact || '—'}
            </span>
            <span>{site.phone || '—'}</span>
            {site.email && (
              <span>
                <b style={{ color: 'var(--ink-2)', fontWeight: 500 }}>Email:</b>{' '}
                {site.email}
              </span>
            )}
            <span>
              {stationGroupsInfo.hasNamedStations
                ? `${stationGroupsInfo.groups.length} analyzer station${stationGroupsInfo.groups.length === 1 ? '' : 's'} · ${site.params?.length || 0} params`
                : `${site.stacks || 0} stack · ${site.etp || 0} ETP`}
            </span>
          </div>
          {Array.isArray(site.notifyEmails) && site.notifyEmails.length > 0 && (
            <div className="dh-meta" style={{ marginTop: 4 }}>
              <span>
                <b style={{ color: 'var(--ink-2)', fontWeight: 500 }}>Alert Notification Emails:</b>{' '}
                {site.notifyEmails.join(', ')}
              </span>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {isAdmin && (
            <>
              <button
                type="button"
                className={'btn btn-sm ' + (site.passwordProtected !== false ? 'btn-ghost' : 'btn-secondary')}
                onClick={handleTogglePasswordProtection}
                disabled={togglingPwd}
                title={
                  site.passwordProtected !== false
                    ? 'Admin only: Remove password so URL shows live values directly'
                    : 'Admin only: Lock URL again with industry passcode'
                }
                style={
                  site.passwordProtected !== false
                    ? { display: 'inline-flex', alignItems: 'center', gap: 5 }
                    : {
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        color: '#059669',
                        borderColor: 'rgba(16, 185, 129, 0.4)',
                        background: 'rgba(16, 185, 129, 0.08)',
                      }
                }
              >
                <span>{site.passwordProtected !== false ? '🔓' : '🔒'}</span>
                <span>{site.passwordProtected !== false ? 'Remove Password' : 'Enable Password'}</span>
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={handleCopyPublicUrl}
                title={`Copy direct URL: ${publicUrl}`}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
              >
                <span>🔗</span>
                <span>Copy URL</span>
              </button>
            </>
          )}
          {session?.role !== 'industry' && (
            <button
              className="btn btn-primary btn-sm"
              onClick={() => setStationModal({ targetStationName: null })}
              title="Create a new gas analyzer station and add parameters under it"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
            >
              <span>＋</span>
              <span>Add Analyzer Station</span>
            </button>
          )}
          {session?.role !== 'industry' && (
            <button
              className="btn btn-ghost btn-sm"
              onClick={() =>
                navigate(
                  session?.role === 'monitoring'
                    ? `/monitoring?tab=edit&site=${site.id}`
                    : `/addsite?edit=${site.id}`
                )
              }
              title="Edit site parameters & notification emails"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
            >
              <span>✏️</span>
              <span>Edit Site & Emails</span>
            </button>
          )}
          {session?.role !== 'industry' && session?.role !== 'monitoring' && (
            <button
              className="btn btn-primary btn-sm"
              onClick={() => navigate(`/live?site=${site.id}`)}
              title="Hit real-time telemetry data to CPCB"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
            >
              <span>🚀</span>
              <span>Hit to CPCB</span>
            </button>
          )}
          {session?.role !== 'monitoring' && cpcbStatus && cpcbStatus.stationId && cpcbStatus.autoPush ? (
            <span
              className="badge"
              style={{
                background: 'rgba(16, 185, 129, 0.12)',
                color: 'var(--st-green)',
                border: '1px solid rgba(16, 185, 129, 0.3)',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                fontWeight: 600,
                fontSize: 12,
                padding: '4px 10px',
              }}
              onClick={() => navigate(`/live?site=${site.id}`)}
              title={`24/7 CPCB Cron Active · Every 15 min · Last Status: ${cpcbStatus.lastPushStatus || 'Pending'}`}
            >
              <span style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--st-green)', boxShadow: '0 0 6px var(--st-green)' }} />
              CPCB Cron: 24/7 Active
            </span>
          ) : null}
          <button
            className="btn btn-secondary btn-sm"
            onClick={handleManualRefresh}
            disabled={refreshing}
            title="Sync telemetry immediately to get latest data"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <span className={refreshing ? 'spin-icon' : ''}>⚡</span>
            <span>{refreshing ? 'Syncing…' : 'Sync Telemetry'}</span>
          </button>
          {!site.enabled && <span className="badge grey">Hidden</span>}
          {!site.running && <span className="badge grey">Stopped</span>}
          <span className="status-pill" style={{ fontSize: 14 }}>
            <span className={'status-dot ' + site.signal}></span>
            {SIG_LABEL[site.signal]}
          </span>
        </div>
      </div>




      {/* Parameter Telemetry & Last Data Reception Monitor */}
      <ParameterTelemetryMonitor
        site={site}
        now={now}
        onRefresh={handleManualRefresh}
        refreshing={refreshing}
        onAddStation={session?.role !== 'industry' ? () => setStationModal({ targetStationName: null }) : null}
        onAddParamToStation={session?.role !== 'industry' ? (stName) => setStationModal({ targetStationName: stName }) : null}
      />

      {/* Trend */}
      <Panel
        title="15-min Averaged Trends"
        hint={
          flagged > 0
            ? flagged + ' parameter' + (flagged > 1 ? 's' : '') + ' flagged'
            : 'All parameters within limits'
        }
      >
        <TrendLine site={site} />
      </Panel>

      {/* Grading counters table — with Last Data Received column */}
      <Panel
        title="CPCB Grading Counters & Telemetry Status"
        hint="Rolling compliance metrics and last transmission timestamp per analyzer"
        body="flush"
      >
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl">
            <thead>
              <tr>
                <th>Param ID</th>
                <th>Name</th>
                <th>Type</th>
                <th>Now</th>
                <th>Last Data Received</th>
                <th>Exc today</th>
                <th>Warn/30d</th>
                <th>Conn-fail</th>
                <th>Frozen</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {stationGroupsInfo.groups.map((grp) => (
                <Fragment key={grp.name}>
                  {stationGroupsInfo.hasNamedStations && (
                    <tr className="tbl-station-row">
                      <td colSpan={10}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span>{grp.icon}</span>
                            <b style={{ fontSize: 12.5 }}>{grp.name}</b>
                            <span style={{ fontSize: 11, color: 'var(--ink-3)' }}>
                              ({grp.params.length} param{grp.params.length === 1 ? '' : 's'})
                            </span>
                            <span className="status-pill" style={{ fontSize: 9.5, padding: '1px 6px', height: 18 }}>
                              <span className={'status-dot ' + (grp.signal || 'grey')}></span>
                              {SIG_LABEL[grp.signal] || grp.signal}
                            </span>
                          </div>
                          {session?.role !== 'industry' && grp.isNamed && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ fontSize: 11, padding: '2px 8px', color: 'var(--primary)' }}
                              onClick={() => setStationModal({ targetStationName: grp.name })}
                            >
                              ＋ Add Param
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                  {grp.params.map((p, idx) => {
                    const tel = getParamTelemetry(p, site, now);
                    const stName = resolveStationName(p, site);
                    const rawName = p.name ? String(p.name).replace(/\bSO2\b/gi, 'SOX').replace(/SO₂/g, 'SOX') : (p.key === 'SO2' ? 'SOX' : p.key);
                    const displayName = stName ? stripStationPrefix(rawName, stName, p.key) : rawName;
                    const displayKey = p.key === 'SO2' ? 'SOX' : p.key;
                    const isRec = isDataReceiving(p, site);
                    const valDisplay = formatParamValue(p, site);
                    const effectiveSig = isRec ? gradeParameter(p) : 'grey';
                    return (
                      <tr key={p.pid || p.key + '-' + idx}>
                        <td className="mono">{p.pid || pidFor(site.id, p.key)}</td>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <b>{displayName}</b>
                            {session?.role !== 'industry' && (
                              <button
                                type="button"
                                onClick={() =>
                                  setEditParam({
                                    pid: p.pid,
                                    stationName: stName || '',
                                    name: displayName,
                                    limit: p.limit ?? 100,
                                    unit: p.unit || '',
                                  })
                                }
                                title="Edit parameter"
                                style={{
                                  background: 'none',
                                  border: 'none',
                                  cursor: 'pointer',
                                  padding: '1px 4px',
                                  fontSize: 11,
                                  opacity: 0.5,
                                }}
                              >
                                ✏️
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="mono">{displayKey}</td>
                        <td
                          className={
                            'mono ' +
                            (isRec && ['yellow', 'orange', 'red', 'purple'].includes(effectiveSig)
                              ? 'val-exc'
                              : (!isRec ? 'val-na' : ''))
                          }
                        >
                          {valDisplay} {isRec ? (p.unit || '') : ''}
                        </td>
                        <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span
                              className={
                                tel.status === 'live'
                                  ? 'telemetry-live-dot'
                                  : tel.status === 'delayed'
                                  ? 'telemetry-delayed-dot'
                                  : 'telemetry-offline-dot'
                              }
                            ></span>
                            <span><b>{tel.formattedTime}</b></span>
                            <span className={`gld-time-pill ${tel.status}`} style={{ fontSize: 9 }}>
                              {tel.timeAgoStr}
                            </span>
                          </div>
                        </td>
                        <td className="mono">{p.yToday || 0}</td>
                        <td className="mono">{p.y30 || 0}</td>
                        <td className="mono">{p.connHrs || 0}h</td>
                        <td className="mono">{Math.round(p.stableHrs || 0)}h</td>
                        <td>
                          <span className="status-pill">
                            <span className={'status-dot ' + (isRec ? effectiveSig : (p.signal || 'grey'))}></span>
                            {SIG_LABEL[isRec ? effectiveSig : (p.signal || 'grey')]}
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

      {/* Add Analyzer Station / Add Parameters Modal */}
      {stationModal && (
        <AddStationModal
          open={true}
          site={site}
          existingStationName={stationModal.targetStationName}
          onClose={() => setStationModal(null)}
          onSave={async (mergedParams, stName, addedCount) => {
            await updateSite(site.id || site.siteCode, {
              ...site,
              params: mergedParams,
            });
            toast.success(
              stationModal.targetStationName
                ? `Added ${addedCount} parameter(s) under "${stName}".`
                : `Station "${stName}" created with ${addedCount} parameter(s).`
            );
          }}
        />
      )}

      {/* Quick Parameter Edit Modal */}
      {editParam && (
        <Modal
          open={true}
          title={`Edit Parameter: ${editParam.pid}`}
          onClose={() => setEditParam(null)}
          width={460}
          footer={
            <>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setEditParam(null)}
                disabled={savingParam}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={savingParam || !editParam.name.trim()}
                onClick={async () => {
                  setSavingParam(true);
                  try {
                    const cleanStation = (editParam.stationName || '').trim();
                    const fullName = cleanStation
                      ? buildStationParamName(cleanStation, editParam.name.trim(), editParam.name.trim())
                      : editParam.name.trim();
                    await updateParam(site.id || site.siteCode, editParam.pid, {
                      stationName: cleanStation || null,
                      name: fullName,
                      limit: Number(editParam.limit),
                    });
                    toast.success(`Parameter updated to "${fullName}"`);
                    setEditParam(null);
                  } catch (err) {
                    toast.error(err.message || 'Failed to update parameter');
                  } finally {
                    setSavingParam(false);
                  }
                }}
              >
                {savingParam ? 'Saving…' : 'Save Changes'}
              </button>
            </>
          }
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-2)', display: 'block', marginBottom: 4 }}>
                Parameter ID (PID)
              </label>
              <input
                value={editParam.pid}
                disabled
                style={{
                  width: '100%',
                  padding: '8px 10px',
                  background: 'var(--surface-2, rgba(0,0,0,0.04))',
                  border: '1px solid var(--border)',
                  borderRadius: 6,
                  fontFamily: 'monospace',
                  fontSize: 13,
                  color: 'var(--ink-3)',
                }}
              />
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink)', display: 'block', marginBottom: 4 }}>
                Analyzer Station Name
              </label>
              <input
                value={editParam.stationName || ''}
                onChange={(e) => setEditParam({ ...editParam, stationName: e.target.value })}
                placeholder="e.g. Boiler Gas Analyzer 1"
                style={{
                  width: '100%',
                  padding: '8px 10px',
                  border: '1px solid var(--border)',
                  borderRadius: 6,
                  fontSize: 13,
                  fontFamily: 'inherit',
                }}
              />
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink)', display: 'block', marginBottom: 4 }}>
                Parameter Label <span style={{ color: 'var(--st-red, red)' }}>*</span>
              </label>
              <input
                value={editParam.name}
                onChange={(e) => setEditParam({ ...editParam, name: e.target.value })}
                placeholder="e.g. SOX, NOx, CO, Stack 1 PM"
                autoFocus
                style={{
                  width: '100%',
                  padding: '8px 10px',
                  border: '1px solid var(--border)',
                  borderRadius: 6,
                  fontSize: 14,
                  fontFamily: 'inherit',
                }}
              />
              <div style={{ fontSize: 11, color: 'var(--ink-4)', marginTop: 4 }}>
                This label appears across the live dashboard, reports, and alerts.
              </div>
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink)', display: 'block', marginBottom: 4 }}>
                CPCB Limit ({editParam.unit || 'unit'})
              </label>
              <input
                type="number"
                step="any"
                value={editParam.limit}
                onChange={(e) => setEditParam({ ...editParam, limit: e.target.value })}
                style={{
                  width: '100%',
                  padding: '8px 10px',
                  border: '1px solid var(--border)',
                  borderRadius: 6,
                  fontSize: 13,
                  fontFamily: 'monospace',
                }}
              />
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}