import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useData } from '../context/DataContext';
import { useAuth } from '../context/AuthContext';
import { RANK, SIG_LABEL, gradeParameter, isDataReceiving, formatParamValue } from '../utils/cpcb';
import { fmtDay, timeAgo, fmtConfiguredDate } from '../utils/formatters';
import Panel from '../components/UI/Panel';
import Modal from '../components/UI/Modal';

export default function Sites() {
  const { sites, syncTelemetry } = useData();
  const { session } = useAuth();
  const navigate = useNavigate();

  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sectorFilter, setSectorFilter] = useState('all');
  const [spcbFilter, setSpcbFilter] = useState('all');
  const [sortKey, setSortKey] = useState('creation_desc'); // Default to creation order (newest first)
  const [viewMode, setViewMode] = useState('table'); // 'stations' | 'table' | 'grid'
  const [locModal, setLocModal] = useState(null);
  const [syncing, setSyncing] = useState(false);

  const handleSyncData = async () => {
    setSyncing(true);
    try {
      await syncTelemetry();
      toast.success('Actual telemetry synced from Azure database');
    } catch {
      toast.error('Failed to sync data');
    } finally {
      setSyncing(false);
    }
  };

  const canRegister = session?.role === 'admin' || session?.role === 'engineer';

  /* ------------------------------------------------------------
     1. Chronological Creation Sequence
     Index each site chronologically based on createdAt timestamp.
     Oldest site is #1, next is #2, up to latest #N.
     ------------------------------------------------------------ */
  const sitesWithMeta = useMemo(() => {
    // Sort ascending by creation to establish fixed chronological creation index
    const sortedChronological = sites.slice().sort((a, b) => {
      const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return ta - tb;
    });

    const rankMap = new Map();
    sortedChronological.forEach((s, idx) => {
      rankMap.set(s.id, idx + 1);
    });

    const now = Date.now();
    const thirtyDaysMs = 30 * 86400000;

    return sites.map((s) => {
      const cTime = s.createdAt ? new Date(s.createdAt).getTime() : null;
      return {
        ...s,
        creationRank: rankMap.get(s.id) || 1,
        isNew: cTime ? now - cTime < thirtyDaysMs : false,
      };
    });
  }, [sites]);

  /* ------------------------------------------------------------
     2. Distinct Sectors & SPCBs for Filter Dropdowns
     ------------------------------------------------------------ */
  const { sectors, spcbs } = useMemo(() => {
    const secSet = new Set();
    const spcbSet = new Set();
    sites.forEach((s) => {
      if (s.sector && s.sector !== '—') secSet.add(s.sector);
      if (s.spcb && s.spcb !== '—') spcbSet.add(s.spcb);
    });
    return {
      sectors: Array.from(secSet).sort(),
      spcbs: Array.from(spcbSet).sort(),
    };
  }, [sites]);

  /* ------------------------------------------------------------
     3. KPI Compliance Counts (for summary and interactive filter)
     ------------------------------------------------------------ */
  const counts = useMemo(() => {
    const c = { total: sites.length, green: 0, yellow: 0, exceed: 0, offline: 0, totalParams: 0, activeParams: 0 };
    sites.forEach((s) => {
      const hasData = Array.isArray(s.params) && s.params.some((p) => p && p.value !== null && p.value !== undefined && p.value !== '' && p.value !== 'NA' && !isNaN(Number(p.value)));
      const isOff = s.enabled === false || s.running === false || !hasData || s.signal === 'grey' || s.signal === 'delay' || s.connectivity === 'grey' || s.connectivity === 'delay';
      if (isOff) c.offline++;
      else if (s.signal === 'yellow') c.yellow++;
      else if (['red', 'orange', 'purple'].includes(s.signal)) c.exceed++;
      else c.green++;

      if (Array.isArray(s.params)) {
        c.totalParams += s.params.length;
        s.params.forEach((p) => {
          if (!isOff && (p.hasReceivedData || (p.value !== null && p.value !== undefined && p.value !== '' && p.value !== 'NA'))) {
            c.activeParams++;
          }
        });
      }
    });
    return c;
  }, [sites]);

  /* ------------------------------------------------------------
     4. Filter & Sort Pipeline
     ------------------------------------------------------------ */
  const filteredAndSortedList = useMemo(() => {
    let result = sitesWithMeta.slice();

    // Text search (Site name, code, sector, location, SPCB, contact)
    if (q.trim()) {
      const ql = q.trim().toLowerCase();
      result = result.filter(
        (s) =>
          (s.name || '').toLowerCase().includes(ql) ||
          (s.id || '').toLowerCase().includes(ql) ||
          (s.sector || '').toLowerCase().includes(ql) ||
          (s.loc || '').toLowerCase().includes(ql) ||
          (s.spcb || '').toLowerCase().includes(ql) ||
          (s.contact || '').toLowerCase().includes(ql) ||
          (s.params || []).some((p) => (p.stationName || '').toLowerCase().includes(ql))
      );
    }

    // Status filter
    if (statusFilter !== 'all') {
      if (statusFilter === 'green') {
        result = result.filter((s) => s.signal === 'green');
      } else if (statusFilter === 'yellow') {
        result = result.filter((s) => s.signal === 'yellow');
      } else if (statusFilter === 'exceed') {
        result = result.filter((s) => ['red', 'orange', 'purple'].includes(s.signal));
      } else if (statusFilter === 'offline') {
        result = result.filter(
          (s) =>
            s.signal === 'grey' ||
            s.signal === 'delay' ||
            s.connectivity === 'grey' ||
            s.connectivity === 'delay' ||
            !['green', 'yellow', 'red', 'orange', 'purple'].includes(s.signal)
        );
      }
    }

    // Sector filter
    if (sectorFilter !== 'all') {
      result = result.filter((s) => s.sector === sectorFilter);
    }

    // SPCB filter
    if (spcbFilter !== 'all') {
      result = result.filter((s) => s.spcb === spcbFilter);
    }

    // Sorting
    result.sort((a, b) => {
      const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;

      switch (sortKey) {
        case 'creation_desc':
          // Newest created first (Creation Order: Latest to First)
          return timeB - timeA || b.creationRank - a.creationRank;
        case 'creation_asc':
          // Oldest created first (Creation Order: First to Latest #1..#N)
          return timeA - timeB || a.creationRank - b.creationRank;
        case 'name_asc':
          return (a.name || '').localeCompare(b.name || '');
        case 'name_desc':
          return (b.name || '').localeCompare(a.name || '');
        case 'id_asc':
          return (a.id || '').localeCompare(b.id || '');
        case 'id_desc':
          return (b.id || '').localeCompare(a.id || '');
        case 'sector_asc':
          return (a.sector || '').localeCompare(b.sector || '');
        case 'sector_desc':
          return (b.sector || '').localeCompare(a.sector || '');
        case 'status_desc':
          return (RANK[b.signal] || 0) - (RANK[a.signal] || 0);
        case 'status_asc':
          return (RANK[a.signal] || 0) - (RANK[b.signal] || 0);
        case 'params_desc':
          return (b.params?.length || 0) - (a.params?.length || 0);
        default:
          return timeB - timeA;
      }
    });

    return result;
  }, [sitesWithMeta, q, statusFilter, sectorFilter, spcbFilter, sortKey]);

  /* ------------------------------------------------------------
     5. Sort Direction & Header Toggles
     ------------------------------------------------------------ */
  const toggleSort = (field) => {
    if (field === 'creation') {
      setSortKey((prev) => (prev === 'creation_desc' ? 'creation_asc' : 'creation_desc'));
    } else if (field === 'name') {
      setSortKey((prev) => (prev === 'name_asc' ? 'name_desc' : 'name_asc'));
    } else if (field === 'id') {
      setSortKey((prev) => (prev === 'id_asc' ? 'id_desc' : 'id_asc'));
    } else if (field === 'sector') {
      setSortKey((prev) => (prev === 'sector_asc' ? 'sector_desc' : 'sector_asc'));
    } else if (field === 'status') {
      setSortKey((prev) => (prev === 'status_desc' ? 'status_asc' : 'status_desc'));
    }
  };

  const isCreationSorted = sortKey === 'creation_desc' || sortKey === 'creation_asc';

  /* ------------------------------------------------------------
     6. CSV Export Function
     ------------------------------------------------------------ */
  const handleExportCSV = () => {
    const headers = [
      'Creation Rank',
      'Site Code',
      'Industry Name',
      'Sector',
      'SPCB',
      'Location',
      'Category',
      'Ganga Basin',
      'Monitored Parameters',
      'Compliance Status',
      'Created Date',
      'Last Transmission',
    ];

    const rows = filteredAndSortedList.map((s) => [
      `#${String(s.creationRank).padStart(2, '0')}`,
      s.id,
      `"${(s.name || '').replace(/"/g, '""')}"`,
      `"${(s.sector || '').replace(/"/g, '""')}"`,
      s.spcb || '',
      `"${(s.loc || '').replace(/"/g, '""')}"`,
      s.category || '',
      s.ganga ? 'Yes' : 'No',
      s.params?.length || 0,
      SIG_LABEL[s.signal] || s.signal || '',
      s.createdAt ? fmtDay(s.createdAt) : '',
      s.lastData || '',
    ]);

    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `saaphzone_industries_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  /* ------------------------------------------------------------
     7. Filter Reset
     ------------------------------------------------------------ */
  const resetFilters = () => {
    setQ('');
    setStatusFilter('all');
    setSectorFilter('all');
    setSpcbFilter('all');
    setSortKey('creation_desc');
  };

  const hasActiveFilters =
    q.trim() !== '' ||
    statusFilter !== 'all' ||
    sectorFilter !== 'all' ||
    spcbFilter !== 'all';

  return (
    <>
      {/* Page Header */}
      <div className="page-head">
        <div>
          <div className="page-title">Industrial Sites Directory</div>
          <div className="page-sub">
            <span>{counts.total} registered industries</span>
            <span>·</span>
            <span style={{ color: 'var(--primary)', fontWeight: 600 }}>
              {counts.totalParams} parameters connected
            </span>
            <span>·</span>
            <span style={{ color: 'var(--st-green)', fontWeight: 500 }}>
              {counts.green} active sites
            </span>
            <span>·</span>
            <span style={{ color: counts.exceed > 0 ? 'var(--st-red)' : 'inherit' }}>
              {counts.exceed} non-compliant
            </span>
            <span>·</span>
            <span style={{ color: 'var(--primary)' }}>
              Ordered according to creation date
            </span>
          </div>
        </div>

        <div className="sites-header-actions">
          {canRegister && (
            <button
              className="btn btn-primary btn-sm"
              onClick={() => navigate('/addsite?action=new')}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              Register New Site
            </button>
          )}

          <button
            className="btn btn-ghost btn-sm"
            onClick={handleExportCSV}
            title="Download CSV report of current view"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            Export CSV
          </button>

          <button
            className="btn btn-secondary btn-sm"
            onClick={handleSyncData}
            disabled={syncing}
            title="Fetch actual live responses from Azure database"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="23 4 23 10 17 10" />
              <polyline points="1 20 1 14 7 14" />
              <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
            </svg>
            {syncing ? 'Syncing…' : 'Sync Data'}
          </button>
        </div>
      </div>

      {/* KPI Ribbon with interactive filter toggles */}
      <div className="kpis">
        <div
          className={`kpi b kpi-clickable ${statusFilter === 'all' ? 'active' : ''}`}
          onClick={() => setStatusFilter('all')}
          title="Click to show all industries"
        >
          <div className="kpi-rail"></div>
          <div className="kpi-label">Total Registered</div>
          <div className="kpi-value-row">
            <div className="kpi-value">{counts.total}</div>
          </div>
          <div className="kpi-desc">
            <span className="dot" style={{ background: 'var(--accent)' }}></span>
            <span>All onboarded industries</span>
          </div>
        </div>

        <div
          className="kpi kpi-clickable"
          onClick={() => {
            setSortKey((prev) => (prev === 'params_desc' ? 'creation_desc' : 'params_desc'));
          }}
          title="Click to sort industries by monitored parameters count"
          style={{ borderColor: 'color-mix(in srgb, var(--primary) 35%, transparent)' }}
        >
          <div className="kpi-rail" style={{ background: 'var(--primary)' }}></div>
          <div className="kpi-label">Connected Parameters</div>
          <div className="kpi-value-row">
            <div className="kpi-value" style={{ color: 'var(--primary)' }}>{counts.totalParams}</div>
          </div>
          <div className="kpi-desc">
            <span className="dot" style={{ background: 'var(--primary)' }}></span>
            <span>Total channels monitored</span>
          </div>
        </div>

        <div
          className={`kpi g kpi-clickable ${statusFilter === 'green' ? 'active' : ''}`}
          onClick={() => setStatusFilter(statusFilter === 'green' ? 'all' : 'green')}
          title="Click to filter active sites"
        >
          <div className="kpi-rail"></div>
          <div className="kpi-label">Active Sites</div>
          <div className="kpi-value-row">
            <div className="kpi-value">{counts.green}</div>
          </div>
          <div className="kpi-desc">
            <span className="dot" style={{ background: 'var(--st-green)' }}></span>
            <span>Within CPCB norms</span>
          </div>
        </div>

        <div
          className={`kpi y kpi-clickable ${statusFilter === 'yellow' ? 'active' : ''}`}
          onClick={() => setStatusFilter(statusFilter === 'yellow' ? 'all' : 'yellow')}
          title="Click to filter warning industries"
        >
          <div className="kpi-rail"></div>
          <div className="kpi-label">Observation</div>
          <div className="kpi-value-row">
            <div className="kpi-value">{counts.yellow}</div>
          </div>
          <div className="kpi-desc">
            <span className="dot" style={{ background: 'var(--st-yellow)' }}></span>
            <span>Near standard threshold</span>
          </div>
        </div>

        <div
          className={`kpi r kpi-clickable ${statusFilter === 'exceed' ? 'active' : ''}`}
          onClick={() => setStatusFilter(statusFilter === 'exceed' ? 'all' : 'exceed')}
          title="Click to filter non-compliant industries"
        >
          <div className="kpi-rail"></div>
          <div className="kpi-label">Non-Compliant</div>
          <div className="kpi-value-row">
            <div className="kpi-value">{counts.exceed}</div>
          </div>
          <div className="kpi-desc">
            <span className="dot" style={{ background: 'var(--st-red)' }}></span>
            <span>Critical exceedance</span>
          </div>
        </div>

        <div
          className={`kpi gr kpi-clickable ${statusFilter === 'offline' ? 'active' : ''}`}
          onClick={() => setStatusFilter(statusFilter === 'offline' ? 'all' : 'offline')}
          title="Click to filter offline / delayed sites"
        >
          <div className="kpi-rail"></div>
          <div className="kpi-label">Offline / Delayed</div>
          <div className="kpi-value-row">
            <div className="kpi-value">{counts.offline}</div>
          </div>
          <div className="kpi-desc">
            <span className="dot" style={{ background: 'var(--st-grey)' }}></span>
            <span>Data transmission lapse</span>
          </div>
        </div>
      </div>

      {/* Main Panel with Filter & Control Bar */}
      <Panel
        title="Industries Registry"
        hint={`${filteredAndSortedList.length} of ${sites.length} industries shown`}
        right={
          <div className="view-toggle">
            <button
              className={`view-btn ${viewMode === 'stations' ? 'active' : ''}`}
              onClick={() => setViewMode('stations')}
              title="Stations strip view"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="3" y1="6" x2="21" y2="6" />
                <line x1="3" y1="12" x2="21" y2="12" />
                <line x1="3" y1="18" x2="21" y2="18" />
              </svg>
              Stations
            </button>
            <button
              className={`view-btn ${viewMode === 'table' ? 'active' : ''}`}
              onClick={() => setViewMode('table')}
              title="Table view"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="3" y1="6" x2="21" y2="6" />
                <line x1="3" y1="12" x2="21" y2="12" />
                <line x1="3" y1="18" x2="21" y2="18" />
              </svg>
              Table
            </button>
            <button
              className={`view-btn ${viewMode === 'grid' ? 'active' : ''}`}
              onClick={() => setViewMode('grid')}
              title="Grid cards view"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="3" width="7" height="7" />
                <rect x="14" y="3" width="7" height="7" />
                <rect x="14" y="14" width="7" height="7" />
                <rect x="3" y="14" width="7" height="7" />
              </svg>
              Grid
            </button>
          </div>
        }
        body="flush"
      >
        <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--border-2)' }}>
          <div className="sites-control-row">
            <div className="sites-filters-wrap">
              {/* Search Bar */}
              <input
                className="search"
                placeholder="Search by site name, code, sector, location…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                style={{ minWidth: 260 }}
              />

              {/* Sector Dropdown */}
              <select
                className="sites-select"
                value={sectorFilter}
                onChange={(e) => setSectorFilter(e.target.value)}
              >
                <option value="all">All Sectors ({sectors.length})</option>
                {sectors.map((sec) => (
                  <option key={sec} value={sec}>
                    {sec}
                  </option>
                ))}
              </select>

              {/* SPCB Dropdown */}
              <select
                className="sites-select"
                value={spcbFilter}
                onChange={(e) => setSpcbFilter(e.target.value)}
              >
                <option value="all">All SPCBs ({spcbs.length})</option>
                {spcbs.map((sp) => (
                  <option key={sp} value={sp}>
                    {sp}
                  </option>
                ))}
              </select>

              {/* Compliance Status Dropdown */}
              <select
                className="sites-select"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="all">All Statuses</option>
                <option value="green">Active Sites (Compliant)</option>
                <option value="yellow">Warning (Yellow)</option>
                <option value="exceed">Non-Compliant (Exceedance)</option>
                <option value="offline">Offline / Delay</option>
              </select>
            </div>

            {/* Systematic Sort Selector with Creation Order as primary */}
            <div className="sites-sort-control">
              <span style={{ fontSize: 12, color: 'var(--ink-3)', fontWeight: 500 }}>
                Sort:
              </span>
              <select
                className="sites-select"
                value={sortKey}
                onChange={(e) => setSortKey(e.target.value)}
                style={{ fontWeight: isCreationSorted ? 600 : 400 }}
              >
                <option value="creation_desc">Created: Newest First (Latest)</option>
                <option value="creation_asc">Created: Oldest First (#1 → #N)</option>
                <option value="name_asc">Industry Name (A → Z)</option>
                <option value="name_desc">Industry Name (Z → A)</option>
                <option value="id_asc">Site Code (A → Z)</option>
                <option value="status_desc">Compliance Severity</option>
                <option value="params_desc">Monitored Params Count</option>
              </select>

              {/* 1-click sort direction switcher */}
              <button
                className="sort-dir-btn"
                title={
                  sortKey.endsWith('_desc')
                    ? 'Descending (click to switch to Ascending)'
                    : 'Ascending (click to switch to Descending)'
                }
                onClick={() => {
                  if (sortKey === 'creation_desc') setSortKey('creation_asc');
                  else if (sortKey === 'creation_asc') setSortKey('creation_desc');
                  else if (sortKey.endsWith('_desc')) setSortKey(sortKey.replace('_desc', '_asc'));
                  else if (sortKey.endsWith('_asc')) setSortKey(sortKey.replace('_asc', '_desc'));
                }}
              >
                {sortKey.endsWith('_desc') ? '↓' : '↑'}
              </button>
            </div>
          </div>
        </div>

        {/* Active Filters & Summary Bar */}
        {hasActiveFilters && (
          <div className="active-filters-bar">
            <div className="active-filter-tags">
              <span>Active filters:</span>

              {q.trim() && (
                <span className="active-tag">
                  Keyword: “{q}”
                  <button onClick={() => setQ('')}>✕</button>
                </span>
              )}

              {statusFilter !== 'all' && (
                <span className="active-tag">
                  Status: {statusFilter}
                  <button onClick={() => setStatusFilter('all')}>✕</button>
                </span>
              )}

              {sectorFilter !== 'all' && (
                <span className="active-tag">
                  Sector: {sectorFilter}
                  <button onClick={() => setSectorFilter('all')}>✕</button>
                </span>
              )}

              {spcbFilter !== 'all' && (
                <span className="active-tag">
                  SPCB: {spcbFilter}
                  <button onClick={() => setSpcbFilter('all')}>✕</button>
                </span>
              )}
            </div>

            <button className="reset-all-btn" onClick={resetFilters}>
              Reset all filters
            </button>
          </div>
        )}

        {/* View Mode: Table */}
        {viewMode === 'table' ? (
          <div style={{ overflowX: 'auto' }}>
            <table className="tbl">
              <thead>
                <tr>
                  <th
                    style={{ width: '56px', textAlign: 'center' }}
                    className={`col-sortable ${isCreationSorted ? 'active' : ''}`}
                    onClick={() => toggleSort('creation')}
                    title="Click to sort by creation sequence"
                  >
                    #
                    {isCreationSorted && (
                      <span className="sort-icon">
                        {sortKey === 'creation_asc' ? '▲' : '▼'}
                      </span>
                    )}
                  </th>
                  <th
                    style={{ width: '28%' }}
                    className={`col-sortable ${sortKey.startsWith('name') ? 'active' : ''}`}
                    onClick={() => toggleSort('name')}
                  >
                    Industry & Location
                    {sortKey.startsWith('name') && (
                      <span className="sort-icon">
                        {sortKey === 'name_asc' ? '▲' : '▼'}
                      </span>
                    )}
                  </th>
                  <th
                    className={`col-sortable ${sortKey.startsWith('id') ? 'active' : ''}`}
                    onClick={() => toggleSort('id')}
                  >
                    Site Code
                    {sortKey.startsWith('id') && (
                      <span className="sort-icon">
                        {sortKey === 'id_asc' ? '▲' : '▼'}
                      </span>
                    )}
                  </th>
                  <th
                    className={`col-sortable ${sortKey.startsWith('sector') ? 'active' : ''}`}
                    onClick={() => toggleSort('sector')}
                  >
                    Sector
                    {sortKey.startsWith('sector') && (
                      <span className="sort-icon">
                        {sortKey === 'sector_asc' ? '▲' : '▼'}
                      </span>
                    )}
                  </th>
                  <th>SPCB</th>
                  <th>Params</th>
                  <th
                    className={`col-sortable ${sortKey.startsWith('status') ? 'active' : ''}`}
                    onClick={() => toggleSort('status')}
                  >
                    Compliance Status
                    {sortKey.startsWith('status') && (
                      <span className="sort-icon">
                        {sortKey === 'status_asc' ? '▲' : '▼'}
                      </span>
                    )}
                  </th>
                  <th
                    className={`col-sortable ${isCreationSorted ? 'active' : ''}`}
                    onClick={() => toggleSort('creation')}
                    style={{ minWidth: 130 }}
                  >
                    Created On
                    {isCreationSorted && (
                      <span className="sort-icon">
                        {sortKey === 'creation_asc' ? '▲' : '▼'}
                      </span>
                    )}
                  </th>
                  <th>Last Update</th>
                  <th style={{ textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredAndSortedList.length === 0 ? (
                  <tr>
                    <td colSpan="10">
                      <div className="empty" style={{ padding: '60px 20px' }}>
                        <div style={{ fontSize: 24, marginBottom: 8 }}>🔍</div>
                        <div style={{ fontWeight: 600, color: 'var(--ink)' }}>
                          No industries match your criteria
                        </div>
                        <div style={{ color: 'var(--ink-3)', marginTop: 4, fontSize: 12 }}>
                          Try clearing your search query or relaxing active filters.
                        </div>
                        <button
                          className="btn btn-ghost btn-sm"
                          style={{ marginTop: 14 }}
                          onClick={resetFilters}
                        >
                          Clear Filters
                        </button>
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredAndSortedList.map((s) => (
                    <tr
                      key={s.id}
                      className="rowlink"
                      onClick={() => navigate('/sites/' + s.id)}
                    >
                      {/* Creation Sequence Rank Badge */}
                      <td style={{ textAlign: 'center' }}>
                        <span
                          className="creation-rank-badge"
                          title={`Creation Order: Industry #${s.creationRank}`}
                        >
                          #{String(s.creationRank).padStart(2, '0')}
                        </span>
                      </td>

                      {/* Industry Name & Location */}
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <b>{s.name}</b>
                          {s.isNew && <span className="new-badge">NEW</span>}
                          {s.passwordProtected === false && (
                            <span
                              className="badge"
                              style={{
                                background: 'rgba(16, 185, 129, 0.14)',
                                color: '#059669',
                                border: '1px solid rgba(16, 185, 129, 0.35)',
                                fontSize: 9.5,
                                padding: '1px 6px',
                              }}
                              title={`Open URL without password: ${window.location.origin}/view/${s.id}`}
                            >
                              🔓 Public URL
                            </span>
                          )}
                        </div>
                        <div style={{ color: 'var(--ink-3)', fontSize: 11, marginTop: 2 }}>
                          📍 {s.loc || '—'}
                          {s.ganga && (
                            <span
                              style={{
                                marginLeft: 8,
                                color: 'var(--accent)',
                                fontWeight: 500,
                              }}
                            >
                              • GPI Ganga
                            </span>
                          )}
                          {s.category && (
                            <span style={{ marginLeft: 6, color: 'var(--ink-4)' }}>
                              • {s.category}
                            </span>
                          )}
                          {(s.signal === 'grey' || s.connectivity === 'grey') && (
                            <span
                              style={{
                                marginLeft: 6,
                                color: 'var(--st-grey)',
                                fontWeight: 600,
                                fontSize: 10,
                                background: 'rgba(100, 116, 139, 0.12)',
                                padding: '1px 6px',
                                borderRadius: 4,
                              }}
                              title="Data transmission lapse exceeding 30 minutes"
                            >
                              • OFFLINE (&gt;30m lapse)
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Site Code */}
                      <td>
                        <span className="mono" style={{ fontWeight: 600 }}>
                          {s.id}
                        </span>
                      </td>

                      {/* Sector */}
                      <td>
                        <span className="sector-tag">{s.sector || '—'}</span>
                      </td>

                      {/* SPCB */}
                      <td>
                        <span className="spcb-tag">{s.spcb || '—'}</span>
                      </td>

                      {/* Parameters Count & Preview Dots */}
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column' }}>
                          <span className="mono" style={{ fontWeight: 500 }}>
                            {s.params?.length || 0} params
                          </span>
                          {s.hasNamedStations && Array.isArray(s.stations) && (
                            <span
                              style={{ fontSize: 10, color: 'var(--primary)', fontWeight: 600 }}
                              title={s.stations.map((st) => `${st.name} (${st.params.length})`).join(', ')}
                            >
                              {s.stations.length} station{s.stations.length === 1 ? '' : 's'}
                            </span>
                          )}
                          <div className="param-preview-dots">
                            {(s.params || []).slice(0, 6).map((p, i) => {
                              const isRec = isDataReceiving(p, s);
                              const valStr = isRec ? `${p.value} ${p.unit}` : 'NA';
                              const effectiveSig = isRec ? gradeParameter(p) : 'grey';
                              return (
                                <span
                                  key={i}
                                  className={`param-preview-dot ${isRec ? effectiveSig : 'grey'}`}
                                  title={`${p.name || p.key}: ${valStr} (${isRec ? (SIG_LABEL[effectiveSig] || effectiveSig) : 'Offline / No Data'})`}
                                />
                              );
                            })}
                          </div>
                        </div>
                      </td>

                      {/* Compliance Status */}
                      <td>
                        <span className="status-pill">
                          <span className={'status-dot ' + s.signal}></span>
                          {SIG_LABEL[s.signal] || s.signal}
                        </span>
                      </td>

                      {/* Created On Date & Time Ago */}
                      <td>
                        <div className="creation-date-cell">
                          <span className="creation-date-main">
                            📅 {s.createdAt ? fmtDay(s.createdAt) : '—'}
                          </span>
                          {s.createdAt && (
                            <span className="creation-date-sub">
                              {timeAgo(s.createdAt)}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Last Update */}
                      <td className="mono" style={{ color: 'var(--ink-3)', fontSize: 11 }}>
                        {s.lastData || '—'}
                      </td>

                      {/* Action */}
                      <td style={{ textAlign: 'right' }}>
                        <button
                          className="btn btn-ghost btn-sm"
                          style={{ padding: '4px 10px', fontSize: 11 }}
                          onClick={(e) => {
                            e.stopPropagation();
                            navigate('/sites/' + s.id);
                          }}
                        >
                          View →
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : viewMode === 'stations' ? (
          /* View Mode: Stations Strip Cards (Sample reference design) */
          <div style={{ padding: 20 }}>
            {filteredAndSortedList.length === 0 ? (
              <div className="empty">
                No stations match your search or filter criteria.
              </div>
            ) : (
              <div className="station-card-list">
                {filteredAndSortedList.map((s) => (
                  <div
                    key={s.id}
                    className="station-card"
                    onClick={() => navigate('/sites/' + s.id)}
                    title="Click to view station details"
                  >
                    <div className="station-col">
                      <span className="station-lbl">Device Type</span>
                      <span className="station-val station-type" title={s.deviceType || s.name}>
                        {s.deviceType || s.name}
                      </span>
                    </div>

                    <div className="station-col">
                      <span className="station-lbl">Device Id</span>
                      <span className="station-val mono">{s.id}</span>
                    </div>

                    <div className="station-col">
                      <span className="station-lbl">Device Configured Date</span>
                      <span className="station-val">
                        {fmtConfiguredDate(s.createdAt)}
                      </span>
                    </div>

                    <div className="station-col">
                      <span className="station-lbl">Total Parameters</span>
                      <span className="station-val">{s.params?.length || 0}</span>
                      <div className="station-dots">
                        {(s.params || []).map((p, i) => {
                          const isRec = isDataReceiving(p, s);
                          const valStr = isRec ? `${formatParamValue(p, s)} ${p.unit || ''}` : 'NA';
                          const effectiveSig = isRec ? gradeParameter(p) : 'grey';
                          return (
                            <span
                              key={p.pid || i}
                              className={`station-dot ${isRec ? effectiveSig : 'grey'}`}
                              title={`${p.name || p.key} [${p.pid || 'PID'}]: ${valStr} (${isRec ? (SIG_LABEL[effectiveSig] || effectiveSig) : 'Offline / No Data'})`}
                            />
                          );
                        })}
                      </div>
                    </div>

                    <div className="station-actions" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="station-btn-pin"
                        onClick={() => setLocModal(s)}
                        title={`View Location: ${s.loc || 'View on map'}`}
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                          <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z" />
                        </svg>
                      </button>

                      <button
                        type="button"
                        className="station-btn-copy"
                        onClick={() => navigate('/addsite?duplicate=' + s.id)}
                        title={`Add another analyzer like this (${s.deviceType || s.name})`}
                      >
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                        </svg>
                      </button>

                      <button
                        type="button"
                        className="station-btn-eye"
                        onClick={() => navigate('/sites/' + s.id)}
                        title="View Live Station Details"
                      >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                          <circle cx="12" cy="12" r="3" fill="currentColor" />
                        </svg>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          /* View Mode: Grid Cards */
          <div style={{ padding: 20 }}>
            {filteredAndSortedList.length === 0 ? (
              <div className="empty">
                No industries match your search or filter criteria.
              </div>
            ) : (
              <div className="grid">
                {filteredAndSortedList.map((s) => (
                  <div
                    key={s.id}
                    className="grid-site-card"
                    onClick={() => navigate('/sites/' + s.id)}
                  >
                    <div className={`grid-site-rail status-dot ${s.signal}`} />

                    <div className="grid-card-head">
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span className="creation-rank-badge">
                            #{String(s.creationRank).padStart(2, '0')}
                          </span>
                          <span className="mono" style={{ fontSize: 12, fontWeight: 600 }}>
                            {s.id}
                          </span>
                          {s.isNew && <span className="new-badge">NEW</span>}
                        </div>
                        <div className="grid-card-title" style={{ marginTop: 6 }}>
                          {s.name}
                        </div>
                      </div>

                      <span className="status-pill">
                        <span className={'status-dot ' + s.signal}></span>
                        {SIG_LABEL[s.signal] || s.signal}
                      </span>
                    </div>

                    <div className="grid-card-meta">
                      <span className="sector-tag">{s.sector || '—'}</span>
                      <span className="spcb-tag">{s.spcb || '—'}</span>
                      <span>📍 {s.loc || '—'}</span>
                    </div>

                    {/* Monitored Parameters Grid */}
                    {s.params && s.params.length > 0 && (
                      <div className="grid-card-params">
                        {s.params.slice(0, 6).map((p, i) => {
                          const isRec = isDataReceiving(p, s);
                          return (
                            <div key={i} className="grid-param-item">
                              <span className="grid-param-name" title={p.key}>{p.name || p.key}</span>
                              <span
                                className="grid-param-val"
                                style={{
                                  color:
                                    !isRec
                                      ? 'var(--st-grey)'
                                      : p.signal === 'green'
                                      ? 'var(--ink)'
                                      : p.signal === 'yellow'
                                      ? 'var(--st-yellow)'
                                      : 'var(--st-red)',
                                }}
                              >
                                {formatParamValue(p, s)}{' '}
                                {isRec && p.unit ? <span style={{ fontSize: 9, fontWeight: 400 }}>{p.unit}</span> : null}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div className="grid-card-foot">
                      <div>
                        📅 Created: {s.createdAt ? fmtDay(s.createdAt) : '—'}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span>Updated: {s.lastData || '—'}</span>
                        <span style={{ color: 'var(--primary)', fontWeight: 600 }}>
                          View →
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Panel Footer Summary */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '12px 20px',
            borderTop: '1px solid var(--border-2)',
            fontSize: 12,
            color: 'var(--ink-3)',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div>
            Showing <b>{filteredAndSortedList.length}</b> of <b>{sites.length}</b> industries
            {isCreationSorted && (
              <span style={{ marginLeft: 6 }}>
                · Ordered by <b>Creation Date ({sortKey === 'creation_desc' ? 'Newest first' : 'Oldest first'})</b>
              </span>
            )}
          </div>

          <div style={{ display: 'flex', gap: 16 }}>
            <span>
              Active Sites: <b>{counts.green}</b>
            </span>
            <span>
              Warning: <b>{counts.yellow}</b>
            </span>
            <span style={{ color: counts.exceed > 0 ? 'var(--st-red)' : 'inherit' }}>
              Exceedance: <b>{counts.exceed}</b>
            </span>
            <span>
              Offline: <b>{counts.offline}</b>
            </span>
          </div>
        </div>
      </Panel>

      {/* Station Location Modal */}
      {locModal && (
        <Modal
          open={true}
          title={`Station Location: ${locModal.deviceType || locModal.name}`}
          onClose={() => setLocModal(null)}
          width={520}
          footer={
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', width: '100%' }}>
              <button
                className="btn btn-ghost"
                onClick={() => setLocModal(null)}
              >
                Close
              </button>
              <button
                className="btn btn-primary"
                onClick={() => {
                  setLocModal(null);
                  navigate('/map');
                }}
              >
                Open Full Interactive Map →
              </button>
            </div>
          }
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: 12,
                  background: 'var(--primary-soft)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'var(--primary)',
                  fontSize: 22,
                }}
              >
                📍
              </div>
              <div>
                <div style={{ fontWeight: 700, fontSize: 16, color: 'var(--ink)' }}>
                  {locModal.deviceType || locModal.name}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>
                  Device ID: <span className="mono" style={{ fontWeight: 600 }}>{locModal.id}</span> · {locModal.sector || 'Environmental Monitoring'}
                </div>
              </div>
            </div>

            <div
              style={{
                background: 'var(--surface-2)',
                border: '1px solid var(--border)',
                borderRadius: 10,
                padding: 14,
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 12,
              }}
            >
              <div>
                <div style={{ fontSize: 11, color: 'var(--ink-4)', fontWeight: 500 }}>Location / Address</div>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)', marginTop: 2 }}>
                  {locModal.loc || 'Not specified'}
                </div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--ink-4)', fontWeight: 500 }}>State Board (SPCB)</div>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)', marginTop: 2 }}>
                  {locModal.spcb || '—'}
                </div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--ink-4)', fontWeight: 500 }}>GPS Latitude</div>
                <div className="mono" style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)', marginTop: 2 }}>
                  {locModal.lat ?? 28.6}° N
                </div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--ink-4)', fontWeight: 500 }}>GPS Longitude</div>
                <div className="mono" style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)', marginTop: 2 }}>
                  {locModal.lng ?? 77.2}° E
                </div>
              </div>
            </div>

            <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>
              Configured on: <b>{fmtConfiguredDate(locModal.createdAt)}</b> with <b>{locModal.params?.length || 0} active parameters</b>.
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}