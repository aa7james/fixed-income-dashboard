import React, { useEffect, useMemo, useState } from 'react';
import {
  ComposedChart, Line, Scatter, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, Legend,
} from 'recharts';
import { loadDailyPricing } from '../utils/dailyPricing';

// ---- helpers ---------------------------------------------------------------
const num = (v) => (v != null && isFinite(Number(v)) ? Number(v) : null);
const DAY = 86400000;
const daysSince = (d) => (d ? (Date.now() - new Date(d).getTime()) / DAY : Infinity);
const fmtN = (v, dp = 2) => (v == null ? '—' : Number(v).toFixed(dp));
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-ZA', { day: '2-digit', month: 'short', year: '2-digit' }) : '—');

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
const ACCENT = '#38bdf8';

export default function CorporateBonds({ data, instruments }) {
  const [pricing, setPricing] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);

  const [typeKey, setTypeKey] = useState('Fixed');
  const [issuer, setIssuer] = useState('All');
  const [recency, setRecency] = useState(0); // 0 = All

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
    return {
      nominalCurve: build(['Government Bonds']),
      realCurve: build(['Inflation Linked']),
    };
  }, [instruments, latest, asOf]);

  const dbType = TYPES.find(t => t.key === typeKey).dbType;
  const isCurve = typeKey !== 'Variable';
  const curve = typeKey === 'CPI' ? realCurve : nominalCurve;
  const yieldLabel = typeKey === 'CPI' ? 'Real yield (%)' : 'Yield (%)';

  // bonds of the selected type
  const typeBonds = useMemo(
    () => (pricing?.bonds || []).filter(b => b.type === dbType),
    [pricing, dbType]
  );

  // issuer options for this type
  const issuers = useMemo(
    () => [...new Set(typeBonds.map(b => b.issuer).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [typeBonds]
  );
  // reset issuer if it isn't in the current type
  useEffect(() => {
    if (issuer !== 'All' && !issuers.includes(issuer)) setIssuer('All');
  }, [issuers, issuer]);

  // apply issuer + recency filters
  const rows = useMemo(() => {
    let list = typeBonds;
    if (issuer !== 'All') list = list.filter(b => b.issuer === issuer);
    if (recency) list = list.filter(b => b.last_trade_date && daysSince(b.last_trade_date) <= recency * 30.44);
    return list.map(b => {
      const ttm = num(b.time_to_maturity);
      const sp = num(b.spread);
      const gov = isCurve && ttm != null ? interp(curve, ttm) : null;
      const yld = isCurve && gov != null && sp != null ? gov + sp / 100 : null;
      return { ...b, ttm, sp, gov, yld };
    }).sort((a, b) => (a.ttm ?? 99) - (b.ttm ?? 99));
  }, [typeBonds, issuer, recency, isCurve, curve]);

  const corpPoints = useMemo(
    () => rows.filter(r => r.ttm != null && r.yld != null).map(r => ({ x: r.ttm, y: r.yld, ...r })),
    [rows]
  );
  const curveData = useMemo(() => curve.map(p => ({ x: p.x, gov: p.y })), [curve]);

  const spreads = rows.map(r => r.sp).filter(v => v != null);
  const avgSpread = spreads.length ? spreads.reduce((a, v) => a + v, 0) / spreads.length : null;

  // ---- render ---------------------------------------------------------------
  if (loading) return <div style={{ color: '#64748b', fontSize: 13, padding: 16 }}>Loading the daily pricing universe…</div>;
  if (err) return <div style={{ color: '#f87171', fontSize: 13, padding: 16 }}>Couldn’t load daily pricing: {err}</div>;

  const CurveTip = ({ active, payload }) => {
    if (!active || !payload?.length) return null;
    const p = payload.find(x => x.payload && x.payload.bond_code)?.payload;
    if (!p) return null;
    return (
      <div style={{ background: '#0b1220', border: '1px solid #334155', borderRadius: 8, padding: '8px 10px', fontSize: 12, color: '#e2e8f0' }}>
        <div style={{ fontWeight: 700, color: ACCENT }}>{p.bond_code} · {p.issuer}</div>
        <div>Maturity: {fmtN(p.ttm, 1)}y &nbsp; Coupon: {fmtN(p.coupon)}%</div>
        <div>{yieldLabel.replace(' (%)', '')}: <strong>{fmtN(p.yld)}%</strong> &nbsp; Spread: <strong>{fmtN(p.sp, 0)}bps</strong></div>
        <div style={{ color: '#94a3b8' }}>{p.rating || '—'} · {p.sector || '—'}</div>
        <div style={{ color: '#94a3b8' }}>Last traded {fmtDate(p.last_trade_date)}{p.spreadDate && p.spreadDate !== pricing.reportDate ? ` · spread as at ${fmtDate(p.spreadDate)}` : ''}</div>
      </div>
    );
  };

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
          {isCurve && avgSpread != null && <div>avg spread <strong style={{ color: '#e2e8f0' }}>{fmtN(avgSpread, 0)}bps</strong></div>}
        </div>
      </div>

      {/* controls */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-end', marginBottom: 12 }}>
        <div>
          <span style={lbl}>Coupon type</span>
          <div style={{ display: 'flex', gap: 4 }}>
            {TYPES.map(t => (
              <button key={t.key} onClick={() => setTypeKey(t.key)}
                style={{ ...selStyle, fontWeight: 700, background: typeKey === t.key ? '#1d4ed8' : '#0b1220', borderColor: typeKey === t.key ? '#2563eb' : '#334155', color: typeKey === t.key ? '#fff' : '#94a3b8' }}>
                {t.label}
              </button>
            ))}
          </div>
        </div>
        <div>
          <span style={lbl}>Issuer</span>
          <select value={issuer} onChange={e => setIssuer(e.target.value)} style={{ ...selStyle, minWidth: 220 }}>
            <option value="All">All issuers ({issuers.length})</option>
            {issuers.map(i => <option key={i} value={i}>{i}</option>)}
          </select>
        </div>
        <div>
          <span style={lbl}>Traded within</span>
          <div style={{ display: 'flex', gap: 4 }}>
            {RECENCY.map(r => (
              <button key={r.key} onClick={() => setRecency(r.key)}
                style={{ ...selStyle, fontWeight: 700, padding: '7px 11px', background: recency === r.key ? '#1d4ed8' : '#0b1220', borderColor: recency === r.key ? '#2563eb' : '#334155', color: recency === r.key ? '#fff' : '#94a3b8' }}>
                {r.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* chart (Fixed & CPI) or note (Variable) */}
      {isCurve ? (
        <div style={{ ...card, padding: '14px 10px 6px', marginBottom: 14 }}>
          <div style={{ fontSize: 12, color: '#94a3b8', margin: '0 0 6px 8px' }}>
            {typeKey === 'CPI' ? 'Inflation-linked bonds on the SA real-yield (I-bond) curve' : 'Fixed-rate bonds on the SA nominal government yield curve'} — dot height above the line = credit spread
          </div>
          {corpPoints.length === 0 ? (
            <div style={{ color: '#64748b', fontSize: 13, padding: 24, textAlign: 'center' }}>No bonds match these filters.</div>
          ) : (
            <ResponsiveContainer width="100%" height={420}>
              <ComposedChart margin={{ top: 8, right: 20, bottom: 28, left: 4 }}>
                <CartesianGrid stroke="#1e293b" />
                <XAxis type="number" dataKey="x" name="Maturity" unit="y"
                  domain={[0, dataMax => Math.ceil(dataMax)]} allowDecimals={false} tickFormatter={v => Math.round(v)}
                  tick={{ fill: '#94a3b8', fontSize: 11 }} stroke="#334155"
                  label={{ value: 'Years to maturity', position: 'insideBottom', offset: -16, fill: '#94a3b8', fontSize: 12 }} />
                <YAxis type="number" tick={{ fill: '#94a3b8', fontSize: 11 }} stroke="#334155"
                  domain={['auto', 'auto']} tickFormatter={v => v.toFixed(1)}
                  label={{ value: yieldLabel, angle: -90, position: 'insideLeft', fill: '#94a3b8', fontSize: 12 }} />
                <Tooltip content={<CurveTip />} />
                <Legend verticalAlign="top" height={28} wrapperStyle={{ fontSize: 12, color: '#94a3b8' }} />
                <Line data={curveData} dataKey="gov" name={typeKey === 'CPI' ? 'SA real-yield curve' : 'SA govt curve'}
                  stroke="#f59e0b" strokeWidth={2} dot={{ r: 2, fill: '#f59e0b' }} isAnimationActive={false} />
                <Scatter data={corpPoints} dataKey="y" name={`${TYPES.find(t => t.key === typeKey).label} bonds`}
                  fill={ACCENT} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>
      ) : (
        <div style={{ ...card, padding: '12px 14px', marginBottom: 14, fontSize: 12.5, color: '#cbd5e1', lineHeight: 1.6 }}>
          <strong style={{ color: '#f1f5f9' }}>Variable (floating-rate) notes</strong> reset their coupon off 3-month JIBAR, so they don’t sit on a fixed yield curve — the meaningful number is the margin over JIBAR, not a yield. The list below is filtered by your issuer and trade-recency choices.
        </div>
      )}

      {/* detail table */}
      <div style={{ ...card, overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 820 }}>
          <thead>
            <tr>
              <th style={{ ...th, textAlign: 'left' }}>Code</th>
              <th style={{ ...th, textAlign: 'left' }}>Issuer</th>
              <th style={{ ...th, textAlign: 'right' }}>Maturity (y)</th>
              <th style={{ ...th, textAlign: 'right' }}>Coupon</th>
              <th style={{ ...th, textAlign: 'right' }}>Spread</th>
              {isCurve && <th style={{ ...th, textAlign: 'right' }}>{typeKey === 'CPI' ? 'Real yield' : 'Yield'}</th>}
              <th style={{ ...th, textAlign: 'left' }}>Rating</th>
              <th style={{ ...th, textAlign: 'left' }}>Sector</th>
              <th style={{ ...th, textAlign: 'left' }}>Last traded</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td style={td({ color: '#64748b' })} colSpan={isCurve ? 9 : 8}>No bonds match these filters.</td></tr>
            ) : rows.map(r => (
              <tr key={r.bond_code}>
                <td style={td({ fontWeight: 700, color: ACCENT })}>{r.bond_code}</td>
                <td style={td({ color: '#cbd5e1' })}>{r.issuer || '—'}{r.features && r.features !== '-' && <span style={{ color: '#64748b', fontSize: 11 }}> · {r.features}</span>}</td>
                <td style={td({ textAlign: 'right' })}>{fmtN(r.ttm, 1)}</td>
                <td style={td({ textAlign: 'right' })}>{fmtN(r.coupon)}%</td>
                <td style={td({ textAlign: 'right', color: r.sp != null ? '#e2e8f0' : '#475569' })}>{r.sp != null ? `${fmtN(r.sp, 0)}bps` : '—'}</td>
                {isCurve && <td style={td({ textAlign: 'right', fontWeight: 700, color: r.yld != null ? '#4ade80' : '#475569' })}>{r.yld != null ? `${fmtN(r.yld)}%` : '—'}</td>}
                <td style={td({ color: '#94a3b8', fontSize: 12 })}>{r.rating || '—'}</td>
                <td style={td({ color: '#94a3b8', fontSize: 12 })}>{r.sector || '—'}</td>
                <td style={td({ color: daysSince(r.last_trade_date) > 92 ? '#f59e0b' : '#94a3b8', fontSize: 12 })} title={daysSince(r.last_trade_date) > 92 ? 'Not traded in the last 3 months — price/spread may be stale' : ''}>{fmtDate(r.last_trade_date)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p style={{ fontSize: 11, color: '#64748b', marginTop: 10, lineHeight: 1.5 }}>
        <strong style={{ color: '#94a3b8' }}>How the yield is built.</strong> Standard Bank quotes each bond as a <strong>spread to govi</strong> (bps over the government curve). A fixed bond’s yield here = the SA {typeKey === 'CPI' ? 'real-yield' : 'nominal'} curve at that maturity (from Bloomberg R-bond{typeKey === 'CPI' ? '/I-bond' : ''} yields) + its spread, so the dots sit above the government line by exactly their credit spread. Spreads only update on days a bond trades, so an untraded bond carries its <strong>last observed spread</strong> forward; the “last traded” date (amber if &gt;3 months) tells you how fresh it is.
      </p>
    </div>
  );
}
