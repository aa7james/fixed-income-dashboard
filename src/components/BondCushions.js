import React, { useMemo, useState, useEffect } from 'react';
import { ComposedChart, Line, Bar, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine, Legend } from 'recharts';
import ResizableChart from './ResizableChart';
import { YR_MS, bondPV, interp, breakevenReprice, curveAt, couponFV } from '../utils/bondMath';

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const cell = (x = {}) => ({ padding: '8px 10px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', ...x });
const fmtAxisDate = (ms) => new Date(ms).toLocaleDateString('en-ZA', { month: 'short', year: '2-digit' });

const DEFAULT_CUSH = ['R2030 Bond', 'R2032 Bond', 'R2035 Bond', 'R209 Bond', 'R2037 Bond', 'R2040 Bond', 'R2048 Bond'];
const CUSH_COLORS = ['#f97316', '#94a3b8', '#22c55e', '#eab308', '#ef4444', '#3b82f6', '#a855f7', '#14b8a6', '#ec4899', '#f59e0b', '#84cc16', '#06b6d4', '#fb7185', '#38bdf8'];
const tipBox = { background: '#0f172a', border: '1px solid #334155', borderRadius: 8, padding: '6px 10px', fontSize: 12, color: '#e2e8f0' };

const FanTip = ({ active, payload, label }) => (!active || !payload?.length) ? null : (
  <div style={tipBox}>
    <strong>{label > 0 ? '+' : ''}{label} bp parallel shift</strong>
    {payload.filter(p => p.value != null).sort((a, b) => b.value - a.value).map(p => (
      <div key={p.dataKey} style={{ color: p.stroke }}>{p.name}: <strong>{p.value >= 0 ? '+' : ''}{p.value.toFixed(2)}%</strong></div>
    ))}
  </div>
);
const CushHistTip = ({ active, payload, label }) => (!active || !payload?.length) ? null : (
  <div style={tipBox}>
    <strong>{new Date(label).toLocaleDateString('en-ZA', { month: 'short', year: 'numeric' })}</strong>
    {payload.filter(p => p.value != null).sort((a, b) => b.value - a.value).map(p => (
      <div key={p.dataKey} style={{ color: p.stroke }}>{p.name}: <strong>{p.value.toFixed(2)}%</strong></div>
    ))}
  </div>
);

const numIn = { width: 64, fontSize: 12, padding: '4px 6px', borderRadius: 8, border: '1px solid #334155', background: '#0f172a', color: '#e2e8f0' };

// Bond cushion / total-return scenario charts. Used both inside the SA Govt Bonds
// tab (with horizon/asOf/ytmOvr driven by the parent) and as a standalone Investment
// Pack item (packMode: config comes from packConfig, changes persist via onConfigChange).
export default function BondCushions({
  data, instruments, asOf, horizon: horizonProp, ytmOvr: ytmOvrProp,
  onTogglePack, isInPack, packMode = false, packConfig = null, onConfigChange = null,
}) {
  const cfg = packConfig || {};
  const allRows = useMemo(() => data?.dataRows || [], [data]);
  const maxISO = allRows.length ? iso(allRows[allRows.length - 1].date) : '';
  const minISO = allRows.length ? iso(allRows[0].date) : '';

  const effAsOf = asOf || cfg.asOf || maxISO;
  const latest = useMemo(() => {
    if (!allRows.length) return null;
    let row = allRows[0];
    for (const r of allRows) { if (iso(r.date) <= (effAsOf || maxISO)) row = r; else break; }
    return row;
  }, [allRows, effAsOf, maxISO]);

  // Horizon: driven by the parent when embedded; own control in pack mode.
  const showHorizonCtl = horizonProp == null;
  const [hzInternal, setHzInternal] = useState(() => packMode ? (cfg.horizon || 1) : (parseFloat(localStorage.getItem('saGovBondsHorizon')) || 1));
  const horizon = horizonProp != null ? horizonProp : hzInternal;
  const setHorizon = (v) => { setHzInternal(v); };

  const ytmOvr = ytmOvrProp || {};
  const hasOvr = (name) => { const v = ytmOvr[name]; return v != null && v !== '' && isFinite(Number(v)); };

  // --- settings (bonds, shift range, reinvestment, history view, bar axis) ---
  const view0 = useMemo(() => { try { return JSON.parse(localStorage.getItem('saGovBondsCushView')) || {}; } catch { return {}; } }, []);
  const [cushSel, setCushSel] = useState(() => {
    if (packMode) return Array.isArray(cfg.bonds) ? cfg.bonds : null;
    try { const s = JSON.parse(localStorage.getItem('saGovBondsCushSel')); return Array.isArray(s) ? s : null; } catch { return null; }
  });
  const [shiftMin, setShiftMin] = useState(() => packMode ? (cfg.shiftMin ?? '-100') : (localStorage.getItem('saGovBondsShiftMin') ?? '-100'));
  const [shiftMax, setShiftMax] = useState(() => packMode ? (cfg.shiftMax ?? '400') : (localStorage.getItem('saGovBondsShiftMax') ?? '400'));
  const [reinvest, setReinvest] = useState(() => packMode ? (cfg.reinvest ?? '7.10') : (localStorage.getItem('saGovBondsReinvest') ?? '7.10'));
  const [barYMin, setBarYMin] = useState(() => packMode ? (cfg.barYMin ?? '') : (view0.barYMin ?? ''));
  const [barYMax, setBarYMax] = useState(() => packMode ? (cfg.barYMax ?? '5') : (view0.barYMax ?? '5'));
  const [showCushHist, setShowCushHist] = useState(packMode ? (cfg.showHist ?? false) : false);
  const [cushFrom, setCushFrom] = useState(() => packMode ? (cfg.from ?? '') : (view0.from ?? ''));
  const [cushTo, setCushTo] = useState(() => packMode ? (cfg.to ?? '') : (view0.to ?? ''));
  const [cushYMin, setCushYMin] = useState(() => packMode ? (cfg.yMin ?? '') : (view0.yMin ?? ''));
  const [cushYMax, setCushYMax] = useState(() => packMode ? (cfg.yMax ?? '') : (view0.yMax ?? ''));

  // Persist: pack mode → pack config; embedded → localStorage (same keys as before).
  useEffect(() => {
    if (packMode) {
      onConfigChange?.({ bonds: cushSel, shiftMin, shiftMax, reinvest, barYMin, barYMax, showHist: showCushHist, from: cushFrom, to: cushTo, yMin: cushYMin, yMax: cushYMax, horizon: hzInternal });
    } else {
      try {
        if (cushSel != null) localStorage.setItem('saGovBondsCushSel', JSON.stringify(cushSel));
        localStorage.setItem('saGovBondsShiftMin', shiftMin);
        localStorage.setItem('saGovBondsShiftMax', shiftMax);
        localStorage.setItem('saGovBondsReinvest', reinvest);
        localStorage.setItem('saGovBondsHorizon', String(hzInternal));
        localStorage.setItem('saGovBondsCushView', JSON.stringify({ from: cushFrom, to: cushTo, yMin: cushYMin, yMax: cushYMax, barYMin, barYMax }));
      } catch { /* ignore */ }
    }
  }, [cushSel, shiftMin, shiftMax, reinvest, barYMin, barYMax, showCushHist, cushFrom, cushTo, cushYMin, cushYMax, hzInternal, packMode]); // eslint-disable-line react-hooks/exhaustive-deps

  const reinvRate = (() => { const v = parseFloat(reinvest); return (reinvest !== '' && isFinite(v) && v >= 0) ? v : 0; })();

  const cushUniverse = useMemo(() => {
    if (!latest || !instruments?.length) return [];
    const now = latest.date;
    return instruments
      .filter(i => i.category === 'Government Bonds' && i.coupon != null && i.maturity_date)
      .map(i => ({ name: i.name, label: i.display_label || i.name, N: (new Date(i.maturity_date) - now) / YR_MS }))
      .filter(o => o.N > 0).sort((a, b) => a.N - b.N);
  }, [latest, instruments]);
  const cushNames = useMemo(() => {
    const avail = new Set(cushUniverse.map(u => u.name));
    const base = cushSel == null ? DEFAULT_CUSH : cushSel;
    return base.filter(n => avail.has(n));
  }, [cushSel, cushUniverse]);
  const toggleCush = (name) => {
    const next = cushNames.includes(name) ? cushNames.filter(n => n !== name) : [...cushNames, name];
    setCushSel(next);
  };
  const cushColor = (name) => CUSH_COLORS[Math.max(0, cushNames.indexOf(name)) % CUSH_COLORS.length];

  const cushData = useMemo(() => {
    if (!latest || !instruments?.length || !cushNames.length) return [];
    const now = latest.date, H = horizon;
    const curve = instruments
      .filter(i => i.category === 'Government Bonds' && i.coupon != null && i.maturity_date
        && latest[i.name] != null && Number(latest[i.name]) > 0.5 && Number(latest[i.name]) < 40)
      .map(i => ({ N: (new Date(i.maturity_date) - now) / YR_MS, y: hasOvr(i.name) ? Number(ytmOvr[i.name]) : Number(latest[i.name]) }))
      .filter(p => p.N > 0).sort((a, b) => a.N - b.N);
    const out = [];
    for (const name of cushNames) {
      const i = instruments.find(x => x.name === name);
      if (!i) continue;
      const yv = hasOvr(name) ? Number(ytmOvr[name]) : Number(latest[name]);
      if (!(yv > 0.5 && yv < 40)) continue;
      const N = (new Date(i.maturity_date) - now) / YR_MS;
      if (N <= H + 0.02) continue;
      const c = Number(i.coupon) * 100;
      const spread = yv - interp(curve, N);
      const yRoll = interp(curve, N - H) + spread;
      const price = bondPV(yv, N, c);
      const couponRet = (couponFV(c, H, reinvRate) / price) * 100;
      const cushBps = breakevenReprice(yRoll, N, c, couponRet, price, 0, H);
      out.push({ name, label: i.display_label || i.name, c, N, ytm: yv, yRoll, price, couponRet,
        horizonYield: yRoll, cushion: cushBps / 100, beYield: yRoll + cushBps / 100 });
    }
    return out.sort((a, b) => a.N - b.N);
  }, [latest, instruments, cushNames, horizon, ytmOvr, reinvRate]); // eslint-disable-line react-hooks/exhaustive-deps

  const { fanData, fanTicks } = useMemo(() => {
    if (!cushData.length) return { fanData: [], fanTicks: undefined };
    const lo = parseFloat(shiftMin), hi = parseFloat(shiftMax);
    if (!isFinite(lo) || !isFinite(hi) || hi <= lo) return { fanData: [], fanTicks: undefined };
    const xs = [], ticks = [];
    const first = Math.ceil(lo / 50) * 50;
    if (lo < first - 1e-9) xs.push(lo);
    for (let v = first; v <= hi + 1e-9; v += 50) { xs.push(v); ticks.push(v); }
    if (xs[xs.length - 1] < hi - 1e-9) xs.push(hi);
    const out = xs.map(dyBps => {
      const row = { shift: Math.round(dyBps) };
      for (const b of cushData) {
        row[b.name] = +(b.couponRet + (bondPV(b.yRoll + dyBps / 100, b.N - horizon, b.c) / b.price - 1) * 100).toFixed(3);
      }
      return row;
    });
    return { fanData: out, fanTicks: ticks.map(v => Math.round(v)) };
  }, [cushData, shiftMin, shiftMax, horizon]);

  const cushBars = useMemo(() => cushData.map(b => ({ name: b.name, label: b.label, cushion: +b.cushion.toFixed(2) })).sort((a, b) => b.cushion - a.cushion), [cushData]);

  const cushHistory = useMemo(() => {
    if (!showCushHist || !instruments?.length || !allRows.length || !cushNames.length) return [];
    const H = horizon;
    const insts = cushNames.map(n => instruments.find(i => i.name === n)).filter(i => i && i.coupon != null && i.maturity_date);
    const fromMs = cushFrom ? new Date(cushFrom).getTime() : -Infinity;
    const toMs = cushTo ? new Date(cushTo).getTime() + 86400000 : Infinity;
    const winRows = allRows.filter(r => r.date.getTime() >= fromMs && r.date.getTime() <= toMs);
    const step = Math.max(1, Math.ceil(winRows.length / 400));
    const out = [];
    for (let idx = 0; idx < winRows.length; idx += step) {
      const r = winRows[idx], now = r.date;
      const curve = curveAt(instruments, r, now);
      if (curve.length < 2) continue;
      const point = { t: now.getTime() };
      for (const i of insts) {
        const v = r[i.name];
        if (v == null || !(Number(v) > 0.5 && Number(v) < 40)) continue;
        const yv = Number(v);
        const N = (new Date(i.maturity_date) - now) / YR_MS;
        if (N <= H + 0.02) continue;
        const c = Number(i.coupon) * 100;
        const spread = yv - interp(curve, N);
        const yRoll = interp(curve, N - H) + spread;
        const price = bondPV(yv, N, c);
        const couponRet = (couponFV(c, H, reinvRate) / price) * 100;
        point[i.name] = +(breakevenReprice(yRoll, N, c, couponRet, price, 0, H) / 100).toFixed(3);
      }
      out.push(point);
    }
    return out;
  }, [showCushHist, instruments, allRows, cushNames, horizon, cushFrom, cushTo, reinvRate]); // eslint-disable-line react-hooks/exhaustive-deps

  const hLbl = `${horizon} year${horizon === 1 ? '' : 's'}`;
  const dateStr = latest?.dateStr || '';
  const barDomain = [barYMin !== '' ? +barYMin : 0, barYMax !== '' ? +barYMax : 'auto'];

  if (!latest) return <div style={{ color: '#64748b', fontSize: 13 }}>No data available.</div>;

  return (
    <div style={packMode ? {} : { marginTop: 16, background: '#1e293b', border: '1px solid #334155', borderRadius: 12, padding: 16 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h3 style={{ fontSize: 15, fontWeight: 700, color: '#f1f5f9', margin: 0 }}>
            Bond cushions &amp; total-return scenarios <span style={{ color: '#64748b', fontWeight: 400 }}>· {hLbl} horizon · {dateStr}</span>
          </h3>
          <p style={{ fontSize: 12, color: '#64748b', margin: '2px 0 12px' }}>
            How far can yields rise over {hLbl} before each bond's total return hits zero — the <strong style={{ color: '#cbd5e1' }}>cushion</strong> (carry + roll-down, full reprice).
          </p>
        </div>
        {!packMode && onTogglePack && (
          <button onClick={() => onTogglePack('bond-cushions', { bonds: cushNames, horizon, shiftMin, shiftMax, reinvest, barYMin, barYMax, showHist: showCushHist, from: cushFrom, to: cushTo, yMin: cushYMin, yMax: cushYMax })}
            style={{ fontSize: 11, fontWeight: 600, padding: '4px 10px', borderRadius: 6, border: '1px solid #334155', background: isInPack ? '#14532d' : 'transparent', color: isInPack ? '#86efac' : '#64748b', cursor: 'pointer', whiteSpace: 'nowrap' }}>
            {isInPack ? '✓ In Pack' : '+ Add to Pack'}
          </button>
        )}
      </div>

      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
        <span style={{ fontSize: 12, color: '#94a3b8' }}>Bonds:</span>
        {cushUniverse.map(u => {
          const on = cushNames.includes(u.name);
          return (
            <button key={u.name} onClick={() => toggleCush(u.name)}
              style={{ fontSize: 12, padding: '4px 10px', borderRadius: 999, cursor: 'pointer', fontWeight: on ? 700 : 400,
                border: `1px solid ${on ? cushColor(u.name) : '#334155'}`, background: on ? cushColor(u.name) + '22' : '#0f172a', color: on ? cushColor(u.name) : '#94a3b8' }}>
              {u.label.replace(/ Bond$/, '')}
            </button>
          );
        })}
      </div>

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14 }}>
        {showHorizonCtl && (
          <>
            <span style={{ fontSize: 12, color: '#94a3b8' }}>Horizon:</span>
            {[1, 2, 3, 5].map(h => (
              <button key={h} onClick={() => setHorizon(h)}
                style={{ fontSize: 12, padding: '4px 10px', borderRadius: 8, cursor: 'pointer', fontWeight: horizon === h ? 700 : 400,
                  border: '1px solid #334155', background: horizon === h ? '#0ea5e9' : '#0f172a', color: horizon === h ? '#fff' : '#94a3b8' }}>{h}y</button>
            ))}
            <span style={{ width: 1, height: 18, background: '#334155', margin: '0 4px' }} />
          </>
        )}
        <span style={{ fontSize: 12, color: '#94a3b8' }}>Shift range (bps):</span>
        <input type="number" step="25" value={shiftMin} onChange={e => setShiftMin(e.target.value)} style={{ ...numIn, width: 70 }} />
        <span style={{ color: '#475569' }}>to</span>
        <input type="number" step="25" value={shiftMax} onChange={e => setShiftMax(e.target.value)} style={{ ...numIn, width: 70 }} />
        <span style={{ width: 1, height: 18, background: '#334155', margin: '0 4px' }} />
        <span style={{ fontSize: 12, color: '#94a3b8', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          Reinvest coupons at
          <input type="text" inputMode="decimal" value={reinvest}
            onChange={e => { const v = e.target.value; if (v === '' || /^[0-9]*\.?[0-9]*$/.test(v)) setReinvest(v); }}
            onFocus={e => e.target.select()} placeholder="off"
            style={{ width: 54, fontSize: 12, fontWeight: 700, padding: '4px 6px', borderRadius: 8, textAlign: 'right',
              border: `1px solid ${reinvest !== '' ? '#0e7490' : '#475569'}`, background: '#0f172a', color: reinvest !== '' ? '#22d3ee' : '#64748b' }} />
          <span>%</span>
          {reinvest !== '' && (
            <button onClick={() => setReinvest('')} title="Switch reinvestment off (0%)"
              style={{ fontSize: 13, lineHeight: 1, padding: '0 4px', borderRadius: 8, cursor: 'pointer', border: '1px solid #334155', background: 'transparent', color: '#f87171' }}>×</button>
          )}
        </span>
      </div>

      {cushData.length === 0 ? (
        <p style={{ fontSize: 12, color: '#64748b' }}>Tick one or more bonds that outlast the {hLbl} horizon.</p>
      ) : (
        <>
          <div style={{ overflowX: 'auto', marginBottom: 16 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, color: '#e2e8f0' }}>
              <thead>
                <tr style={{ color: '#94a3b8' }}>
                  <th style={{ padding: '8px 10px', textAlign: 'left' }}>Bond</th>
                  <th style={cell()}>Current yield</th>
                  <th style={cell()}>Horizon yield</th>
                  <th style={cell()}>BE yield</th>
                  <th style={cell()}>Cushion</th>
                </tr>
              </thead>
              <tbody>
                {cushData.map(b => (
                  <tr key={b.name} style={{ borderTop: '1px solid #0f172a' }}>
                    <td style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 600, color: cushColor(b.name) }}>{b.label.replace(/ Bond$/, '')}</td>
                    <td style={cell()}>{b.ytm.toFixed(1)}%</td>
                    <td style={cell({ color: '#94a3b8' })}>{b.horizonYield.toFixed(1)}%</td>
                    <td style={cell({ color: '#94a3b8' })}>{b.beYield.toFixed(1)}%</td>
                    <td style={cell({ fontWeight: 700, color: '#fbbf24' })}>{b.cushion.toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h4 style={{ fontSize: 13, fontWeight: 700, color: '#cbd5e1', margin: '4px 2px 8px' }}>Bond returns — parallel shift · {hLbl} horizon</h4>
          <ResizableChart height={360}>
            <ComposedChart data={fanData} margin={{ top: 10, right: 20, bottom: 24, left: 8 }}>
              <CartesianGrid stroke="#334155" strokeDasharray="3 3" />
              <XAxis dataKey="shift" type="number" reversed domain={['dataMin', 'dataMax']} ticks={fanTicks} interval={0} tick={{ fill: '#94a3b8', fontSize: 11 }} stroke="#475569"
                tickFormatter={v => `${v > 0 ? '+' : ''}${v}`} label={{ value: 'Parallel shift (bps)', position: 'insideBottom', offset: -12, fill: '#64748b', fontSize: 12 }} />
              <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} stroke="#475569" width={48} tickFormatter={v => `${v}%`}
                label={{ value: 'Total return %', angle: -90, position: 'insideLeft', fill: '#64748b', fontSize: 11 }} />
              <Tooltip content={<FanTip />} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <ReferenceLine y={0} stroke="#475569" />
              <ReferenceLine x={0} stroke="#475569" strokeDasharray="4 3" />
              {cushData.map(b => (
                <Line key={b.name} type="monotone" dataKey={b.name} name={b.label.replace(/ Bond$/, '')} stroke={cushColor(b.name)} strokeWidth={2} dot={false} isAnimationActive={false} />
              ))}
            </ComposedChart>
          </ResizableChart>

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, margin: '20px 2px 8px' }}>
            <h4 style={{ fontSize: 13, fontWeight: 700, color: '#cbd5e1', margin: 0 }}>SA bond cushions · {dateStr}</h4>
            <span style={{ fontSize: 12, color: '#94a3b8', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              Y-axis (%):
              <input type="number" step="0.5" placeholder="min" value={barYMin} onChange={e => setBarYMin(e.target.value)} style={numIn} />
              <span style={{ color: '#475569' }}>–</span>
              <input type="number" step="0.5" placeholder="max" value={barYMax} onChange={e => setBarYMax(e.target.value)} style={numIn} />
              {(barYMin !== '' || barYMax !== '') && (
                <button onClick={() => { setBarYMin(''); setBarYMax(''); }}
                  style={{ fontSize: 11, padding: '4px 8px', borderRadius: 8, cursor: 'pointer', border: '1px solid #334155', background: '#0f172a', color: '#94a3b8' }}>Reset</button>
              )}
            </span>
          </div>
          <ResizableChart height={300}>
            <ComposedChart data={cushBars} margin={{ top: 10, right: 20, bottom: 10, left: 8 }}>
              <CartesianGrid stroke="#334155" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="label" tick={{ fill: '#94a3b8', fontSize: 11 }} stroke="#475569" tickFormatter={v => v.replace(/ Bond$/, '')} />
              <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} stroke="#475569" width={48} tickFormatter={v => `${v}%`} allowDataOverflow domain={barDomain}
                label={{ value: '% cushion', angle: -90, position: 'insideLeft', fill: '#64748b', fontSize: 11 }} />
              <Tooltip cursor={{ fill: '#33415533' }} contentStyle={tipBox} formatter={(v) => [`${Number(v).toFixed(2)}%`, 'Cushion']} />
              <Bar dataKey="cushion" radius={[3, 3, 0, 0]}>
                {cushBars.map(b => <Cell key={b.name} fill={cushColor(b.name)} />)}
              </Bar>
            </ComposedChart>
          </ResizableChart>

          <div style={{ marginTop: 20, borderTop: '1px solid #334155', paddingTop: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <h4 style={{ fontSize: 13, fontWeight: 700, color: '#cbd5e1', margin: 0 }}>Cushion over time</h4>
              <button onClick={() => setShowCushHist(v => !v)}
                style={{ fontSize: 12, padding: '5px 12px', borderRadius: 8, cursor: 'pointer', border: '1px solid #334155', background: '#0f172a', color: '#94a3b8' }}>
                {showCushHist ? '▾ Minimise' : '▸ Show'}
              </button>
            </div>
            {showCushHist && (
              <div style={{ marginTop: 12 }}>
                <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
                  <span style={{ fontSize: 12, color: '#94a3b8', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    Period:
                    <input type="date" value={cushFrom} min={minISO} max={maxISO} onChange={e => setCushFrom(e.target.value)}
                      style={{ fontSize: 12, padding: '4px 6px', borderRadius: 8, border: '1px solid #334155', background: '#0f172a', color: '#e2e8f0' }} />
                    <span style={{ color: '#475569' }}>to</span>
                    <input type="date" value={cushTo} min={minISO} max={maxISO} onChange={e => setCushTo(e.target.value)}
                      style={{ fontSize: 12, padding: '4px 6px', borderRadius: 8, border: '1px solid #334155', background: '#0f172a', color: '#e2e8f0' }} />
                  </span>
                  {[['All', 0], ['10y', 10], ['5y', 5], ['2y', 2]].map(([lbl, yrs]) => (
                    <button key={lbl} onClick={() => { if (!yrs) { setCushFrom(''); setCushTo(''); } else { const d = new Date(allRows[allRows.length - 1].date); const t = iso(d); d.setFullYear(d.getFullYear() - yrs); setCushFrom(iso(d)); setCushTo(t); } }}
                      style={{ fontSize: 11, padding: '4px 10px', borderRadius: 8, cursor: 'pointer', border: '1px solid #334155', background: '#0f172a', color: '#94a3b8' }}>{lbl}</button>
                  ))}
                  <span style={{ fontSize: 12, color: '#4ade80', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    Y-axis (%):
                    <input type="number" step="0.5" placeholder="min" value={cushYMin} onChange={e => setCushYMin(e.target.value)} style={numIn} />
                    <span style={{ color: '#475569' }}>–</span>
                    <input type="number" step="0.5" placeholder="max" value={cushYMax} onChange={e => setCushYMax(e.target.value)} style={numIn} />
                  </span>
                  {(cushFrom || cushTo || cushYMin !== '' || cushYMax !== '') && (
                    <button onClick={() => { setCushFrom(''); setCushTo(''); setCushYMin(''); setCushYMax(''); }}
                      style={{ fontSize: 11, padding: '4px 10px', borderRadius: 8, cursor: 'pointer', border: '1px solid #334155', background: '#0f172a', color: '#94a3b8' }}>Reset</button>
                  )}
                  <span style={{ fontSize: 11, color: '#64748b' }}>blank = full / auto</span>
                </div>
                {cushHistory.length === 0 ? (
                  <p style={{ fontSize: 12, color: '#64748b' }}>Not enough history in this window at this horizon.</p>
                ) : (
                  <>
                    <ResizableChart height={340}>
                      <ComposedChart data={cushHistory} margin={{ top: 10, right: 16, bottom: 24, left: 8 }}>
                        <CartesianGrid stroke="#334155" strokeDasharray="3 3" />
                        <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={fmtAxisDate} tick={{ fill: '#94a3b8', fontSize: 11 }} stroke="#475569" minTickGap={40} />
                        <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} stroke="#475569" width={48} tickFormatter={v => `${v}%`} allowDataOverflow
                          domain={[cushYMin !== '' ? +cushYMin : 'auto', cushYMax !== '' ? +cushYMax : 'auto']}
                          label={{ value: '% cushion', angle: -90, position: 'insideLeft', fill: '#64748b', fontSize: 11 }} />
                        <Tooltip content={<CushHistTip />} />
                        <Legend wrapperStyle={{ fontSize: 12 }} />
                        {cushData.map(b => (
                          <Line key={b.name} type="monotone" dataKey={b.name} name={b.label.replace(/ Bond$/, '')} stroke={cushColor(b.name)} strokeWidth={1.8} dot={false} connectNulls isAnimationActive={false} />
                        ))}
                      </ComposedChart>
                    </ResizableChart>
                    <p style={{ fontSize: 11, color: '#475569', margin: '8px 2px 0' }}>Each bond's cushion (yield rise to zero {hLbl} total return) on every sampled day in the chosen window. Uses each day's actual YTMs.</p>
                  </>
                )}
              </div>
            )}
          </div>
        </>
      )}

      <p style={{ fontSize: 11, color: '#475569', margin: '14px 2px 0', lineHeight: 1.4 }}>
        <strong style={{ color: '#e2e8f0' }}>Cushion</strong> = the parallel yield rise at which the {hLbl} total return (carry + roll-down, full semi-annual reprice) falls to <strong>zero</strong> — i.e. <strong>BE yield − Horizon yield</strong>. <strong>Horizon yield</strong> = the bond rolled {hLbl} down today's curve (keeping its spread). Coupons are reinvested at {reinvest !== '' ? <strong style={{ color: '#22d3ee' }}>{reinvRate.toFixed(2)}%</strong> : <strong>0% (off)</strong>}. Uses the editable YTMs from the SA Govt Bonds table and the current horizon.
      </p>
    </div>
  );
}
