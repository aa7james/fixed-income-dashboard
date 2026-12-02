import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ComposedChart, Line, Scatter, XAxis, YAxis, CartesianGrid,
  ResponsiveContainer, Legend, ReferenceLine,
} from 'recharts';
import { loadDailyPricing } from '../utils/dailyPricing';

// ---- helpers ---------------------------------------------------------------
const num = (v) => (v != null && isFinite(Number(v)) ? Number(v) : null);
const DAY = 86400000;
const daysSince = (d) => (d ? (Date.now() - new Date(d).getTime()) / DAY : Infinity);
const fmtN = (v, dp = 2) => (v == null ? '—' : Number(v).toFixed(dp));
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-ZA', { day: '2-digit', month: 'short', year: '2-digit' }) : '—');
const govName = (n) => (n || '').replace(/\s+Bond$/, '');
const dash = (v) => (v == null || v === '' || v === '-') ? '—' : v;
const fmtAmt = (bn) => (bn == null ? '—' : bn >= 1 ? `R${bn.toFixed(1)}bn` : `R${Math.round(bn * 1000)}m`); // amount_outstanding is in R billions
const fmtTraded = (m) => (m == null || m === 0 ? '—' : `R${Math.round(m)}m`); // nominal_traded is in R millions
const bps = (v) => (v == null ? '—' : `${fmtN(v, 0)}bps`);

// linear interpolation on a sorted [{x,y}] curve, clamped at the ends
function interp(curve, x) {
  if (!curve.length) return null;
  if (x <= curve[0].x) return curve[0].y;
  const n = curve.length;
  if (x >= curve[n - 1].x) return curve[n - 1].y;
  for (let i = 1; i < n; i++) {
    if (x <= curve[i].x) {
      const a = curve[i - 1], b = curve[i];
      const t = (x - a.x) / (b.x - a.x);
      return a.y + t * (b.y - a.y);
    }
  }
  return curve[n - 1].y;
}

// ---- styles (match the dark dashboard theme) -------------------------------
const card = { background: '#0f172a', border: '1px solid #1e293b', borderRadius: 10 };
const th = { padding: '8px 10px', fontSize: 11, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: 0.3, borderBottom: '1px solid #334155', whiteSpace: 'nowrap' };
const td = (extra = {}) => ({ padding: '7px 10px', fontSize: 13, color: '#e2e8f0', borderBottom: '1px solid #1e293b', fontVariantNumeric: 'tabular-nums', ...extra });
const selStyle = { background: '#0b1220', border: '1px solid #334155', borderRadius: 7, color: '#e2e8f0', fontSize: 13, padding: '7px 10px', outline: 'none', cursor: 'pointer' };
const lbl = { fontSize: 11, fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: 0.3, marginBottom: 4, display: 'block' };

const TYPES = [
  { key: 'Fixed', label: 'Fixed', dbType: 'Fixed' },
  { key: 'Variable', label: 'Variable', dbType: 'Floating' },
  { key: 'CPI', label: 'CPI-linked', dbType: 'CPI' },
];
const RECENCY = [
  { key: 1, label: '1M' }, { key: 3, label: '3M' }, { key: 6, label: '6M' },
  { key: 12, label: '12M' }, { key: 0, label: 'All' },
];
// Y-axis metrics available per coupon type
const METRICS = {
  Fixed: [{ key: 'yield', label: 'Yield' }, { key: 'spread', label: 'Spread (bps)' }, { key: 'coupon', label: 'Coupon (%)' }],
  CPI: [{ key: 'real', label: 'Real yield' }, { key: 'nominal', label: 'Nominal yield' }, { key: 'spread', label: 'Spread (bps)' }, { key: 'coupon', label: 'Coupon (%)' }],
  Variable: [{ key: 'cury', label: 'Current yield' }, { key: 'margin', label: 'Margin (bps)' }, { key: 'coupon', label: 'Coupon (%)' }],
};
const ACCENT = '#38bdf8';
const GOLD = '#f59e0b';

export default function CorporateBonds({ data, instruments }) {
  const [pricing, setPricing] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);

  const [typeKey, setTypeKey] = useState('Fixed');
  const [issuer, setIssuer] = useState('All');
  const [sector, setSector] = useState('All');
  const [ratingSel, setRatingSel] = useState([]); // selected ratings; empty = all
  const [ratingOpen, setRatingOpen] = useState(false);
  const ratingRef = useRef(null);
  const [q, setQ] = useState('');
  const [recency, setRecency] = useState(0); // 0 = All
  const [yMetric, setYMetric] = useState('yield');
  const [cpi, setCpi] = useState(4.5); // CPI assumption (%) for linker nominal yields

  // lazy-load the daily pricing universe when the tab mounts
  useEffect(() => {
    let alive = true;
    loadDailyPricing()
      .then(p => { if (alive) { setPricing(p); setLoading(false); } })
      .catch(e => { if (alive) { setErr(e.message || String(e)); setLoading(false); } });
    return () => { alive = false; };
  }, []);

  const latest = data?.dataRows?.[data.dataRows.length - 1];
  const asOf = latest?.dateStr;

  // live reference rates for floating-rate notes
  const refRates = useMemo(() => ({
    jibar: latest ? num(latest['3m JIBAR']) : null,
    zaronia: latest ? num(latest['Zaronia']) : null,
    prime: latest ? num(latest['Prime Interest rate']) : null,
  }), [latest]);
  const refFor = (benchmark) => {
    const b = (benchmark || '').toLowerCase();
    if (b.includes('jibar')) return { rate: refRates.jibar, label: '3m JIBAR' };
    if (b.includes('zaronia')) return { rate: refRates.zaronia, label: 'Zaronia' };
    if (b.includes('prime')) return { rate: refRates.prime, label: 'Prime' };
    return { rate: null, label: benchmark || '—' };
  };

  // build the SA nominal govt curve + the real-yield (ILB) curve from bond_data
  const { nominalCurve, realCurve } = useMemo(() => {
    const build = (cats) => {
      if (!latest) return [];
      return (instruments || [])
        .filter(i => cats.includes(i.category) && i.is_active && i.coupon != null && i.maturity_date)
        .map(i => {
          const y = num(latest[i.name]);
          const x = (new Date(i.maturity_date) - new Date(asOf)) / (365.25 * DAY);
          return (y != null && y > 0 && y < 30 && x > 0) ? { x, y, name: i.name } : null;
        })
        .filter(Boolean)
        .sort((a, b) => a.x - b.x);
    };
    return { nominalCurve: build(['Government Bonds']), realCurve: build(['Inflation Linked']) };
  }, [instruments, latest, asOf]);

  // Yield of each benchmark R-bond / I-bond, keyed by its code (e.g. "R2030").
  // Standard Bank tags every credit bond to one of these, and quotes a spread
  // over it — so the bond's yield = that benchmark's live yield + the spread.
  const benchByCode = useMemo(() => {
    const m = {};
    if (!latest) return m;
    const norm = (n) => (n || '').replace(/\s+Bond$/i, '').trim().toUpperCase();
    for (const i of instruments || []) {
      if (!['Government Bonds', 'Inflation Linked'].includes(i.category)) continue;
      const y = num(latest[i.name]);
      if (y != null && y > 0 && y < 30) m[norm(i.name)] = y;
    }
    return m;
  }, [instruments, latest]);
  const benchYield = (bmk) => {
    if (!bmk) return null;
    const c = String(bmk).trim().toUpperCase();
    if (benchByCode[c] != null) return benchByCode[c];        // "R2030"
    if (/^\d/.test(c) && benchByCode['R' + c] != null) return benchByCode['R' + c]; // "2032" -> "R2032"
    return null;
  };

  const dbType = TYPES.find(t => t.key === typeKey).dbType;

  // which govt line (if any) to draw under this type+metric
  const lineInfo = useMemo(() => {
    if (typeKey === 'Fixed' && yMetric === 'yield') return { curve: nominalCurve, name: 'SA govt curve' };
    if (typeKey === 'CPI' && yMetric === 'real') return { curve: realCurve, name: 'SA real-yield curve' };
    if (typeKey === 'CPI' && yMetric === 'nominal') return { curve: nominalCurve, name: 'SA govt curve (nominal)' };
    return { curve: null, name: null };
  }, [typeKey, yMetric, nominalCurve, realCurve]);
  const showZeroLine = yMetric === 'spread';

  const yAxisLabel = {
    yield: 'Yield (%)', real: 'Real yield (%)', nominal: 'Nominal yield (%)',
    spread: 'Spread to govi (bps)', coupon: 'Coupon (%)', cury: 'Current yield (%)', margin: 'Margin over benchmark (bps)',
  }[yMetric];

  // bonds of the selected type + filter option lists
  const typeBonds = useMemo(() => (pricing?.bonds || []).filter(b => b.type === dbType), [pricing, dbType]);
  const issuers = useMemo(() => [...new Set(typeBonds.map(b => b.issuer).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [typeBonds]);
  const sectors = useMemo(() => [...new Set(typeBonds.map(b => b.sector).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [typeBonds]);
  const ratings = useMemo(() => [...new Set(typeBonds.map(b => b.rating).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [typeBonds]);

  // reset sub-filters + default the Y metric whenever the coupon type changes
  useEffect(() => {
    setIssuer('All'); setSector('All'); setRatingSel([]); setQ('');
    setYMetric(METRICS[typeKey][0].key);
  }, [typeKey]);

  // close the rating multi-select when clicking outside it
  useEffect(() => {
    if (!ratingOpen) return;
    const onDoc = (e) => { if (ratingRef.current && !ratingRef.current.contains(e.target)) setRatingOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [ratingOpen]);
  const toggleRating = (r) => setRatingSel(prev => prev.includes(r) ? prev.filter(x => x !== r) : [...prev, r]);

  // apply all filters + compute every per-bond value
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let list = typeBonds;
    if (issuer !== 'All') list = list.filter(b => b.issuer === issuer);
    if (sector !== 'All') list = list.filter(b => b.sector === sector);
    if (ratingSel.length) list = list.filter(b => ratingSel.includes(b.rating));
    if (recency) list = list.filter(b => b.last_trade_date && daysSince(b.last_trade_date) <= recency * 30.44);
    if (needle) list = list.filter(b => `${b.bond_code} ${b.issuer || ''}`.toLowerCase().includes(needle));

    return list.map(b => {
      const ttm = num(b.time_to_maturity);
      const coupon = num(b.coupon);
      const sp = num(b.spread);                       // spread to govi (Fixed/CPI)
      const margin = num(b.spread_to_bmk_asw);        // margin over JIBAR/Zaronia (Variable)
      const r = { ...b, ttm, coupon, sp, margin };

      if (dbType === 'Fixed') {
        const by = benchYield(b.benchmark);              // the tagged R-bond's live yield
        const base = by != null ? by : (ttm != null ? interp(nominalCurve, ttm) : null);
        r.benchY = by; r.benchUsed = by != null;
        r.yld = base != null && sp != null ? base + sp / 100 : null;
        r.yval = yMetric === 'yield' ? r.yld : yMetric === 'spread' ? sp : coupon;
      } else if (dbType === 'CPI') {
        const by = benchYield(b.benchmark);              // the tagged I-bond's live real yield
        const base = by != null ? by : (ttm != null ? interp(realCurve, ttm) : null);
        r.benchY = by; r.benchUsed = by != null;
        r.realYld = base != null && sp != null ? base + sp / 100 : null;
        r.nomYld = r.realYld != null ? r.realYld + cpi : null;
        r.yval = yMetric === 'real' ? r.realYld : yMetric === 'nominal' ? r.nomYld : yMetric === 'spread' ? sp : coupon;
      } else { // Floating
        const ref = refFor(b.benchmark);
        r.refRate = ref.rate; r.refLabel = ref.label;
        r.curYld = ref.rate != null && margin != null ? ref.rate + margin / 100 : null;
        r.yval = yMetric === 'cury' ? r.curYld : yMetric === 'margin' ? margin : coupon;
      }
      return r;
    }).sort((a, b) => (a.ttm ?? 99) - (b.ttm ?? 99));
  }, [typeBonds, issuer, sector, ratingSel, recency, q, dbType, nominalCurve, realCurve, yMetric, cpi, refRates]); // eslint-disable-line react-hooks/exhaustive-deps

  // single merged data array keyed by maturity — govt points and bond points
  // share one array so the tooltip matches on real maturity, not a shared index.
  const chartData = useMemo(() => {
    const out = [];
    if (lineInfo.curve) for (const p of lineInfo.curve) out.push({ x: p.x, gov: p.y, kind: 'gov', name: p.name });
    for (const r of rows) if (r.ttm != null && r.yval != null) out.push({ x: r.ttm, val: r.yval, kind: 'bond', b: r });
    return out.sort((a, b) => a.x - b.x);
  }, [lineInfo, rows]);

  const [hover, setHover] = useState(null); // hovered chart point: {cx, cy, kind, ...}
  const nBonds = chartData.filter(d => d.kind === 'bond').length;
  const spreads = rows.map(r => r.sp).filter(v => v != null);
  const avgSpread = spreads.length ? spreads.reduce((a, v) => a + v, 0) / spreads.length : null;

  // ---- render ---------------------------------------------------------------
  if (loading) return <div style={{ color: '#64748b', fontSize: 13, padding: 16 }}>Loading the daily pricing universe…</div>;
  if (err) return <div style={{ color: '#f87171', fontSize: 13, padding: 16 }}>Couldn’t load daily pricing: {err}</div>;

  // Tooltip body for a hovered point (gov-curve point or a bond dot).
  const renderTip = (h) => {
    if (h.kind === 'gov') {
      return (
        <div style={{ background: '#0b1220', border: `1px solid ${GOLD}`, borderRadius: 8, padding: '8px 10px', fontSize: 12, color: '#e2e8f0', boxShadow: '0 4px 14px rgba(0,0,0,.45)' }}>
          <div style={{ fontWeight: 700, color: GOLD }}>{govName(h.name)} · SA government</div>
          <div>Maturity: {fmtN(h.x, 1)}y &nbsp; Yield: <strong>{fmtN(h.gov)}%</strong></div>
        </div>
      );
    }
    const p = h.b;
    return (
      <div style={{ background: '#0b1220', border: '1px solid #334155', borderRadius: 8, padding: '8px 10px', fontSize: 12, color: '#e2e8f0', boxShadow: '0 4px 14px rgba(0,0,0,.45)' }}>
        <div style={{ fontWeight: 700, color: ACCENT }}>{p.bond_code} · {p.issuer}</div>
        <div>Maturity: {fmtN(p.ttm, 1)}y &nbsp; Coupon: {fmtN(p.coupon)}%</div>
        {dbType === 'Fixed' && <div>Yield: <strong>{fmtN(p.yld)}%</strong> &nbsp; Spread: <strong>{fmtN(p.sp, 0)}bps</strong></div>}
        {dbType === 'CPI' && <div>Real: <strong>{fmtN(p.realYld)}%</strong> &nbsp; Nominal@{fmtN(cpi, 1)}%: <strong>{fmtN(p.nomYld)}%</strong> &nbsp; Spread: <strong>{fmtN(p.sp, 0)}bps</strong></div>}
        {dbType === 'Floating' && <div>{p.refLabel} {fmtN(p.refRate)}% + <strong>{fmtN(p.margin, 0)}bps</strong> = <strong>{fmtN(p.curYld)}%</strong></div>}
        {dbType !== 'Floating' && p.benchmark && (
          <div style={{ color: '#94a3b8' }}>
            {p.benchUsed
              ? <>{dash(p.benchmark)} {fmtN(p.benchY)}% + {fmtN(p.sp, 0)}bps</>
              : <>Spread over govi curve · {dash(p.benchmark)}</>}
          </div>
        )}
        <div style={{ color: '#94a3b8' }}>{p.rating || '—'} · {p.sector || '—'}</div>
        <div style={{ color: '#94a3b8' }}>Last traded {fmtDate(p.last_trade_date)}{p.spreadDate && p.spreadDate !== pricing.reportDate ? ` · spread as at ${fmtDate(p.spreadDate)}` : ''}</div>
      </div>
    );
  };

  // Custom dots with a generous invisible hit-circle so hovering registers in 2D
  // (up/down too), not just by nearest x. clear() only nulls if this same dot is still active.
  const clearHover = (cx, cy) => setHover(h => (h && h.cx === cx && h.cy === cy) ? null : h);
  const BondDot = ({ cx, cy, payload, fill }) => {
    if (cx == null || cy == null || !payload || payload.val == null) return null;
    return (
      <g>
        <circle cx={cx} cy={cy} r={10} fill="transparent" style={{ pointerEvents: 'all', cursor: 'pointer' }}
          onMouseEnter={() => setHover({ cx, cy, kind: 'bond', b: payload.b })} onMouseLeave={() => clearHover(cx, cy)} />
        <circle cx={cx} cy={cy} r={hover && hover.b === payload.b ? 6 : 4} fill={fill} stroke={hover && hover.b === payload.b ? '#fff' : 'none'} strokeWidth={1} />
      </g>
    );
  };
  const GovDot = ({ cx, cy, payload }) => {
    if (cx == null || cy == null || !payload || payload.gov == null) return null;
    return (
      <g>
        <circle cx={cx} cy={cy} r={9} fill="transparent" style={{ pointerEvents: 'all', cursor: 'pointer' }}
          onMouseEnter={() => setHover({ cx, cy, kind: 'gov', name: payload.name, x: payload.x, gov: payload.gov })} onMouseLeave={() => clearHover(cx, cy)} />
        <circle cx={cx} cy={cy} r={2.5} fill={GOLD} />
      </g>
    );
  };

  const btn = (on) => ({ ...selStyle, fontWeight: 700, padding: '7px 11px', background: on ? '#1d4ed8' : '#0b1220', borderColor: on ? '#2563eb' : '#334155', color: on ? '#fff' : '#94a3b8' });

  const chartSubtitle = {
    yield: 'Fixed-rate bonds on the SA nominal government yield curve — dot height above the line = credit spread',
    real: 'Inflation-linked bonds on the SA real-yield (I-bond) curve — dot height above the line = credit spread',
    nominal: `Linkers’ nominal yield (real yield + ${fmtN(cpi, 1)}% CPI assumption) vs the SA nominal government curve`,
    spread: 'Credit spread to the government curve (bps) by maturity',
    coupon: 'Coupon (%) by maturity',
    cury: 'Floating-rate notes’ current all-in yield (reference rate + margin) by maturity',
    margin: 'Floating-rate margin over JIBAR/Zaronia (bps) by maturity',
  }[yMetric];

  // Full column set — everything we have from the Standard Bank sheet. `t` is
  // which coupon types show the column ('all', or a list of dbTypes).
  const COLS = [
    { k: 'code', label: 'Code', align: 'left', t: 'all', cell: r => <span style={{ fontWeight: 700, color: ACCENT }}>{r.bond_code}</span> },
    { k: 'issuer', label: 'Issuer', align: 'left', t: 'all', cell: r => <span style={{ color: '#cbd5e1' }}>{dash(r.issuer)}</span> },
    { k: 'seniority', label: 'Seniority', align: 'left', t: 'all', cell: r => dash(r.features) },
    // Most important first, after Seniority: Rating, Spread, Yield, Last traded.
    { k: 'rating', label: 'Rating', align: 'left', t: 'all', cell: r => dash(r.rating) },
    { k: 'sgovi', label: 'Spread→govi', align: 'right', t: ['Fixed', 'CPI'], cell: r => bps(r.sp) },
    { k: 'sasw', label: 'Bmk/ASW spread', align: 'right', t: 'all', cell: r => bps(num(r.spread_to_bmk_asw)) },
    { k: 'yield', label: 'Yield', align: 'right', t: ['Fixed'], cell: r => r.yld != null ? <strong style={{ color: '#4ade80' }}>{fmtN(r.yld)}%</strong> : '—' },
    { k: 'real', label: 'Real yield', align: 'right', t: ['CPI'], cell: r => r.realYld != null ? <strong style={{ color: '#4ade80' }}>{fmtN(r.realYld)}%</strong> : '—' },
    { k: 'nom', label: 'Nominal yield', align: 'right', t: ['CPI'], cell: r => r.nomYld != null ? <strong style={{ color: '#38bdf8' }}>{fmtN(r.nomYld)}%</strong> : '—' },
    { k: 'cury', label: 'Current yield', align: 'right', t: ['Floating'], cell: r => r.curYld != null ? <strong style={{ color: '#4ade80' }}>{fmtN(r.curYld)}%</strong> : '—' },
    { k: 'ltd', label: 'Last traded', align: 'left', t: 'all', cell: r => <span style={{ color: daysSince(r.last_trade_date) > 92 ? GOLD : '#94a3b8' }}>{fmtDate(r.last_trade_date)}</span> },
    // Remaining detail.
    { k: 'coupon', label: 'Coupon', align: 'right', t: 'all', cell: r => `${fmtN(r.coupon)}%` },
    { k: 'bmk', label: 'Benchmark', align: 'left', t: 'all', cell: r => dash(r.benchmark) },
    { k: 'ttm', label: 'Maturity (y)', align: 'right', t: 'all', cell: r => fmtN(r.ttm, 1) },
    { k: 'sprior', label: 'Prior spread', align: 'right', t: ['Fixed', 'CPI'], cell: r => bps(num(r.spread_to_govi_prior)) },
    { k: 'mtm', label: 'MTM %', align: 'right', t: 'all', cell: r => fmtN(num(r.mtm_pct)) },
    { k: 'amt', label: 'In issue', align: 'right', t: 'all', cell: r => fmtAmt(num(r.amount_outstanding)) },
    { k: 'traded', label: 'Traded (day)', align: 'right', t: 'all', cell: r => fmtTraded(num(r.nominal_traded)) },
    { k: 'ntr', label: '# trades', align: 'right', t: 'all', cell: r => (r.no_of_trades != null ? fmtN(r.no_of_trades, 0) : '—') },
    { k: 'issued', label: 'Issued', align: 'left', t: 'all', cell: r => fmtDate(r.issue_date) },
    { k: 'matures', label: 'Matures', align: 'left', t: 'all', cell: r => fmtDate(r.maturity_date) },
    { k: 'guar', label: 'Guarantor', align: 'left', t: 'all', cell: r => dash(r.guarantor) },
  ];
  const cols = COLS.filter(c => c.t === 'all' || c.t.includes(dbType));

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
        <div>
          <h2 style={{ fontSize: 20, fontWeight: 700, color: '#f1f5f9', margin: 0 }}>Corporate Bonds</h2>
          <p style={{ fontSize: 12, color: '#64748b', margin: '2px 0 0' }}>
            SA credit, SOE &amp; corporate universe (Standard Bank daily pricing){pricing?.reportDate ? ` · as at ${fmtDate(pricing.reportDate)}` : ''}
          </p>
        </div>
        <div style={{ fontSize: 12, color: '#94a3b8', textAlign: 'right' }}>
          <div><span style={{ color: ACCENT, fontWeight: 700 }}>{rows.length}</span> bonds shown</div>
          {dbType !== 'Floating' && avgSpread != null && <div>avg spread <strong style={{ color: '#e2e8f0' }}>{fmtN(avgSpread, 0)}bps</strong></div>}
        </div>
      </div>

      {/* controls */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'flex-end', marginBottom: 12 }}>
        <div>
          <span style={lbl}>Coupon type</span>
          <div style={{ display: 'flex', gap: 4 }}>
            {TYPES.map(t => <button key={t.key} onClick={() => setTypeKey(t.key)} style={btn(typeKey === t.key)}>{t.label}</button>)}
          </div>
        </div>
        <div>
          <span style={lbl}>Y axis</span>
          <div style={{ display: 'flex', gap: 4 }}>
            {METRICS[typeKey].map(m => <button key={m.key} onClick={() => setYMetric(m.key)} style={btn(yMetric === m.key)}>{m.label}</button>)}
          </div>
        </div>
        <div>
          <span style={lbl}>Traded within</span>
          <div style={{ display: 'flex', gap: 4 }}>
            {RECENCY.map(r => <button key={r.key} onClick={() => setRecency(r.key)} style={btn(recency === r.key)}>{r.label}</button>)}
          </div>
        </div>
        {typeKey === 'CPI' && (
          <div>
            <span style={lbl}>CPI assumption</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <input type="number" step="0.1" value={cpi} onChange={e => setCpi(num(e.target.value) ?? 0)}
                style={{ ...selStyle, cursor: 'text', width: 72, textAlign: 'right' }} />
              <span style={{ color: '#64748b', fontSize: 13 }}>%</span>
            </div>
          </div>
        )}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'flex-end', marginBottom: 14 }}>
        <div>
          <span style={lbl}>Issuer</span>
          <select value={issuer} onChange={e => setIssuer(e.target.value)} style={{ ...selStyle, minWidth: 220 }}>
            <option value="All">All issuers ({issuers.length})</option>
            {issuers.map(i => <option key={i} value={i}>{i}</option>)}
          </select>
        </div>
        <div>
          <span style={lbl}>Sector</span>
          <select value={sector} onChange={e => setSector(e.target.value)} style={{ ...selStyle, minWidth: 150 }}>
            <option value="All">All sectors</option>
            {sectors.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <div ref={ratingRef} style={{ position: 'relative' }}>
          <span style={lbl}>Rating</span>
          <button onClick={() => setRatingOpen(o => !o)} style={{ ...selStyle, minWidth: 150, textAlign: 'left', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span>{ratingSel.length === 0 ? 'All ratings' : ratingSel.length === 1 ? ratingSel[0] : `${ratingSel.length} ratings`}</span>
            <span style={{ color: '#64748b', fontSize: 11 }}>▾</span>
          </button>
          {ratingOpen && (
            <div style={{ position: 'absolute', zIndex: 20, top: '100%', left: 0, marginTop: 4, minWidth: 180, maxHeight: 320, overflowY: 'auto',
              background: '#0b1220', border: '1px solid #334155', borderRadius: 8, padding: 4, boxShadow: '0 8px 22px rgba(0,0,0,.5)' }}>
              <div onClick={() => setRatingSel([])}
                style={{ padding: '6px 10px', fontSize: 13, borderRadius: 6, cursor: 'pointer', color: ratingSel.length === 0 ? '#fff' : '#94a3b8', background: ratingSel.length === 0 ? '#1d4ed8' : 'transparent' }}>
                All ratings
              </div>
              <div style={{ height: 1, background: '#1e293b', margin: '4px 0' }} />
              {ratings.map(r => {
                const on = ratingSel.includes(r);
                return (
                  <div key={r} onClick={() => toggleRating(r)}
                    style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', fontSize: 13, borderRadius: 6, cursor: 'pointer', color: on ? '#e2e8f0' : '#94a3b8', background: on ? '#172554' : 'transparent' }}>
                    <span style={{ width: 15, height: 15, borderRadius: 4, border: `1px solid ${on ? '#3b82f6' : '#475569'}`, background: on ? '#2563eb' : 'transparent', color: '#fff', fontSize: 11, lineHeight: '14px', textAlign: 'center' }}>{on ? '✓' : ''}</span>
                    {r}
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <div>
          <span style={lbl}>Search code / issuer</span>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="e.g. Eskom, TN30…"
            style={{ ...selStyle, cursor: 'text', minWidth: 180 }} />
        </div>
        {(issuer !== 'All' || sector !== 'All' || ratingSel.length || q || recency) && (
          <button onClick={() => { setIssuer('All'); setSector('All'); setRatingSel([]); setQ(''); setRecency(0); }}
            style={{ ...selStyle, color: '#94a3b8' }}>Clear filters</button>
        )}
      </div>

      {/* chart */}
      <div style={{ ...card, padding: '14px 10px 6px', marginBottom: 14 }}>
        <div style={{ fontSize: 12, color: '#94a3b8', margin: '0 0 6px 8px' }}>{chartSubtitle}</div>
        {nBonds === 0 ? (
          <div style={{ color: '#64748b', fontSize: 13, padding: 24, textAlign: 'center' }}>No bonds match these filters.</div>
        ) : (
          <div style={{ position: 'relative', width: '100%', height: 420 }} onMouseLeave={() => setHover(null)}>
            <ResponsiveContainer width="100%" height={420}>
              <ComposedChart data={chartData} margin={{ top: 8, right: 20, bottom: 28, left: 4 }}>
                <CartesianGrid stroke="#1e293b" />
                <XAxis type="number" dataKey="x" name="Maturity" unit="y"
                  domain={[0, dataMax => Math.ceil(dataMax)]} allowDecimals={false} tickFormatter={v => Math.round(v)}
                  tick={{ fill: '#94a3b8', fontSize: 11 }} stroke="#334155"
                  label={{ value: 'Years to maturity', position: 'insideBottom', offset: -16, fill: '#94a3b8', fontSize: 12 }} />
                <YAxis type="number" tick={{ fill: '#94a3b8', fontSize: 11 }} stroke="#334155"
                  domain={['auto', 'auto']} tickFormatter={v => (yMetric === 'spread' || yMetric === 'margin' ? Math.round(v) : v.toFixed(1))}
                  label={{ value: yAxisLabel, angle: -90, position: 'insideLeft', fill: '#94a3b8', fontSize: 12 }} />
                <Legend verticalAlign="top" height={28} wrapperStyle={{ fontSize: 12, color: '#94a3b8' }} />
                {showZeroLine && <ReferenceLine y={0} stroke={GOLD} strokeDasharray="4 4" label={{ value: 'govt', fill: GOLD, fontSize: 11, position: 'right' }} />}
                {lineInfo.curve && <Line dataKey="gov" name={lineInfo.name}
                  stroke={GOLD} strokeWidth={2} connectNulls dot={<GovDot />} activeDot={false} isAnimationActive={false} />}
                <Scatter dataKey="val" name={`${TYPES.find(t => t.key === typeKey).label} bonds`} fill={ACCENT} shape={<BondDot />} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
            {hover && (
              <div style={{ position: 'absolute', left: hover.cx, top: hover.cy, pointerEvents: 'none', zIndex: 5,
                transform: hover.cy < 110 ? 'translate(-50%, 14px)' : 'translate(-50%, calc(-100% - 12px))',
                maxWidth: 260 }}>
                {renderTip(hover)}
              </div>
            )}
          </div>
        )}
      </div>

      {/* detail table — every field from the sheet; scroll sideways */}
      <div style={{ ...card, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 1500 }}>
          <thead>
            <tr>{cols.map(c => <th key={c.k} style={{ ...th, textAlign: c.align }}>{c.label}</th>)}</tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td style={td({ color: '#64748b' })} colSpan={cols.length}>No bonds match these filters.</td></tr>
            ) : rows.map(r => (
              <tr key={r.bond_code}>
                {cols.map(c => <td key={c.k} style={td({ textAlign: c.align, fontSize: 12.5, whiteSpace: 'nowrap' })}>{c.cell(r)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p style={{ fontSize: 11, color: '#64748b', marginTop: 10, lineHeight: 1.5 }}>
        {dbType === 'Floating' ? (
          <><strong style={{ color: '#94a3b8' }}>Current yield (floaters).</strong> = the live reference rate (3m JIBAR {fmtN(refRates.jibar)}%, Zaronia {fmtN(refRates.zaronia)}%, or Prime {fmtN(refRates.prime)}%) + the bond’s current <strong>margin</strong> over that benchmark (Standard Bank’s spread-to-benchmark). The quoted coupon reflects the rate at the last reset, so it differs from today’s current yield.</>
        ) : dbType === 'CPI' ? (
          <><strong style={{ color: '#94a3b8' }}>Nominal yield (linkers).</strong> = real yield + your <strong>CPI assumption</strong> ({fmtN(cpi, 1)}%). Real yield = the live yield of the bond’s <strong>benchmark I-bond</strong> + its spread to govi. Change the CPI box to re-price every linker and compare them to the nominal government curve.</>
        ) : (
          <><strong style={{ color: '#94a3b8' }}>How the yield is built.</strong> Yield here = the live yield of the bond’s <strong>benchmark R-bond</strong> (the one named in the table, Bloomberg yields) + its <strong>spread to govi</strong>. e.g. a bond tagged to R2030 is priced off R2030’s yield plus its spread.</>
        )}
        {' '}<strong style={{ color: '#94a3b8' }}>Spread→govi</strong> is Standard Bank’s quoted credit spread; <strong style={{ color: '#94a3b8' }}>Benchmark</strong> is the reference R-bond it’s added to. <strong style={{ color: '#94a3b8' }}>In issue</strong> = amount outstanding (Rbn); <strong style={{ color: '#94a3b8' }}>Traded</strong> = nominal traded on the report day (Rm). Spreads/margins only update on days a bond trades, so an untraded bond carries its <strong>last observed</strong> value forward; the “last traded” date (amber if &gt;3 months) shows how fresh it is.
      </p>
    </div>
  );
}
