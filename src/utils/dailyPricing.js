import { supabase } from './supabase';

// Loads the Standard Bank "Daily Pricing" credit universe for the Corporate Bonds tab.
// Returns the latest snapshot of every bond, each enriched with its most recent
// known spread-to-govi (bonds only get a fresh spread on days they actually trade,
// so we carry the last observed spread forward).
export async function loadDailyPricing() {
  const PS = 1000;

  // 1. latest report date
  const { data: last, error: e1 } = await supabase
    .from('daily_pricing')
    .select('report_date')
    .order('report_date', { ascending: false })
    .limit(1);
  if (e1) throw e1;
  const reportDate = last?.[0]?.report_date;
  if (!reportDate) return { reportDate: null, bonds: [] };

  // 2. full snapshot for that date (paginated)
  let snap = [];
  for (let from = 0; ; from += PS) {
    const { data, error } = await supabase
      .from('daily_pricing')
      .select('bond_code,issuer,type,features,coupon,issue_date,maturity_date,time_to_maturity,benchmark,spread_to_govi,spread_to_govi_prior,spread_to_bmk_asw,spread_at_issue,mtm_pct,rating,esg,sector,sub_sector,guarantor,last_trade_date,market_date,nominal_traded,no_of_trades,amount_outstanding')
      .eq('report_date', reportDate)
      .range(from, from + PS - 1);
    if (error) throw error;
    if (!data || !data.length) break;
    snap = snap.concat(data);
    if (data.length < PS) break;
  }

  // 3. latest known spread per bond across all history (only ~5k non-null rows)
  const latestSpread = {};
  for (let from = 0; ; from += PS) {
    const { data, error } = await supabase
      .from('daily_pricing')
      .select('bond_code,report_date,spread_to_govi')
      .not('spread_to_govi', 'is', null)
      .order('report_date', { ascending: true })
      .range(from, from + PS - 1);
    if (error) throw error;
    if (!data || !data.length) break;
    for (const r of data) latestSpread[r.bond_code] = { spread: r.spread_to_govi, date: r.report_date }; // asc → last wins
    if (data.length < PS) break;
  }

  const bonds = snap.map(r => {
    const ls = latestSpread[r.bond_code];
    const hasToday = r.spread_to_govi != null;
    return {
      ...r,
      spread: hasToday ? r.spread_to_govi : (ls ? ls.spread : null),
      spreadDate: hasToday ? reportDate : (ls ? ls.date : null),
    };
  });

  return { reportDate, bonds };
}
