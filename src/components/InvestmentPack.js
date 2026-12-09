import React, { useRef, useState, useEffect } from 'react';
import html2canvas from 'html2canvas';
import jsPDF from 'jspdf';
import YieldCurve from './YieldCurve';
import InflationLinkedBonds from './InflationLinkedBonds';
import MarketPricing from './MarketPricing';
import { ChartInner, PeriodSelector, SERIES_COLORS } from './MyCharts';
import BondCushions from './BondCushions';
import TBillPremiumChart from './TBillPremiumChart';
import RiskPremiumChart from './RiskPremiumChart';
import styles from './InvestmentPack.module.css';


function NoteEditor({ note, onSave }) {
  const [value, setValue] = useState(note || '');
  useEffect(() => { setValue(note || ''); }, [note]);
  return (
    <textarea
      className={styles.note}
      placeholder="Add explanatory notes for the investment team…"
      value={value}
      onChange={e => setValue(e.target.value)}
      onBlur={() => { if (value !== (note || '')) onSave(value); }}
      rows={2}
    />
  );
}

function PackSection({ itemKey, note, onRemove, onUpdateNote, onDragStart, onDragOver, onDrop, isDragOver, children }) {
  return (
    <div
      className={`${styles.chartSection} ${isDragOver ? styles.dragOver : ''}`}
      draggable
      onDragStart={() => onDragStart(itemKey)}
      onDragOver={e => { e.preventDefault(); onDragOver(itemKey); }}
      onDrop={() => onDrop(itemKey)}
    >
      <div className={styles.sectionHeader}>
        <span className={styles.dragHandle} title="Drag to reorder">⠿</span>
        <button className={styles.removeBtn} onClick={() => onRemove(itemKey)}>✕ Remove</button>
      </div>
      <div className={styles.pdfCapture} data-pdf-section>
        {children}
        {onUpdateNote && <NoteEditor note={note} onSave={(v) => onUpdateNote(itemKey, v)} />}
      </div>
    </div>
  );
}

export default function InvestmentPack({ packItems, onTogglePack, onReorder, onUpdateNote, onUpdateConfig, data, instruments }) {
  const dragKey = useRef(null);
  const [dragOverKey, setDragOverKey] = useState(null);

  const handleDragStart = (key) => { dragKey.current = key; };
  const handleDragOver  = (key) => { setDragOverKey(key); };
  const handleDrop      = (key) => {
    if (dragKey.current && dragKey.current !== key) onReorder(dragKey.current, key);
    dragKey.current = null;
    setDragOverKey(null);
  };

  const sectionProps = (key, cfg = {}) => ({
    itemKey: key,
    note: cfg.note,
    onRemove: onTogglePack,
    onUpdateNote,
    onDragStart: handleDragStart,
    onDragOver: handleDragOver,
    onDrop: handleDrop,
    isDragOver: dragOverKey === key,
  });

  const [generating, setGenerating] = useState(false);

  const handleDownloadPdf = async () => {
    const container = document.getElementById('investment-pack-content');
    const sections = Array.from(container.querySelectorAll('[data-pdf-section]'));
    if (!sections.length) return;

    setGenerating(true);
    try {
      const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();
      const margin = 8;
      const usableWidth = pageWidth - margin * 2;
      const titleHeight = 16;
      const slotHeight = pageHeight - margin * 2 - titleHeight;

      const dateStr = new Date().toLocaleDateString('en-ZA', { day: '2-digit', month: 'long', year: 'numeric' });

      const drawPageChrome = () => {
        pdf.setFillColor(15, 23, 42);
        pdf.rect(0, 0, pageWidth, pageHeight, 'F');
        pdf.setTextColor(241, 245, 249);
        pdf.setFontSize(16);
        pdf.setFont(undefined, 'bold');
        pdf.text('Fixed Income — Investment Pack', margin, margin + 6);
        pdf.setFontSize(10);
        pdf.setFont(undefined, 'normal');
        pdf.setTextColor(148, 163, 184);
        pdf.text(`Aylett & Co · ${dateStr}`, margin, margin + 12);
      };

      for (let i = 0; i < sections.length; i++) {
        if (i > 0) pdf.addPage();
        drawPageChrome();

        const canvas = await html2canvas(sections[i], { backgroundColor: '#0f172a', scale: 2 });
        const imgData = canvas.toDataURL('image/png');
        const ratio = canvas.height / canvas.width;

        let imgWidth = usableWidth;
        let imgHeight = imgWidth * ratio;
        if (imgHeight > slotHeight) {
          imgHeight = slotHeight;
          imgWidth = imgHeight / ratio;
        }

        const x = margin + (usableWidth - imgWidth) / 2;
        const y = margin + titleHeight + (slotHeight - imgHeight) / 2;
        pdf.addImage(imgData, 'PNG', x, y, imgWidth, imgHeight);
      }

      pdf.save(`Fixed-Income-Investment-Pack-${new Date().toISOString().slice(0, 10)}.pdf`);
    } finally {
      setGenerating(false);
    }
  };

  if (!packItems.length) {
    return (
      <div className={styles.empty}>
        <p className={styles.emptyTitle}>Your Investment Pack is empty</p>
        <p className={styles.emptyHint}>
          Click <strong>"+ Add to Pack"</strong> on any chart in the other tabs to include it here.
        </p>
      </div>
    );
  }

  return (
    <div>
      <div className={styles.header}>
        <div>
          <h2 className={styles.title}>Investment Pack</h2>
          <p className={styles.subtitle}>
            {packItems.length} chart{packItems.length !== 1 ? 's' : ''} — drag ⠿ to reorder
          </p>
        </div>
        <button className={styles.printBtn} onClick={handleDownloadPdf} disabled={generating}>
          {generating ? '⏳ Generating…' : '⬇ Download PDF'}
        </button>
      </div>

      <div className={styles.packContent} id="investment-pack-content">

        {packItems.map(item => {
          const key = item.key;
          const cfg = item.config;

          if (key.startsWith('yield-curve')) return (
            <PackSection key={key} {...sectionProps(key, cfg)}>
              <YieldCurve data={data} instruments={instruments} packMode packConfig={cfg}
                onConfigChange={onUpdateConfig ? (patch) => onUpdateConfig(key, patch) : undefined} />
            </PackSection>
          );

          if (key === 'inflation-linked') return (
            <PackSection key={key} {...sectionProps(key, cfg)}>
              <InflationLinkedBonds />
            </PackSection>
          );

          if (key === 'bond-cushions') return (
            <PackSection key={key} {...sectionProps(key, cfg)}>
              <BondCushions data={data} instruments={instruments} packMode packConfig={cfg}
                onConfigChange={onUpdateConfig ? (patch) => onUpdateConfig(key, patch) : undefined} />
            </PackSection>
          );

          if (key === 'tbill-premium') return (
            <PackSection key={key} {...sectionProps(key, cfg)}>
              <TBillPremiumChart data={data} />
            </PackSection>
          );

          if (key === 'risk-premium') return (
            <PackSection key={key} {...sectionProps(key, cfg)}>
              <RiskPremiumChart data={data} defaultPeriod={cfg.period || '5Y'} defaultCustomFrom={cfg.customFrom || ''} defaultCustomTo={cfg.customTo || ''}
                onPeriodChange={onUpdateConfig ? (p) => onUpdateConfig(key, p) : undefined} />
            </PackSection>
          );

          if (key === 'jibar-fra' || key === 'zaronia-fra' || key === 'sofr-fra') return (
            <PackSection key={key} {...sectionProps(key, cfg)}>
              <MarketPricing data={data} instruments={instruments} packMode packKeys={[key]} />
            </PackSection>
          );

          if (key.startsWith('my-chart-')) {
            const chart = { id: cfg.chartId, name: cfg.chartName, series: cfg.series };
            return (
              <PackSection key={key} {...sectionProps(key, cfg)}>
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                  <h3 className={styles.sectionTitle}>{cfg.chartName}</h3>
                  {onUpdateConfig && (
                    <PeriodSelector
                      period={cfg.period || '1Y'} setPeriod={(p) => onUpdateConfig(key, { period: p })}
                      customFrom={cfg.customFrom || ''} setCustomFrom={(v) => onUpdateConfig(key, { customFrom: v })}
                      customTo={cfg.customTo || ''} setCustomTo={(v) => onUpdateConfig(key, { customTo: v })} />
                  )}
                </div>
                {onUpdateConfig && (() => {
                  const seriesList = cfg.series || [];
                  const used = new Set(seriesList.map(s => s.instrument || s.instrumentA || s.key));
                  const addable = (data.columns || []).map(c => c.name).filter(n => n && !used.has(n)).sort((a, b) => a.localeCompare(b));
                  return (
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', margin: '2px 0 10px' }}>
                      <span style={{ fontSize: 11, color: '#64748b' }}>Lines:</span>
                      {seriesList.map((s, i) => {
                        const color = s.color || SERIES_COLORS[i % SERIES_COLORS.length];
                        return (
                          <span key={s.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, padding: '3px 8px', borderRadius: 999, border: '1px solid #334155', background: '#0f172a', color: '#cbd5e1' }}>
                            <span style={{ width: 8, height: 8, borderRadius: '50%', background: color }} />
                            {s.label}
                            <button onClick={() => onUpdateConfig(key, { series: seriesList.filter(x => x.key !== s.key) })} title="Remove this line"
                              style={{ background: 'none', border: 'none', color: '#f87171', cursor: 'pointer', fontSize: 13, lineHeight: 1, padding: 0 }}>×</button>
                          </span>
                        );
                      })}
                      {addable.length > 0 && (
                        <select value="" onChange={e => { const col = e.target.value; if (!col) return; onUpdateConfig(key, { series: [...seriesList, { key: col, label: col, instrument: col, type: 'line', axis: 'left' }] }); }}
                          style={{ fontSize: 11, padding: '3px 8px', borderRadius: 8, border: '1px solid #334155', background: '#0f172a', color: '#e2e8f0' }}>
                          <option value="">+ Add line…</option>
                          {addable.map(n => <option key={n} value={n}>{n}</option>)}
                        </select>
                      )}
                    </div>
                  );
                })()}
                <ChartInner chart={chart} data={data} period={cfg.period || '1Y'} customFrom={cfg.customFrom} customTo={cfg.customTo} height={450} />
              </PackSection>
            );
          }

          return null;
        })}

      </div>
    </div>
  );
}
