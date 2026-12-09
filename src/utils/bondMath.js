// Shared fixed-income math used by the SA Govt Bonds tab and the Bond Cushions charts.

export const YR_MS = 365 * 24 * 3600 * 1000;

// Dirty price per 100 face, semi-annual. y, c in %; n = years to maturity (fractional ok).
export function bondPV(y, n, c) {
  if (n <= 0) return 100;
  const i = y / 200;                // per semi-annual period
  const tp = n * 2;                 // total periods to maturity
  const count = Math.ceil(tp - 1e-9);
  let pv = 0;
  for (let k = 1; k <= count; k++) {
    const t = tp - (count - k);     // periods from now to coupon k
    pv += (c / 2) / Math.pow(1 + i, t);
  }
  pv += 100 / Math.pow(1 + i, tp);  // principal at maturity
  return pv;
}

// Accrued interest per 100 face, semi-annual. The fraction of the current
// coupon period already elapsed × the semi-annual coupon. n = years to
// maturity (fractional ok). Clean price = dirty price − accrued.
export function accruedInt(n, c) {
  if (n <= 0) return 0;
  const tp = n * 2;                      // total semi-annual periods to maturity
  const count = Math.ceil(tp - 1e-9);    // coupons remaining
  const elapsed = count - tp;            // fraction of the current period already run (0..1)
  return (c / 2) * elapsed;
}

// Future value, at the horizon, of the semi-annual coupons received over H years,
// each reinvested at rate r (%/yr, semi-annual compounding). Per 100 face.
// r = 0 reduces to the plain sum of coupons (c × H), i.e. no reinvestment.
export function couponFV(c, H, r) {
  const m = Math.max(0, Math.round(H * 2)); // number of semi-annual coupons in the horizon
  let fv = 0;
  for (let k = 1; k <= m; k++) fv += (c / 2) * Math.pow(1 + r / 200, 2 * H - k);
  return fv;
}

// Linear interpolation of a {N, y} curve at x years.
export function interp(curve, x) {
  if (!curve.length) return null;
  if (x <= curve[0].N) return curve[0].y;
  if (x >= curve[curve.length - 1].N) return curve[curve.length - 1].y;
  for (let i = 1; i < curve.length; i++) {
    if (x <= curve[i].N) {
      const a = curve[i - 1], b = curve[i];
      return a.y + (x - a.N) / (b.N - a.N) * (b.y - a.y);
    }
  }
  return curve[curve.length - 1].y;
}

// Modified duration (% price change per 1% yield move) via 1bp finite difference.
export function modDuration(y0, N, c) {
  const h = 0.01; // 1bp bump in % units
  const up = bondPV(y0 + h, N, c), dn = bondPV(y0 - h, N, c), p = bondPV(y0, N, c);
  return (-((up - dn) / (2 * h)) / p) * 100;
}

// Breakeven yield rise (bps) by full reprice: the extra move dy (on the roll-to yield,
// realised at the horizon H years) at which the bond's total return equals the cash target.
export function breakevenReprice(yRoll, N, c, couponRet, P0, cashTarget, H) {
  const tr = (dy) => couponRet + (bondPV(yRoll + dy, N - H, c) / P0 - 1) * 100; // total return (%)
  const f = (dy) => tr(dy) - cashTarget; // decreasing in dy
  let lo = -5, hi = 8; // yield move in %-pts
  if (f(lo) <= 0) return lo * 100;
  if (f(hi) >= 0) return hi * 100;
  for (let k = 0; k < 80; k++) { const mid = (lo + hi) / 2; if (f(mid) > 0) lo = mid; else hi = mid; }
  return ((lo + hi) / 2) * 100;
}

// Government yield curve ({N, y}) as at a given row's date, measured from `now`.
export function curveAt(instruments, row, now) {
  const pts = [];
  for (const i of instruments) {
    if (i.category !== 'Government Bonds' || i.coupon == null || !i.maturity_date) continue;
    const v = row[i.name];
    if (v == null || !(Number(v) > 0.5 && Number(v) < 40)) continue;
    const N = (new Date(i.maturity_date) - now) / YR_MS;
    if (N > 0) pts.push({ N, y: Number(v) });
  }
  pts.sort((a, b) => a.N - b.N);
  return pts;
}
