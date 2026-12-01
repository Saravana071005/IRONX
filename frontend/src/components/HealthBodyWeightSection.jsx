import React, { useState, useMemo } from 'react'
import { useStore } from '../store/useStore.js'
import { api } from '../lib/api.js'
import { t } from '../lib/i18n.js'
import { todayISO } from '../lib/format.js'
import Icon from './Icon.jsx'
import { fmtWeight } from '../views/AdaptiveNutritionComponents.jsx'

function formatDateTime(dateStr, ts, createdAt) {
  let timeStr = ''
  const stamp = ts || (createdAt ? Date.parse(createdAt) : null)
  if (stamp && !isNaN(stamp)) {
    try {
      timeStr = new Date(stamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    } catch {}
  }
  return timeStr ? `${dateStr} · ${timeStr}` : dateStr
}

export default function HealthBodyWeightSection({
  date = todayISO(),
  backendWeightLogs = [],
  onWeightChanged,
  toast
}) {
  const hookS = useStore(s => s.S)
  const S = (typeof window === 'undefined' && useStore.getState().S) ? useStore.getState().S : hookS
  const unit = S?.unit || 'kg'

  const [entryDate, setEntryDate] = useState(date)
  const [weightInput, setWeightInput] = useState('')
  const [noteInput, setNoteInput] = useState('')
  const [saving, setSaving] = useState(false)
  const [showAddForm, setShowAddForm] = useState(false)
  const [selectedIdx, setSelectedIdx] = useState(null)

  // Merge workout S.bodyweight (source of truth!) with backend weight_logs without duplicates
  const mergedRecords = useMemo(() => {
    const byDate = new Map()

    // 1. Seed backend nutrition weight logs first
    for (const b of (backendWeightLogs || [])) {
      if (!b || !b.date || b.weight_kg == null) continue
      const d = String(b.date).slice(0, 10)
      byDate.set(d, {
        id: b.id || `bw_${d}`,
        date: d,
        weight_kg: Number(b.weight_kg),
        ts: b.created_at ? Date.parse(b.created_at) : null,
        created_at: b.created_at || null,
        notes: b.notes || '',
        source: 'health_log',
        timeLabel: formatDateTime(d, null, b.created_at)
      })
    }

    // 2. Overlay Workout bodyweight log as authoritative source of truth
    for (const w of (S?.bodyweight || [])) {
      if (!w || !w.d || w.w == null || isNaN(Number(w.w))) continue
      const d = String(w.d).slice(0, 10)
      const existing = byDate.get(d)
      byDate.set(d, {
        id: existing?.id || `wk_bw_${d}`,
        date: d,
        weight_kg: Math.round(Number(w.w) * 100) / 100,
        ts: w.t || existing?.ts || null,
        created_at: w.t ? new Date(w.t).toISOString() : (existing?.created_at || null),
        notes: existing?.notes || 'Synced from Workout Log',
        source: 'workout_log',
        timeLabel: formatDateTime(d, w.t, existing?.created_at)
      })
    }

    return Array.from(byDate.values()).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  }, [S?.bodyweight, backendWeightLogs])

  const stats = useMemo(() => {
    if (mergedRecords.length === 0) {
      return { latest: null, rolling7: null, changeTotal: null, first: null }
    }
    const latest = mergedRecords[mergedRecords.length - 1]
    const first = mergedRecords[0]
    const recent7 = mergedRecords.slice(-7)
    const rolling7 = Math.round((recent7.reduce((s, r) => s + r.weight_kg, 0) / recent7.length) * 100) / 100
    const changeTotal = mergedRecords.length >= 2
      ? Math.round((latest.weight_kg - first.weight_kg) * 100) / 100
      : null
    return { latest, rolling7, changeTotal, first }
  }, [mergedRecords])

  const handleSaveWeight = async (e) => {
    e?.preventDefault()
    if (saving) return
    const val = parseFloat(weightInput)
    if (isNaN(val) || val < 20 || val > 400) {
      if (toast) toast(t('Enter a valid body weight between 20 and 400 kg.'))
      return
    }
    const cleanW = Math.round(val * 100) / 100
    const cleanDate = (entryDate || date || todayISO()).slice(0, 10)
    const nowTs = Date.now()

    setSaving(true)
    try {
      // 1. Update workout bodyweight log (source of truth) cleanly without duplicates
      useStore.getState().update(s => {
        s.bodyweight = Array.isArray(s.bodyweight) ? [...s.bodyweight] : []
        const idx = s.bodyweight.findIndex(b => b.d === cleanDate)
        if (idx >= 0) {
          s.bodyweight[idx] = { ...s.bodyweight[idx], w: cleanW, u: unit, t: nowTs }
        } else {
          s.bodyweight.push({ d: cleanDate, w: cleanW, u: unit, t: nowTs })
        }
        s.bodyweight.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0))
      })

      // 2. Persist to nutrition backend weight-logs
      await api('/api/nutrition/weight-logs', {
        method: 'POST',
        body: {
          date: cleanDate,
          weight_kg: cleanW,
          notes: noteInput.trim() || 'Health Logs Entry'
        }
      }).catch(() => {})

      setWeightInput('')
      setNoteInput('')
      setShowAddForm(false)
      if (toast) toast(t('Body weight saved: {0} kg', fmtWeight(cleanW)))
      if (onWeightChanged) onWeightChanged()
    } finally {
      setSaving(false)
    }
  }

  const handleDeleteRecord = async (rec) => {
    if (!rec) return
    if (typeof window !== 'undefined' && !window.confirm(t('Delete weight record for {0}?', rec.date))) {
      return
    }
    useStore.getState().update(s => {
      s.bodyweight = (s.bodyweight || []).filter(b => b.d !== rec.date)
    })
    try {
      await api('/api/nutrition/weight-logs/delete', {
        method: 'POST',
        body: { id: rec.id, date: rec.date }
      }).catch(() => {})
      if (toast) toast(t('Weight record deleted'))
      if (onWeightChanged) onWeightChanged()
    } catch {}
  }

  // Monochrome SVG Trend Chart coordinates
  const chartModel = useMemo(() => {
    const pts = mergedRecords.slice(-14)
    if (pts.length === 0) return null
    const weights = pts.map(p => p.weight_kg)
    const minW = Math.min(...weights) - 0.5
    const maxW = Math.max(...weights) + 0.5
    const range = Math.max(1, maxW - minW)
    const W = 320, H = 130, padX = 28, padY = 18

    const coords = pts.map((p, i) => {
      const x = pts.length === 1 ? W / 2 : padX + (i / (pts.length - 1)) * (W - padX * 2)
      const y = (H - padY) - ((p.weight_kg - minW) / range) * (H - padY * 2)
      return { x, y, rec: p }
    })

    return {
      W,
      H,
      padX,
      padY,
      minW,
      maxW,
      polyline: coords.map(c => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' '),
      coords
    }
  }, [mergedRecords])

  const reversedRecords = useMemo(() => [...mergedRecords].reverse(), [mergedRecords])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Section Header Card */}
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
              <Icon name="scale" size={17} />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#F5F5F5' }}>
                {t('Body Weight Tracking')}
              </h3>
              <div style={{ fontSize: 11, color: '#A1A1AA', marginTop: 2 }}>
                {t('Automatically synced with post-workout weigh-ins (source of truth)')}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setEntryDate(date)
              if (stats.latest) setWeightInput(String(stats.latest.weight_kg))
              setShowAddForm(v => !v)
            }}
            style={{
              background: '#F5F5F5',
              color: '#09090B',
              border: 'none',
              borderRadius: 9999,
              padding: '7px 14px',
              fontSize: 12,
              fontWeight: 800,
              minHeight: 36,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5
            }}
          >
            <Icon name={showAddForm ? 'xmark' : 'plus'} size={12} />
            <span>{showAddForm ? t('Close') : t('Log Weight')}</span>
          </button>
        </div>

        {/* Manual Weight Entry Drawer */}
        {showAddForm && (
          <form
            onSubmit={handleSaveWeight}
            style={{
              background: '#111114',
              border: '1px solid #303036',
              borderRadius: 12,
              padding: '12px',
              marginBottom: 14
            }}
          >
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 8 }}>
              <div>
                <label style={{ display: 'block', fontSize: 10, color: '#9CA3AF', fontWeight: 700, textTransform: 'uppercase', marginBottom: 4 }}>
                  {t('Date')}
                </label>
                <input
                  type="date"
                  value={entryDate}
                  onChange={e => setEntryDate(e.target.value)}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: 8, fontSize: 13 }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: 10, color: '#9CA3AF', fontWeight: 700, textTransform: 'uppercase', marginBottom: 4 }}>
                  {t('Weight ({0})', unit)}
                </label>
                <input
                  type="number"
                  step="0.05"
                  min="20"
                  max="400"
                  placeholder="78.5"
                  value={weightInput}
                  onChange={e => setWeightInput(e.target.value)}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: 8, fontSize: 14, fontWeight: 700 }}
                  required
                />
              </div>
            </div>
            <input
              type="text"
              placeholder={t('Notes (e.g. Morning fasted, Post-workout)')}
              value={noteInput}
              onChange={e => setNoteInput(e.target.value)}
              style={{ width: '100%', padding: '8px 10px', borderRadius: 8, fontSize: 12, marginBottom: 10 }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button
                type="submit"
                disabled={saving}
                style={{
                  background: '#F5F5F5',
                  color: '#09090B',
                  border: 'none',
                  borderRadius: 8,
                  padding: '8px 16px',
                  fontSize: 12,
                  fontWeight: 800,
                  cursor: saving ? 'wait' : 'pointer'
                }}
              >
                {saving ? t('Saving...') : t('Save Body Weight')}
              </button>
            </div>
          </form>
        )}

        {/* KPI Row (4 Cards) */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 8, marginBottom: 14 }}>
          <div style={{ background: '#242429', border: '1px solid #303036', borderRadius: 12, padding: '10px 12px' }}>
            <div style={{ fontSize: 10, fontWeight: 700, color: '#9CA3AF', textTransform: 'uppercase' }}>{t('Latest')}</div>
            <div style={{ fontSize: 18, fontWeight: 800, color: '#FFFFFF', marginTop: 2, fontVariantNumeric: 'tabular-nums' }}>
              {stats.latest ? `${fmtWeight(stats.latest.weight_kg)} ${unit}` : '—'}
            </div>
            <div style={{ fontSize: 10, color: '#9CA3AF', marginTop: 2 }}>
              {stats.latest?.timeLabel || t('No data recorded')}
            </div>
          </div>

          <div style={{ background: '#242429', border: '1px solid #303036', borderRadius: 12, padding: '10px 12px' }}>
            <div style={{ fontSize: 10, fontWeight: 700, color: '#9CA3AF', textTransform: 'uppercase' }}>{t('7-Day Avg')}</div>
            <div style={{ fontSize: 18, fontWeight: 800, color: '#F5F5F5', marginTop: 2, fontVariantNumeric: 'tabular-nums' }}>
              {stats.rolling7 != null ? `${fmtWeight(stats.rolling7)} ${unit}` : '—'}
            </div>
            <div style={{ fontSize: 10, color: '#9CA3AF', marginTop: 2 }}>
              {t('Rolling window')}
            </div>
          </div>

          <div style={{ background: '#242429', border: '1px solid #303036', borderRadius: 12, padding: '10px 12px' }}>
            <div style={{ fontSize: 10, fontWeight: 700, color: '#9CA3AF', textTransform: 'uppercase' }}>{t('Total Change')}</div>
            <div style={{ fontSize: 18, fontWeight: 800, color: '#F5F5F5', marginTop: 2, fontVariantNumeric: 'tabular-nums' }}>
              {stats.changeTotal != null
                ? `${stats.changeTotal > 0 ? `+${fmtWeight(stats.changeTotal)}` : fmtWeight(stats.changeTotal)} ${unit}`
                : '—'}
            </div>
            <div style={{ fontSize: 10, color: '#9CA3AF', marginTop: 2 }}>
              {mergedRecords.length} {t('weigh-ins')}
            </div>
          </div>
        </div>

        {/* Monochrome Weight Trend Curve */}
        <div
          onTouchStart={e => e.stopPropagation()}
          style={{
            background: '#111114',
            border: '1px solid #303036',
            borderRadius: 12,
            padding: '12px'
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: '#A1A1AA', textTransform: 'uppercase' }}>
              {t('Weight Trend & Progress')}
            </span>
            {selectedIdx != null && chartModel?.coords[selectedIdx] && (
              <span style={{ fontSize: 11, fontWeight: 700, color: '#FFFFFF' }}>
                {chartModel.coords[selectedIdx].rec.timeLabel}: {fmtWeight(chartModel.coords[selectedIdx].rec.weight_kg)} {unit}
              </span>
            )}
          </div>

          {!chartModel ? (
            <div style={{ padding: '24px 12px', textAlign: 'center', fontSize: 12, color: '#9CA3AF' }}>
              {t('No body weight records yet. Post-workout weight logs automatically appear here.')}
            </div>
          ) : (
            <svg viewBox={`0 0 ${chartModel.W} ${chartModel.H}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
              <line x1={chartModel.padX} y1={chartModel.H - chartModel.padY} x2={chartModel.W - chartModel.padX} y2={chartModel.H - chartModel.padY} stroke="#303036" strokeWidth="1" />
              <line x1={chartModel.padX} y1={chartModel.padY} x2={chartModel.W - chartModel.padX} y2={chartModel.padY} stroke="#242429" strokeWidth="1" strokeDasharray="3 3" />
              <text x="2" y={chartModel.padY + 4} fill="#9CA3AF" fontSize="8">{chartModel.maxW.toFixed(1)}</text>
              <text x="2" y={chartModel.H - chartModel.padY} fill="#9CA3AF" fontSize="8">{chartModel.minW.toFixed(1)}</text>

              {chartModel.coords.length > 1 && (
                <polyline
                  points={chartModel.polyline}
                  fill="none"
                  stroke="#F5F5F5"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}

              {chartModel.coords.map((c, idx) => (
                <g key={c.rec.date + idx} onClick={() => setSelectedIdx(idx)} style={{ cursor: 'pointer' }}>
                  <circle cx={c.x} cy={c.y} r="4" fill={selectedIdx === idx ? '#FFFFFF' : '#1C1C20'} stroke="#F5F5F5" strokeWidth="2" />
                  {(idx === 0 || idx === chartModel.coords.length - 1) && (
                    <text x={c.x} y={chartModel.H - 4} fill="#9CA3AF" fontSize="8" textAnchor="middle">
                      {c.rec.date.slice(5)}
                    </text>
                  )}
                </g>
              ))}
            </svg>
          )}
        </div>
      </div>

      {/* Historical Records List */}
      <div className="card" style={{ background: '#1C1C20', border: '1px solid #303036', borderRadius: 16, padding: '16px 18px' }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: '#A1A1AA', textTransform: 'uppercase', marginBottom: 10 }}>
          {t('Historical Weight Records')} ({reversedRecords.length})
        </div>

        {reversedRecords.length === 0 ? (
          <div style={{ fontSize: 12, color: '#9CA3AF', padding: '12px 0' }}>
            {t('No weight measurements saved yet.')}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {reversedRecords.slice(0, 20).map((rec, idx) => (
              <div key={rec.date} style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
                background: '#242429',
                border: '1px solid #303036',
                borderRadius: 12,
                padding: '10px 12px'
              }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 15, color: '#FFFFFF', fontVariantNumeric: 'tabular-nums' }}>
                      {fmtWeight(rec.weight_kg)} {unit}
                    </strong>
                    <span style={{
                      fontSize: 10,
                      fontWeight: 700,
                      padding: '2px 7px',
                      borderRadius: 6,
                      background: rec.source === 'workout_log' ? '#F5F5F5' : '#111114',
                      color: rec.source === 'workout_log' ? '#09090B' : '#A1A1AA',
                      border: '1px solid #303036'
                    }}>
                      {rec.source === 'workout_log' ? t('Workout Weight Log') : t('Manual Entry')}
                    </span>
                  </div>
                  <div style={{ fontSize: 11, color: '#A1A1AA', marginTop: 3 }}>
                    {rec.timeLabel}
                    {rec.notes && rec.notes !== 'Synced from Workout Log' ? ` · ${rec.notes}` : ''}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                  <button
                    type="button"
                    aria-label={t('Edit weight for {0}', rec.date)}
                    onClick={() => {
                      setEntryDate(rec.date)
                      setWeightInput(String(rec.weight_kg))
                      setNoteInput(rec.notes && rec.notes !== 'Synced from Workout Log' ? rec.notes : '')
                      setShowAddForm(true)
                    }}
                    style={{
                      width: 32,
                      height: 32,
                      borderRadius: 8,
                      background: '#1C1C20',
                      border: '1px solid #303036',
                      color: '#F5F5F5',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer'
                    }}
                  >
                    <Icon name="pencil" size={13} />
                  </button>
                  <button
                    type="button"
                    aria-label={t('Delete weight for {0}', rec.date)}
                    onClick={() => handleDeleteRecord(rec)}
                    style={{
                      width: 32,
                      height: 32,
                      borderRadius: 8,
                      background: 'rgba(239, 68, 68, 0.1)',
                      border: '1px solid rgba(239, 68, 68, 0.28)',
                      color: '#EF4444',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer'
                    }}
                  >
                    <Icon name="trash" size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
