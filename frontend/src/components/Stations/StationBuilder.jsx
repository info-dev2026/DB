import { useState, useRef, useEffect } from 'react';
import toast from 'react-hot-toast';
import {
  PARAMS,
  resolveStationName,
  stripStationPrefix,
  buildStationParamName,
  generateParamIdFromStation,
  getStationIcon,
  displayParamKey,
} from '../../utils/cpcb';

export const STATION_TYPES = [
  'Gas analyzer',
  'Water analyzer',
  'PM',
  'Flow meter',
  'AAQMS',
  'Stack Emission Analyzer',
  'Other',
];

export const STATION_PRESETS = {
  gas: {
    type: 'Gas analyzer',
    label: 'Gas analyzer',
    defaultBaseName: 'Gas Analyzer',
    quickParams: ['SOX', 'NOx', 'NO', 'CO', 'PM', 'Flow', 'Temperature', 'Pressure'],
    params: [
      { key: 'SOX', limit: 200 },
      { key: 'NOx', limit: 300 },
      { key: 'CO',  limit: 100 },
    ],
  },
  water: {
    type: 'Water analyzer',
    label: 'Water analyzer',
    defaultBaseName: 'Water Analyzer',
    quickParams: ['pH', 'BOD', 'COD', 'TSS', 'TOC', 'Flow'],
    params: [
      { key: 'pH',  limit: 8.5 },
      { key: 'BOD', limit: 30 },
      { key: 'COD', limit: 250 },
      { key: 'TSS', limit: 100 },
    ],
  },
  pm: {
    type: 'PM',
    label: 'PM Analyzer',
    defaultBaseName: 'PM Analyzer',
    quickParams: ['PM', 'PM2.5', 'PM10', 'Flow', 'Temperature'],
    params: [
      { key: 'PM', limit: 50 },
    ],
  },
  flow: {
    type: 'Flow meter',
    label: 'Flow meter',
    defaultBaseName: 'Flow Meter',
    quickParams: ['Flow', 'Temperature', 'Pressure'],
    params: [
      { key: 'Flow', limit: 5 },
    ],
  },
  aaqms: {
    type: 'AAQMS',
    label: 'AAQMS Station',
    defaultBaseName: 'AAQMS Station',
    quickParams: ['PM2.5', 'PM10', 'SOX', 'NOx', 'CO', 'Temperature', 'Humidity'],
    params: [
      { key: 'PM2.5',       limit: 60 },
      { key: 'PM10',        limit: 100 },
      { key: 'Temperature', limit: 50 },
      { key: 'Humidity',    limit: 100 },
    ],
  },
};

let _uidCounter = 1;
export function makeUid(prefix = 'id') {
  _uidCounter += 1;
  return `${prefix}_${Date.now()}_${_uidCounter}_${Math.random().toString(36).slice(2, 6)}`;
}

export function getPresetKeyForStationType(type = '') {
  const t = String(type || '').toLowerCase();
  if (t.includes('gas') || t.includes('stack') || t.includes('boiler') || t.includes('kiln')) return 'gas';
  if (t.includes('water') || t.includes('etp') || t.includes('stp')) return 'water';
  if (t === 'pm' || t.includes('pm ') || t.includes('dust')) return 'pm';
  if (t.includes('flow')) return 'flow';
  if (t.includes('aaqms') || t.includes('ambient')) return 'aaqms';
  return 'gas';
}

export function getNextStationName(existingStations = [], baseName = 'Gas Analyzer') {
  const names = existingStations.map((s) => String(s.name || '').trim().toLowerCase());
  let n = existingStations.length + 1;
  let candidate = `${baseName} ${n}`;
  while (names.includes(candidate.toLowerCase())) {
    n++;
    candidate = `${baseName} ${n}`;
  }
  return candidate;
}

export function recomputeAllPids(stations = []) {
  const used = new Set();
  // First pass: reserve preserved original PIDs so newly added rows never collide with them
  stations.forEach((st) => {
    const curName = String(st.name || '').trim().toLowerCase();
    const origName = String(st.originalName || '').trim().toLowerCase();
    const nameUnchanged = st.originalName !== undefined && curName === origName;
    (st.params || []).forEach((p) => {
      if (p.originalPid && p.originalKey === p.key && nameUnchanged) {
        used.add(String(p.originalPid).toUpperCase());
      }
    });
  });

  return stations.map((st, sIdx) => {
    const stationLabel = (st.name || '').trim() || `STATION ${sIdx + 1}`;
    const curName = String(st.name || '').trim().toLowerCase();
    const origName = String(st.originalName || '').trim().toLowerCase();
    const nameUnchanged = st.originalName !== undefined && curName === origName;
    const updatedParams = (st.params || []).map((p) => {
      if (p.originalPid && p.originalKey === p.key && nameUnchanged) {
        return { ...p, pid: p.originalPid };
      }
      const pid = generateParamIdFromStation(stationLabel, p.key || 'PM', used);
      used.add(pid.toUpperCase());
      return { ...p, pid };
    });
    return { ...st, params: updatedParams };
  });
}

/**
 * Converts a site's flat `params` array into grouped Station objects for the UI builder.
 */
export function paramsToStations(params = [], site = null) {
  const list = Array.isArray(params) ? params : [];
  if (list.length === 0) {
    return [];
  }

  const map = new Map();
  list.forEach((p, idx) => {
    const detected = resolveStationName(p, site);
    const fallbackName = detected || (site?.deviceType ? `${site.deviceType}` : 'Station 1');
    const stName = detected || fallbackName;
    if (!map.has(stName)) {
      map.set(stName, {
        uid: makeUid('st'),
        name: detected || '',
        originalName: undefined, // finalized below
        placeholderName: stName,
        type: site?.deviceType || 'Gas analyzer',
        collapsed: false,
        params: [],
      });
    }
    const rawKey = p.key === 'SO2' ? 'SOX' : (p.key || '');
    const def = PARAMS[rawKey] || {};
    const shortLabel = detected
      ? stripStationPrefix(p.name, detected, rawKey)
      : (p.name || rawKey || `Param ${idx + 1}`);

    map.get(stName).params.push({
      uid: makeUid('pm'),
      key: rawKey,
      originalKey: rawKey,
      label: shortLabel,
      pid: p.pid || generateParamIdFromStation(stName, rawKey || 'PM'),
      limit: p.limit != null ? Number(p.limit) : (def.limit ?? 0),
      unit: p.unit || def.unit || '',
      originalPid: p.pid || null,
      original: p,
    });
  });

  // If legacy site had no explicit station names, prefill the single station with deviceType or "Station 1"
  const stations = Array.from(map.values()).map((st, idx) => {
    const resolvedName = st.name || (idx === 0 && map.size === 1 ? (site?.deviceType || 'Station 1') : `Station ${idx + 1}`);
    return {
      ...st,
      name: resolvedName,
      originalName: resolvedName,
    };
  });

  return stations;
}

/**
 * Validates and flattens grouped Stations back into the `params` array for API submission.
 * Returns { ok: boolean, error?: string, params?: Array }
 */
export function stationsToParams(stations = [], existingParams = []) {
  if (!Array.isArray(stations) || stations.length === 0) {
    return {
      ok: false,
      error: 'Create at least one analyzer station and add parameters under it.',
    };
  }

  const existingByPid = new Map();
  (existingParams || []).forEach((ep) => {
    if (ep?.pid) existingByPid.set(String(ep.pid).toUpperCase().trim(), ep);
  });

  const usedPids = new Set();
  const flatParams = [];

  for (let sIdx = 0; sIdx < stations.length; sIdx++) {
    const st = stations[sIdx];
    const stationName = String(st.name || '').trim();

    if (!stationName) {
      return {
        ok: false,
        error: `Please enter a name for Station ${sIdx + 1} (e.g. "Gas Analyzer ${sIdx + 1}").`,
      };
    }

    const validRows = (st.params || []).filter((r) => r && r.key);
    if (validRows.length === 0) {
      return {
        ok: false,
        error: `Station "${stationName}" has no parameters yet. Add at least one parameter under it or remove the station.`,
      };
    }

    for (let pIdx = 0; pIdx < validRows.length; pIdx++) {
      const r = validRows[pIdx];
      const def = PARAMS[r.key] || {};

      // Preserve existing PID if unchanged and not conflicting, otherwise generate from stationName + key
      let pid = '';
      if (r.originalPid && r.pid === r.originalPid && !usedPids.has(String(r.originalPid).toUpperCase())) {
        pid = String(r.originalPid).trim();
      } else if (r.pid && String(r.pid).trim() && !usedPids.has(String(r.pid).toUpperCase().trim())) {
        pid = String(r.pid).trim();
      } else {
        pid = generateParamIdFromStation(stationName, r.key, usedPids);
      }

      if (usedPids.has(pid.toUpperCase())) {
        pid = generateParamIdFromStation(stationName, r.key, usedPids);
      }
      usedPids.add(pid.toUpperCase());

      const existingParam =
        r.original ||
        existingByPid.get(String(r.originalPid || '').toUpperCase().trim()) ||
        existingByPid.get(pid.toUpperCase());

      const channelLabel = String(r.label || '').trim() || displayParamKey(r.key);
      const fullName = buildStationParamName(stationName, channelLabel, r.key);

      const hasData = Boolean(
        existingParam?.hasReceivedData ??
        (existingParam?.value != null && existingParam?.value !== '' && existingParam?.value !== 'NA')
      );

      flatParams.push({
        key: r.key,
        name: fullName,
        stationName,
        pid,
        value: hasData ? existingParam.value : null,
        hasReceivedData: hasData,
        unit: r.unit || existingParam?.unit || def.unit || '',
        limit: r.limit !== '' && r.limit != null && !isNaN(Number(r.limit)) ? Number(r.limit) : (def.limit ?? 0),
        min: existingParam?.min ?? def.min ?? null,
        history: Array.isArray(existingParam?.history) ? existingParam.history : [],
        signal: hasData ? (existingParam?.signal || 'green') : 'grey',
        yToday: existingParam?.yToday ?? 0,
        y30: existingParam?.y30 ?? 0,
        y30conn: existingParam?.y30conn ?? 0,
        connHrs: existingParam?.connHrs ?? 0,
        connFailHrsToday: existingParam?.connFailHrsToday ?? 0,
        stableHrs: existingParam?.stableHrs ?? 0,
        excStreak: existingParam?.excStreak ?? 0,
        redCount30: existingParam?.redCount30 ?? 0,
      });
    }
  }

  return { ok: true, params: flatParams };
}

/* ============================================================
   Main Component: StationBuilder
   Allows creating named Analyzer Stations first (e.g. Gas Analyzer 1,
   Gas Analyzer 2) and adding parameters underneath each station.
   ============================================================ */
export default function StationBuilder({
  stations = [],
  onChange,
  showPresetBar = true,
  emptyHint = 'Start by creating an analyzer station (e.g. "Gas Analyzer 1"), then add its parameters underneath.',
}) {
  const [focusStationUid, setFocusStationUid] = useState(null);
  const nameInputRefs = useRef({});

  useEffect(() => {
    if (focusStationUid && nameInputRefs.current[focusStationUid]) {
      nameInputRefs.current[focusStationUid].focus();
      setFocusStationUid(null);
    }
  }, [focusStationUid, stations]);

  const totalParams = stations.reduce((sum, st) => sum + (st.params?.length || 0), 0);

  const commitStations = (next) => {
    onChange(recomputeAllPids(next));
  };

  /* Create a brand-new empty station so user names the analyzer first, then adds params under it */
  const createBlankStation = (type = 'Gas analyzer', presetKey = null) => {
    const uid = makeUid('st');
    let initialParams = [];
    if (presetKey && STATION_PRESETS[presetKey]) {
      const def = STATION_PRESETS[presetKey];
      initialParams = def.params.map((p) => {
        const pd = PARAMS[p.key] || {};
        return {
          uid: makeUid('pm'),
          key: p.key,
          label: displayParamKey(p.key),
          pid: '',
          limit: p.limit ?? pd.limit ?? 0,
          unit: pd.unit || '',
        };
      });
    }

    const nextStation = {
      uid,
      name: '',
      type,
      collapsed: false,
      params: initialParams,
    };
    commitStations([...stations, nextStation]);
    setFocusStationUid(uid);
  };

  /* Duplicate an existing station (great for Gas Analyzer 1 -> Gas Analyzer 2) */
  const duplicateStation = (idx) => {
    const src = stations[idx];
    if (!src) return;
    const baseName = (src.name || src.type || 'Gas Analyzer')
      .replace(/\s+#?\d+$/, '')
      .trim() || 'Gas Analyzer';
    const nextName = getNextStationName(stations, baseName);
    const cloned = {
      uid: makeUid('st'),
      name: nextName,
      type: src.type || 'Gas analyzer',
      collapsed: false,
      params: (src.params || []).map((p) => ({
        uid: makeUid('pm'),
        key: p.key,
        label: p.label || displayParamKey(p.key),
        pid: '',
        limit: p.limit,
        unit: p.unit,
      })),
    };
    const next = [...stations];
    next.splice(idx + 1, 0, cloned);
    commitStations(next);
    toast.success(`Duplicated "${src.name || 'Station'}" → "${nextName}" with unique PIDs.`);
  };

  const updateStationField = (uid, field, value) => {
    const next = stations.map((st) =>
      st.uid === uid ? { ...st, [field]: value } : st
    );
    commitStations(next);
  };

  const toggleCollapse = (uid) => {
    onChange(
      stations.map((st) =>
        st.uid === uid ? { ...st, collapsed: !st.collapsed } : st
      )
    );
  };

  const removeStation = (uid) => {
    const target = stations.find((st) => st.uid === uid);
    if (
      target?.params?.length > 0 &&
      !window.confirm(`Remove station "${target.name || 'Unnamed Station'}" and its ${target.params.length} parameter(s)?`)
    ) {
      return;
    }
    commitStations(stations.filter((st) => st.uid !== uid));
  };

  const addParamToStation = (uid, paramKey = '') => {
    const def = paramKey ? (PARAMS[paramKey] || {}) : {};
    const next = stations.map((st) => {
      if (st.uid !== uid) return st;
      return {
        ...st,
        collapsed: false,
        params: [
          ...(st.params || []),
          {
            uid: makeUid('pm'),
            key: paramKey,
            label: paramKey ? displayParamKey(paramKey) : '',
            pid: '',
            limit: def.limit ?? 0,
            unit: def.unit || '',
          },
        ],
      };
    });
    commitStations(next);
  };

  const loadPresetIntoStation = (uid, presetKey) => {
    const def = STATION_PRESETS[presetKey];
    if (!def) return;
    const next = stations.map((st) => {
      if (st.uid !== uid) return st;
      const existingKeys = new Set((st.params || []).map((p) => p.key));
      const newOnes = def.params
        .filter((p) => !existingKeys.has(p.key))
        .map((p) => {
          const pd = PARAMS[p.key] || {};
          return {
            uid: makeUid('pm'),
            key: p.key,
            label: displayParamKey(p.key),
            pid: '',
            limit: p.limit ?? pd.limit ?? 0,
            unit: pd.unit || '',
          };
        });
      return {
        ...st,
        type: def.type,
        collapsed: false,
        params: [...(st.params || []), ...newOnes],
      };
    });
    commitStations(next);
    toast.success(`Loaded ${def.label} parameters into station.`);
  };

  const updateParamRow = (stUid, pUid, patch) => {
    const next = stations.map((st) => {
      if (st.uid !== stUid) return st;
      return {
        ...st,
        params: (st.params || []).map((p) => {
          if (p.uid !== pUid) return p;
          const updated = { ...p, ...patch };
          if (patch.key !== undefined && patch.key !== p.key) {
            const def = PARAMS[patch.key] || {};
            if (!p.label || p.label === displayParamKey(p.key)) {
              updated.label = patch.key ? displayParamKey(patch.key) : '';
            }
            updated.unit = def.unit || '';
            if (!p.limit || p.limit === 0 || p.limit === (PARAMS[p.key]?.limit ?? 0)) {
              updated.limit = def.limit ?? 0;
            }
          }
          return updated;
        }),
      };
    });
    commitStations(next);
  };

  const removeParamRow = (stUid, pUid) => {
    const next = stations.map((st) => {
      if (st.uid !== stUid) return st;
      return {
        ...st,
        params: (st.params || []).filter((p) => p.uid !== pUid),
      };
    });
    commitStations(next);
  };

  return (
    <div className="station-builder">
      {/* Header Toolbar */}
      <div className="sb-toolbar">
        <div>
          <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--ink)' }}>
            Analyzer Stations &amp; Parameters <span className="req">*</span>
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 2 }}>
            <b>{stations.length}</b> station{stations.length === 1 ? '' : 's'} · <b>{totalParams}</b> parameter{totalParams === 1 ? '' : 's'} configured.
            Create each gas analyzer station by name first, then add its parameters underneath.
          </div>
        </div>

        <div className="sb-toolbar-actions">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => createBlankStation('Gas analyzer', null)}
          >
            ＋ Create Analyzer Station
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => createBlankStation('Gas analyzer', 'gas')}
            title="Create a new Gas Analyzer station preloaded with SOX, NOx, and CO"
          >
            💨 ＋ Gas Analyzer (Preset)
          </button>
        </div>
      </div>

      {/* Quick Preset Station Buttons */}
      {showPresetBar && (
        <div className="sb-preset-bar">
          <span className="sb-preset-lbl">Quick Add Station:</span>
          {Object.entries(STATION_PRESETS).map(([key, def]) => (
            <button
              key={key}
              type="button"
              className="station-preset-btn"
              onClick={() => createBlankStation(def.type, key)}
              title={`Add a new ${def.label} station with standard parameters`}
            >
              <span>{getStationIcon(def.label, def.type)}</span>
              <span>＋ {def.label}</span>
            </button>
          ))}
        </div>
      )}

      {/* Station Cards List */}
      {stations.length === 0 ? (
        <div className="sb-empty">
          <div style={{ fontSize: 28, marginBottom: 6 }}>💨</div>
          <div style={{ fontWeight: 600, color: 'var(--ink)', fontSize: 13.5 }}>
            No analyzer stations created yet
          </div>
          <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 4, maxWidth: 460 }}>
            {emptyHint}
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap', justifyContent: 'center' }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => createBlankStation('Gas analyzer', null)}
            >
              ＋ Create First Station
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => createBlankStation('Gas analyzer', 'gas')}
            >
              💨 Create Gas Analyzer (SOX, NOx, CO)
            </button>
          </div>
        </div>
      ) : (
        <div className="sb-list">
          {stations.map((st, sIdx) => {
            const presetKey = getPresetKeyForStationType(st.type);
            const presetDef = STATION_PRESETS[presetKey] || STATION_PRESETS.gas;
            const icon = getStationIcon(st.name, st.type);
            const displayLabel = (st.name || '').trim() || `Station ${sIdx + 1}`;
            const paramCount = (st.params || []).length;

            return (
              <div key={st.uid} className="sb-card">
                {/* Station Card Header */}
                <div className="sb-card-head">
                  <div className="sb-card-head-left">
                    <button
                      type="button"
                      className="sb-collapse-btn"
                      onClick={() => toggleCollapse(st.uid)}
                      title={st.collapsed ? 'Expand station' : 'Collapse station'}
                    >
                      {st.collapsed ? '▸' : '▾'}
                    </button>

                    <span className="sb-station-badge">
                      {icon} Station {sIdx + 1}
                    </span>

                    <input
                      ref={(el) => {
                        if (el) nameInputRefs.current[st.uid] = el;
                      }}
                      className="sb-station-name-input"
                      value={st.name}
                      onChange={(e) => updateStationField(st.uid, 'name', e.target.value)}
                      placeholder={`Gas Analyzer Name (e.g. Boiler Gas Analyzer ${sIdx + 1})`}
                      title="Enter the name of this gas analyzer / monitoring station"
                    />

                    <select
                      className="sb-station-type-select"
                      value={st.type || 'Gas analyzer'}
                      onChange={(e) => updateStationField(st.uid, 'type', e.target.value)}
                      title="Analyzer station type"
                    >
                      {STATION_TYPES.map((t) => (
                        <option key={t} value={t}>{t}</option>
                      ))}
                    </select>
                  </div>

                  <div className="sb-card-head-right">
                    <span className={`sb-param-count ${paramCount === 0 ? 'empty' : ''}`}>
                      {paramCount} param{paramCount === 1 ? '' : 's'}
                    </span>

                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => duplicateStation(sIdx)}
                      title="Duplicate this analyzer station with unique PIDs"
                      style={{ padding: '4px 8px', fontSize: 12 }}
                    >
                      ⧉ Copy
                    </button>

                    <button
                      type="button"
                      className="btn btn-ghost btn-sm sb-del-btn"
                      onClick={() => removeStation(st.uid)}
                      title="Remove this station and its parameters"
                    >
                      🗑
                    </button>
                  </div>
                </div>

                {/* Station Card Body (Parameters directly under this station) */}
                {!st.collapsed && (
                  <div className="sb-card-body">
                    {/* Quick-add parameter pills under this station */}
                    <div className="sb-quick-pills">
                      <span className="sb-quick-pills-lbl">Quick add param:</span>
                      {presetDef.quickParams.map((pk) => (
                        <button
                          key={pk}
                          type="button"
                          className="sb-pill-btn"
                          onClick={() => addParamToStation(st.uid, pk)}
                          title={`Add ${pk} under "${displayLabel}"`}
                        >
                          ＋ {pk}
                        </button>
                      ))}
                      {paramCount === 0 && (
                        <button
                          type="button"
                          className="sb-pill-btn primary"
                          onClick={() => loadPresetIntoStation(st.uid, presetKey)}
                        >
                          ⚡ Load {presetDef.label} Defaults
                        </button>
                      )}
                    </div>

                    {paramCount === 0 ? (
                      <div className="sb-station-empty-params">
                        <span>No parameters added under <b>{displayLabel}</b> yet.</span>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => addParamToStation(st.uid, '')}
                        >
                          ＋ Add Parameter
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="sb-param-headers">
                          <span>#</span>
                          <span>Parameter Type</span>
                          <span>Channel Label</span>
                          <span>Auto Parameter ID (PID)</span>
                          <span>Limit</span>
                          <span style={{ textAlign: 'right' }}>Action</span>
                        </div>

                        {(st.params || []).map((row, pIdx) => {
                          const def = PARAMS[row.key] || {};
                          const previewPid = row.pid || generateParamIdFromStation(displayLabel, row.key || 'PM');
                          return (
                            <div key={row.uid} className="sb-param-row">
                              <span className="sb-param-idx">{pIdx + 1}</span>

                              <select
                                className="sb-input"
                                value={row.key}
                                onChange={(e) => updateParamRow(st.uid, row.uid, { key: e.target.value })}
                              >
                                <option value="">— Select —</option>
                                {Object.keys(PARAMS).map((k) => (
                                  <option key={k} value={k}>
                                    {k} — {PARAMS[k].label || k}
                                  </option>
                                ))}
                              </select>

                              <input
                                className="sb-input"
                                value={row.label}
                                onChange={(e) => updateParamRow(st.uid, row.uid, { label: e.target.value })}
                                placeholder={row.key ? displayParamKey(row.key) : 'e.g. SOX, NOx'}
                                title="Display label inside this station"
                              />

                              <input
                                className="sb-input sb-pid-input"
                                value={previewPid}
                                readOnly
                                title="Auto-generated unique Parameter ID scoped to this station"
                              />

                              <div className="sb-limit-wrap">
                                <input
                                  type="number"
                                  step="any"
                                  className="sb-input mono"
                                  value={row.limit}
                                  onChange={(e) => updateParamRow(st.uid, row.uid, { limit: e.target.value })}
                                  placeholder="Limit"
                                />
                                {(row.unit || def.unit) && (
                                  <span className="sb-limit-unit">{row.unit || def.unit}</span>
                                )}
                              </div>

                              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  onClick={() => removeParamRow(st.uid, row.uid)}
                                  title="Remove this parameter"
                                  style={{ padding: '4px 9px', minWidth: 30 }}
                                >
                                  −
                                </button>
                              </div>
                            </div>
                          );
                        })}

                        <div className="sb-card-foot">
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => addParamToStation(st.uid, '')}
                            style={{ color: 'var(--primary)', fontWeight: 600 }}
                          >
                            ＋ Add Parameter under &ldquo;{displayLabel}&rdquo;
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
