import React, { useState, useMemo } from 'react'
import Icon from './Icon.jsx'
import { t } from '../lib/i18n.js'
import { buildExpertDailyReportPdf, generateExpertReportObservations } from '../lib/expertDailyReportPdf.js'

export default function ExpertDailyReportSection({
  reportData,
  openSheet,
  toast
}) {
  const [generating, setGenerating] = useState(false)
  const [generatedPdf, setGeneratedPdf] = useState(null) // { url, blob, filename, generatedAt }
  const [errorMsg, setErrorMsg] = useState(null)

  const observations = useMemo(() => generateExpertReportObservations(reportData), [reportData])

  const buildReportBundle = () => {
    const doc = buildExpertDailyReportPdf(reportData)
    const blob = doc.output('blob')
    const url = URL.createObjectURL(blob)
    const filename = `IRONX_Expert_Daily_Report_${reportData?.date || 'today'}.pdf`
    return { doc, blob, url, filename, generatedAt: new Date().toLocaleTimeString() }
  }

  const handleGenerate = async () => {
    if (generating) return
    setGenerating(true)
    setErrorMsg(null)
    try {
      const bundle = buildReportBundle()
      setGeneratedPdf(prev => {
        if (prev?.url) {
          try { URL.revokeObjectURL(prev.url) } catch {}
        }
        return bundle
      })
      if (toast) toast(t('Expert Daily Report PDF generated'))
      return bundle
    } catch (e) {
      setErrorMsg(e.message || t('Failed to generate PDF'))
      if (toast) toast(t('Failed to generate PDF: {0}', e.message))
      return null
    } finally {
      setGenerating(false)
    }
  }

  const handleDownload = async () => {
    const bundle = generatedPdf || (await handleGenerate())
    if (!bundle) return
    try {
      bundle.doc.save(bundle.filename)
      if (toast) toast(t('Downloaded {0}', bundle.filename))
    } catch (e) {
      const a = document.createElement('a')
      a.href = bundle.url
      a.download = bundle.filename
      a.click()
    }
  }

  const handleShare = async () => {
    const bundle = generatedPdf || (await handleGenerate())
    if (!bundle) return

    try {
      const file = new File([bundle.blob], bundle.filename, { type: 'application/pdf' })
      if (typeof navigator !== 'undefined' && navigator.share && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
        await navigator.share({
          title: `IRONX Expert Daily Report (${reportData?.date || ''})`,
          text: `Daily Health, Steps, Nutrition & Training Report — IRONX`,
          files: [file]
        })
        if (toast) toast(t('Report shared successfully'))
      } else {
        // Fallback: trigger download cleanly on desktop / unsupported WebView
        await handleDownload()
        if (toast) toast(t('Direct file sharing unsupported in this browser — PDF downloaded instead'))
      }
    } catch (err) {
      if (err?.name !== 'AbortError') {
        if (toast) toast(t('Share failed: {0}', err.message))
      }
    }
  }

  const handlePreview = async () => {
    const bundle = generatedPdf || (await handleGenerate())
    if (!bundle || !openSheet) return

    openSheet(close => (
      <div style={{ padding: '4px 0 18px', color: '#F5F5F5', maxWidth: 640, margin: '0 auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: '#FFFFFF' }}>
              {t('Expert Daily Report Preview')}
            </h3>
            <div style={{ fontSize: 12, color: '#A1A1AA', marginTop: 2 }}>
              {reportData?.date} · {t('Actual saved data only')}
            </div>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label={t('Close preview')}
            style={{
              width: 34,
              height: 34,
              borderRadius: 9999,
              background: '#242429',
              border: '1px solid #303036',
              color: '#FFFFFF',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer'
            }}
          >
            <Icon name="xmark" size={16} />
          </button>
        </div>

        {/* Visual Executive Preview Cards (Readable on iPhone Safari without broken PDF iframe) */}
        <div style={{
          background: '#111114',
          border: '1px solid #303036',
          borderRadius: 14,
          padding: '14px',
          marginBottom: 14,
          maxHeight: '62vh',
          overflowY: 'auto'
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #303036', paddingBottom: 10, marginBottom: 12 }}>
            <strong style={{ fontSize: 16, letterSpacing: '0.06em' }}>IRONX</strong>
            <span style={{ fontSize: 11, color: '#A1A1AA' }}>{reportData?.date}</span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8, marginBottom: 12 }}>
            <div style={{ background: '#1C1C20', border: '1px solid #303036', borderRadius: 10, padding: '8px 10px' }}>
              <div style={{ fontSize: 10, color: '#9CA3AF', textTransform: 'uppercase' }}>{t('Body Weight')}</div>
              <div style={{ fontSize: 13, fontWeight: 700, marginTop: 2 }}>
                {reportData?.weightStats?.latest?.weight_kg != null
                  ? `${reportData.weightStats.latest.weight_kg} kg`
                  : t('No data recorded')}
              </div>
            </div>
            <div style={{ background: '#1C1C20', border: '1px solid #303036', borderRadius: 10, padding: '8px 10px' }}>
              <div style={{ fontSize: 10, color: '#9CA3AF', textTransform: 'uppercase' }}>{t('Calories')}</div>
              <div style={{ fontSize: 13, fontWeight: 700, marginTop: 2 }}>
                {reportData?.nutritionTotals?.calories > 0
                  ? `${Math.round(reportData.nutritionTotals.calories)} kcal`
                  : t('No data recorded')}
              </div>
            </div>
            <div style={{ background: '#1C1C20', border: '1px solid #303036', borderRadius: 10, padding: '8px 10px' }}>
              <div style={{ fontSize: 10, color: '#9CA3AF', textTransform: 'uppercase' }}>{t('Water')}</div>
              <div style={{ fontSize: 13, fontWeight: 700, marginTop: 2 }}>
                {(reportData?.water || []).length > 0
                  ? `${Math.round(((reportData.water.reduce((s, w) => s + (Number(w.amount_ml) || 0), 0)) / 1000) * 100) / 100} L`
                  : t('No data recorded')}
              </div>
            </div>
            <div style={{ background: '#1C1C20', border: '1px solid #303036', borderRadius: 10, padding: '8px 10px' }}>
              <div style={{ fontSize: 10, color: '#9CA3AF', textTransform: 'uppercase' }}>{t('Daily Steps')}</div>
              <div style={{ fontSize: 13, fontWeight: 700, marginTop: 2 }}>
                {Number(reportData?.stepsData?.steps) > 0
                  ? `${Number(reportData.stepsData.steps).toLocaleString()} (${reportData.stepsData.source || 'verified'})`
                  : t('No data recorded')}
              </div>
            </div>
          </div>

          <div style={{ fontSize: 11, fontWeight: 700, color: '#A1A1AA', textTransform: 'uppercase', marginBottom: 6 }}>
            {t('Progress Observations')}
          </div>
          <ul style={{ margin: 0, paddingLeft: 16, fontSize: 12, color: '#F5F5F5', lineHeight: 1.5 }}>
            {observations.map((obs, idx) => (
              <li key={idx} style={{ marginBottom: 4 }}>{obs}</li>
            ))}
          </ul>

          <div style={{ marginTop: 12, fontSize: 11, color: '#9CA3AF', borderTop: '1px solid #242429', paddingTop: 10 }}>
            {t('PDF includes 5 vector charts: Body-Weight Trend, Daily Steps, Cardio Activity, Nutrition Progress, and Workout Activity.')}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={handleDownload}
            style={{
              flex: 1,
              minHeight: 42,
              background: '#F5F5F5',
              color: '#09090B',
              border: 'none',
              borderRadius: 10,
              fontSize: 13,
              fontWeight: 800,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6
            }}
          >
            <Icon name="download" size={14} />
            {t('Download PDF')}
          </button>
          <button
            type="button"
            onClick={handleShare}
            style={{
              flex: 1,
              minHeight: 42,
              background: '#242429',
              color: '#F5F5F5',
              border: '1px solid #303036',
              borderRadius: 10,
              fontSize: 13,
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6
            }}
          >
            <Icon name="share" size={14} />
            {t('Share PDF')}
          </button>
        </div>
      </div>
    ), { kind: 'center' })
  }

  const realFoods = (reportData?.foods || []).filter(f => !f.is_example)
  const waterMl = (reportData?.water || []).reduce((s, w) => s + (Number(w.amount_ml) || 0), 0)
  const cals = Number(reportData?.nutritionTotals?.calories) || 0
  const prot = Number(reportData?.nutritionTotals?.protein) || 0
  const carbs = Number(reportData?.nutritionTotals?.carbs) || 0
  const fat = Number(reportData?.nutritionTotals?.fat) || 0
  const stepsVal = Number(reportData?.stepsData?.steps) || 0
  const activeEnergy = Number(reportData?.stepsData?.active_energy_kcal) || (reportData?.cardio || []).reduce((s, c) => s + (Number(c.calories_burned) || 0), 0)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="card" style={{ background: '#1C1C20', border: '1px solid #303036', borderRadius: 16, padding: '18px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{
              width: 34,
              height: 34,
              borderRadius: 10,
              background: '#242429',
              border: '1px solid #303036',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#F5F5F5'
            }}>
              <Icon name="file" size={16} />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#F5F5F5' }}>
                {t('Expert Daily Report')}
              </h3>
              <div style={{ fontSize: 11, color: '#A1A1AA', marginTop: 2 }}>
                {t('Downloadable PDF with 5 analytical charts from verified saved data')}
              </div>
            </div>
          </div>

          {generatedPdf && (
            <span style={{
              fontSize: 10,
              fontWeight: 700,
              color: '#F5F5F5',
              background: '#242429',
              border: '1px solid #303036',
              padding: '3px 9px',
              borderRadius: 9999
            }}>
              {t('Ready')} · {generatedPdf.generatedAt}
            </span>
          )}
        </div>

        {errorMsg && (
          <div style={{
            fontSize: 12,
            color: '#EF4444',
            background: 'rgba(239, 68, 68, 0.1)',
            border: '1px solid rgba(239, 68, 68, 0.28)',
            borderRadius: 10,
            padding: '8px 12px',
            marginBottom: 12
          }}>
            {errorMsg}
          </div>
        )}

        {/* Strict Saved-Data Audit Summary */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
          gap: 8,
          marginBottom: 14
        }}>
          <div style={{ background: '#242429', border: '1px solid #303036', borderRadius: 10, padding: '10px 12px' }}>
            <div style={{ fontSize: 10, color: '#9CA3AF', fontWeight: 700, textTransform: 'uppercase' }}>{t('Body Weight')}</div>
            <div style={{ fontSize: 14, fontWeight: 800, color: '#FFFFFF', marginTop: 2 }}>
              {reportData?.weightStats?.latest?.weight_kg != null ? `${reportData.weightStats.latest.weight_kg} kg` : t('No data recorded')}
            </div>
          </div>

          <div style={{ background: '#242429', border: '1px solid #303036', borderRadius: 10, padding: '10px 12px' }}>
            <div style={{ fontSize: 10, color: '#9CA3AF', fontWeight: 700, textTransform: 'uppercase' }}>{t('Calorie Intake')}</div>
            <div style={{ fontSize: 14, fontWeight: 800, color: '#FFFFFF', marginTop: 2 }}>
              {(realFoods.length > 0 || cals > 0) ? `${Math.round(cals).toLocaleString()} kcal` : t('No data recorded')}
            </div>
          </div>

          <div style={{ background: '#242429', border: '1px solid #303036', borderRadius: 10, padding: '10px 12px' }}>
            <div style={{ fontSize: 10, color: '#9CA3AF', fontWeight: 700, textTransform: 'uppercase' }}>{t('Macros (P/C/F)')}</div>
            <div style={{ fontSize: 13, fontWeight: 700, color: '#F5F5F5', marginTop: 2 }}>
              {(realFoods.length > 0 || cals > 0) ? `${Math.round(prot)}g / ${Math.round(carbs)}g / ${Math.round(fat)}g` : t('No data recorded')}
            </div>
          </div>

          <div style={{ background: '#242429', border: '1px solid #303036', borderRadius: 10, padding: '10px 12px' }}>
            <div style={{ fontSize: 10, color: '#9CA3AF', fontWeight: 700, textTransform: 'uppercase' }}>{t('Water Intake')}</div>
            <div style={{ fontSize: 14, fontWeight: 800, color: '#FFFFFF', marginTop: 2 }}>
              {waterMl > 0 ? `${Math.round((waterMl / 1000) * 100) / 100} L` : t('No data recorded')}
            </div>
          </div>

          <div style={{ background: '#242429', border: '1px solid #303036', borderRadius: 10, padding: '10px 12px' }}>
            <div style={{ fontSize: 10, color: '#9CA3AF', fontWeight: 700, textTransform: 'uppercase' }}>{t('Daily Steps')}</div>
            <div style={{ fontSize: 14, fontWeight: 800, color: '#FFFFFF', marginTop: 2 }}>
              {stepsVal > 0 ? `${stepsVal.toLocaleString()} (${reportData?.stepsData?.source || 'Log'})` : t('No data recorded')}
            </div>
          </div>

          <div style={{ background: '#242429', border: '1px solid #303036', borderRadius: 10, padding: '10px 12px' }}>
            <div style={{ fontSize: 10, color: '#9CA3AF', fontWeight: 700, textTransform: 'uppercase' }}>{t('Active Energy')}</div>
            <div style={{ fontSize: 14, fontWeight: 800, color: '#FFFFFF', marginTop: 2 }}>
              {activeEnergy > 0 ? `${Math.round(activeEnergy)} kcal` : t('No data recorded')}
            </div>
          </div>
        </div>

        {/* Included Charts Checklist */}
        <div style={{
          background: '#111114',
          border: '1px solid #242429',
          borderRadius: 12,
          padding: '12px',
          marginBottom: 14
        }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: '#A1A1AA', textTransform: 'uppercase', marginBottom: 6 }}>
            {t('PDF Analytics & Charts Included')}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {[
              'Body-Weight Trend',
              'Daily Steps',
              'Cardio Activity',
              'Nutrition Progress',
              'Workout Activity'
            ].map(lbl => (
              <span key={lbl} style={{
                fontSize: 11,
                color: '#F5F5F5',
                background: '#242429',
                border: '1px solid #303036',
                borderRadius: 6,
                padding: '3px 8px'
              }}>
                ✓ {t(lbl)}
              </span>
            ))}
          </div>
        </div>

        {/* 4 Actions: Generate, Preview, Download, Share */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8 }}>
          <button
            type="button"
            disabled={generating}
            onClick={handleGenerate}
            style={{
              minHeight: 42,
              background: '#F5F5F5',
              color: '#09090B',
              border: 'none',
              borderRadius: 10,
              fontSize: 12,
              fontWeight: 800,
              cursor: generating ? 'wait' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6
            }}
          >
            <Icon name="sparkles" size={13} />
            {generating ? t('Generating...') : t('Generate PDF')}
          </button>

          <button
            type="button"
            disabled={generating}
            onClick={handlePreview}
            style={{
              minHeight: 42,
              background: '#242429',
              color: '#F5F5F5',
              border: '1px solid #303036',
              borderRadius: 10,
              fontSize: 12,
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6
            }}
          >
            <Icon name="eye" size={13} />
            {t('Preview PDF')}
          </button>

          <button
            type="button"
            disabled={generating}
            onClick={handleDownload}
            style={{
              minHeight: 42,
              background: '#242429',
              color: '#F5F5F5',
              border: '1px solid #303036',
              borderRadius: 10,
              fontSize: 12,
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6
            }}
          >
            <Icon name="download" size={13} />
            {t('Download PDF')}
          </button>

          <button
            type="button"
            disabled={generating}
            onClick={handleShare}
            style={{
              minHeight: 42,
              background: '#242429',
              color: '#F5F5F5',
              border: '1px solid #303036',
              borderRadius: 10,
              fontSize: 12,
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6
            }}
          >
            <Icon name="share" size={13} />
            {t('Share PDF')}
          </button>
        </div>
      </div>

      {/* Factual Observations Preview Card */}
      <div className="card" style={{ background: '#1C1C20', border: '1px solid #303036', borderRadius: 16, padding: '16px 18px' }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: '#A1A1AA', textTransform: 'uppercase', marginBottom: 8 }}>
          {t('Observations Preview (Saved Records Only)')}
        </div>
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: '#F5F5F5', lineHeight: 1.55 }}>
          {observations.map((line, i) => (
            <li key={i} style={{ marginBottom: 4 }}>{line}</li>
          ))}
        </ul>
      </div>
    </div>
  )
}
