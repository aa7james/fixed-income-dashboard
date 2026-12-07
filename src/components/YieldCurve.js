import React, { useState, useMemo, useEffect } from 'react';
import InflationLinkedBonds from './InflationLinkedBonds';
import YieldDrivers from './YieldDrivers';
import USYieldCurve from './USYieldCurve';
import USInflationLinked from './USInflationLinked';
import AddToPackButton from './AddToPackButton';
import { supabase } from '../utils/supabase';
import {
  ScatterChart, Scatter, XAxis, YAxis, CartesianGrid,
  Tooltip, Legend,
  BarChart, Bar, Cell, ReferenceLine, ReferenceDot, Label,
} from 'recharts';
import ResizableChart from './ResizableChart';
import { fmtTenor, tenorTicks } from './axisFormat';
import styles from './YieldCurve.module.css';

const CURVE_CATEGORIES = {
  'Swaps':            { color: '#38bdf8', defaultOn: true  },
  'Government Bonds': { color: '#4ade80', defaultOn: true  },
  'Inflation Linked': { color: '#facc15', defaultOn: false },
  'Fixed Rate NCDs':  { color: '#fb923c', defaultOn: false },
  'T-Bills':          { color: '#818cf8', defaultOn: false },
  'SOE / Corporate Bonds': { color: '#f472b6', defaultOn: false },
};

const SWAP_TENORS = {
  '1 Year SWAP': 1,  '2 Year SWAP': 2,  '3 Year SWAP': 3,
  '4 Year SWAP': 4,  '5 Year SWAP': 5,  '6 Year SWAP': 6,
  '7 Year SWAP': 7,  '8 Year SWAP': 8,  '9 Year SWAP': 9,
  '10 Year SWAP': 10, '12 Year SWAP': 12, '15 Year SWAP': 15,
  '20 Year SWAP': 20,
};

const NCD_TENORS = {
  '1m Fixed Rate NCD': 1/12,  '2m Fixed Rate NCD': 2/12,
  '3m Fixed Rate NCD': 3/12,  '4m Fixed Rate NCD': 4/12,
  '5m Fixed Rate NCD': 5/12,  '6m Fixed Rate NCD': 6/12,
  '7m Fixed Rate NCD': 7/12,  '8m Fixed Rate NCD': 8/12,
  '9m Fixed Rate NCD': 9/12,  '10m Fixed Rate NCD': 10/12,
  '11m Fixed Rate NCD': 11/12, '12m Fixed Rate NCD': 1,
  '2y Fixed Rate NCD': 2,      '3y Fixed Rate NCD2': 3,
};

const TBILL_TENORS = {
  '3m T-Bill': 0.25, '6m T-Bill': 0.5,
  '9m T-Bill': 0.75, '12m T-Bill': 1,
};

const TENOR_RANGES = [
  { label: 'Short Term',  max: 2,    description: '0 – 2 years' },
  { label: 'Medium Term', max: 10,   description: '0 – 10 years' },
  { label: 'Full Curve',  max: null, description: 'All maturities' },
];

const DATE_COLORS = ['#e2e8f0', '#fbbf24', '#a78bfa', '#f87171', '#34d399'];

// Relative comparison presets
const COMPARISON_PRESETS = [
  { label: '1W ago',  days: 7   },
  { label: '1M ago',  days: 30  },
  { label: '3M ago',  days: 91  },
  { label: '6M ago',  days: 182 },
  { label: '1Y ago',  days: 365 },
  { label: '2Y ago',  days: 730 },
  { label: '5Y ago',  days: 1825 },
];

const LS_KEY = 'yieldCurvePrefs';

function loadPrefs() {
  try { return JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch { return {}; }
}
function savePrefs(prefs) {
  try { localStorage.setItem(LS_KEY, JSON.stringify(prefs)); } catch {}
}

function yearsTo(refDate, isoStr) {
  return (new Date(isoStr) - refDate) / (365.25 * 24 * 3600 * 1000);
}

// Find the nearest available date in dataRows to a target date
function nearestDate(dataRows, targetDate) {
  if (!dataRows.length) return null;
  const target = targetDate.getTime();
  let best = null, bestDiff = Infinity;
  for (const row of dataRows) {
    const diff = Math.abs(row.date.getTime() - target);
    if (diff < bestDiff) { bestDiff = diff; best = row.dateStr; }
  }
  return best;
}

function buildPoints(catName, row, refDate, instruments) {
  if (!row) return [];
  const points = [];

  if (catName === 'Swaps') {
    for (const [col, tenor] of Object.entries(SWAP_TENORS)) {
      const y = row[col];
      if (y == null) continue;
      points.push({ x: tenor, y: +y.toFixed(4), label: `${tenor}Y`, name: col });
    }
  } else if (catName === 'Fixed Rate NCDs') {
    for (const [col, tenor] of Object.entries(NCD_TENORS)) {
      const y = row[col];
      if (y == null) continue;
      const months = Math.round(tenor * 12);
      points.push({ x: +tenor.toFixed(4), y: +y.toFixed(4), label: months < 12 ? `${months}m` : `${tenor}y`, name: col });
    }
  } else if (catName === 'T-Bills') {
    for (const [col, tenor] of Object.entries(TBILL_TENORS)) {
      const y = row[col];
      if (y == null) continue;
      points.push({ x: tenor, y: +y.toFixed(4), label: `${Math.round(tenor * 12)}m`, name: col });
    }
  } else {
    const catInstruments = instruments.filter(i => i.category === catName && i.maturity_date);
    for (const inst of catInstruments) {
      const y = row[inst.name];
      if (y == null) continue;
      const x = yearsTo(refDate, inst.maturity_date);
      if (x <= 0) continue;
      points.push({ x: +x.toFixed(2), y: +y.toFixed(4), label: inst.display_label || inst.name, name: inst.name, coupon: inst.coupon, maturity: inst.maturity_date, meta: bondMeta(inst.name) });
    }
    points.sort((a, b) => a.x - b.x);
  }

  return points;
}

// Issuer / credit description for a bond, derived from its JSE code prefix so it
// also covers any future same-issuer bonds. Returns null for govies (R-bonds),
// which keeps their tooltip simple.
function bondMeta(code) {
  const c = (code || '').toUpperCase();
  const mk = (issuer, sector, backing, blurb) => ({ issuer, sector, backing, blurb });
  if (/^ES/.test(c))   return mk('Eskom Holdings SOC', 'Power utility', 'State-owned enterprise', "SA's state-owned electricity utility — generates & transmits most of the country's power.");
  if (/^(EL|ECN)/.test(c)) return mk('Eskom Holdings SOC', 'Power utility', 'State-owned (inflation-linked)', "SA's state-owned electricity utility — this is a CPI-linked note.");
  if (/^TNFG/.test(c)) return mk('Transnet SOC', 'Freight transport', 'Government guaranteed', 'State-owned freight rail, ports & pipelines operator — floating-rate note.');
  if (/^TNG/.test(c))  return mk('Transnet SOC', 'Freight transport', 'Government guaranteed', 'State-owned freight rail, ports & pipelines operator.');
  if (/^TN/.test(c))   return mk('Transnet SOC', 'Freight transport', 'Govt-owned, no guarantee', 'State-owned freight rail, ports & pipelines operator.');
  if (/^HWAY/.test(c)) return mk('SANRAL', 'Toll roads', 'Government guaranteed', 'State roads agency — Gauteng toll-road programme bonds.');
  if (/^NRA/.test(c))  return mk('SANRAL', 'National roads', 'Govt-owned, no guarantee', 'State roads agency — builds & maintains the national highway network.');
  if (/^FR/.test(c))   return mk('FirstRand Bank', 'Bank', 'Bank — senior unsecured', "One of SA's big-four banks (FNB & RMB) — senior unsecured debt.");
  return null;
}

const backingColor = (b) => {
  const s = (b || '').toLowerCase();
  if (s.includes('no guarantee')) return '#fbbf24';
  if (s.includes('guaranteed')) return '#4ade80';
  if (s.includes('bank')) return '#38bdf8';
  return '#94a3b8';
};

const CustomTooltip = ({ active, payload }) => {
  if (!active || !payload?.length) return null;
  const d = payload[0]?.payload;
  if (!d) return null;
  const m = d.meta;
  const cpn = d.coupon != null && d.coupon !== '' ? `${(Number(d.coupon) * 100).toFixed(2)}% coupon` : null;
  const matYr = d.maturity ? new Date(d.maturity).getFullYear() : null;
  return (
    <div className={styles.tooltip} style={{ maxWidth: 250 }}>
      <p className={styles.tooltipLabel}>{d.label}{m?.issuer ? ` · ${m.issuer}` : ''}</p>
      <p className={styles.tooltipTenor}>
        {d.x < 1 ? `${Math.round(d.x * 12)}m` : `${d.x.toFixed(1)}y`}{matYr ? ` · matures ${matYr}` : ''}
      </p>
      <p className={styles.tooltipYield}>{d.y.toFixed(2)}%</p>
      {m && (
        <div style={{ marginTop: 6, paddingTop: 6, borderTop: '1px solid rgba(148,163,184,0.25)' }}>
          <p style={{ margin: '0 0 3px', fontSize: 11, color: '#cbd5e1' }}>
            {[cpn, m.sector].filter(Boolean).join(' · ')}
          </p>
          {m.backing && (
            <p style={{ margin: '0 0 3px', fontSize: 11, fontWeight: 700, color: backingColor(m.backing) }}>
              {m.backing}
            </p>
          )}
          {m.blurb && <p style={{ margin: 0, fontSize: 10.5, color: '#94a3b8', lineHeight: 1.45 }}>{m.blurb}</p>}
        </div>
      )}
    </div>
  );
};

const CustomDot = (props) => {
  const { cx, cy, fill, payload } = props;
  if (!cx || !cy) return null;
  return (
    <g>
      <circle cx={cx} cy={cy} r={4} fill={fill} stroke="#0f172a" strokeWidth={1} />
      <text x={cx} y={cy - 9} textAnchor="middle" fill={fill} fontSize={9} fontWeight={600}>
        {payload?.label}
      </text>
    </g>
  );
};

const SpreadTooltip = ({ active, payload }) => {
  if (!active || !payload?.length) return null;
  const d = payload[0];
  const bps = d?.value;
  if (bps == null) return null;
  return (
    <div className={styles.tooltip}>
      <p className={styles.tooltipLabel}>{d.payload.label}</p>
      <p style={{ color: bps >= 0 ? '#f87171' : '#4ade80', fontWeight: 700, margin: 0 }}>
        {bps >= 0 ? '+' : ''}{bps.toFixed(1)} bps
      </p>
    </div>
  );
};


export default function YieldCurve({ data, instruments, packItems = [], onTogglePack, isInPack, packMode = false, packConfig = null, onConfigChange = null }) {
  const latest = data.dataRows[data.dataRows.length - 1];

  // Live 10y yields for the "Why are yields here?" panel labels.
  const live10y = useMemo(() => {
    if (!latest) return { sa10: null, us10: null };
    const pts = (instruments || [])
      .filter(i => i.category === 'Government Bonds' && i.maturity_date
        && latest[i.name] != null && Number(latest[i.name]) > 0.5 && Number(latest[i.name]) < 40)
      .map(i => ({ x: (new Date(i.maturity_date) - latest.date) / (365.25 * 24 * 3600 * 1000), y: Number(latest[i.name]) }))
      .filter(p => p.x > 0).sort((a, b) => a.x - b.x);
    let sa10 = null;
    if (pts.length) {
      if (10 <= pts[0].x) sa10 = pts[0].y;
      else if (10 >= pts[pts.length - 1].x) sa10 = pts[pts.length - 1].y;
      else for (let k = 1; k < pts.length; k++) {
        if (10 <= pts[k].x) { const a = pts[k - 1], b = pts[k]; sa10 = a.y + (10 - a.x) / (b.x - a.x) * (b.y - a.y); break; }
      }
    }
    const us = Number(latest['US 10Y Treasury'] ?? latest['US Generic 10 year']);
    const us10 = (isFinite(us) && us > 0.2 && us < 40) ? us : null;
    return { sa10, us10 };
  }, [latest, instruments]);

  const defaultCategories = Object.fromEntries(Object.entries(CURVE_CATEGORIES).map(([k, v]) => [k, v.defaultOn]));

  // Load saved prefs from localStorage
  const savedPrefs = useMemo(() => loadPrefs(), []);

  const initCategories = packMode && packConfig ? packConfig.activeCategories
    : (savedPrefs.activeCategories || defaultCategories);
  const initTenor = packMode && packConfig ? packConfig.tenorRange
    : (savedPrefs.tenorRange || 'Full Curve');
  const initPresets = packMode && packConfig ? (packConfig.selectedPresets || [])
    : (savedPrefs.selectedPresets || []);
  const initCompareDate = packMode && packConfig ? (packConfig.compareDate || '')
    : (savedPrefs.compareDate || '');

  const [activeCategories, setActiveCategories] = useState(initCategories);
  const [tenorRange, setTenorRange] = useState(initTenor);
  const [selectedPresets, setSelectedPresets] = useState(initPresets);
  const [compareDate, setCompareDate] = useState(initCompareDate); // specific date to compare against (ISO)

  const initShowCash = packMode && packConfig ? (packConfig.showCash !== false) : (savedPrefs.showCash !== false);
  const [showCash, setShowCash] = useState(initShowCash);

  // Manual reference levels (e.g. call yield) — stored in Supabase so everyone sees them
  const [markers, setMarkers] = useState([]);
  useEffect(() => {
    supabase.from('yield_curve_markers').select('*').order('created_at')
      .then(({ data: rows }) => setMarkers(rows || []))
      .catch(() => {});
  }, []);

  const addMarker = async () => {
    const today = new Date().toISOString().slice(0, 10);
    const { data: row } = await supabase.from('yield_curve_markers')
      .insert({ label: 'Call yield', value: 7.00, marker_date: today }).select().single();
    if (row) setMarkers(m => [...m, row]);
  };
  const updateMarkerLocal = (id, patch) => setMarkers(m => m.map(x => x.id === id ? { ...x, ...patch } : x));
  const saveMarker = (id) => {
    const mk = markers.find(x => x.id === id);
    if (!mk) return;
    supabase.from('yield_curve_markers')
      .update({ label: mk.label, value: Number(mk.value) || 0, marker_date: mk.marker_date || null })
      .eq('id', id).then(() => {});
  };
  const removeMarker = (id) => {
    setMarkers(m => m.filter(x => x.id !== id));
    supabase.from('yield_curve_markers').delete().eq('id', id).then(() => {});
  };

  // Resolve preset labels to actual dates dynamically
  const comparisonDates = useMemo(() => {
    if (!latest) return [];
    const latestMs = latest.date.getTime();
    return selectedPresets.map(label => {
      const preset = COMPARISON_PRESETS.find(p => p.label === label);
      if (!preset) return null;
      const target = new Date(latestMs - preset.days * 24 * 3600 * 1000);
      return nearestDate(data.dataRows, target);
    }).filter(Boolean);
  }, [selectedPresets, data.dataRows, latest]);

  // A specific calendar date to compare against, snapped to the nearest day we actually have.
  const compareDateResolved = useMemo(
    () => (compareDate ? nearestDate(data.dataRows, new Date(compareDate)) : null),
    [compareDate, data.dataRows]
  );

  // All comparison dates = the relative presets plus the specific date (if any).
  const allCompareDates = useMemo(() => {
    const arr = [...comparisonDates];
    if (compareDateResolved && !arr.includes(compareDateResolved)) arr.push(compareDateResolved);
    return arr;
  }, [comparisonDates, compareDateResolved]);

  const selectedDates = useMemo(() => {
    const dates = [latest?.dateStr, ...allCompareDates].filter(Boolean);
    return [...new Set(dates)];
  }, [latest, allCompareDates]);

  // Save prefs to localStorage whenever they change
  useEffect(() => {
    if (packMode) return;
    savePrefs({ activeCategories, tenorRange, selectedPresets, showCash, compareDate });
  }, [activeCategories, tenorRange, selectedPresets, showCash, compareDate, packMode]);

  // In pack mode, persist comparison changes back to the saved pack item.
  const persistPack = (patch) => { if (packMode && onConfigChange) onConfigChange(patch); };

  const togglePreset = (label) => {
    const next = selectedPresets.includes(label)
      ? selectedPresets.filter(p => p !== label)
      : [...selectedPresets.slice(0, 2), label];
    setSelectedPresets(next);
    persistPack({ selectedPresets: next });
  };
  // Pack mode: a single comparison at a time, so picking one swaps it (and clears any date).
  const choosePreset = (label) => {
    const next = (selectedPresets.length === 1 && selectedPresets[0] === label) ? [] : [label];
    setSelectedPresets(next);
    setCompareDate('');
    persistPack({ selectedPresets: next, compareDate: '' });
  };
  const changeCompareDate = (v) => {
    setCompareDate(v);
    if (packMode) { setSelectedPresets([]); persistPack({ compareDate: v, selectedPresets: [] }); }
    else persistPack({ compareDate: v });
  };

  const toggleCategory = (cat) => setActiveCategories(prev => ({ ...prev, [cat]: !prev[cat] }));
  const fmtDate = (s) => new Date(s).toLocaleDateString('en-ZA', { day: '2-digit', month: 'short', year: 'numeric' });

  const allSeries = useMemo(() => {
    const series = [];
    selectedDates.forEach((dateStr, di) => {
      const row = data.dataRows.find(r => r.dateStr === dateStr);
      const refDate = new Date(dateStr);
      const dateColor = DATE_COLORS[di % DATE_COLORS.length];
      Object.entries(CURVE_CATEGORIES).forEach(([catName, cfg]) => {
        if (!activeCategories[catName]) return;
        const points = buildPoints(catName, row, refDate, instruments);
        if (!points.length) return;
        series.push({
          key: `${catName}__${dateStr}`,
          catName,
          dateStr,
          color: selectedDates.length === 1 ? cfg.color : dateColor,
          stroke: cfg.color,
          data: points,
          label: selectedDates.length === 1 ? catName : `${catName} (${fmtDate(dateStr)})`,
        });
      });
    });
    return series;
  }, [selectedDates, activeCategories, data.dataRows, instruments]);

  const activeRange = TENOR_RANGES.find(r => r.label === tenorRange) || TENOR_RANGES[2];

  const filteredSeries = useMemo(() => {
    if (!activeRange.max) return allSeries;
    return allSeries.map(s => ({
      ...s,
      data: s.data.filter(p => p.x <= activeRange.max),
    })).filter(s => s.data.length > 0);
  }, [allSeries, activeRange]);

  const xDomain = useMemo(() => {
    if (activeRange.max) return [0, activeRange.max];
    const all = filteredSeries.flatMap(s => s.data.map(p => p.x));
    if (!all.length) return [0, 30];
    return [0, Math.ceil(Math.max(...all)) + 1];
  }, [filteredSeries, activeRange]);

  const [yMin, setYMin] = useState('');
  const [yMax, setYMax] = useState('');
  const yDomain = useMemo(() => {
    const all = filteredSeries.flatMap(s => s.data.map(p => p.y));
    const markerVals = markers.map(m => Number(m.value)).filter(v => !isNaN(v));
    const combined = [...all, ...markerVals];
    let autoLo = 0, autoHi = 15;
    if (combined.length) {
      const lo = Math.min(...combined), hi = Math.max(...combined);
      autoLo = Math.max(0, Math.floor((lo - 0.25) * 4) / 4); // round out to clean 0.25 gridlines
      autoHi = Math.ceil((hi + 0.25) * 4) / 4;
    }
    const useLo = yMin !== '' && !isNaN(+yMin) ? +yMin : autoLo;
    const useHi = yMax !== '' && !isNaN(+yMax) ? +yMax : autoHi;
    return [useLo, useHi];
  }, [filteredSeries, markers, yMin, yMax]);

  // Explicit, evenly-spaced gridlines/labels: 0.10% when zoomed in, else 0.25%
  // (0.50% as a safety for very wide ranges). Fixes ugly auto-chosen tick steps.
  const yTicks = useMemo(() => {
    const [lo, hi] = yDomain;
    const range = hi - lo;
    if (!(range > 0)) return undefined;
    let step = range <= 1.2 ? 0.10 : 0.25;
    if (range / step > 30) step = 0.5;
    const ticks = [];
    for (let v = Math.ceil((lo - 1e-9) / step) * step; v <= hi + 1e-9; v += step) ticks.push(+v.toFixed(2));
    return ticks;
  }, [yDomain]);

  // Spread chart data — compare latest vs first comparison date
  const spreadData = useMemo(() => {
    if (allCompareDates.length === 0 || !latest) return [];
    const compDateStr = allCompareDates[0];
    const currentRow = data.dataRows.find(r => r.dateStr === latest.dateStr);
    const compRow = data.dataRows.find(r => r.dateStr === compDateStr);
    if (!currentRow || !compRow) return [];

    const refDate = new Date(latest.dateStr);
    const bars = [];

    Object.entries(CURVE_CATEGORIES).forEach(([catName, cfg]) => {
      if (!activeCategories[catName]) return;
      const currentPoints = buildPoints(catName, currentRow, refDate, instruments);
      const compPoints = buildPoints(catName, compRow, refDate, instruments);
      const compMap = Object.fromEntries(compPoints.map(p => [p.name, p.y]));

      currentPoints.forEach(p => {
        const compY = compMap[p.name];
        if (compY == null) return;
        const bps = (p.y - compY) * 100;
        bars.push({ label: p.label, bps: +bps.toFixed(1), x: p.x, catColor: cfg.color });
      });
    });

    bars.sort((a, b) => a.x - b.x);
    return bars;
  }, [allCompareDates, latest, data.dataRows, activeCategories, instruments]);

  // Cash reference levels (MM/Call) are NOMINAL money-market rates — they only make sense
  // against a nominal curve, not against inflation-linked (real) yields. Hide them when the
  // only active category is Inflation Linked.
  const nominalActive = Object.keys(activeCategories).some(c => c !== 'Inflation Linked' && activeCategories[c]);
  const cashApplies = showCash && markers.length > 0 && nominalActive;

  return (
    <div>
      {!packMode && (
        <div className={styles.driversGutter}>
          <YieldDrivers sa10y={live10y.sa10} us10y={live10y.us10} />
        </div>
      )}
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <h2 className={styles.heading}>SA Fixed Income Yield Curve</h2>
          <p className={styles.sub}>Fixed-rate instruments only · Tenor vs Yield</p>
        </div>
        {!packMode && onTogglePack && (
          <button
            onClick={() => onTogglePack(`yield-curve-${Date.now()}`, {
              activeCategories,
              tenorRange,
              selectedPresets,
              showCash,
              compareDate,
            })}
            style={{ fontSize: 11, fontWeight: 600, padding: '4px 10px', borderRadius: 6, border: '1px solid #334155', background: 'transparent', color: '#64748b', cursor: 'pointer' }}
          >
            + Add to Pack
          </button>
        )}
      </div>

      {packMode && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', margin: '8px 0 4px' }}>
          <span style={{ fontSize: 11, color: '#64748b', marginRight: 2 }}>Compare vs:</span>
          {COMPARISON_PRESETS.map(preset => {
            const isOn = selectedPresets.includes(preset.label);
            const idx = selectedPresets.indexOf(preset.label);
            const color = isOn ? DATE_COLORS[(idx + 1) % DATE_COLORS.length] : undefined;
            return (
              <button key={preset.label} onClick={() => choosePreset(preset.label)}
                style={{ fontSize: 11, fontWeight: 600, padding: '3px 10px', borderRadius: 12, cursor: 'pointer',
                  border: `1px solid ${isOn ? color : '#334155'}`, background: isOn ? color + '22' : 'transparent', color: isOn ? color : '#64748b' }}>
                {preset.label}
              </button>
            );
          })}
          <span style={{ width: 1, height: 16, background: '#334155', margin: '0 2px' }} />
          <span style={{ fontSize: 11, color: '#64748b' }}>or date:</span>
          <input type="date" value={compareDate} min={data.dataRows[0]?.dateStr} max={latest?.dateStr}
            onChange={e => changeCompareDate(e.target.value)}
            style={{ fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 12, cursor: 'pointer',
              border: `1px solid ${compareDate ? '#fbbf24' : '#334155'}`, background: compareDate ? '#fbbf2422' : 'transparent', color: compareDate ? '#fbbf24' : '#94a3b8' }} />
          {compareDate && (
            <button onClick={() => changeCompareDate('')} title="Clear the specific date"
              style={{ fontSize: 13, lineHeight: 1, padding: '0 4px', borderRadius: 8, cursor: 'pointer', border: '1px solid #334155', background: 'transparent', color: '#f87171' }}>×</button>
          )}
        </div>
      )}

      {!packMode && (<>
        {/* Tenor range selector */}
        <div className={styles.categoryBar}>
          {TENOR_RANGES.map(r => (
            <button
              key={r.label}
              className={`${styles.catBtn} ${tenorRange === r.label ? styles.catBtnOn : ''}`}
              style={tenorRange === r.label ? { borderColor: '#94a3b8', color: '#e2e8f0', background: '#94a3b822' } : {}}
              onClick={() => setTenorRange(r.label)}
              title={r.description}
            >
              {r.label}
            </button>
          ))}
        </div>

        {/* Category toggles */}
        <div className={styles.categoryBar}>
          {Object.entries(CURVE_CATEGORIES).map(([cat, cfg]) => (
            <button
              key={cat}
              className={`${styles.catBtn} ${activeCategories[cat] ? styles.catBtnOn : ''}`}
              style={activeCategories[cat] ? { borderColor: cfg.color, color: cfg.color, background: cfg.color + '22' } : {}}
              onClick={() => toggleCategory(cat)}
            >
              {cat}
            </button>
          ))}
          <button
            className={`${styles.catBtn} ${showCash ? styles.catBtnOn : ''}`}
            style={showCash ? { borderColor: '#fbbf24', color: '#fbbf24', background: '#fbbf2422' } : {}}
            onClick={() => setShowCash(v => !v)}
            title="Manual reference levels (call yields etc.)"
          >
            Cash
          </button>
        </div>

        {/* Comparison date presets */}
        <div className={styles.dateRow}>
          <div className={styles.chips}>
            <span style={{ fontSize: 11, color: '#64748b', marginRight: 6, alignSelf: 'center' }}>Compare vs:</span>
            {COMPARISON_PRESETS.map(preset => {
              const isOn = selectedPresets.includes(preset.label);
              const idx = selectedPresets.indexOf(preset.label);
              const color = isOn ? DATE_COLORS[(idx + 1) % DATE_COLORS.length] : undefined;
              return (
                <button
                  key={preset.label}
                  onClick={() => togglePreset(preset.label)}
                  style={{
                    fontSize: 11, fontWeight: 600, padding: '3px 10px',
                    borderRadius: 12, cursor: 'pointer',
                    border: `1px solid ${isOn ? color : '#334155'}`,
                    background: isOn ? color + '22' : 'transparent',
                    color: isOn ? color : '#64748b',
                    transition: 'all 0.15s',
                  }}
                >
                  {preset.label}
                </button>
              );
            })}
            <span style={{ width: 1, height: 18, background: '#334155', margin: '0 4px', alignSelf: 'center' }} />
            <span style={{ fontSize: 11, color: '#64748b', alignSelf: 'center' }}>or date:</span>
            <input
              type="date"
              value={compareDate}
              min={data.dataRows[0]?.dateStr}
              max={latest?.dateStr}
              onChange={e => changeCompareDate(e.target.value)}
              title="Compare the curve against a specific date (snaps to the nearest day we have data for)"
              style={{
                fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 12, cursor: 'pointer',
                border: `1px solid ${compareDate ? DATE_COLORS[selectedDates.indexOf(compareDateResolved) % DATE_COLORS.length] : '#334155'}`,
                background: compareDate ? (DATE_COLORS[selectedDates.indexOf(compareDateResolved) % DATE_COLORS.length] + '22') : 'transparent',
                color: compareDate ? DATE_COLORS[selectedDates.indexOf(compareDateResolved) % DATE_COLORS.length] : '#94a3b8',
              }}
            />
            {compareDate && (
              <button
                onClick={() => changeCompareDate('')}
                title="Clear the specific date"
                style={{ fontSize: 13, lineHeight: 1, padding: '0 4px', borderRadius: 8, cursor: 'pointer', border: '1px solid #334155', background: 'transparent', color: '#f87171' }}
              >×</button>
            )}
          </div>
          {(selectedPresets.length > 0 || compareDateResolved) && (
            <div style={{ fontSize: 11, color: '#475569', marginTop: 4 }}>
              {selectedPresets.map((label, i) => {
                const resolved = comparisonDates[i];
                return resolved ? (
                  <span key={label} style={{ marginRight: 12 }}>
                    <span style={{ color: DATE_COLORS[(i + 1) % DATE_COLORS.length] }}>● {label}</span>
                    {' → '}{fmtDate(resolved)}
                  </span>
                ) : null;
              })}
              {compareDateResolved && (
                <span style={{ marginRight: 12 }}>
                  <span style={{ color: DATE_COLORS[selectedDates.indexOf(compareDateResolved) % DATE_COLORS.length] }}>● chosen date</span>
                  {' → '}{fmtDate(compareDateResolved)}
                </span>
              )}
            </div>
          )}
        </div>

        {/* Manual reference levels (e.g. call yield) */}
        <div className={styles.dateRow}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 11, color: '#64748b', fontWeight: 600, alignSelf: 'center' }}>Reference levels:</span>
            {markers.map(m => (
              <div key={m.id} style={{ display: 'flex', alignItems: 'center', gap: 4, border: '1px solid #334155', borderRadius: 8, padding: '3px 6px', background: '#0f172a' }}>
                <span style={{ width: 9, height: 9, borderRadius: '50%', background: '#fbbf24' }} />
                <input
                  value={m.label || ''}
                  onChange={e => updateMarkerLocal(m.id, { label: e.target.value })}
                  onBlur={() => saveMarker(m.id)}
                  placeholder="Label"
                  style={{ width: 90, fontSize: 11, padding: '2px 4px', borderRadius: 5, border: '1px solid #334155', background: '#1e293b', color: '#e2e8f0' }}
                />
                <input
                  type="number" step="0.01"
                  value={m.value ?? ''}
                  onChange={e => updateMarkerLocal(m.id, { value: e.target.value })}
                  onBlur={() => saveMarker(m.id)}
                  style={{ width: 60, fontSize: 11, padding: '2px 4px', borderRadius: 5, border: '1px solid #334155', background: '#1e293b', color: '#e2e8f0' }}
                />
                <span style={{ fontSize: 11, color: '#64748b' }}>%</span>
                <input
                  type="date"
                  value={m.marker_date || ''}
                  onChange={e => updateMarkerLocal(m.id, { marker_date: e.target.value })}
                  onBlur={() => saveMarker(m.id)}
                  style={{ fontSize: 11, padding: '2px 4px', borderRadius: 5, border: '1px solid #334155', background: '#1e293b', color: '#e2e8f0' }}
                />
                <button onClick={() => removeMarker(m.id)} title="Remove" style={{ background: 'none', border: 'none', color: '#f87171', cursor: 'pointer', fontSize: 13 }}>✕</button>
              </div>
            ))}
            <button
              onClick={addMarker}
              style={{ fontSize: 11, fontWeight: 600, padding: '4px 12px', borderRadius: 12, cursor: 'pointer', border: '1px solid #fbbf24', background: 'rgba(251,191,36,0.12)', color: '#fbbf24' }}
            >
              + Add reference
            </button>
          </div>
        </div>
      </>)}

      {filteredSeries.length > 0 ? (
        <div className={styles.chartWrap}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '4px 0 10px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, color: '#94a3b8' }}>Y-axis (%):</span>
            <input type="number" step="0.25" placeholder="min" value={yMin} onChange={e => setYMin(e.target.value)}
              style={{ width: 72, fontSize: 12, padding: '4px 6px', borderRadius: 6, border: '1px solid #334155', background: '#0f172a', color: '#e2e8f0' }} />
            <span style={{ color: '#475569' }}>–</span>
            <input type="number" step="0.25" placeholder="max" value={yMax} onChange={e => setYMax(e.target.value)}
              style={{ width: 72, fontSize: 12, padding: '4px 6px', borderRadius: 6, border: '1px solid #334155', background: '#0f172a', color: '#e2e8f0' }} />
            <span style={{ fontSize: 11, color: '#64748b' }}>blank = auto</span>
            {(yMin !== '' || yMax !== '') && (
              <button onClick={() => { setYMin(''); setYMax(''); }}
                style={{ fontSize: 11, padding: '3px 10px', borderRadius: 10, border: '1px solid #334155', background: 'transparent', color: '#f87171', cursor: 'pointer' }}>Reset</button>
            )}
          </div>
          <ResizableChart width="100%" height={600}>
            <ScatterChart margin={{ top: 16, right: 24, left: cashApplies ? 96 : 0, bottom: 24 }}>
              <CartesianGrid strokeDasharray="4 4" stroke="#334155" strokeOpacity={0.8} />
              <XAxis
                dataKey="x"
                type="number"
                name="Tenor"
                domain={xDomain}
                ticks={tenorTicks(xDomain[1])}
                tickFormatter={fmtTenor}
                label={{ value: 'Tenor', position: 'insideBottom', offset: -14, fill: '#475569', fontSize: 12 }}
                tick={{ fill: '#94a3b8', fontSize: 11 }}
              />
              <YAxis
                dataKey="y"
                type="number"
                name="Yield"
                domain={yDomain}
                ticks={yTicks}
                interval={0}
                allowDecimals
                tickFormatter={v => `${v.toFixed(2)}%`}
                tick={{ fill: '#94a3b8', fontSize: 11 }}
                width={56}
              />
              <Tooltip content={<CustomTooltip />} />
              <Legend wrapperStyle={{ fontSize: 12, color: '#94a3b8', paddingTop: 8 }} />
              {filteredSeries.map(s => (
                <Scatter
                  key={s.key}
                  name={s.label}
                  data={s.data}
                  fill={s.color}
                  line={{ stroke: s.color, strokeWidth: 2 }}
                  lineType="joint"
                  shape={<CustomDot fill={s.color} />}
                />
              ))}
              {cashApplies && markers.map(m => {
                const v = Number(m.value);
                if (isNaN(v)) return null;
                const txt = `${m.label || 'Ref'}: ${v.toFixed(2)}%`;
                return (
                  <ReferenceDot key={m.id} x={0} y={v} r={5} fill="#fbbf24" stroke="#0f172a" strokeWidth={1} ifOverflow="extendDomain">
                    <Label value={txt} position="left" fill="#fbbf24" fontSize={10} fontWeight={700} />
                  </ReferenceDot>
                );
              })}
            </ScatterChart>
          </ResizableChart>
        </div>
      ) : (
        <div className={styles.empty}>Enable at least one category above.</div>
      )}

      {/* Spread bar chart */}
      {spreadData.length > 0 && (
        <div className={styles.chartWrap} style={{ marginTop: 24 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: '#94a3b8', marginBottom: 8 }}>
            Spread vs {selectedPresets[0] || (compareDateResolved ? fmtDate(compareDateResolved) : '')} — change in yield (bps)
            <span style={{ fontSize: 11, fontWeight: 400, color: '#475569', marginLeft: 8 }}>
              positive = yields rose · negative = yields fell
            </span>
          </div>
          <ResizableChart width="100%" height={240}>
            <BarChart data={spreadData} margin={{ top: 8, right: 24, left: 0, bottom: 48 }}>
              <CartesianGrid strokeDasharray="4 4" stroke="#334155" strokeOpacity={0.8} />
              <XAxis
                dataKey="label"
                tick={{ fill: '#94a3b8', fontSize: 10 }}
                angle={-45}
                textAnchor="end"
                interval={0}
              />
              <YAxis
                tickFormatter={v => `${v > 0 ? '+' : ''}${v}`}
                tick={{ fill: '#94a3b8', fontSize: 11 }}
                width={48}
                unit=" bps"
              />
              <Tooltip content={<SpreadTooltip />} />
              <ReferenceLine y={0} stroke="#475569" strokeWidth={1.5} />
              <Bar dataKey="bps" radius={[3, 3, 0, 0]}>
                {spreadData.map((entry, i) => (
                  <Cell key={i} fill={entry.bps >= 0 ? '#f87171' : '#4ade80'} />
                ))}
              </Bar>
            </BarChart>
          </ResizableChart>
        </div>
      )}

      {!packMode && (
        <>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 24, marginBottom: 4 }}>
            <AddToPackButton isInPack={isInPack?.('inflation-linked')} onToggle={() => onTogglePack('inflation-linked')} />
          </div>
          <InflationLinkedBonds data={data} />

          <USYieldCurve data={data} />

          <div style={{ marginTop: 24 }}>
            <USInflationLinked data={data} />
          </div>
        </>
      )}
    </div>
  );
}
