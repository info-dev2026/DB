import { useState, useMemo } from 'react';
import toast from 'react-hot-toast';
import Modal from '../UI/Modal';
import {
  PARAMS,
  buildStationParamName,
  generateParamIdFromStation,
  displayParamKey,
  getStationIcon,
} from '../../utils/cpcb';
import {
  STATION_TYPES,
  STATION_PRESETS,
  getPresetKeyForStationType,
  makeUid,
} from './StationBuilder';

/* ============================================================
   AddStationModal
   Used directly from SiteDetail.jsx:
   - Mode 1: Create a new Analyzer Station (Gas Analyzer name first, then params)
   - Mode 2: Add Parameter(s) under an existing Analyzer Station
   ============================================================ */
export default function AddStationModal({
  open,
  site,
  existingStationName = null, // When set, locks station name and appends params under it
  onClose,
  onSave,
}) {
  const isAddingToExisting = Boolean(existingStationName);
  const [stationName, setStationName] = useState(existingStationName || '');
  const [stationType, setStationType] = useState('Gas analyzer');
  const [rows, setRows] = useState([]);
  const [saving, setSaving] = useState(false);

  const presetKey = getPresetKeyForStationType(stationType);
  const presetDef = STATION_PRESETS[presetKey] || STATION_PRESETS.gas;

  const existingPids = useMemo(() => {
    return new Set((site?.params || []).map((p) => String(p.pid || '').toUpperCase()));
  }, [site]);

  // Compute live unique PID preview for rows
  const previewRows = useMemo(() => {
    const used = new Set(existingPids);
    const stLabel = (stationName || '').trim() || 'GAS-ANALYZER-1';
    return rows.map((r) => {
      const pid = generateParamIdFromStation(stLabel, r.key || 'PM', used);
      used.add(pid.toUpperCase());
      return { ...r, previewPid: pid };
    });
  }, [rows, stationName, existingPids]);

  const addRow = (paramKey = '') => {
    const def = paramKey ? (PARAMS[paramKey] || {}) : {};
    setRows((prev) => [
      ...prev,
      {
        uid: makeUid('pm'),
        key: paramKey,
        label: paramKey ? displayParamKey(paramKey) : '',
        limit: def.limit ?? 0,
        unit: def.unit || '',
      },
    ]);
  };

  const loadPreset = () => {
    const existingKeys = new Set(rows.map((r) => r.key));
    const additions = presetDef.params
      .filter((p) => !existingKeys.has(p.key))
      .map((p) => {
        const def = PARAMS[p.key] || {};
        return {
          uid: makeUid('pm'),
          key: p.key,
          label: displayParamKey(p.key),
          limit: p.limit ?? def.limit ?? 0,
          unit: def.unit || '',
        };
      });
    setRows((prev) => [...prev, ...additions]);
  };

  const updateRow = (uid, patch) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.uid !== uid) return r;
        const next = { ...r, ...patch };
        if (patch.key !== undefined && patch.key !== r.key) {
          const def = PARAMS[patch.key] || {};
          if (!r.label || r.label === displayParamKey(r.key)) {
            next.label = patch.key ? displayParamKey(patch.key) : '';
          }
          next.unit = def.unit || '';
          next.limit = def.limit ?? 0;
        }
        return next;
      })
    );
  };

  const removeRow = (uid) => {
    setRows((prev) => prev.filter((r) => r.uid !== uid));
  };

  const handleSubmit = async () => {
    const cleanStation = stationName.trim();
    if (!cleanStation) {
      toast.error('Please enter the gas analyzer / station name first.');
      return;
    }

    const validRows = previewRows.filter((r) => r.key);
    if (validRows.length === 0) {
      toast.error(`Add at least one parameter under "${cleanStation}".`);
      return;
    }

    setSaving(true);
    try {
      const newParams = validRows.map((r) => {
        const def = PARAMS[r.key] || {};
        const label = String(r.label || '').trim() || displayParamKey(r.key);
        return {
          key: r.key,
          name: buildStationParamName(cleanStation, label, r.key),
          stationName: cleanStation,
          pid: r.previewPid,
          unit: r.unit || def.unit || '',
          limit: r.limit !== '' && r.limit != null && !isNaN(Number(r.limit)) ? Number(r.limit) : (def.limit ?? 0),
          min: def.min ?? null,
          value: null,
          hasReceivedData: false,
          signal: 'grey',
          history: [],
          yToday: 0,
          y30: 0,
          connHrs: 0,
          stableHrs: 0,
          excStreak: 0,
        };
      });

      const mergedParams = [...(site?.params || []), ...newParams];
      await onSave(mergedParams, cleanStation, newParams.length);
      onClose();
    } catch (err) {
      toast.error(err.message || 'Failed to save analyzer station.');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  return (
    <Modal
      open={open}
      title={
        isAddingToExisting
          ? `Add Parameters Under "${existingStationName}"`
          : `Create New Analyzer Station — ${site?.name || ''}`
      }
      onClose={onClose}
      width={720}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={handleSubmit} disabled={saving}>
            {saving
              ? 'Saving…'
              : isAddingToExisting
              ? `Add ${rows.filter((r) => r.key).length || ''} Parameter(s)`
              : 'Create Station & Save Parameters'}
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {/* Step 1: Station Name & Type */}
        <div
          style={{
            background: 'var(--surface-2)',
            border: '1px solid var(--border)',
            borderRadius: 10,
            padding: 14,
          }}
        >
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--primary)', marginBottom: 8 }}>
            Step 1 · {isAddingToExisting ? 'Target Analyzer Station' : 'Name the Gas Analyzer Station'}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: isAddingToExisting ? '1fr' : '1.6fr 1fr', gap: 10 }}>
            <div className="fg" style={{ margin: 0 }}>
              <label style={{ fontSize: 12, fontWeight: 600 }}>
                Station / Gas Analyzer Name <span className="req">*</span>
              </label>
              <input
                value={stationName}
                onChange={(e) => setStationName(e.target.value)}
                disabled={isAddingToExisting}
                autoFocus={!isAddingToExisting}
                placeholder="e.g. Boiler Gas Analyzer 2, Kiln Stack Gas Analyzer"
              />
            </div>

            {!isAddingToExisting && (
              <div className="fg" style={{ margin: 0 }}>
                <label style={{ fontSize: 12, fontWeight: 600 }}>Station Type</label>
                <select
                  value={stationType}
                  onChange={(e) => setStationType(e.target.value)}
                >
                  {STATION_TYPES.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>

        {/* Step 2: Add Parameters under this station */}
        <div
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: 10,
            padding: 14,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--primary)' }}>
                Step 2 · Add Parameters Under {getStationIcon(stationName, stationType)} {stationName.trim() || 'This Station'}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 2 }}>
                Click quick pills below or add manually. Each parameter gets a unique station-scoped PID.
              </div>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={loadPreset}
            >
              ⚡ Load {presetDef.label} Preset
            </button>
          </div>

          <div className="sb-quick-pills" style={{ marginBottom: 12 }}>
            <span className="sb-quick-pills-lbl">Quick add:</span>
            {presetDef.quickParams.map((pk) => (
              <button
                key={pk}
                type="button"
                className="sb-pill-btn"
                onClick={() => addRow(pk)}
              >
                ＋ {pk}
              </button>
            ))}
          </div>

          {previewRows.length === 0 ? (
            <div className="sb-station-empty-params">
              <span>No parameters selected yet. Click a gas pill above or add one manually.</span>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => addRow('')}>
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

              {previewRows.map((row, idx) => {
                const def = PARAMS[row.key] || {};
                return (
                  <div key={row.uid} className="sb-param-row">
                    <span className="sb-param-idx">{idx + 1}</span>
                    <select
                      className="sb-input"
                      value={row.key}
                      onChange={(e) => updateRow(row.uid, { key: e.target.value })}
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
                      onChange={(e) => updateRow(row.uid, { label: e.target.value })}
                      placeholder={row.key ? displayParamKey(row.key) : 'Label'}
                    />
                    <input
                      className="sb-input sb-pid-input"
                      value={row.previewPid}
                      readOnly
                    />
                    <div className="sb-limit-wrap">
                      <input
                        type="number"
                        step="any"
                        className="sb-input mono"
                        value={row.limit}
                        onChange={(e) => updateRow(row.uid, { limit: e.target.value })}
                      />
                      {(row.unit || def.unit) && (
                        <span className="sb-limit-unit">{row.unit || def.unit}</span>
                      )}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => removeRow(row.uid)}
                        style={{ padding: '4px 9px' }}
                      >
                        −
                      </button>
                    </div>
                  </div>
                );
              })}

              <div style={{ marginTop: 8 }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => addRow('')}
                  style={{ color: 'var(--primary)', fontWeight: 600 }}
                >
                  ＋ Add Another Parameter Row
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
