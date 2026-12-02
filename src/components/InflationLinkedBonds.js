import React, { useState, useEffect, useMemo } from 'react';
import {
  ComposedChart, Area, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, ReferenceDot,
} from 'recharts';
import ResizableChart from './ResizableChart';
import { loadYieldCurveInterpolated } from '../utils/supabase';
import styles from './InflationLinkedBonds.module.css';
import { useYAxisBounds, flatY } from './useYAxisBounds';
import { fmtTenor } from './axisFormat';

const DAY = 86400000;
const CMP_KEY = 'ilbCurveCompareDate';

// Relative comparison presets (days back from the latest available date)
const PRESETS = [
  { label: '1W', days: 7 },   { label: '1M', days: 30 },
  { label: '3M', days: 91 },  { label: '6M', days: 182 },
  { label: '1Y', days: 365 }, { label: '2Y', days: 730 },
  { label: '5Y', days: 1825 },
];

const fmtDate = (d) => d ? d.toLocaleDateString('en-ZA', { day: '2-digit', month: 'short', year: 'numeric' }) : '';
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Monotone cubic (Fritsch–Carlson) interpolator — smooth like the live curve but
// never overshoots between the sparse real-yield knots. Returns null outside the
// knot range so a historical line doesn't extrapolate wildly.
function makeInterp(pts) {
  const n = pts.length;
  if (n === 0) return () => null;
  if (n === 1) { const { x, y } = pts[0]; return (q) => (q === x ? y : null); }
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const h = [], d = [];
  for (let i = 0; i < n - 1; i++) { h[i] = xs[i + 1] - xs[i]; d[i] = (ys[i + 1] - ys[i]) / h[i]; }
  const m = new Array(n);
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) m[i] = 0;
    else { const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1]; m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]); }
  }
  return (q) => {
    if (q < xs[0] || q > xs[n - 1]) return null;
    let i = n - 2;
    for (let j = 0; j < n - 1; j++) { if (q <= xs[j + 1]) { i = j; break; } }
    const t = (q - xs[i]) / h[i], t2 = t * t, t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
    return h00 * ys[i] + h10 * h[i] * m[i] + h01 * ys[i + 1] + h11 * h[i] * m[i + 1];
  };
}

// Build knot points {x: years-to-maturity, y: yield} for one date, from the same
// benchmark bonds the live curve uses, reading each bond's yield out of bond_data.
function knotPts(defs, bondRow, refDate) {
  const pts = [];
  for (const k of defs) {
    const y = Number(bondRow[k.bond]);
    if (!isFinite(y) || y <= 0 || y > 40) continue;
    const ytm = (new Date(k.maturity_date) - refDate) / (365.25 * DAY);
    if (ytm > 0) pts.push({ x: ytm, y });
  }
  pts.sort((a, b) => a.x - b.x);
  return pts.filter((p, i) => i === 0 || p.x !== pts[i - 1].x);
}

const CustomTooltip = ({ active, payload, cmpDate }) => {
  if (!active || !payload?.length) return null;
  const d = payload[0]?.payload;
  if (!d) return null;
  return (
    <div className={styles.tooltip}>
      <p className={styles.tooltipDate}>{d.maturity_date} ({d.years_to_maturity}y)</p>
      {d.nominal_yield != null && (
        <p style={{ color: '#4ade80', margin: '2px 0', fontSize: 13 }}>
          Nominal: <strong>{Number(d.nominal_yield).toFixed(2)}%</strong>
          {d.nominal_bond ? ` (${d.nominal_bond})` : ''}
        </p>
      )}
      {d.real_yield != null && (
        <p style={{ color: '#2dd4bf', margin: '2px 0', fontSize: 13 }}>
          Real: <strong>{Number(d.real_yield).toFixed(2)}%</strong>
          {d.real_bond ? ` (${d.real_bond})` : ''}
        </p>
      )}
      {d.implied_inflation != null && (
        <p style={{ color: '#94a3b8', margin: '2px 0', fontSize: 13 }}>
          Implied Inflation: <strong>{Number(d.implied_inflation).toFixed(2)}%</strong>
        </p>
      )}
      {cmpDate && (d.cmp_nominal != null || d.cmp_real != null) && (
        <>
          <p style={{ color: '#64748b', margin: '6px 0 2px', fontSize: 11, borderTop: '1px solid #334155', paddingTop: 4 }}>{fmtDate(cmpDate)}</p>
          {d.cmp_nominal != null && (
            <p style={{ color: '#86efac', margin: '2px 0', fontSize: 12 }}>
              Nominal: <strong>{Number(d.cmp_nominal).toFixed(2)}%</strong>
              {d.nominal_yield != null ? <span style={{ color: '#64748b' }}> ({d.nominal_yield - d.cmp_nominal >= 0 ? '+' : ''}{((d.nominal_yield - d.cmp_nominal) * 100).toFixed(0)}bp)</span> : ''}
            </p>
          )}
          {d.cmp_real != null && (
            <p style={{ color: '#5eead4', margin: '2px 0', fontSize: 12 }}>
              Real: <strong>{Number(d.cmp_real).toFixed(2)}%</strong>
              {d.real_yield != null ? <span style={{ color: '#64748b' }}> ({d.real_yield - d.cmp_real >= 0 ? '+' : ''}{((d.real_yield - d.cmp_real) * 100).toFixed(0)}bp)</span> : ''}
            </p>
          )}
        </>
      )}
    </div>
  );
};

export default function InflationLinkedBonds({ data }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [compareDate, setCompareDate] = useState(() => {
    try { return localStorage.getItem(CMP_KEY) || ''; } catch { return ''; }
  });

  useEffect(() => {
    loadYieldCurveInterpolated()
      .then(data => {
        setRows(data.map(r => ({
          ...r,
          years_to_maturity: Number(r.years_to_maturity),
          nominal_yield:     r.nominal_yield     != null ? Number(r.nominal_yield)     : null,
          real_yield:        r.real_yield        != null ? Number(r.real_yield)        : null,
          implied_inflation: r.implied_inflation != null ? Number(r.implied_inflation) : null,
        })));
      })
      .catch(e => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    try { compareDate ? localStorage.setItem(CMP_KEY, compareDate) : localStorage.removeItem(CMP_KEY); } catch {}
  }, [compareDate]);

  // The benchmark bonds that define the live curve — reused to rebuild any past date.
  const { nomDefs, realDefs } = useMemo(() => ({
    nomDefs:  rows.filter(r => r.is_nominal_knot && r.nominal_bond).map(r => ({ bond: r.nominal_bond, maturity_date: r.maturity_date })),
    realDefs: rows.filter(r => r.is_real_knot && r.real_bond).map(r => ({ bond: r.real_bond, maturity_date: r.maturity_date })),
  }), [rows]);

  const dataRows = useMemo(() => data?.dataRows || [], [data]);
  const latestDate = useMemo(() => dataRows.reduce((m, r) => (!m || r.date > m ? r.date : m), null), [dataRows]);

  // Resolve the chosen date to the nearest trading day actually in bond_data.
  const cmpRow = useMemo(() => {
    if (!compareDate || !dataRows.length) return null;
    const t = new Date(compareDate).getTime();
    let best = null, bestDiff = Infinity;
    for (const r of dataRows) { const diff = Math.abs(r.date.getTime() - t); if (diff < bestDiff) { bestDiff = diff; best = r; } }
    return best;
  }, [compareDate, dataRows]);

  // Interpolators for the comparison date, built from the same knot bonds.
  const cmp = useMemo(() => {
    if (!cmpRow) return null;
    const fN = makeInterp(knotPts(nomDefs, cmpRow, cmpRow.date));
    const fR = makeInterp(knotPts(realDefs, cmpRow, cmpRow.date));
    return { fN, fR, date: cmpRow.date };
  }, [cmpRow, nomDefs, realDefs]);

  // Live grid + comparison values sampled at the same tenors.
  const chartRows = useMemo(() => {
    if (!cmp) return rows;
    return rows.map(r => {
      const cn = cmp.fN(r.years_to_maturity);
      const cr = cmp.fR(r.years_to_maturity);
      return { ...r, cmp_nominal: cn != null ? cn : null, cmp_real: cr != null ? cr : null };
    });
  }, [rows, cmp]);

  const yb = useYAxisBounds('Y-axis', flatY(chartRows, undefined, ['implied_inflation', 'nominal_yield', 'real_yield', 'cmp_nominal', 'cmp_real']).concat([0]));

  const setPreset = (days) => {
    if (!latestDate) return;
    setCompareDate(iso(new Date(latestDate.getTime() - days * DAY)));
  };

  if (loading) return <p className={styles.msg}>Loading yield curve…</p>;
  if (error)   return <p className={styles.msg} style={{ color: '#f87171' }}>Error: {error}</p>;
  if (!rows.length) return <p className={styles.msg}>No data available.</p>;

  const knots = rows.filter(r => r.is_nominal_knot || r.is_real_knot);

  const ticks = [];
  for (let y = 2; y <= 28; y += 2) {
    const closest = rows.reduce((best, r) =>
      Math.abs(r.years_to_maturity - y) < Math.abs(best.years_to_maturity - y) ? r : best
    );
    if (Math.abs(closest.years_to_maturity - y) < 0.25) ticks.push(closest.years_to_maturity);
  }

  const pBtn = (on) => ({
    padding: '4px 9px', fontSize: 11, fontWeight: 700, borderRadius: 6, cursor: 'pointer',
    border: `1px solid ${on ? '#f59e0b' : '#334155'}`, background: on ? 'rgba(245,158,11,0.15)' : '#0b1220',
    color: on ? '#fbbf24' : '#94a3b8',
  });

  return (
    <div className={styles.card}>
      <div className={styles.header}>
        <h3 className={styles.title}>Inflation Linked Bonds — Yield Curve</h3>
        <div className={styles.legend}>
          <span className={styles.legendItem}>
            <span className={styles.dot} style={{ background: '#4ade80' }} /> Nominal yield
          </span>
          <span className={styles.legendItem}>
            <span className={styles.dot} style={{ background: '#2dd4bf' }} /> Real yield
          </span>
          <span className={styles.legendItem}>
            <span className={styles.dot} style={{ background: 'rgba(30,64,175,0.75)', borderRadius: 2 }} /> Implied inflation
          </span>
        </div>
      </div>

      {/* Compare to a previous date */}
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8, margin: '4px 0 2px' }}>
        <span style={{ fontSize: 12, color: '#94a3b8', fontWeight: 600 }}>Compare to:</span>
        {PRESETS.map(p => {
          const on = !!(cmp && latestDate && Math.abs(cmpRow.date.getTime() - (latestDate.getTime() - p.days * DAY)) < 4 * DAY);
          return <button key={p.label} style={pBtn(on)} onClick={() => setPreset(p.days)}>{p.label}</button>;
        })}
        <input
          type="date"
          value={compareDate}
          max={latestDate ? iso(latestDate) : undefined}
          onChange={e => setCompareDate(e.target.value)}
          style={{ padding: '4px 8px', fontSize: 12, borderRadius: 6, border: `1px solid ${cmp ? '#f59e0b' : '#334155'}`, background: '#0b1220', color: '#e2e8f0' }}
        />
        {cmp && (
          <>
            <span style={{ fontSize: 12, color: '#fbbf24' }}>● {fmtDate(cmp.date)} <span style={{ color: '#64748b' }}>(dashed)</span></span>
            <button style={{ ...pBtn(false), borderColor: '#334155' }} onClick={() => setCompareDate('')}>Clear</button>
          </>
        )}
      </div>

      {yb.Control}
      <ResizableChart width="100%" height={380}>
        <ComposedChart data={chartRows} margin={{ top: 16, right: 24, left: 0, bottom: 12 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />

          <XAxis
            dataKey="years_to_maturity"
            type="number"
            domain={['dataMin', 'dataMax']}
            ticks={ticks}
            tickFormatter={fmtTenor}
            tick={{ fill: '#64748b', fontSize: 10 }}
            label={{ value: 'Years to Maturity', position: 'insideBottom', offset: -4, fill: '#475569', fontSize: 11 }}
          />

          <YAxis
            domain={yb.domain}
            ticks={yb.ticks}
            interval={0}
            allowDataOverflow
            tick={{ fill: '#64748b', fontSize: 10 }}
            tickFormatter={v => `${v}%`}
            width={52}
          />

          <Tooltip content={<CustomTooltip cmpDate={cmp ? cmp.date : null} />} />

          {/* Implied inflation: filled area from 0 upward */}
          <Area
            type="monotone"
            dataKey="implied_inflation"
            name="Implied Inflation"
            fill="rgba(15,40,120,0.85)"
            stroke="none"
            isAnimationActive={false}
            connectNulls={true}
            legendType="none"
          />

          {/* Comparison-date lines (dashed, muted) */}
          {cmp && (
            <Line type="monotone" dataKey="cmp_nominal" name="Nominal (prev)" stroke="#4ade80" strokeWidth={1.5}
              strokeDasharray="5 4" strokeOpacity={0.65} dot={false} connectNulls={true} isAnimationActive={false} legendType="none" />
          )}
          {cmp && (
            <Line type="monotone" dataKey="cmp_real" name="Real (prev)" stroke="#2dd4bf" strokeWidth={1.5}
              strokeDasharray="5 4" strokeOpacity={0.65} dot={false} connectNulls={true} isAnimationActive={false} legendType="none" />
          )}

          {/* Live lines on top */}
          <Line
            type="monotone"
            dataKey="nominal_yield"
            name="Nominal"
            stroke="#4ade80"
            strokeWidth={2}
            dot={false}
            connectNulls={true}
            isAnimationActive={false}
            legendType="none"
          />
          <Line
            type="monotone"
            dataKey="real_yield"
            name="Real"
            stroke="#2dd4bf"
            strokeWidth={2}
            dot={false}
            connectNulls={true}
            isAnimationActive={false}
            legendType="none"
          />

          {knots.map(r => r.is_nominal_knot && r.nominal_yield != null && (
            <ReferenceDot
              key={`n-${r.maturity_date}`}
              x={r.years_to_maturity}
              y={r.nominal_yield}
              r={4}
              fill="#4ade80"
              stroke="#0f172a"
              strokeWidth={1}
            />
          ))}
          {knots.map(r => r.is_real_knot && r.real_yield != null && (
            <ReferenceDot
              key={`r-${r.maturity_date}`}
              x={r.years_to_maturity}
              y={r.real_yield}
              r={4}
              fill="#2dd4bf"
              stroke="#0f172a"
              strokeWidth={1}
            />
          ))}
        </ComposedChart>
      </ResizableChart>

      <p className={styles.note}>
        Dots mark actual bond maturities. Cubic spline interpolation between knot points.
        Real yield only shown where ILB bonds exist (from ~2028).
        {cmp ? ' Dashed lines rebuild the curve on the comparison date from the same benchmark bonds.' : ''}
      </p>
    </div>
  );
}
