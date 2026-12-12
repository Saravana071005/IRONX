import { evaluateOverloadGuidance } from '../lib/overload.js'
import { useEffect, useState, useMemo, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore, saveActiveWorkoutLocally } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { exOr, allExercises, BODYPARTS, registerCustom } from '../lib/exercises.js'
import { effectiveRoutine, lastEntryFor, getPreviousExercisePerformance, bestWeightFor, buildSets, setsDoneActive, supersetUnits, unitOf, setLabel, modeOf, EFFORT, effortOf, stepEffort, capEffort, fmtSec } from '../lib/history.js'
import { fmtNum, fmtDate, todayISO, exCount, DAYN, uid } from '../lib/format.js'
import { beep, vibrate, unlockAudio, playHaptic } from '../lib/sound.js'
import { t } from '../lib/i18n.js'
import { api, API_BASE } from '../lib/api.js'
import Media from '../components/Media.jsx'
import ReplaceExerciseModal from '../components/ReplaceExerciseModal.jsx'
import { preloadUpcomingExercises } from '../lib/mediaCache.js'
import {
  getStructuredExerciseMeta,
  applySessionExerciseReplacement,
  restoreOriginalExerciseInSession,
  ensureFullCatalogLoaded
} from '../lib/exerciseReplacement.js'
import { startFlow, exercisePicker, exConfigSheet, exerciseDetailSheet, topWeightSheet, finishWorkout, workoutCompleteSheet, confirmSheet, cardioSheet, FinishSummary } from '../sheets.jsx'
import Icon from '../components/Icon.jsx'
import { Button, Check, NumberField } from '../components/ui.jsx'
import { nextPrescription, applyPrescription } from '../lib/progression.js'
import { glyphOf } from '../lib/glyphs.js'
import {
  getUserTemplates,
  getTodayScheduledWorkout,
  createSessionFromTemplate,
  saveSessionChangesToTemplate,
  getTodayDisplayDate
} from '../lib/customPlanner.js'

const useSafeS = () => {
  const hookS = useStore(s => s.S)
  return (typeof window === 'undefined' && useStore.getState().S) ? useStore.getState().S : hookS
}

/* ---------- start chooser (no active workout) ---------- */
function StartChooser() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const { toast } = useUI()

  const todayStr = todayISO()
  const today = new Date()
  const todayInfo = getTodayDisplayDate(today)
  const todayScheduled = getTodayScheduledWorkout(S, today)
  const userTemplates = useMemo(() => getUserTemplates(S), [S.workoutTemplates])

  // Restore completed summary if user returns from iPhone preview or if page was refreshed
  useEffect(() => {
    try {
      const raw = localStorage.getItem('gym_last_completed_workout')
      if (raw) {
        const data = JSON.parse(raw)
        if (data?.w && Date.now() - (data.timestamp || 0) < 15 * 60 * 1000) {
          const currentSheets = useUI.getState().sheets
          if (!currentSheets || currentSheets.length === 0) {
            useUI.getState().openSheet(c => (
              <FinishSummary
                w={data.w}
                prs={data.prs || []}
                e1prs={data.e1prs || []}
                progressionData={data.progressionData}
                close={c}
              />
            ), { kind: 'center', locked: true, className: 'finish-summary-modal' })
          }
        }
      }
    } catch {}
  }, [])

  // Complete exercise dataset excluding pure cardio
  const allEx = useMemo(() => allExercises(S), [S.customEx])

  // Search & filter state
  const [search, setSearch] = useState('')
  const [selectedBp, setSelectedBp] = useState('All')
  const [selectedExIds, setSelectedExIds] = useState([])

  // Modal for + Add Custom Exercise
  const [customModalOpen, setCustomModalOpen] = useState(false)
  const [customForm, setCustomForm] = useState({
    name: '',
    category: 'Shoulder',
    type: 'strength',
    equipment: 'Dumbbell',
    defaultSets: 3,
    defaultReps: 10,
    defaultWeight: 0
  })
  const [customError, setCustomError] = useState('')

  const availableCategories = useMemo(() => {
    const list = BODYPARTS.filter(b => b && b.toLowerCase() !== 'cardio')
    return ['All', ...list]
  }, [])

  const filteredExercises = useMemo(() => {
    const q = (search || '').trim().toLowerCase()
    return allEx.filter(e => {
      if (!e) return false
      if (e.mode === 'cardio' || (e.bp && String(e.bp).toLowerCase() === 'cardio')) return false
      const bp = String(e.bp || e.category || '')
      const matchCat = selectedBp === 'All' || bp.toLowerCase() === selectedBp.toLowerCase()
      if (!matchCat) return false
      if (!q) return true
      const name = String(e.name || e.n || '').toLowerCase()
      const eq = String(e.eq || e.equipment || '').toLowerCase()
      const tg = String(e.tg || e.target || '').toLowerCase()
      return name.includes(q) || eq.includes(q) || tg.includes(q)
    })
  }, [allEx, selectedBp, search])

  const toggleSelectEx = (exId) => {
    setSelectedExIds(prev =>
      prev.includes(exId) ? prev.filter(id => id !== exId) : [...prev, exId]
    )
  }

  const handleStartSelected = () => {
    if (selectedExIds.length === 0) return
    const selectedList = selectedExIds.map(id => allEx.find(e => e.id === id)).filter(Boolean)
    const entries = selectedList.map(ex => {
      const sCount = ex.defaultSets || 3
      const rCount = ex.defaultReps || 10
      const wCount = ex.defaultWeight || 0
      const sets = []
      for (let i = 0; i < sCount; i++) {
        sets.push({
          setNum: i + 1,
          w: wCount,
          r: rCount,
          done: false
        })
      }
      return {
        id: ex.id,
        name: ex.name || ex.n || t('Exercise'),
        target: { reps: rCount, weight: wCount, sets: sCount },
        sets
      }
    })

    const session = {
      id: uid(),
      d: todayStr,
      start: Date.now(),
      name: selectedList.length === 1 ? (selectedList[0].name || selectedList[0].n || t('Custom Workout')) : t('Custom Workout'),
      bw: null,
      cur: 0,
      entries
    }
    update(s => { s.active = session })
    toast(t('Started workout with {0} exercises', entries.length))
  }

  const handleSaveCustom = (e) => {
    e?.preventDefault()
    if (!customForm.name.trim()) {
      setCustomError(t('Exercise name is required'))
      return
    }
    const newEx = {
      id: 'cust_' + uid(),
      name: customForm.name.trim(),
      n: customForm.name.trim(),
      category: customForm.category,
      bp: customForm.category,
      type: customForm.type,
      equipment: customForm.equipment,
      eq: customForm.equipment,
      defaultSets: Number(customForm.defaultSets) || 3,
      defaultReps: Number(customForm.defaultReps) || 10,
      defaultWeight: Number(customForm.defaultWeight) || 0,
      createdAt: new Date().toISOString()
    }

    update(s => {
      s.customEx = [...(s.customEx || []), newEx]
      s.libraryEx = [...(s.libraryEx || []), newEx]
    })
    registerCustom([newEx])

    // Automatically select the newly created exercise
    setSelectedExIds(prev => [...prev, newEx.id])
    setCustomModalOpen(false)
    setCustomForm({
      name: '',
      category: 'Shoulder',
      type: 'strength',
      equipment: 'Dumbbell',
      defaultSets: 3,
      defaultReps: 10,
      defaultWeight: 0
    })
    toast(t('Added and selected {0}', newEx.name))
  }

  return (
    <div className="narrow">
      {/* Header */}
      <div className="hdr" style={{ marginBottom: 16 }}>
        <div>
          <h1 style={{ fontSize: 24, fontWeight: 700, margin: 0 }}>{t('Start Workout')}</h1>
          <div className="sub" style={{ fontSize: 13, color: 'var(--label-2)', marginTop: 2 }}>
            {todayInfo.fullFormatted}
          </div>
        </div>
      </div>

      {/* 1. Dedicated Cardio Section (Kept Strictly Separate from Strength Lists) */}
      <div
        className="card"
        style={{
          padding: '14px 16px',
          marginBottom: 16,
          background: 'var(--surface-1)',
          border: '1px solid var(--sep)',
          borderRadius: 14
        }}
      >
        <div className="row between" style={{ alignItems: 'center' }}>
          <div className="row" style={{ gap: 10, alignItems: 'center' }}>
            <span
              className="lrow-i"
              style={{
                width: 38,
                height: 38,
                borderRadius: 10,
                background: 'var(--mint-light)',
                color: 'var(--mint)',
                fontSize: 18
              }}
            >
              <Icon name="figureRun" />
            </span>
            <div>
              <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--label)' }}>
                {t('Cardio Session')}
              </div>
              <div className="muted small" style={{ fontSize: 12 }}>
                {t('Walking · Running · Jogging')}
              </div>
            </div>
          </div>
          <Button
            size="sm"
            variant="tinted"
            icon="figureRun"
            onClick={() => cardioSheet(null, todayStr)}
          >
            {t('Log Cardio')}
          </Button>
        </div>
      </div>

      {/* 2. Today's Scheduled Workout (from Weekly Workout Planner) */}
      {todayScheduled?.template && (
        <div className="card" style={{ borderLeft: '4px solid var(--mint)', marginBottom: 16 }}>
          <div className="row between" style={{ alignItems: 'flex-start', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--mint)', letterSpacing: '0.05em' }}>
                {t("TODAY'S SCHEDULED WORKOUT")}
              </div>
              <div style={{ fontSize: 19, fontWeight: 800, color: 'var(--label)', marginTop: 2 }}>
                {todayScheduled.template.name}
              </div>
              <div className="muted small" style={{ fontSize: 12 }}>
                {todayScheduled.template.exercises?.length || 0} {t('exercises in template')}
              </div>
            </div>
            <Button
              variant="primary"
              size="md"
              icon="play"
              onClick={() => {
                const session = createSessionFromTemplate(S, todayScheduled.template.id, todayStr)
                if (session) {
                  update(s => { s.active = session })
                }
              }}
            >
              {t('Start Scheduled')}
            </Button>
          </div>
        </div>
      )}

      {/* 3. Your Saved Custom Templates (One-Click Start) */}
      {userTemplates.length > 0 && (
        <div style={{ marginBottom: 18 }}>
          <div className="row between" style={{ alignItems: 'center', marginBottom: 8 }}>
            <div style={{ fontSize: 13, fontWeight: 700, textTransform: 'uppercase', color: 'var(--label-2)', letterSpacing: '0.04em' }}>
              {t('Your Saved Templates')} ({userTemplates.length})
            </div>
            <button
              className="btn sm ghost"
              style={{ fontSize: 12 }}
              onClick={() => nav('/library')}
            >
              {t('Manage Templates')}
            </button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 8 }}>
            {userTemplates.map(tpl => (
              <div
                key={tpl.id}
                className="card tappable"
                style={{
                  margin: 0,
                  padding: '10px 12px',
                  borderRadius: 12,
                  border: '1px solid var(--sep)',
                  background: 'var(--surface-1)',
                  cursor: 'pointer'
                }}
                onClick={() => {
                  const session = createSessionFromTemplate(S, tpl.id, todayStr)
                  if (session) {
                    update(s => { s.active = session })
                  }
                }}
              >
                <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--label)' }}>
                  {tpl.name}
                </div>
                <div className="muted small" style={{ fontSize: 11, marginTop: 2 }}>
                  {tpl.exercises?.length || 0} {t('exercises')}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4. Complete Project Exercise Dataset Selection Screen */}
      <div className="card" style={{ padding: '16px', marginBottom: 16 }}>
        <div className="row between" style={{ alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>
              {t('Select Exercises from Library')}
            </h3>
            <div className="muted small" style={{ fontSize: 12 }}>
              {t('Choose any exercises to start a workout session')}
            </div>
          </div>
          <Button
            size="sm"
            variant="tinted"
            icon="plus"
            onClick={() => {
              setCustomError('')
              setCustomModalOpen(true)
            }}
          >
            {t('+ Add Custom Exercise')}
          </Button>
        </div>

        {/* Search Bar */}
        <div style={{ position: 'relative', marginBottom: 12 }}>
          <span style={{ position: 'absolute', left: 12, top: 11, color: 'var(--label-3)' }}>
            <Icon name="search" />
          </span>
          <input
            type="search"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder={t('Search exercise by name…')}
            className="field"
            style={{
              width: '100%',
              paddingLeft: 36,
              paddingRight: search ? 36 : 12,
              height: 40,
              borderRadius: 10,
              boxSizing: 'border-box'
            }}
          />
          {search && (
            <button
              className="iconbtn"
              style={{ position: 'absolute', right: 6, top: 6, width: 28, height: 28 }}
              onClick={() => setSearch('')}
            >
              <Icon name="xmark" />
            </button>
          )}
        </div>

        {/* Category Filter Chips */}
        <div
          style={{
            display: 'flex',
            gap: 6,
            overflowX: 'auto',
            paddingBottom: 8,
            marginBottom: 12,
            WebkitOverflowScrolling: 'touch'
          }}
        >
          {availableCategories.map(cat => (
            <button
              key={cat}
              type="button"
              className="btn sm"
              style={{
                borderRadius: 9999,
                padding: '4px 12px',
                fontSize: 12,
                fontWeight: selectedBp === cat ? 700 : 500,
                background: selectedBp === cat ? 'var(--mint)' : 'var(--surface-2)',
                color: selectedBp === cat ? '#fff' : 'var(--label)',
                border: 'none',
                cursor: 'pointer',
                whiteSpace: 'nowrap'
              }}
              onClick={() => setSelectedBp(cat)}
            >
              {cat}
            </button>
          ))}
        </div>

        {/* Exercise List */}
        <div style={{ maxHeight: 380, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
          {filteredExercises.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '28px 12px', color: 'var(--label-3)' }}>
              <Icon name="dumbbell" style={{ fontSize: 24, marginBottom: 6 }} />
              <div style={{ fontSize: 13 }}>{t('No exercises found matching your filter')}</div>
              <button
                className="btn sm ghost"
                style={{ marginTop: 8, color: 'var(--mint)' }}
                onClick={() => {
                  setCustomError('')
                  setCustomModalOpen(true)
                }}
              >
                {t('+ Add Custom Exercise')}
              </button>
            </div>
          ) : (
            filteredExercises.slice(0, 100).map(ex => {
              const isSelected = selectedExIds.includes(ex.id)
              return (
                <div
                  key={ex.id}
                  onClick={() => toggleSelectEx(ex.id)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: isSelected ? 'var(--mint-light)' : 'var(--surface-1)',
                    border: isSelected ? '1px solid var(--mint)' : '1px solid var(--sep)',
                    cursor: 'pointer',
                    transition: 'all 0.15s ease'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                    <div
                      style={{
                        width: 20,
                        height: 20,
                        borderRadius: 6,
                        border: isSelected ? 'none' : '2px solid var(--label-3)',
                        background: isSelected ? 'var(--mint)' : 'transparent',
                        color: '#fff',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 12,
                        flex: 'none'
                      }}
                    >
                      {isSelected && '✓'}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--label)' }}>
                        {ex.name || ex.n || t('Exercise')}
                      </div>
                      <div className="muted small" style={{ fontSize: 11, display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
                        <span style={{ textTransform: 'capitalize' }}>{ex.bp || ex.category || 'General'}</span>
                        {(ex.eq || ex.equipment) && <span>· {ex.eq || ex.equipment}</span>}
                        {ex.type && <span>· {ex.type}</span>}
                      </div>
                    </div>
                  </div>
                  <span
                    className="tag"
                    style={{
                      fontSize: 11,
                      background: isSelected ? 'var(--mint)' : 'var(--surface-2)',
                      color: isSelected ? '#fff' : 'var(--label-2)',
                      borderRadius: 6
                    }}
                  >
                    {isSelected ? t('Selected') : t('Select')}
                  </span>
                </div>
              )
            })
          )}
        </div>

        {/* Selection Action Bar */}
        {selectedExIds.length > 0 && (
          <div
            style={{
              marginTop: 14,
              paddingTop: 12,
              borderTop: '1px solid var(--sep)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12
            }}
          >
            <div>
              <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--label)' }}>
                {selectedExIds.length} {t(selectedExIds.length === 1 ? 'exercise selected' : 'exercises selected')}
              </div>
              <button
                className="btn sm ghost"
                style={{ fontSize: 11, padding: 0, color: 'var(--label-3)' }}
                onClick={() => setSelectedExIds([])}
              >
                {t('Clear selection')}
              </button>
            </div>
            <Button
              variant="primary"
              size="md"
              icon="play"
              onClick={handleStartSelected}
            >
              {t('Start Workout ({0})', selectedExIds.length)}
            </Button>
          </div>
        )}
      </div>

      {/* 5. Custom Exercise Modal */}
      {customModalOpen && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: 'rgba(0,0,0,0.65)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 9999,
            padding: 16
          }}
        >
          <div
            className="card"
            style={{
              maxWidth: 420,
              width: '100%',
              maxHeight: '90vh',
              overflowY: 'auto',
              background: 'var(--surface-1)',
              padding: '20px',
              borderRadius: 16
            }}
          >
            <div className="row between" style={{ marginBottom: 14, alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                {t('Create Custom Exercise')}
              </h3>
              <button className="iconbtn" onClick={() => setCustomModalOpen(false)}>
                <Icon name="xmark" />
              </button>
            </div>

            <form onSubmit={handleSaveCustom}>
              {customError && (
                <div style={{ color: 'var(--coral)', fontSize: 12, marginBottom: 10 }}>
                  {customError}
                </div>
              )}

              <div style={{ marginBottom: 12 }}>
                <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                  {t('Exercise Name *')}
                </label>
                <input
                  type="text"
                  className="field"
                  value={customForm.name}
                  onChange={e => setCustomForm(f => ({ ...f, name: e.target.value }))}
                  placeholder="e.g. Arnold Dumbbell Press"
                  required
                  autoFocus
                  style={{ width: '100%', boxSizing: 'border-box' }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 12 }}>
                <div>
                  <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                    {t('Category')}
                  </label>
                  <select
                    className="field"
                    value={customForm.category}
                    onChange={e => setCustomForm(f => ({ ...f, category: e.target.value }))}
                    style={{ width: '100%', boxSizing: 'border-box' }}
                  >
                    {['Shoulder', 'Chest', 'Back', 'Legs', 'Arms', 'Core', 'Full Body'].map(c => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                    {t('Equipment')}
                  </label>
                  <select
                    className="field"
                    value={customForm.equipment}
                    onChange={e => setCustomForm(f => ({ ...f, equipment: e.target.value }))}
                    style={{ width: '100%', boxSizing: 'border-box' }}
                  >
                    {['Dumbbell', 'Barbell', 'Cable', 'Machine', 'Bodyweight', 'Kettlebell'].map(eq => (
                      <option key={eq} value={eq}>{eq}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, marginBottom: 16 }}>
                <div>
                  <label style={{ display: 'block', fontSize: 11, fontWeight: 600, marginBottom: 4 }}>
                    {t('Sets')}
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="20"
                    className="field"
                    value={customForm.defaultSets}
                    onChange={e => setCustomForm(f => ({ ...f, defaultSets: e.target.value }))}
                    style={{ width: '100%', boxSizing: 'border-box' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: 11, fontWeight: 600, marginBottom: 4 }}>
                    {t('Reps')}
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    className="field"
                    value={customForm.defaultReps}
                    onChange={e => setCustomForm(f => ({ ...f, defaultReps: e.target.value }))}
                    style={{ width: '100%', boxSizing: 'border-box' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: 11, fontWeight: 600, marginBottom: 4 }}>
                    {t('Weight (kg)')}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    className="field"
                    value={customForm.defaultWeight}
                    onChange={e => setCustomForm(f => ({ ...f, defaultWeight: e.target.value }))}
                    style={{ width: '100%', boxSizing: 'border-box' }}
                  />
                </div>
              </div>

              <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
                <Button variant="ghost" onClick={() => setCustomModalOpen(false)}>
                  {t('Cancel')}
                </Button>
                <Button variant="primary" type="submit">
                  {t('Save & Select')}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

/* ---------- elapsed clock (isolated so the workout tree doesn't re-render every second) ---------- */
function Elapsed({ start }) {
  const [t, setT] = useState('0:00')
  useEffect(() => {
    const tick = () => { const s = Math.floor((Date.now() - start) / 1000); setT(Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')) }
    tick(); const iv = setInterval(tick, 1000); return () => clearInterval(iv)
  }, [start])
  return <span>{t}</span>
}

/* ---------- Previous workout performance tracking card ---------- */
function PreviousPerformanceCard({ exId, unit, activeWorkoutId }) {
  const S = useSafeS()
  const perf = useMemo(() => {
    return getPreviousExercisePerformance(S, exId, activeWorkoutId)
  }, [S.workouts, exId, activeWorkoutId])

  if (!perf.found) {
    return (
      <div
        className="prev-perf-card empty"
        style={{
          background: 'var(--bg-secondary, #141417)',
          border: '1px dashed var(--borders, #2A2A30)',
          borderRadius: 10,
          padding: '10px 14px',
          margin: '8px 0 10px 0',
          display: 'flex',
          flexDirection: 'column',
          gap: 3
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--dim, #A1A1AA)', fontSize: 13, fontWeight: 600 }}>
          <Icon name="history" style={{ width: 14, height: 14, opacity: 0.8 }} />
          <span>{t('No previous session for this exercise.')}</span>
        </div>
        <div style={{ fontSize: 11, color: 'var(--dim, #71717A)', lineHeight: 1.3 }}>
          {t('First time logging this variation. Complete sets below to establish your baseline.')}
        </div>
      </div>
    )
  }

  const isReps = perf.mode === 'reps'
  const isTime = perf.mode === 'time'
  const isCardio = perf.mode === 'cardio'

  return (
    <div
      className="prev-perf-card"
      style={{
        background: 'var(--bg-secondary, #141417)',
        border: '1px solid var(--borders, #2E2E36)',
        borderRadius: 10,
        padding: '10px 12px',
        margin: '8px 0 10px 0',
        boxShadow: '0 2px 8px rgba(0, 0, 0, 0.25)'
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 8,
          borderBottom: '1px solid var(--borders, #2A2A30)',
          paddingBottom: 6
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--fg, #FAFAFA)' }}>
            {t('Previous Session')} – {perf.formattedDate}
          </span>
          {perf.workoutName && perf.workoutName !== 'Workout' && (
            <span
              style={{
                fontSize: 10,
                fontWeight: 600,
                background: 'rgba(255, 255, 255, 0.08)',
                color: 'var(--dim, #A1A1AA)',
                padding: '2px 6px',
                borderRadius: 4,
                maxWidth: 140,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap'
              }}
            >
              {perf.workoutName}
            </span>
          )}
        </div>
        <span style={{ fontSize: 11, color: 'var(--dim, #A1A1AA)', fontWeight: 500 }}>
          {perf.sets.length} {perf.sets.length === 1 ? t('set') : t('sets')}
        </span>
      </div>

      <div style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, textAlign: 'left' }}>
          <thead>
            <tr style={{ color: 'var(--dim, #71717A)', borderBottom: '1px solid var(--borders, #222226)', fontSize: 11 }}>
              <th style={{ padding: '4px 6px', fontWeight: 600 }}>{t('Set')}</th>
              {isReps && (
                <>
                  <th style={{ padding: '4px 6px', fontWeight: 600, textAlign: 'right' }}>{t('Weight ({0})', unit || 'kg')}</th>
                  <th style={{ padding: '4px 6px', fontWeight: 600, textAlign: 'right' }}>{t('Reps')}</th>
                </>
              )}
              {isTime && (
                <>
                  <th style={{ padding: '4px 6px', fontWeight: 600, textAlign: 'right' }}>{t('Duration')}</th>
                  <th style={{ padding: '4px 6px', fontWeight: 600, textAlign: 'right' }}>{t('Weight ({0})', unit || 'kg')}</th>
                </>
              )}
              {isCardio && (
                <>
                  <th style={{ padding: '4px 6px', fontWeight: 600, textAlign: 'right' }}>{t('Duration')}</th>
                  <th style={{ padding: '4px 6px', fontWeight: 600, textAlign: 'right' }}>{t('Speed')}</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {perf.sets.map((s, idx) => (
              <tr
                key={idx}
                style={{
                  borderBottom: idx < perf.sets.length - 1 ? '1px solid var(--borders, rgba(255, 255, 255, 0.04))' : 'none',
                  color: 'var(--fg, #E4E4E7)'
                }}
              >
                <td style={{ padding: '5px 6px', fontWeight: 600, color: 'var(--dim, #A1A1AA)' }}>
                  {s.warmup ? (
                    <span style={{ color: 'var(--acc, #FFAA00)', background: 'rgba(255, 170, 0, 0.12)', padding: '1px 5px', borderRadius: 3, fontSize: 10 }}>W</span>
                  ) : (
                    <span>{t('Set {0}', s.setNumber || idx + 1)}</span>
                  )}
                </td>
                {isReps && (
                  <>
                    <td style={{ padding: '5px 6px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
                      {fmtNum(s.w)} {unit || 'kg'}
                    </td>
                    <td style={{ padding: '5px 6px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
                      {s.r}
                      {s.rir != null ? <span style={{ fontSize: 10, color: 'var(--dim, #71717A)', marginLeft: 4 }}>RIR {s.rir}</span> : null}
                      {s.rpe != null ? <span style={{ fontSize: 10, color: 'var(--dim, #71717A)', marginLeft: 4 }}>RPE {s.rpe}</span> : null}
                    </td>
                  </>
                )}
                {isTime && (
                  <>
                    <td style={{ padding: '5px 6px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
                      {fmtSec(s.sec)}
                    </td>
                    <td style={{ padding: '5px 6px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                      {s.w > 0 ? `${fmtNum(s.w)} ${unit || 'kg'}` : t('BW')}
                    </td>
                  </>
                )}
                {isCardio && (
                  <>
                    <td style={{ padding: '5px 6px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
                      {s.min} min
                    </td>
                    <td style={{ padding: '5px 6px', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                      {fmtNum(s.speed)} km/h
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/* ---------- one exercise block (reps: weight×reps · time: a held duration · cardio: duration+speed) ---------- */
function ExerciseBlock({ entryIdx, compact, onToggle, onToggleWarmup, onField, onAddSet, onAddWarmupSet, onRemoveSet, onStartTimed, onOpenMenu, onReplace, onRestoreOriginal }) {
  const S = useSafeS()
  const working = useUI(s => s.work)
  const entry = S.active.entries[entryIdx]
  const rawEx = exOr(entry.id)
  const meta = useMemo(() => getStructuredExerciseMeta(rawEx.missing ? entry : rawEx, S.customEx), [rawEx, entry, S.customEx])
  const ex = rawEx.missing ? { ...meta.sourceEx, id: entry.id, n: meta.name, bp: meta.muscleGroup, tg: meta.primaryMuscle, eq: meta.equipment } : rawEx
  const isReplaced = !!(entry.plannedExerciseId && entry.plannedExerciseId !== entry.id)
  const mode = modeOf({ ...(entry.target || {}), id: entry.id })
  const cardio = mode === 'cardio'
  const timed = mode === 'time'
  const last = lastEntryFor(S, entry.id)
  const best = cardio ? 0 : Math.max(bestWeightFor(S, entry.id), (S.exWeights[entry.id] || {}).w || 0)
  const plan = entry.plan
  const col1 = cardio ? { f: 'min', step: 1, dec: false, hd: t('Duration (min)') }
    : timed ? { f: 'sec', step: 5, dec: false, hd: t('Seconds') }
      : { f: 'w', step: 2.5, dec: true, hd: t('Weight ({0})', S.unit) }
  const col2 = cardio ? { f: 'speed', step: 0.5, dec: true, hd: t('Speed (km/h)') }
    : timed ? { f: 'w', step: 2.5, dec: true, hd: t('Weight ({0})', S.unit) }
      : { f: 'r', step: 1, dec: false, hd: t('Reps') }
  const kind = effortOf(S)
  const eff = EFFORT[kind]
  const col3 = mode === 'reps' && eff ? { ...eff, eff: kind, dec: true, opt: true, hd: t(eff.hd) } : null

  const bump = (s, i, col, dir) => {
    if (col.eff) return onField(i, col.f, stepEffort(col.eff, s[col.f], dir))
    onField(i, col.f, Math.max(0, Math.round(((s[col.f] || 0) + dir * col.step) * 100) / 100))
  }

  const cell = (s, i, col, cls) => (
    <div className={'stp ' + cls}>
      <button aria-label="Decrease" onClick={() => bump(s, i, col, -1)}><Icon name="minus" /></button>
      <span className="val"><NumberField decimal={col.dec} nullable={col.opt} value={s[col.f] ?? ''}
        onChange={v => onField(i, col.f, col.eff ? capEffort(col.eff, v) : v)} /></span>
      <button aria-label="Increase" onClick={() => bump(s, i, col, 1)}><Icon name="plus" /></button>
    </div>
  )

  const getSetBadge = idx => {
    const s = entry.sets[idx]
    if (s.warmup) return 'W'
    const workIdx = entry.sets.slice(0, idx + 1).filter(x => !x.warmup).length
    return workIdx
  }

  return <>
    <Media ex={ex} key={entry.id} compact={compact} minimizable />
    <div className="row between" style={{ marginBottom: 6, gap: 8 }}>
      <div style={{ fontSize: compact ? 17 : 20, fontWeight: 600, letterSpacing: '-.02em', textTransform: 'capitalize', lineHeight: 1.2 }}>{ex.n}</div>
      <div className="row" style={{ gap: 6, flex: 'none' }}>
        {onReplace && (
          <Button size="xs" variant="tinted" icon="shuffle" onClick={onReplace}>
            {t('Replace Exercise')}
          </Button>
        )}
        {onOpenMenu && <button className="iconbtn" aria-label={t('Exercise options')} title={t('Options')} onClick={onOpenMenu}><Icon name="gear" /></button>}
        <button className="iconbtn" aria-label={t('Details')} title={t('Details')} onClick={() => exerciseDetailSheet(ex)}><Icon name="info" /></button>
      </div>
    </div>
    {isReplaced && (
      <div
        className="row between"
        style={{
          gap: 8,
          marginBottom: 8,
          padding: '6px 10px',
          borderRadius: 10,
          background: 'var(--surface-2)',
          border: '1px solid var(--sep)',
          alignItems: 'center',
          flexWrap: 'wrap'
        }}
      >
        <div style={{ fontSize: 12, color: 'var(--label-2)' }}>
          <strong style={{ color: 'var(--acc)' }}>{t('Session replacement')}</strong> · {t('Planned')}: <span className="capitalize">{entry.plannedExerciseName || entry.plannedExerciseId}</span>
        </div>
        {onRestoreOriginal && (
          <Button size="xs" variant="ghost" icon="reset" onClick={onRestoreOriginal}>
            {t('Restore Original')}
          </Button>
        )}
      </div>
    )}
    <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
      {cardio && <span className="tag acc"><Icon name="figureRun" />{t('Cardio')}</span>}
      {(ex.tg || ex.bp) && <span className="tag">{t(ex.tg || ex.bp)}</span>}
      {meta?.muscleRegion && meta.muscleRegion !== 'Cardio' && <span className="tag">{meta.muscleRegion}</span>}
      {ex.eq && <span className="tag">{t(ex.eq)}</span>}
      {best > 0 && <span className="tag nocap">{t('Best:')} {fmtNum(best)} {S.unit}</span>}
    </div>
    <PreviousPerformanceCard exId={entry.id} unit={S.unit} activeWorkoutId={S.active?.id} />
    {plan && plan.why && plan.kind !== 'off' && <div className={'progline' + (plan.kind === 'deload' ? ' warn' : '')}>
      <Icon name={plan.kind === 'up' ? 'arrowUp' : plan.kind === 'deload' ? 'arrowDown' : 'lightbulb'} />
      <span>{t(...plan.why)}</span>
    </div>}
    <div className="card" style={{ marginTop: 10, marginBottom: 0 }}>
      <div className={'sethead' + (col3 ? ' eff3' : '')}><span className="n-sp" /><span className="w-sp">{col1.hd}</span><span className="r-sp">{col2.hd}</span>{col3 && <span className="eff-sp">{col3.hd}</span>}{timed && <span className="ck-sp" />}<span className="ck-sp" /></div>
      {entry.sets.map((s, i) => <div key={i} className={'setrow' + (s.done ? ' done' : '') + (s.warmup ? ' warmup-row' : '') + (col3 ? ' eff3' : '')}>
        <button
          className={'n setnum-btn' + (s.warmup ? ' warmup' : '')}
          title={s.warmup ? t('Warm-up set (click to switch to working set)') : t('Working set (click to switch to warm-up)')}
          onClick={() => onToggleWarmup && onToggleWarmup(i)}
        >
          {getSetBadge(i)}
        </button>
        {cell(s, i, col1, 'w')}
        {cell(s, i, col2, 'r')}
        {col3 && cell(s, i, col3, 'eff')}
        {timed && <button className="setgo" aria-label={t('Start set')} disabled={s.done || !!working}
          onClick={() => onStartTimed(i)}><Icon name="play" /></button>}
        <Check checked={s.done} onChange={() => onToggle(i)} />
      </div>)}
      <div style={{ height: 10 }} />
      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
        <Button size="sm" icon="flame" variant="tinted" onClick={onAddWarmupSet}>{t('+ Warm-up')}</Button>
        <Button size="sm" icon="plus" onClick={onAddSet}>{t('+ Set')}</Button>
        <Button size="sm" icon="minus" disabled={entry.sets.length <= 1} onClick={onRemoveSet}>{t('- Set')}</Button>
      </div>
    </div>
  </>
}

/* ---------- active workout ---------- */
function ActiveWorkout() {
  const nav = useNavigate()
  const S = useSafeS()
  const update = useStore(s => s.update)
  const saveStatus = useStore(s => s.workoutSaveStatus || 'saved')
  const syncActiveWorkout = useStore(s => s.syncActiveWorkout)
  const fieldDebounceRef = useRef(null)
  const { startRest, stopRest } = useUI()
  const [replaceIdx, setReplaceIdx] = useState(null)
  const rawActive = S.active
  const A = rawActive ? { ...rawActive, entries: Array.isArray(rawActive.entries) ? rawActive.entries : [] } : { id: '', cur: 0, entries: [] }

  useEffect(() => {
    ensureFullCatalogLoaded().catch(() => {})
  }, [])
  const units = supersetUnits(A.entries)
  const cur = Math.min(A.cur || 0, Math.max(0, A.entries.length - 1))
  const unit = A.entries.length ? unitOf(units, cur) : []
  const unitIdx = units.findIndex(u => u === unit)
  const isSuperset = unit.length > 1

  // Smart Resume: if A.cur points to an already-completed exercise, advance to first incomplete exercise
  useEffect(() => {
    if (!A || !A.entries || !A.entries.length) return
    const curIdx = Math.min(A.cur || 0, A.entries.length - 1)
    const curDone = A.entries[curIdx]?.sets?.length > 0 && A.entries[curIdx].sets.every(s => s && s.done)
    if (curDone) {
      const nextIncomplete = A.entries.findIndex(e => e.sets && e.sets.some(s => !s.done))
      if (nextIncomplete !== -1 && nextIncomplete !== curIdx) {
        update(s => { if (s.active) s.active.cur = nextIncomplete }, false)
      }
    }
  }, [A?.id])

  // Mobile app backgrounding & page lifecycle listeners for active workout autosave
  useEffect(() => {
    const flushActive = () => {
      const current = useStore.getState().S.active
      const uid = useStore.getState().user?.id
      if (current) {
        saveActiveWorkoutLocally(current, uid)
        useStore.getState().syncActiveWorkout(current)
      }
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushActive()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('pagehide', flushActive)
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('pagehide', flushActive)
    }
  }, [])

  useEffect(() => {
    if (A && Array.isArray(A.entries) && A.entries.length > 0) {
      preloadUpcomingExercises(A.entries, cur, 3)
    }
  }, [cur, A?.entries])

  const total = A.entries.reduce((n, e) => n + e.sets.length, 0)
  const done = setsDoneActive(A)

  const mutEntry = (idx, fn) => update(s => { fn(s.active.entries[idx]) }, true)
  const setField = (idx, i, field, v) => {
    mutEntry(idx, e => {
      if (v == null) delete e.sets[i][field]; else e.sets[i][field] = v
    })
    if (fieldDebounceRef.current) clearTimeout(fieldDebounceRef.current)
    fieldDebounceRef.current = setTimeout(() => {
      syncActiveWorkout()
    }, 400)
  }
  const modeAt = idx => modeOf({ ...(A.entries[idx].target || {}), id: A.entries[idx].id })

  const addSet = idx => mutEntry(idx, e => {
    const l = e.sets[e.sets.length - 1]
    const m = modeOf({ ...(e.target || {}), id: e.id })
    if (m === 'cardio') e.sets.push({ min: l ? l.min : (e.target.min || 20), speed: l ? l.speed : (e.target.speed || 8), done: false })
    else if (m === 'time') e.sets.push({ sec: l ? l.sec : (e.target.sec || 45), w: l ? (l.w || 0) : (e.target.weight || 0), done: false })
    else e.sets.push({ w: l ? l.w : 0, r: l ? l.r : e.target.reps, done: false })
  })

  const addWarmupSet = idx => mutEntry(idx, e => {
    const first = e.sets[0] || {}
    const m = modeOf({ ...(e.target || {}), id: e.id })
    const baseW = (e.sets.find(s => s.w > 0)?.w || (e.target?.weight || 20))
    const warmW = Math.max(0, Math.round(baseW * 0.5 * 10) / 10)
    e.sets.unshift({
      w: m === 'reps' ? warmW : (first.w || 0),
      r: m === 'reps' ? (e.target?.reps || 10) : undefined,
      sec: m === 'time' ? Math.round((e.target?.sec || 45) * 0.6) : undefined,
      min: m === 'cardio' ? 5 : undefined,
      speed: m === 'cardio' ? Math.max(1, (first.speed || 6) * 0.7) : undefined,
      warmup: true,
      done: false
    })
  })

  const toggleWarmup = (idx, i) => mutEntry(idx, e => {
    e.sets[i].warmup = !e.sets[i].warmup
  })

  const removeSet = idx => mutEntry(idx, e => { if (e.sets.length > 1) e.sets.pop() })

  const removeExercise = idx => {
    if (A.entries.length <= 1) {
      useUI.getState().toast(t('At least one exercise is required in a session'))
      return
    }
    confirmSheet({
      title: t('Remove exercise?'),
      message: t('This exercise will be removed from your current session.'),
      confirmText: t('Remove'),
      danger: true,
      onConfirm: () => update(s => {
        s.active.entries.splice(idx, 1)
        s.active.cur = Math.max(0, Math.min(s.active.cur, s.active.entries.length - 1))
      })
    })
  }

  const moveExercise = (idx, dir) => {
    const target = idx + dir
    if (target < 0 || target >= A.entries.length) return
    update(s => {
      const temp = s.active.entries[idx]
      s.active.entries[idx] = s.active.entries[target]
      s.active.entries[target] = temp
      s.active.cur = target
    })
  }

  const handleSmartReplace = (idx, replacementItem) => {
    const curState = useStore.getState().S
    const res = applySessionExerciseReplacement(curState.active, idx, replacementItem, curState, {
      reason: replacementItem?.reason
    })
    if (!res) return
    update(s => {
      s.active = res.nextActive
    })
    syncActiveWorkout(res.nextActive)
    setReplaceIdx(null)
    const repName = replacementItem?.meta?.name || replacementItem?.n || replacementItem?.name || t('Exercise')
    if (res.mode === 'split_after_completed_sets') {
      useUI.getState().toast(t('Kept completed sets on original exercise and switched remaining sets to {0}', repName))
    } else {
      useUI.getState().toast(t('Replaced with {0} for this session only', repName))
    }
  }

  const handleRestoreOriginal = idx => {
    const curState = useStore.getState().S
    const res = restoreOriginalExerciseInSession(curState.active, idx, curState)
    if (!res) return
    update(s => {
      s.active = res.nextActive
    })
    syncActiveWorkout(res.nextActive)
    useUI.getState().toast(t('Restored original planned exercise'))
  }

  const handleUnavailableEquipmentChange = nextList => {
    update(s => {
      if (s.active) s.active.unavailableEquipment = nextList
    }, false)
    syncActiveWorkout()
  }

  const openExerciseMenu = idx => {
    const currentEx = exOr(A.entries[idx].id)
    const curName = currentEx.missing ? (A.entries[idx].name || currentEx.n) : currentEx.n
    const hasReplaced = !!(A.entries[idx].plannedExerciseId && A.entries[idx].plannedExerciseId !== A.entries[idx].id)
    useUI.getState().openSheet(close => (
      <div>
        <h3 className="capitalize" style={{ marginBottom: 4 }}>{curName}</h3>
        <div className="muted small" style={{ marginBottom: 16 }}>{t('Manage exercise in this workout')}</div>
        <div className="list">
          <div className="item" onClick={() => { close(); setReplaceIdx(idx) }}>
            <span className="lrow-i"><Icon name="shuffle" /></span>
            <div className="grow"><div className="tt">{t('Replace exercise')}</div><div className="ss">{t('Find same-muscle & equipment alternatives')}</div></div>
            <Icon name="chevronRight" className="chev" />
          </div>
          {hasReplaced && (
            <div className="item" onClick={() => { close(); handleRestoreOriginal(idx) }}>
              <span className="lrow-i"><Icon name="reset" /></span>
              <div className="grow"><div className="tt">{t('Restore Original')}</div><div className="ss">{t('Switch back to {0}', A.entries[idx].plannedExerciseName)}</div></div>
            </div>
          )}
          {idx > 0 && <div className="item" onClick={() => { close(); moveExercise(idx, -1) }}>
            <span className="lrow-i"><Icon name="arrowUp" /></span>
            <div className="grow"><div className="tt">{t('Move earlier')}</div><div className="ss">{t('Perform earlier in session')}</div></div>
          </div>}
          {idx < A.entries.length - 1 && <div className="item" onClick={() => { close(); moveExercise(idx, 1) }}>
            <span className="lrow-i"><Icon name="arrowDown" /></span>
            <div className="grow"><div className="tt">{t('Move later')}</div><div className="ss">{t('Perform later in session')}</div></div>
          </div>}
          <div className="item" onClick={() => { close(); exerciseDetailSheet(currentEx) }}>
            <span className="lrow-i"><Icon name="info" /></span>
            <div className="grow"><div className="tt">{t('Exercise details')}</div><div className="ss">{t('Instructions & demo')}</div></div>
          </div>
          <div className="item danger" onClick={() => { close(); removeExercise(idx) }}>
            <span className="lrow-i" style={{ background: 'var(--red)' }}><Icon name="trash" /></span>
            <div className="grow"><div className="tt" style={{ color: 'var(--red)' }}>{t('Remove exercise')}</div><div className="ss">{t('Remove from this workout')}</div></div>
          </div>
        </div>
      </div>
    ))
  }

  const startTimed = (idx, i) => {
    const e = A.entries[idx]
    useUI.getState().startWork(e.sets[i].sec || 45, exOr(e.id).n, elapsed => {
      mutEntry(idx, en => { en.sets[i].sec = elapsed })
      if (!useStore.getState().S.active.entries[idx].sets[i].done) toggle(idx, i)
    })
  }

  const toggle = (idx, i) => {
    const m = modeAt(idx)
    const cardioEntry = m === 'cardio'
    const isLastUnit = unitIdx >= units.length - 1
    let askTop = false, exJustDone = false, workoutDone = false, advanceUnit = false
    mutEntry(idx, e => {
      e.sets[i].done = !e.sets[i].done
      if (e.sets[i].done) {
        unlockAudio()
        beep(S.sound, 1040, 0.12)
        vibrate(30)
        playHaptic('setDone')
        const isLastExInUnit = idx === unit[unit.length - 1]
        const unitDone = unit.every(ui => (ui === idx ? e : A.entries[ui]).sets.every(x => x.done))
        if (isLastExInUnit && !unitDone) startRest(S.restSec)
        else if (unitDone) stopRest()
        if (unitDone && isLastUnit) workoutDone = true
        if (e.sets.every(x => x.done)) { exJustDone = true; if (m === 'reps' && !e.asked) { e.asked = true; askTop = true } }
        if (unitDone && !isLastUnit) {
          advanceUnit = true
        }
      }
    })
    if (advanceUnit && units[unitIdx + 1]) {
      update(s => { if (s.active) s.active.cur = units[unitIdx + 1][0] }, false)
    }
    syncActiveWorkout()
    if (askTop) {
      if (S.stealthMode) useUI.getState().toast(t('Exercise completed'))
      else topWeightSheet(idx)
    }
    else if (workoutDone) workoutCompleteSheet()
    else if (exJustDone && cardioEntry) useUI.getState().toast(t('Cardio logged'))
    else if (exJustDone && m === 'time') useUI.getState().toast(t('Hold logged'))
  }

  // Keyboard navigation on desktop
  useEffect(() => {
    const onKeyDown = e => {
      if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return
      if (e.key === 'ArrowLeft') {
        if (unitIdx > 0) update(s => { s.active.cur = units[unitIdx - 1][0] })
      } else if (e.key === 'ArrowRight') {
        if (unitIdx >= 0 && unitIdx < units.length - 1) update(s => { s.active.cur = units[unitIdx + 1][0] })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [unitIdx, units])

  // Prevent accidental tab closing / reload during workout
  useEffect(() => {
    const onBeforeUnload = e => {
      if (useStore.getState().S.active) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])

  // Live-presence heartbeat
  useEffect(() => {
    if (!useStore.getState().user) return
    let stopped = false
    const ping = active => {
      const A2 = useStore.getState().S.active
      if (!A2) return
      const u = supersetUnits(A2.entries)
      const c = Math.min(A2.cur, Math.max(0, A2.entries.length - 1))
      const ui = u.findIndex(x => x.includes(c))
      const tot = A2.entries.reduce((n, e) => n + e.sets.length, 0)
      api('/api/activity', { method: 'POST', body: JSON.stringify({
        active, name: A2.name, exIdx: ui + 1, exTotal: u.length,
        setsDone: setsDoneActive(A2), setsTotal: tot, startedAt: A2.start
      }) }).catch(() => {})
    }
    ping(true)
    const iv = setInterval(() => { if (!stopped) ping(true) }, 20000)
    return () => {
      stopped = true; clearInterval(iv)
      try { navigator.sendBeacon?.((API_BASE ? API_BASE + '/api/activity' : '/api/activity'), new Blob([JSON.stringify({ active: false })], { type: 'application/json' })) } catch { /* */ }
      api('/api/activity', { method: 'POST', body: JSON.stringify({ active: false }) }).catch(() => {})
    }
  }, [])

  return <div className="narrow">
    <div className="hdr">
      <button className="iconbtn" aria-label={t('Discard')} onClick={() => confirmSheet({
        title: t('Discard workout?'),
        message: t('The sets you logged in this session will be lost.'),
        confirmText: t('Discard'),
        danger: true,
        onConfirm: () => {
          saveActiveWorkoutLocally(null, S.user?.id)
          api('/api/workout/active', { method: 'DELETE' }).catch(() => {})
          update(s => { s.active = null })
          stopRest()
          nav('/home')
        }
      })}><Icon name="xmark" /></button>
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontWeight: 600 }}>{A.name}</div>
        <div className="sub" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
          <span><Elapsed start={A.start} /> · {t('{0} sets', done + '/' + total)}</span>
          <span style={{ fontSize: 10, display: 'inline-flex', alignItems: 'center', gap: 3, opacity: 0.85 }}>
            · {saveStatus === 'saving' ? (
              <span style={{ color: 'var(--yellow, #E8B477)' }}>● {t('Saving...')}</span>
            ) : saveStatus === 'offline' ? (
              <span style={{ color: 'var(--label-3)' }}>☁ {t('Stored locally')}</span>
            ) : (
              <span style={{ color: 'var(--theme-accent, #E8B477)' }}>✓ {t('Saved')}</span>
            )}
          </span>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 6 }}>
        <button
          className="iconbtn"
          aria-label={S.stealthMode ? t('Stealth mode on') : t('Stealth mode off')}
          style={{ color: S.stealthMode ? 'var(--acc)' : 'var(--label-3)' }}
          onClick={() => {
            update(s => { s.stealthMode = !s.stealthMode })
            useUI.getState().toast(S.stealthMode ? t('Stealth mode off') : t('Gym stealth mode on'))
          }}
          title={t('Toggle Stealth Mode')}
        >
          <Icon name={S.stealthMode ? 'bellSlash' : 'bell'} />
        </button>
        <button className="iconbtn" style={{ color: 'var(--acc)' }} aria-label={t('Finish')} onClick={finishWorkout}><Icon name="check" /></button>
      </div>
    </div>
    <div className="wprog"><i style={{ width: (total ? done / total * 100 : 0) + '%' }} /></div>

    {A.entries.length ? <>
      {(() => {
        const curEntry = A.entries[cur]
        const overload = (!isSuperset && curEntry) ? evaluateOverloadGuidance(S, curEntry.id, curEntry.target) : null
        if (!overload || !overload.shouldPrompt) return null
        return (
          <div className="card" style={{ padding: '12px 14px', marginBottom: 12, border: '1px solid var(--acc-line)', background: 'var(--surface-2)', borderRadius: 'var(--r)' }}>
            <div className="row between" style={{ marginBottom: 6 }}>
              <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                <span className="badge-pill" style={{ background: 'var(--acc)', color: '#000' }}>{t('Overload')}</span>
                <span style={{ fontWeight: 600, fontSize: 13 }}>{t('Ready to advance?')}</span>
              </div>
              <button className="iconbtn" style={{ width: 26, height: 26, minWidth: 26, minHeight: 26, fontSize: 12 }} onClick={() => useStore.getState().recordOverloadDecision(overload.exId, 'dismiss')} aria-label={t('Dismiss')}>
                <Icon name="xmark" />
              </button>
            </div>
            <div className="small" style={{ color: 'var(--label)', marginBottom: 8, lineHeight: 1.35 }}>
              {overload.message}
            </div>
            <div className="row" style={{ gap: 8 }}>
              <Button size="sm" variant="primary" onClick={() => {
                mutEntry(cur, e => {
                  (e.sets || []).forEach(s => { if (!s.done) s.w = overload.suggestedWeight })
                })
                useStore.getState().recordOverloadDecision(overload.exId, 'increase')
                useUI.getState().toast(t('Weight increased to {0} {1}', overload.suggestedWeight, S.unit))
              }}>
                {t('Increase to {0}', overload.suggestedWeight + ' ' + S.unit)}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => {
                useStore.getState().recordOverloadDecision(overload.exId, 'maintain')
                useUI.getState().toast(t('Keeping current weight'))
              }}>
                {t('Maintain')}
              </Button>
            </div>
          </div>
        )
      })()}
      <div className="muted small" style={{ marginBottom: 6 }}>{isSuperset ? t('Superset {0} / {1}', unitIdx + 1, units.length) : t('Exercise {0} / {1}', unitIdx + 1, units.length)}</div>
      {isSuperset ? (
        <div className="ss-card">
          <div className="ss-hd"><Icon name="link" />{t('Superset · do these back-to-back, rest after both')}</div>
          {unit.map((idx, k) => <div key={idx} className="ss-ex">
            {k > 0 && <div className="ss-amp">+</div>}
            <ExerciseBlock entryIdx={idx} compact
              onToggle={i => toggle(idx, i)} onToggleWarmup={i => toggleWarmup(idx, i)} onField={(i, f, v) => setField(idx, i, f, v)} onAddSet={() => addSet(idx)} onAddWarmupSet={() => addWarmupSet(idx)} onRemoveSet={() => removeSet(idx)} onStartTimed={i => startTimed(idx, i)} onOpenMenu={() => openExerciseMenu(idx)} onReplace={() => setReplaceIdx(idx)} onRestoreOriginal={() => handleRestoreOriginal(idx)} />
          </div>)}
        </div>
      ) : (
        <ExerciseBlock entryIdx={cur} onToggle={i => toggle(cur, i)} onToggleWarmup={i => toggleWarmup(cur, i)} onField={(i, f, v) => setField(cur, i, f, v)} onAddSet={() => addSet(cur)} onAddWarmupSet={() => addWarmupSet(cur)} onRemoveSet={() => removeSet(cur)} onStartTimed={i => startTimed(cur, i)} onOpenMenu={() => openExerciseMenu(cur)} onReplace={() => setReplaceIdx(cur)} onRestoreOriginal={() => handleRestoreOriginal(cur)} />
      )}
    </> : <div className="empty"><div className="ico"><Icon name="shuffle" /></div>{t('Freestyle workout — add your first exercise.')}</div>}

    <div style={{ height: 12 }} />
    <div className="row">
      <Button icon="chevronLeft" disabled={unitIdx <= 0} onClick={() => update(s => { s.active.cur = units[unitIdx - 1][0] })}>{t('Prev')}</Button>
      <Button trailingIcon="chevronRight" disabled={unitIdx < 0 || unitIdx >= units.length - 1} onClick={() => update(s => { s.active.cur = units[unitIdx + 1][0] })}>{t('Next')}</Button>
    </div>
    <div style={{ height: 10 }} />
    <Button onClick={() => exercisePicker(ex => exConfigSheet(ex, null, cfg => update(s => {
      const full = { ...cfg, id: ex.id }
      const plan = nextPrescription(s, full, s.routines.find(r => r.id === s.active.routineId))
      s.active.entries.push({ id: ex.id, target: { ...cfg }, plan, sets: applyPrescription(buildSets(s, full), plan) })
      s.active.cur = s.active.entries.length - 1
    }), null, S.routines.find(r => r.id === A.routineId)))} icon="plus">{t('Add exercise')}</Button>
    <div style={{ height: 10 }} />
    {(() => {
      const exDone = A.entries.filter(e => e.sets.length && e.sets.every(s => s.done)).length
      const allDone = A.entries.length > 0 && exDone === A.entries.length
      return <button className={allDone ? 'btn primary' : 'btn ghost dim'} onClick={finishWorkout}>
        {allDone ? t('Finish workout') : t('Finish workout early · {0} exercises', exDone + '/' + A.entries.length)}
      </button>
    })()}
    {A.groupId && (
      <>
        <div style={{ height: 10 }} />
        <Button
          variant="tinted"
          icon="bookmark"
          onClick={() => {
            const ok = saveSessionChangesToTemplate(update, A)
            if (ok) {
              useUI.getState().toast(t('Saved changes to {0} exercise template', A.name))
            } else {
              useUI.getState().toast(t('Template saved'))
            }
          }}
        >
          {t('Save Changes to Exercise Template')}
        </Button>
      </>
    )}
    <div style={{ height: 40 }} />
    <ReplaceExerciseModal
      open={replaceIdx !== null && !!A.entries[replaceIdx]}
      entry={replaceIdx !== null ? A.entries[replaceIdx] : null}
      state={S}
      initialUnavailableEquipment={A.unavailableEquipment || []}
      onUnavailableChange={handleUnavailableEquipmentChange}
      onSelectReplacement={item => handleSmartReplace(replaceIdx, item)}
      onRestoreOriginal={() => handleRestoreOriginal(replaceIdx)}
      onClose={() => setReplaceIdx(null)}
    />
  </div>
}

export default function Workout() {
  const S = useSafeS()
  const active = S?.active
  return active ? <ActiveWorkout /> : <StartChooser />
}
