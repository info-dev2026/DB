import { useState, useMemo, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import {
  SIG_LABEL,
  setCustomParamName,
  setCustomParamStation,
  generateParamIdFromStack,
} from '../utils/cpcb';
import Panel from '../components/UI/Panel';
import Modal from '../components/UI/Modal';
import StationBuilder, {
  paramsToStations,
  stationsToParams,
} from '../components/Stations/StationBuilder';

/* ============================================================
   Email row — one email input with − button
   ============================================================ */
function EmailRow({ value, onChange, onRemove }) {
  return (
    <div
      style={{
        display: 'flex',
        gap: 8,
        marginBottom: 8,
        alignItems: 'center',
      }}
    >
      <input
        type="email"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="e.g. owner@company.com"
        style={{
          flex: 1,
          padding: '8px 10px',
          border: '1px solid var(--border)',
          borderRadius: 8,
          background: 'var(--surface)',
          color: 'var(--ink)',
          fontSize: 13,
          fontFamily: 'inherit',
        }}
      />
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={onRemove}
        title="Remove this email"
        style={{ padding: '6px 12px', minWidth: 44 }}
      >
        −
      </button>
    </div>
  );
}

/* ============================================================
   Main component
   ============================================================ */
export default function AddSite() {
  const { session } = useAuth();
  const { sites, createSite, updateSite, deleteSite, patchSiteState, setSitePasswordProtection } = useData();
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(null);
  const [searchParams, setSearchParams] = useSearchParams();

  const isAdmin = session?.role === 'admin';

  /* Duplicate station / analyzer */
  const duplicateSite = (s) => {
    const matchNum = String(s.id || '').match(/\d+$/);
    const nextId = matchNum ? String(s.id).replace(/\d+$/, String(+matchNum[0] + 1)) : `${s.id || 'DEV'}-2`;

    let nextName = s.name || s.deviceType || 'Analyzer';
    if (nextName.includes('Inlet')) {
      nextName = nextName.replace('Inlet', 'Outlet');
    } else if (/#\d+$/.test(nextName)) {
      nextName = nextName.replace(/#(\d+)$/, (_, n) => `#${+n + 1}`);
    } else {
      nextName = `${nextName} #2`;
    }

    const dupParams = s.params || [];
    const dup = {
      ...s,
      id: nextId,
      name: nextName,
      isDuplicate: true,
      params: dupParams.map((p, i) => {
        const stackName = p.name || `STACK ${i + 1}`;
        return {
          ...p,
          name: stackName,
          pid: generateParamIdFromStack(stackName, p.key, nextId),
        };
      }),
    };

    setEditing(dup);
    toast.success(`Loaded duplicate template for "${nextName}". Auto-generated Parameter IDs assigned based on stack names.`);
  };

  useEffect(() => {
    const dupId = searchParams.get('duplicate');
    const editId = searchParams.get('edit');

    if (dupId && sites.length) {
      const target = sites.find((s) => s.id === dupId);
      if (target) {
        duplicateSite(target);
        const nextParams = new URLSearchParams(searchParams);
        nextParams.delete('duplicate');
        setSearchParams(nextParams, { replace: true });
      }
    } else if (editId && sites.length) {
      const target = sites.find((s) => s.id === editId);
      if (target) {
        setEditing(target);
        const nextParams = new URLSearchParams(searchParams);
        nextParams.delete('edit');
        setSearchParams(nextParams, { replace: true });
      }
    }
  }, [searchParams, sites, setSearchParams]);


  const list = useMemo(() => {
    if (!search.trim()) return sites;
    const q = search.toLowerCase();
    return sites.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        (s.sector || '').toLowerCase().includes(q)
    );
  }, [sites, search]);

  const toggleState = async (s, field) => {
    try {
      await patchSiteState(s.id, { [field]: !s[field] });
      toast.success(s.name + ' ' + field + ' toggled.');
    } catch (e) {
      toast.error(e.message);
    }
  };

  const removeSite = async (s) => {
    if (!window.confirm('Delete ' + s.name + '? This removes all its data.')) return;
    try {
      await deleteSite(s.id);
      toast.success(s.name + ' deleted.');
    } catch (e) {
      toast.error(e.message);
    }
  };

  const getPublicUrl = (siteId) =>
    `${window.location.origin}/view/${encodeURIComponent(siteId)}`;

  const copyPublicUrl = async (s) => {
    const url = getPublicUrl(s.id);
    try {
      await navigator.clipboard.writeText(url);
      toast.success(`URL copied for ${s.name}: ${url}`);
    } catch {
      toast.success(`Direct URL: ${url}`);
    }
  };

  const togglePasswordProtection = async (s) => {
    if (!isAdmin) return;
    const isCurrentlyProtected = s.passwordProtected !== false;
    const nextProtected = !isCurrentlyProtected;

    if (!nextProtected) {
      const ok = window.confirm(
        `Remove password protection for "${s.name}" (${s.id})?\n\nAnyone with the URL will be able to view its live parameter values directly without a password:\n${getPublicUrl(s.id)}`
      );
      if (!ok) return;
    }

    try {
      await setSitePasswordProtection(s.id, { passwordProtected: nextProtected });
      if (!nextProtected) {
        toast.success(`Password removed! Live values are now open at /view/${s.id}`);
      } else {
        toast.success(`Password protection enabled for "${s.name}".`);
      }
    } catch (e) {
      toast.error(e.message || 'Failed to update password protection');
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-title">
            {isAdmin ? 'Manage Sites' : 'Add / Edit Sites'}
          </div>
          <div className="page-sub">
            <span>
              {isAdmin
                ? 'Start/stop · visibility · edit · delete'
                : 'Register & edit site details'}
            </span>
          </div>
        </div>

        <button className="btn btn-primary btn-sm" onClick={() => setEditing({})}>
          Register new site
        </button>
      </div>

      <Panel
        title="All Sites"
        hint={list.length + ' shown'}
        right={
          <input
            className="search"
            placeholder="Search by site name"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        }
        body="flush"
      >
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl">
            <thead>
              <tr>
                <th>Site</th>
                <th>Code</th>
                <th>Status</th>
                {isAdmin && <th>Data feed</th>}
                {isAdmin && <th>Visibility</th>}
                {isAdmin && <th>Password</th>}
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {list.length === 0 ? (
                <tr>
                  <td colSpan={isAdmin ? 7 : 4}>
                    <div className="empty">No site matches your search.</div>
                  </td>
                </tr>
              ) : (
                list.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <b>{s.name}</b>
                      <br />
                      <span style={{ color: 'var(--ink-3)', fontSize: 11 }}>
                        {(s.sector || '-') + ' | ' + (s.loc || '-')}
                      </span>
                      {s.hasNamedStations && Array.isArray(s.stations) && (
                        <span
                          className="station-count-pill"
                          title={s.stations.map((st) => `${st.name} (${st.params.length})`).join(', ')}
                        >
                          💨 {s.stations.length} station{s.stations.length === 1 ? '' : 's'} · {s.params?.length || 0} params
                        </span>
                      )}
                    </td>
                    <td className="mono">{s.id}</td>
                    <td>
                      <span className="status-pill">
                        <span className={'status-dot ' + s.signal}></span>
                        {SIG_LABEL[s.signal]}
                      </span>
                    </td>
                    {isAdmin && (
                      <td>
                        <button
                          className={'btn btn-sm ' + (s.running ? 'btn-ghost' : 'btn-primary')}
                          onClick={() => toggleState(s, 'running')}
                        >
                          {s.running ? 'Stop' : 'Start'}
                        </button>
                      </td>
                    )}
                    {isAdmin && (
                      <td>
                        <button
                          className="btn btn-sm btn-ghost"
                          onClick={() => toggleState(s, 'enabled')}
                        >
                          {s.enabled ? 'Visible' : 'Hidden'}
                        </button>
                      </td>
                    )}
                    {isAdmin && (
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <button
                            type="button"
                            className={'btn btn-sm ' + (s.passwordProtected !== false ? 'btn-ghost' : 'btn-secondary')}
                            onClick={() => togglePasswordProtection(s)}
                            title={
                              s.passwordProtected !== false
                                ? 'Click to remove password so anyone with URL can view values'
                                : 'Click to enable password protection again'
                            }
                            style={
                              s.passwordProtected !== false
                                ? {}
                                : { color: '#059669', borderColor: 'rgba(16, 185, 129, 0.4)', background: 'rgba(16, 185, 129, 0.08)' }
                            }
                          >
                            {s.passwordProtected !== false ? '🔓 Remove Password' : '🔒 Enable Password'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            onClick={() => copyPublicUrl(s)}
                            title={`Copy direct URL: ${getPublicUrl(s.id)}`}
                            style={{ padding: '4px 8px' }}
                          >
                            🔗 URL
                          </button>
                        </div>
                      </td>
                    )}
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button
                        className="btn btn-sm btn-ghost"
                        onClick={() => setEditing(s)}
                      >
                        Edit
                      </button>
                      <button
                        className="btn btn-sm btn-ghost"
                        style={{ marginLeft: 6 }}
                        onClick={() => duplicateSite(s)}
                        title="Add another analyzer station like this"
                      >
                        ＋ Copy
                      </button>
                      {isAdmin && (
                        <button
                          className="btn btn-sm btn-danger"
                          style={{ marginLeft: 6 }}
                          onClick={() => removeSite(s)}
                        >
                          Delete
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Panel>

      {editing && (
        <SiteForm
          existing={editing.id ? editing : null}
          sites={sites}
          isAdmin={isAdmin}
          onClose={() => setEditing(null)}
          onSubmit={async (body, isEdit) => {
            try {
              if (isEdit) await updateSite(body.id, body);
              else await createSite(body);
              toast.success(isEdit ? 'Site updated.' : 'Site registered.');
              setEditing(null);
            } catch (e) {
              toast.error(e.message || 'Failed');
            }
          }}
        />
      )}
    </>
  );
}

/* ============================================================
   Site form
   ============================================================ */
function SiteForm({ existing, isAdmin = false, onClose, onSubmit }) {
  const initialStations = useMemo(() => {
    if (existing?.params?.length) {
      return paramsToStations(existing.params, existing);
    }
    return [];
  }, [existing]);

  /* Normalize existing emails to an array of strings */
  const initialEmails = Array.isArray(existing?.notifyEmails)
    ? existing.notifyEmails
    : [];

  const [form, setForm] = useState({
    name: existing?.name || '',
    deviceType: existing?.deviceType || 'Gas analyzer',
    id: existing?.id || '',
    sector: existing?.sector || '',
    loc: existing?.loc || '',
    lat: existing?.lat ?? 28.6,
    lng: existing?.lng ?? 77.2,
    spcb: existing?.spcb || 'HSPCB',
    category: existing?.category || '17-Category',
    stacks: existing?.stacks ?? 1,
    etp: existing?.etp ?? 1,
    contact: existing?.contact || '',
    phone: existing?.phone || '',
    passcode: existing?.passcode || '',
    passwordProtected: existing?.passwordProtected !== false,
    notifyEmails: initialEmails,
    stations: initialStations,
  });
  const [busy, setBusy] = useState(false);

  /* ---- Email row handlers ---- */
  const addEmailRow = () => {
    setForm((f) => ({
      ...f,
      notifyEmails: [...(f.notifyEmails || []), ''],
    }));
  };

  const updateEmailRow = (idx, value) => {
    setForm((f) => {
      const list = [...(f.notifyEmails || [])];
      list[idx] = value;
      return { ...f, notifyEmails: list };
    });
  };

  const removeEmailRow = (idx) => {
    setForm((f) => ({
      ...f,
      notifyEmails: (f.notifyEmails || []).filter((_, i) => i !== idx),
    }));
  };

  /* ---- Submit ---- */
  const submit = async () => {
    if (!form.name.trim() || !form.id.trim()) {
      toast.error('Industry/Site name and Device ID are required.');
      return;
    }

    /* Passcode is mandatory only when passwordProtected is enabled */
    const wantProtected = isAdmin ? form.passwordProtected !== false : (existing?.passwordProtected !== false);
    const passcode = (form.passcode || '').trim();
    if (wantProtected) {
      if (!passcode) {
        toast.error('Industry passcode is required when password protection is enabled.');
        return;
      }
      if (passcode.length < 4) {
        toast.error('Passcode must be at least 4 characters.');
        return;
      }
    } else if (passcode && passcode.length < 4) {
      toast.error('Passcode must be at least 4 characters.');
      return;
    }

    const built = stationsToParams(form.stations, existing?.params || []);
    if (!built.ok) {
      toast.error(built.error);
      return;
    }
    const params = built.params;
    const siteCode = form.id.trim().toUpperCase();

    params.forEach((p) => {
      if (p.name) setCustomParamName(siteCode, p.pid, p.name);
      if (p.stationName) setCustomParamStation(siteCode, p.pid, p.stationName);
    });

    // Check for duplicate PIDs
    const pidList = params.map((p) => p.pid);
    const duplicatePid = pidList.find((p, idx) => pidList.indexOf(p) !== idx);
    if (duplicatePid) {
      toast.error(`Duplicate Parameter ID "${duplicatePid}". Please make sure each parameter has a unique Parameter ID.`);
      return;
    }

    /* Validate & clean emails */
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const cleanedEmails = (form.notifyEmails || [])
      .map((e) => String(e).trim().toLowerCase())
      .filter(Boolean);

    const invalid = cleanedEmails.find((e) => !emailRegex.test(e));
    if (invalid) {
      toast.error(`Invalid email: ${invalid}`);
      return;
    }

    setBusy(true);
    try {
      const body = {
        name: form.name.trim(),
        deviceType: form.deviceType?.trim() || 'Water Analyzer',
        id: siteCode,
        sector: form.sector || '-',
        loc: form.loc || '-',
        lat: form.lat !== '' && form.lat != null && !isNaN(Number(form.lat)) ? Number(form.lat) : 28.6,
        lng: form.lng !== '' && form.lng != null && !isNaN(Number(form.lng)) ? Number(form.lng) : 77.2,
        spcb: form.spcb,
        category: form.category,
        stacks: +form.stacks || 0,
        etp: +form.etp || 0,
        contact: form.contact || '-',
        phone: form.phone || '-',
        ...(passcode ? { passcode } : {}),
        ...(isAdmin ? { passwordProtected: wantProtected } : {}),
        ganga: form.category.includes('Ganga'),
        notifyEmails: cleanedEmails,
        params,
      };
      await onSubmit(body, !!existing && !existing.isDuplicate);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={true}
      title={
        existing && !existing.isDuplicate
          ? `Edit Station / Site: ${existing.name}`
          : existing?.isDuplicate
          ? `Duplicate Station: ${existing.name}`
          : 'Register New Station / Site'
      }
      onClose={onClose}
      width={840}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={submit} disabled={busy}>
            {busy ? 'Saving...' : existing && !existing.isDuplicate ? 'Save changes' : 'Register station'}
          </button>
        </>
      }
    >
      {/* ---------- Site & Industry details ---------- */}
      <div className="form-grid">
        <div className="fg">
          <label>
            Station / Device Type <span className="req">*</span>
          </label>
          <input
            value={form.deviceType}
            onChange={(e) => setForm({ ...form, deviceType: e.target.value })}
            placeholder="e.g. AAQMS or Water analyzer"
            list="deviceTypeOptions"
          />
          <datalist id="deviceTypeOptions">
            <option value="Gas analyzer" />
            <option value="Water analyzer" />
            <option value="PM" />
            <option value="Flow meter" />
            <option value="AAQMS" />
            <option value="Water Analyzer Inlet" />
            <option value="Water Analyzer Outlet" />
            <option value="Stack Emission Analyzer" />
          </datalist>
        </div>

        <div className="fg">
          <label>
            Device ID / Station Code <span className="req">*</span>
          </label>
          <input
            value={form.id}
            disabled={!!existing && !existing.isDuplicate}
            onChange={(e) => setForm((f) => ({ ...f, id: e.target.value }))}
            placeholder="e.g. 854 or 855"
          />
        </div>

        <div className="fg">
          <label>
            Station / Site Name <span className="req">*</span>
          </label>
          <input
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="e.g. Water Analyzer Inlet"
          />
        </div>

        <div className="fg">
          <label>Sector / Category</label>
          <input
            value={form.sector}
            onChange={(e) => setForm({ ...form, sector: e.target.value })}
            placeholder="e.g. Water Treatment / ETP"
          />
        </div>

        <div className="fg">
          <label>Location</label>
          <input
            value={form.loc}
            onChange={(e) => setForm({ ...form, loc: e.target.value })}
          />
        </div>

        <div className="fg">
          <label>Latitude</label>
          <input
            type="number"
            step="any"
            value={form.lat ?? ''}
            onChange={(e) => setForm({ ...form, lat: e.target.value })}
          />
        </div>

        <div className="fg">
          <label>Longitude</label>
          <input
            type="number"
            step="any"
            value={form.lng ?? ''}
            onChange={(e) => setForm({ ...form, lng: e.target.value })}
          />
        </div>

        <div className="fg">
          <label>SPCB</label>
          <select
            value={form.spcb}
            onChange={(e) => setForm({ ...form, spcb: e.target.value })}
          >
            {['HSPCB', 'UPPCB', 'DPCC', 'RSPCB', 'PPCB', 'CPCB', 'Other'].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </div>

        <div className="fg">
          <label>Category</label>
          <select
            value={form.category}
            onChange={(e) => setForm({ ...form, category: e.target.value })}
          >
            {['17-Category', 'GPI in Ganga', 'Other'].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </div>

        <div className="fg">
          <label>Stacks</label>
          <input
            type="number"
            min="0"
            value={form.stacks}
            onChange={(e) => setForm({ ...form, stacks: +e.target.value })}
          />
        </div>

        <div className="fg">
          <label>ETP outlets</label>
          <input
            type="number"
            min="0"
            value={form.etp}
            onChange={(e) => setForm({ ...form, etp: +e.target.value })}
          />
        </div>

        <div className="fg">
          <label>Contact person</label>
          <input
            value={form.contact}
            onChange={(e) => setForm({ ...form, contact: e.target.value })}
          />
        </div>

        <div className="fg">
          <label>Alert mobile / email</label>
          <input
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
          />
        </div>

        {/* ---------- Manual passcode ---------- */}
        <div className="fg">
          <label>
            Industry Passcode {(isAdmin ? form.passwordProtected !== false : true) && <span className="req">*</span>}
          </label>
          <input
            type="text"
            value={form.passcode}
            onChange={(e) => setForm({ ...form, passcode: e.target.value })}
            placeholder={
              isAdmin && form.passwordProtected === false
                ? 'Optional (Password protection is OFF)'
                : 'Enter a passcode (min 4 characters)'
            }
            autoComplete="off"
          />
          <div className="hint">
            {isAdmin && form.passwordProtected === false
              ? 'Password is removed — anyone with the direct URL can view live values.'
              : 'Used by the industry to log in or unlock the direct URL.'}
          </div>
        </div>

        {/* ---------- Admin-only Password Protection Toggle ---------- */}
        <div className="fg">
          {isAdmin ? (
            <>
              <label>URL Access &amp; Password Protection (Admin Only)</label>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '8px 12px',
                  border: '1px solid var(--border)',
                  borderRadius: 8,
                  background: form.passwordProtected === false ? 'rgba(16, 185, 129, 0.08)' : 'var(--surface-2)',
                }}
              >
                <span style={{ fontSize: 12.5, fontWeight: 600, color: form.passwordProtected === false ? '#059669' : 'var(--ink)' }}>
                  {form.passwordProtected === false ? '🔓 Open URL (No Password)' : '🔒 Password Protected'}
                </span>
                <button
                  type="button"
                  className={'btn btn-sm ' + (form.passwordProtected === false ? 'btn-primary' : 'btn-ghost')}
                  onClick={() =>
                    setForm((f) => ({
                      ...f,
                      passwordProtected: f.passwordProtected === false ? true : false,
                    }))
                  }
                >
                  {form.passwordProtected === false ? 'Enable Password' : 'Remove Password'}
                </button>
              </div>
              {form.id && (
                <div className="hint">
                  Direct URL: <code>{window.location.origin}/view/{form.id.trim().toUpperCase()}</code>
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>

      {/* ---------- Notification emails ---------- */}
      <div
        style={{
          marginTop: 24,
          paddingTop: 18,
          borderTop: '1px solid var(--border-2)',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 12,
          }}
        >
          <div>
            <label style={{ fontSize: 13, fontWeight: 600 }}>
              Alert notification emails{' '}
              <span style={{ color: 'var(--mute)', fontWeight: 400 }}>
                (optional)
              </span>
            </label>
            <div style={{ fontSize: 11, color: 'var(--ink-3)', marginTop: 2 }}>
              Add one or more emails. Alerts and offline notifications for this
              site will be sent to these addresses. Leave empty if this site
              should not receive emails.
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={addEmailRow}
          >
            ＋ Add email
          </button>
        </div>

        {(form.notifyEmails || []).length === 0 ? (
          <div
            style={{
              fontSize: 12,
              color: 'var(--ink-3)',
              padding: '12px 14px',
              border: '1px dashed var(--border)',
              borderRadius: 8,
              background: 'var(--surface)',
            }}
          >
            No emails added — this site will not receive email alerts.
          </div>
        ) : (
          (form.notifyEmails || []).map((email, idx) => (
            <EmailRow
              key={idx}
              value={email}
              onChange={(val) => updateEmailRow(idx, val)}
              onRemove={() => removeEmailRow(idx)}
            />
          ))
        )}
      </div>

      {/* ---------- Analyzer Stations & Parameters ---------- */}
      <div
        style={{
          marginTop: 24,
          paddingTop: 18,
          borderTop: '1px solid var(--border-2)',
        }}
      >
        <StationBuilder
          stations={form.stations}
          onChange={(nextStations) => setForm((f) => ({ ...f, stations: nextStations }))}
        />
      </div>
    </Modal>
  );
}