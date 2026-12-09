import React, { useState, useEffect, useCallback } from 'react';
import { loadFromSupabase, loadInstruments, loadLastUpdated } from './utils/supabase';
import { categoriseFromInstruments, categoriseColumns } from './utils/parseCSV';
import LatestRates from './components/LatestRates';
import YieldCurve from './components/YieldCurve';
import ChartBuilder from './components/ChartBuilder';
import MyCharts from './components/MyCharts';
import MarketPricing from './components/MarketPricing';
import InvestmentPack from './components/InvestmentPack';
import RefreshDataButton from './components/RefreshDataButton';
import NewsSidebar from './components/NewsSidebar';
import InstrumentsAdmin from './components/InstrumentsAdmin';
import CashTab from './components/CashTab';
import ModelPortfolio from './components/ModelPortfolio';
import SAGovBonds from './components/SAGovBonds';
import CorporateBonds from './components/CorporateBonds';
import USGovBonds from './components/USGovBonds';
import ILBonds from './components/ILBonds';
import Portfolios from './components/Portfolios';
import PreferenceSharesTab from './components/PreferenceSharesTab';
import styles from './App.module.css';

const TABS = ['Yield Curve', 'Cash', 'SA Govt Bonds', 'Corporate Bonds', 'SA Linkers', 'Preference Shares', 'Market Pricing', 'Chart Builder', 'My Charts', 'Model Portfolio', 'Portfolios', 'Investment Pack', 'Instruments', 'Latest Rates', 'US Govt Bonds'];

export default function App() {
  const [data, setData] = useState(null);
  const [groups, setGroups] = useState({});
  const [instruments, setInstruments] = useState([]);
  const [activeTab, setActiveTab] = useState(() => {
    // Deep-link support: ?tab=Investment Pack (or #Investment Pack) opens that tab directly.
    try {
      const fromQuery = new URLSearchParams(window.location.search).get('tab');
      const fromHash = decodeURIComponent((window.location.hash || '').replace(/^#/, ''));
      const want = fromQuery || fromHash;
      if (want && TABS.includes(want)) return want;
    } catch { /* ignore */ }
    return 'Yield Curve';
  });

  // Keep the URL in sync so the current tab is shareable/bookmarkable.
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      params.set('tab', activeTab);
      window.history.replaceState(null, '', `${window.location.pathname}?${params.toString()}`);
    } catch { /* ignore */ }
  }, [activeTab]);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMsg, setLoadingMsg] = useState('Connecting to database…');
  const [chartRefresh, setChartRefresh] = useState(0);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [showNews, setShowNews] = useState(false);
  const [packItems, setPackItems] = useState(() => {
    try { return JSON.parse(localStorage.getItem('investmentPack') || '[]'); } catch { return []; }
  });

  // Load pack from Supabase on startup
  useEffect(() => {
    import('./utils/supabase').then(({ supabase }) => {
      supabase.from('investment_pack').select('items').eq('id', 'default').single()
        .then(({ data: row }) => {
          if (row?.items?.length > 0) {
            setPackItems(row.items);
            localStorage.setItem('investmentPack', JSON.stringify(row.items));
          }
        });
    });
  }, []);

  const savePack = (items) => {
    setPackItems(items);
    localStorage.setItem('investmentPack', JSON.stringify(items));
    import('./utils/supabase').then(({ supabase }) => {
      supabase.from('investment_pack')
        .upsert({ id: 'default', items, updated_at: new Date().toISOString() })
        .then(() => {});
    });
  };

  const togglePack = (key, config = {}) =>
    savePack((() => {
      // Yield curve uses unique timestamp keys so always add; others toggle
      const exists = packItems.find(item => item.key === key);
      return exists
        ? packItems.filter(item => item.key !== key)
        : [...packItems, { key, config }];
    })());

  const updatePackNote = (key, note) =>
    savePack(packItems.map(item =>
      item.key === key ? { ...item, config: { ...item.config, note } } : item
    ));

  // Merge arbitrary config (e.g. a chosen time period) into a pack item, persisted.
  const updatePackConfig = (key, patch) =>
    savePack(packItems.map(item =>
      item.key === key ? { ...item, config: { ...item.config, ...patch } } : item
    ));

  const reorderPack = (fromKey, toKey) => {
    const from = packItems.findIndex(i => i.key === fromKey);
    const to   = packItems.findIndex(i => i.key === toKey);
    if (from === -1 || to === -1 || from === to) return;
    const next = [...packItems];
    next.splice(to, 0, next.splice(from, 1)[0]);
    savePack(next);
  };

  const isInPack = (key) => packItems.some(item => item.key === key);

  const applyData = useCallback((parsed, instrumentList) => {
    setData(parsed);
    if (instrumentList && instrumentList.length > 0) {
      setGroups(categoriseFromInstruments(parsed.columns, instrumentList));
    } else {
      setGroups(categoriseColumns(parsed.columns));
    }
    setError(null);
  }, []);

  const refreshFromSupabase = useCallback(() => {
    return Promise.all([loadFromSupabase(), loadInstruments(), loadLastUpdated()])
      .then(([parsed, instrumentList, lastUpdatedAt]) => {
        setInstruments(instrumentList);
        setLastUpdated(lastUpdatedAt);
        if (parsed.dataRows.length > 0) {
          applyData(parsed, instrumentList);
        } else {
          setError('Database is empty — click "Refresh Data" to pull the latest from Bloomberg.');
        }
      })
      .catch(err => {
        setError(`Could not load data: ${err.message}`);
      });
  }, [applyData]);

  useEffect(() => {
    setLoadingMsg('Connecting to database…');
    refreshFromSupabase().finally(() => setLoading(false));
  }, [refreshFromSupabase]);

  return (
    <div className={styles.app}>
      <div className={styles.stickyTop}>
        <header className={styles.header} id="app-header">
        <div className={styles.headerLeft}>
          <span className={styles.logo}>📈</span>
          <div>
            <h1 className={styles.title}>Fixed Income Dashboard</h1>
            <p className={styles.subtitle}>Aylett &amp; Co</p>
          </div>
        </div>
        <div className={styles.headerRight}>
          {lastUpdated && (
            <span className={styles.lastUpdated}>
              Data last updated: {new Date(lastUpdated).toLocaleString('en-ZA', {
                day: '2-digit', month: 'short', year: 'numeric',
                hour: '2-digit', minute: '2-digit', second: '2-digit',
                timeZone: 'Africa/Johannesburg',
              })}
            </span>
          )}
          <button
            className={styles.newsBtn}
            onClick={() => setShowNews(v => !v)}
            title="Macro news"
          >
            📰 News
          </button>
          <RefreshDataButton onUpdated={refreshFromSupabase} />
        </div>
        </header>

        {data && (
          <nav className={styles.tabs} id="app-tabs">
            {TABS.map(tab => (
              <button
                key={tab}
                className={`${styles.tab} ${activeTab === tab ? styles.tabActive : ''}`}
                onClick={() => setActiveTab(tab)}
              >
                {tab}
              </button>
            ))}
          </nav>
        )}
      </div>

      <NewsSidebar open={showNews} onClose={() => setShowNews(false)} />

      {loading && (
        <div className={styles.center}>
          <div className={styles.spinner} />
          <p>{loadingMsg}</p>
        </div>
      )}

      {!loading && !data && !error && (
        <div className={styles.center}>
          <p className={styles.placeholder}>No data found. Click "Refresh Data" to pull the latest from Bloomberg.</p>
        </div>
      )}

      {error && <div className={styles.error}>{error}</div>}

      {data && (
        <>
          <main className={styles.main}>
            {activeTab === 'Latest Rates'    && <LatestRates    data={data} groups={groups} />}
            {activeTab === 'US Govt Bonds'   && <USGovBonds     data={data} />}
            {activeTab === 'Cash'            && <CashTab        data={data} instruments={instruments} />}
            {activeTab === 'Market Pricing'  && <MarketPricing  data={data} instruments={instruments} packItems={packItems} onTogglePack={togglePack} isInPack={isInPack} />}
            {activeTab === 'Yield Curve'     && <YieldCurve     data={data} instruments={instruments} packItems={packItems} onTogglePack={togglePack} isInPack={isInPack} />}
            {activeTab === 'Chart Builder'   && <ChartBuilder   data={data} instruments={instruments} onSaved={() => setChartRefresh(n => n + 1)} />}
            {activeTab === 'My Charts'       && <MyCharts       data={data} refreshTrigger={chartRefresh} onTogglePack={togglePack} isInPack={isInPack} />}
            {activeTab === 'Model Portfolio' && <ModelPortfolio data={data} instruments={instruments} />}
            {activeTab === 'Portfolios'      && <Portfolios     data={data} instruments={instruments} />}
            {activeTab === 'SA Govt Bonds'   && <SAGovBonds     data={data} instruments={instruments} onTogglePack={togglePack} isInPack={isInPack} />}
            {activeTab === 'Corporate Bonds' && <CorporateBonds data={data} instruments={instruments} />}
            {activeTab === 'SA Linkers'      && <ILBonds        data={data} instruments={instruments} />}
            {activeTab === 'Preference Shares' && <PreferenceSharesTab data={data} instruments={instruments} />}
            {activeTab === 'Investment Pack' && <InvestmentPack packItems={packItems} onTogglePack={togglePack} onReorder={reorderPack} onUpdateNote={updatePackNote} onUpdateConfig={updatePackConfig} data={data} instruments={instruments} />}
            {activeTab === 'Instruments'     && <InstrumentsAdmin />}
          </main>
        </>
      )}
    </div>
  );
}
