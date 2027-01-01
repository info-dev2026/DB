import { useState, useMemo } from 'react';
import toast from 'react-hot-toast';
import {
  PARAMS,
  HEX,
  SIG_LABEL,
  triggerReason,
  gradeParameter,
  isDataReceiving,
  formatParamValue,
  groupParamsByStation,
  stripStationPrefix,
  resolveStationName,
  buildStationParamName,
} from '../../utils/cpcb';
import { getParamTelemetry } from '../../utils/telemetry';
import { useData } from '../../context/DataContext';
import { useAuth } from '../../context/AuthContext';
import Panel from './Panel';
import Modal from './Modal';

export default function ParameterTelemetryMonitor({
  site,
  now,
  onRefresh,
  refreshing,
  onAddStation,
  onAddParamToStation,
}) {
  const { session } = useAuth();
  const { updateParam } = useData();
  const [filter, setFilter] = useState('all'); // 'all' | 'live' | 'delayed' | 'offline'
  const [stationFilter, setStationFilter] = useState('all');
  const [collapsedStations, setCollapsedStations] = useState({});
  const [editParam, setEditParam] = useState(null);
  const [savingParam, setSavingParam] = useState(false);
  const canEdit = session?.role === 'admin' || session?.role === 'engineer' || session?.role === 'monitoring';

  const paramsWithTelemetry = useMemo(() => {
    if (!site?.params) return [];
    return site.params.map((p, idx) => {
      const def = PARAMS[p.key] || {};
      const telemetry = getParamTelemetry(p, site, now);
      const isRec = isDataReceiving(p, site);
      const effectiveSig = isRec ? gradeParameter(p) : 'grey';
      const signalHex = isRec ? (HEX[effectiveSig] || HEX.green) : (HEX[p.signal] || 'var(--ink-3)');
      const stationName = resolveStationName(p, site);

      // Check if there are multiple parameters with the same key
      const sameKeyParams = site.params.filter((x) => x.key === p.key);
      const isDuplicateKey = sameKeyParams.length > 1;
      const dupIndex = sameKeyParams.indexOf(p) + 1;

      let fallbackName = def.label || p.key;
      if (isDuplicateKey && !stationName) {
        fallbackName = `${p.key} #${dupIndex}`;
      }

      // If p.name exists and isn't just the raw key, use it; otherwise fallbackName
      const rawName = (p.name && p.name !== p.key) ? p.name : (isDuplicateKey && !stationName ? fallbackName : (p.name || fallbackName));
      const cleanRawName = rawName ? String(rawName).replace(/\bSO2\b/gi, 'SOX').replace(/SO₂/g, 'SOX') : (p.key === 'SO2' ? 'SOX' : p.key);
      const displayName = stationName ? stripStationPrefix(cleanRawName, stationName, p.key) : cleanRawName;
      const displayKey = p.key === 'SO2' ? 'SOX' : p.key;
      return {
        ...p,
        stationName,
        signal: isRec ? effectiveSig : p.signal,
        def,
        telemetry,
        signalHex,
        displayName,
        fullDisplayName: cleanRawName,
        displayKey,
        idx,
      };
    });
  }, [site, now]);

  const stationInfo = useMemo(() => {
    return groupParamsByStation(paramsWithTelemetry, site);
  }, [paramsWithTelemetry, site]);

  const counts = useMemo(() => {
    let live = 0;
    let delayed = 0;
    let offline = 0;
    paramsWithTelemetry.forEach((item) => {
      if (item.telemetry.status === 'live') live++;
      else if (item.telemetry.status === 'delayed') delayed++;
      else offline++;
    });
    return { all: paramsWithTelemetry.length, live, delayed, offline };
  }, [paramsWithTelemetry]);

  const filteredParams = useMemo(() => {
    return paramsWithTelemetry.filter((item) => {
      if (filter !== 'all' && item.telemetry.status !== filter) return false;
      if (stationFilter !== 'all' && (item.stationName || 'General Parameters') !== stationFilter) return false;
      return true;
    });
  }, [paramsWithTelemetry, filter, stationFilter]);

  const filteredGroups = useMemo(() => {
    return groupParamsByStation(filteredParams, site);
  }, [filteredParams, site]);

  const toggleStationCollapse = (name) => {
    setCollapsedStations((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  if (!site || !site.params || site.params.length === 0) {
    return null;
  }

  const renderParamCard = (item) => {
    const { telemetry, def, signalHex, displayName, displayKey } = item;
    const historySlice = (item.history || []).slice(-6);
    const pct = Math.min(
      100,
      (item.value / ((item.limit || def.limit || 100) * 1.6)) * 100
    );

    return (
      <div
        className="telemetry-card"
        key={item.pid || item.key + '-' + item.idx}
        style={{
          borderTop: `3px solid ${telemetry.badgeColor}`,
        }}
      >
        {/* Header */}
        <div className="telemetry-card-head">
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <div className="telemetry-card-title" title={item.fullDisplayName || displayName}>
                {displayName}
              </div>
              {canEdit && (
                <button
                  type="button"
                  onClick={() =>
                    setEditParam({
                      pid: item.pid,
                      stationName: item.stationName || '',
                      name: item.displayName || displayName,
                      limit: item.limit ?? def.limit ?? 100,
                      unit: item.unit || def.unit || '',
                    })
                  }
                  title={`Edit ${displayName}`}
                  style={{
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    padding: '1px 4px',
                    fontSize: 11,
                    opacity: 0.5,
                    transition: 'opacity 0.15s',
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.opacity = '1')}
                  onMouseLeave={(e) => (e.currentTarget.style.opacity = '0.5')}
                >
                  ✏️
                </button>
              )}
            </div>
            <div className="telemetry-card-pid">
              <span className="mono">{displayKey}</span>
              {item.pid && (
                <>
                  <span> · </span>
                  <span className="mono">#{item.pid}</span>
                </>
              )}
            </div>
          </div>
          <span
            className="status-pill"
            style={{ fontSize: 9.5, padding: '1px 6px', height: 18, borderColor: signalHex }}
            title={`Signal: ${SIG_LABEL[item.signal] || item.signal}`}
          >
            <span className={'status-dot ' + item.signal}></span>
            {triggerReason(item)}
          </span>
        </div>

        {/* Current Value Display */}
        <div className="telemetry-card-body">
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="telemetry-card-val">
              {formatParamValue(item, site)}
              {isDataReceiving(item, site) && (
                <span style={{ fontSize: 11, fontWeight: 400, color: 'var(--ink-3)', marginLeft: 3 }}>
                  {item.unit || def.unit || ''}
                </span>
              )}
            </div>
            <div style={{ fontSize: 9.5, color: 'var(--ink-4)', marginTop: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              Lim:{' '}
              {def.ph
                ? `${def.min ?? 6.5}–${item.limit || def.limit}`
                : `≤ ${item.limit || def.limit} ${item.unit || def.unit || ''}`}
            </div>
            <div className="gbar" style={{ marginTop: 4, height: 3, maxWidth: 140 }}>
              <i style={{ width: isDataReceiving(item, site) ? `${pct}%` : '0%', background: isDataReceiving(item, site) ? signalHex : 'var(--st-grey)' }}></i>
            </div>
          </div>

          {/* Compact History Sparkbars */}
          {historySlice.length > 0 && (
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-end',
                gap: 2.5,
                height: 20,
                padding: '1px 0',
              }}
              title="Last 6 rolling readings"
            >
              {historySlice.map((val, hIdx) => {
                const maxLim = (item.limit || def.limit || 100) * 1.5;
                const hPct = Math.min(100, Math.max(15, (val / maxLim) * 100));
                return (
                  <div
                    key={hIdx}
                    style={{
                      width: 3.5,
                      height: `${hPct}%`,
                      background: hIdx === historySlice.length - 1 ? telemetry.badgeColor : 'var(--border)',
                      borderRadius: 1.5,
                    }}
                  />
                );
              })}
            </div>
          )}
        </div>

        {/* Visual "Last Data Received" Container */}
        <div
          className="telemetry-card-reception"
          style={{
            background: telemetry.bgSoft,
            border: `1px solid ${telemetry.borderColor}`,
          }}
        >
          <div className="tcr-header">
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, minWidth: 0 }}>
              <span
                className={
                  telemetry.status === 'live'
                    ? 'telemetry-live-dot'
                    : telemetry.status === 'delayed'
                    ? 'telemetry-delayed-dot'
                    : 'telemetry-offline-dot'
                }
                style={{ width: 6, height: 6 }}
              ></span>
              <span className="tcr-time" style={{ color: 'var(--ink)' }}>
                {telemetry.formattedTime}
              </span>
              <span
                style={{
                  fontSize: 9,
                  fontFamily: 'var(--font-mono)',
                  color: 'var(--ink-3)',
                }}
                title={telemetry.formattedFullDate}
              >
                {telemetry.dateObj ? telemetry.dateObj.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) : 'Today'}
              </span>
            </div>

            <span
              className="badge"
              style={{
                background: telemetry.badgeColor,
                color: '#ffffff',
                fontSize: 8.5,
                fontWeight: 700,
                padding: '1px 5px',
                lineHeight: 1.2,
              }}
            >
              {telemetry.timeAgoStr.toUpperCase()}
            </span>
          </div>

          {/* Freshness Bar */}
          <div style={{ marginTop: 2 }}>
            <div className="tcr-bar">
              <div
                className="tcr-bar-fill"
                style={{
                  width: `${telemetry.freshnessPercent}%`,
                  background: telemetry.badgeColor,
                }}
              ></div>
            </div>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: 8.5,
                color: 'var(--ink-4)',
                marginTop: 2,
              }}
            >
              <span>CPCB 15m window</span>
              <span style={{ color: telemetry.badgeColor, fontWeight: 600 }}>
                {telemetry.statusText}
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <Panel
      title="Parameter Telemetry & Last Data Reception"
      hint={
        stationInfo.hasNamedStations
          ? `${stationInfo.groups.length} analyzer station${stationInfo.groups.length === 1 ? '' : 's'} · ${counts.all} parameters`
          : 'Real-time transmission diagnostics · Reflects each analyzer separately'
      }
      action={
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {onAddStation && canEdit && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={onAddStation}
              style={{ fontSize: 11.5, padding: '4px 10px' }}
            >
              ＋ Add Analyzer Station
            </button>
          )}
          <div className="telemetry-filter-tabs">
            <button
              className={`telemetry-tab ${filter === 'all' ? 'active' : ''}`}
              onClick={() => setFilter('all')}
            >
              All ({counts.all})
            </button>
            <button
              className={`telemetry-tab tab-live ${filter === 'live' ? 'active' : ''}`}
              onClick={() => setFilter('live')}
            >
              <span className="telemetry-live-dot" style={{ width: 6, height: 6 }}></span>
              Live ({counts.live})
            </button>
            {counts.delayed > 0 && (
              <button
                className={`telemetry-tab tab-delayed ${filter === 'delayed' ? 'active' : ''}`}
                onClick={() => setFilter('delayed')}
              >
                <span className="telemetry-delayed-dot" style={{ width: 6, height: 6 }}></span>
                Delayed ({counts.delayed})
              </button>
            )}
            {counts.offline > 0 && (
              <button
                className={`telemetry-tab tab-offline ${filter === 'offline' ? 'active' : ''}`}
                onClick={() => setFilter('offline')}
              >
                <span className="telemetry-offline-dot" style={{ width: 6, height: 6 }}></span>
                Offline ({counts.offline})
              </button>
            )}
          </div>
          {onRefresh && (
            <button
              className="telemetry-sync-btn"
              onClick={onRefresh}
              disabled={refreshing}
              title="Sync telemetry immediately to get latest data"
            >
              <span className={refreshing ? 'spin-icon' : ''}>⚡</span>
              <span>{refreshing ? 'Syncing…' : 'Sync Telemetry'}</span>
            </button>
          )}
        </div>
      }
    >
      {/* Station Filter Pills when multiple stations exist */}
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

      {stationInfo.hasNamedStations ? (
        <div className="ptm-station-groups">
          {filteredGroups.groups.map((grp) => {
            const isCollapsed = Boolean(collapsedStations[grp.name]);
            const liveCount = grp.params.filter((p) => p.telemetry.status === 'live').length;
            return (
              <div key={grp.name} className="ptm-station-group">
                <div className="ptm-station-header" onClick={() => toggleStationCollapse(grp.name)}>
                  <div className="ptm-sh-left">
                    <span className="ptm-sh-arrow">{isCollapsed ? '▸' : '▾'}</span>
                    <span className="ptm-sh-icon">{grp.icon}</span>
                    <span className="ptm-sh-name">{grp.name}</span>
                    <span className="ptm-sh-meta">
                      {grp.params.length} param{grp.params.length === 1 ? '' : 's'}
                    </span>
                    <span className="status-pill" style={{ fontSize: 10, padding: '1px 7px', height: 20 }}>
                      <span className={`status-dot ${grp.signal || 'grey'}`} />
                      {SIG_LABEL[grp.signal] || grp.signal}
                    </span>
                    <span style={{ fontSize: 11, color: 'var(--ink-4)' }}>
                      {liveCount}/{grp.params.length} live
                    </span>
                  </div>
                  <div className="ptm-sh-right" onClick={(e) => e.stopPropagation()}>
                    {onAddParamToStation && canEdit && grp.isNamed && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => onAddParamToStation(grp.name)}
                        style={{ fontSize: 11, padding: '3px 9px', color: 'var(--primary)', fontWeight: 600 }}
                      >
                        ＋ Add Param
                      </button>
                    )}
                  </div>
                </div>

                {!isCollapsed && (
                  <div className="ptm-station-body">
                    <div className="telemetry-grid">
                      {grp.params.map(renderParamCard)}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="telemetry-grid">
          {filteredParams.map(renderParamCard)}
        </div>
      )}

      {filteredParams.length === 0 && (
        <div className="empty" style={{ padding: '24px 0' }}>
          No parameters match the current filter.
        </div>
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
                    toast.success(`Parameter updated: "${fullName}"`);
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
                placeholder="e.g. Boiler Gas Analyzer 1 (leave blank if none)"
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
    </Panel>
  );
}
