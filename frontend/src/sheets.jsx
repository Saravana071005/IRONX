import { awardXPEvent, detectPersonalRecords, calcWeeklyConsistency } from './lib/gamification.js'
import { useEffect, useRef, useState } from 'react'
import { useStore, getHealthStorageKey, saveActiveWorkoutLocally } from './store/useStore.js'
import { api } from './lib/api.js'
import { useUI } from './store/useUI.js'
import { EXIDX, BODYPARTS, isCardio, allExercises, equipmentOf } from './lib/exercises.js'
import { fmtDate, fmtNum, fmtVol, fmtDur, durPart, todayISO, uid, exCount, DAYN, MONTHS_LONG, ACCENTS } from './lib/format.js'
import { lastEntryFor, bestWeightFor, buildSets, effectiveRoutineId, workoutVolume, setsDone, setsDoneActive, lastBW, supersetUnits, unitOf, setLabel, defaultConfig, cleanupSg, modeOf, effortOf } from './lib/history.js'
import { beep, vibrate, unlockAudio } from './lib/sound.js'
import { t, instrFor, getLang, INSTR_LANGS } from './lib/i18n.js'
import { nav } from './lib/nav.js'
import { starterRoutines } from './lib/starter.js'
import Media, { Thumb } from './components/Media.jsx'
import Stepper from './components/Stepper.jsx'
import Icon from './components/Icon.jsx'
import { Button, Slider, Switch, Segmented, SelectRow, TextArea } from './components/ui.jsx'
import { glyphOf, GLYPH_GROUPS, DEFAULT_GLYPH } from './lib/glyphs.js'
import BodyMap from './components/BodyMap.jsx'
import InteractiveMuscleViewer from './components/InteractiveMuscleViewer.jsx'
import { evaluateWorkoutProgression } from './lib/progressionEngine.js'
import { loadOfWorkouts, getExerciseMuscleBreakdown, resolveExerciseMeta } from './lib/muscles.js'
import { parseImport, mergeImport } from './lib/import-csv.js'
import { buildPlanBundle, parsePlan, mergePlan, printPlan } from './lib/plan-share.js'
import { estimate1RM, best1RM, is1RMRecord, REP_CAP } from './lib/onerm.js'
import { nextPrescription, applyPrescription, policyFor, defaultIncrement, POLICIES_FOR, POLICY_NAME, POLICY_DESC } from './lib/progression.js'
import { MOBILE, shareExport } from './lib/mobile.js'
import CardioModal from './components/CardioModal.jsx'
import CardioTracker from './components/CardioTracker.jsx'
import { CardioRouteDetailModal } from './components/CardioRouteModal.jsx'
import AiCameraWorkout from './components/AiCameraWorkout.jsx'
import WeightProgressModal from './components/WeightProgressModal.jsx'
import { PREDEFINED_WORKOUT_GROUPS, advanceScheduleOnCompletion } from './lib/customPlanner.js'

const S = () => useStore.getState().S
const update = (...a) => useStore.getState().update(...a)
const ui = () => useUI.getState()
const toast = m => ui().toast(m)
const snd = () => S().sound

/* ============================ custom confirm dialog ============================ */
function ConfirmDialog({ title, message, confirmText, cancelText, danger, onConfirm, close }) {
  return <div style={{ textAlign: 'center', padding: '4px 0' }}>
    {title && <h3 style={{ marginBottom: 8 }}>{title}</h3>}
    <div className="muted" style={{ marginBottom: 18, lineHeight: 1.5 }}>{message}</div>
    <button className={'btn ' + (danger ? 'danger' : 'primary')} onClick={() => { close(); onConfirm && onConfirm() }}>{confirmText || t('Confirm')}</button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" onClick={close}>{cancelText || t('Cancel')}</Button>
  </div>
}
// Themed replacement for window.confirm — callback-based (no blocking).
export function confirmSheet(opts) {
  ui().openSheet(close => <ConfirmDialog {...opts} close={close} />, { kind: 'center' })
}

/* ============================ starter plan ============================ */
export function loadStarterPlan() {
  const [push, pull, legs] = starterRoutines()
  update(st => {
    st.routines.push(push, pull, legs)
    st.week[1] = push.id; st.week[3] = pull.id; st.week[5] = legs.id
  })
  toast(t('Starter plan loaded — Mon Push · Wed Pull · Fri Legs'))
}

/* ============================ weight picker (shared: body weight + goal) ============================ */
// Fixed range, not a moving window — a window that resizes itself mid-drag (the previous
// attempt) makes the thumb's position unpredictable: every time it grows, everything already
// placed on it shifts toward one side. A static range never has that problem, at the cost of
// coarser precision per pixel — the +/- buttons cover exact values.
// The ceiling follows the profile's unit: 300 covers a body weight or a working weight in
// kg, but as pounds it cut off at 136 kg — below plenty of people's body weight, and well
// below an everyday squat.
const W_LO = 1
const wHi = unit => (unit === 'lb' ? 660 : 300)
function WeightInput({ value, setValue, unit }) {
  const W_HI = wHi(unit)
  const clamp = x => Math.max(W_LO, Math.min(W_HI, Math.round((x || 0) * 10) / 10))
  const sv = Math.max(W_LO, Math.min(W_HI, value))
  const onSlide = v => setValue(clamp(v))
  return <>
    <div className="bwstep">
      <button className="bw-pm" onClick={() => onSlide(value - 0.1)} aria-label="minus 0.1"><Icon name="minus" /></button>
      <div className="bw-read">{fmtNum(value)}<span className="u"> {unit}</span></div>
      <button className="bw-pm" onClick={() => onSlide(value + 0.1)} aria-label="plus 0.1"><Icon name="plus" /></button>
    </div>
    <div className="chips" style={{ justifyContent: 'center', margin: '8px 0' }}>
      <button className="chip" onClick={() => onSlide(value - 1)}>−1</button>
      <button className="chip" onClick={() => onSlide(value - 0.5)}>−0.5</button>
      <button className="chip" onClick={() => onSlide(value + 0.5)}>+0.5</button>
      <button className="chip" onClick={() => onSlide(value + 1)}>+1</button>
    </div>
    <Slider value={sv} min={W_LO} max={W_HI} step={0.5} onChange={onSlide} />
  </>
}

/* ============================ body weight ============================ */
function BwSheet({ required, onDone, close }) {
  const st = useStore(s => s.S)
  const unit = st.unit || 'kg'
  const [selectedDate, setSelectedDate] = useState(todayISO())
  const existingForDate = (st.bodyweight || []).find(b => b.d === selectedDate)
  const [v, setV] = useState(existingForDate ? String(existingForDate.w) : '')

  const handleDateChange = (newDate) => {
    setSelectedDate(newDate)
    const ex = (st.bodyweight || []).find(b => b.d === newDate)
    setV(ex ? String(ex.w) : '')
  }

  const save = () => {
    const num = parseFloat(v)
    if (isNaN(num) || num <= 0) {
      toast(t('Enter a valid weight'))
      return
    }
    const n = Math.round(num * 10) / 10
    update(s => {
      s.bodyweight = s.bodyweight || []
      const ex = s.bodyweight.find(b => b.d === selectedDate)
      if (ex) {
        ex.w = n
        ex.u = unit
        ex.t = Date.now()
      } else {
        s.bodyweight.push({ d: selectedDate, w: n, u: unit, t: Date.now() })
      }
      s.bodyweight.sort((a, b) => (a.d < b.d ? -1 : (a.d > b.d ? 1 : 0)))
      const xRes = awardXPEvent(s.xp || 0, s.xpHistory || [], 'bw:' + selectedDate, 'WEIGHT_LOGGED', 15, 'Logged weight: ' + n + ' ' + (s.unit || unit))
      if (xRes.awarded) {
        s.xp = xRes.newTotal
        s.xpHistory = xRes.history
      }
    })
    close()
    if (onDone) onDone(n)
    else toast(t('Weight saved'))
  }

  const recent = [...(st.bodyweight || [])].reverse().slice(0, 5)
  const delEntry = d => update(s => { s.bodyweight = (s.bodyweight || []).filter(b => b.d !== d) })

  return (
    <>
      <h3>{required ? t('Quick check-in') : t('Log body weight')}</h3>
      <div className="muted small" style={{ marginBottom: 12 }}>
        {t('Manual body weight recording. Track only your actual entered weight.')}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 16 }}>
        <div>
          <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: 'var(--label-2)', marginBottom: 6 }}>
            {t('Date')}
          </label>
          <input
            type="date"
            value={selectedDate}
            onChange={e => handleDateChange(e.target.value)}
            style={{
              width: '100%',
              padding: '10px 14px',
              borderRadius: 12,
              background: 'var(--surface-2)',
              border: '1px solid var(--sep)',
              color: 'var(--label)',
              fontSize: 14,
              fontWeight: 600,
              outline: 'none'
            }}
          />
        </div>

        <div>
          <label style={{ display: 'block', fontSize: 12, fontWeight: 700, color: 'var(--label-2)', marginBottom: 6 }}>
            {t('Body Weight')} ({unit})
          </label>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input
              type="number"
              step="0.1"
              placeholder="0.0"
              value={v}
              onChange={e => setV(e.target.value)}
              autoFocus
              style={{
                flex: 1,
                padding: '10px 14px',
                borderRadius: 12,
                background: 'var(--surface-2)',
                border: '1.5px solid var(--theme-accent-border, rgba(232, 180, 119, 0.4))',
                color: 'var(--label)',
                fontSize: 18,
                fontWeight: 700,
                outline: 'none'
              }}
            />
            <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--theme-accent, #E8B477)' }}>
              {unit}
            </span>
          </div>
          {existingForDate && (
            <div style={{ fontSize: 11, color: 'var(--theme-accent, #E8B477)', marginTop: 4, fontWeight: 600 }}>
              {t('Updating existing record for this date')}
            </div>
          )}
        </div>
      </div>

      <Button variant="primary" onClick={save} disabled={!v || isNaN(parseFloat(v)) || parseFloat(v) <= 0}>
        {required ? t('Save & start workout') : t('Save Weight')}
      </Button>

      {required && (
        <>
          <div style={{ height: 8 }} />
          <Button variant="ghost" className="dim" onClick={() => { close(); onDone && onDone(null) }}>
            {t('Start without weighing in')}
          </Button>
          <div style={{ height: 2 }} />
          <Button variant="ghost" className="dim" icon="reset" onClick={() => { close(); nav('/workout') }}>
            {t('Choose a different workout')}
          </Button>
        </>
      )}

      {!required && recent.length > 0 && (
        <>
          <h4 className="sec" style={{ marginTop: 20 }}>{t('Recorded Weight History')}</h4>
          <div className="list" style={{ gap: 0 }}>
            {recent.map(b => (
              <div key={b.d} className="row between" style={{ padding: '9px 2px', borderBottom: '1px solid var(--sep)' }}>
                <span className="small muted">{fmtDate(b.d, true)}</span>
                <span className="row" style={{ gap: 12 }}>
                  <b style={{ cursor: 'pointer' }} onClick={() => handleDateChange(b.d)}>
                    {fmtNum(b.w)} {b.u || unit}
                  </b>
                  <button
                    className="iconbtn"
                    style={{ width: 32, height: 30, borderRadius: 8, fontSize: 15, color: 'var(--red)' }}
                    onClick={() => delEntry(b.d)}
                    aria-label="delete"
                  >
                    <Icon name="trash" />
                  </button>
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  )
}
export function bwSheet(opts = {}) {
  const h = ui().openSheet(close => <BwSheet {...opts} close={close} />, { locked: !!opts.required })
  return h
}

export function weightProgressSheet() {
  return ui().openSheet(close => <WeightProgressModal close={close} />)
}

/* ============================ import from another app ============================ */
// Shows what a parsed export would actually do before anything is written. An import is
// the one action where "just try it" is expensive — it's someone's entire training
// history — so the numbers, the unit conversion and the exercises we couldn't recognise
// are all on screen before the confirm button.
function ImportSummary({ parsed, close }) {
  const st = useStore(s => s.S)
  const isBW = parsed.kind === 'bodyweight'
  const have = isBW
    ? parsed.bodyweight.filter(b => st.bodyweight.some(x => x.d === b.d)).length
    : parsed.workouts.filter(w => st.workouts.some(x => x.d === w.d)).length
  const fresh = (isBW ? parsed.bodyweight.length : parsed.workouts.length) - have

  const doImport = () => {
    let res
    update(s => { res = mergeImport(s, parsed) })
    close()
    toast(isBW
      ? t('{0} weigh-ins imported', res.added)
      : t('{0} workouts imported', res.added))
  }

  return <>
    <h3>{parsed.source ? t('Import from {0}', parsed.source) : t('Import history')}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>
      {parsed.from === parsed.to ? fmtDate(parsed.from, true) : fmtDate(parsed.from, true) + ' – ' + fmtDate(parsed.to, true)}
    </div>

    <div className="tiles" style={{ textAlign: 'left' }}>
      {isBW ? <>
        <div className="tile"><div className="l">{t('Weigh-ins')}</div><div className="v" style={{ fontSize: '1.1rem' }}>{parsed.bodyweight.length}</div></div>
        <div className="tile"><div className="l">{t('New')}</div><div className="v" style={{ fontSize: '1.1rem' }}>{fresh}</div></div>
      </> : <>
        <div className="tile"><div className="l">{t('Workouts')}</div><div className="v" style={{ fontSize: '1.1rem' }}>{parsed.workouts.length}</div></div>
        <div className="tile"><div className="l">{t('Sets')}</div><div className="v" style={{ fontSize: '1.1rem' }}>{parsed.sets}</div></div>
        <div className="tile"><div className="l">{t('Exercises matched')}</div><div className="v" style={{ fontSize: '1.1rem' }}>{parsed.matched}</div></div>
        <div className="tile"><div className="l">{t('Added as your own')}</div><div className="v" style={{ fontSize: '1.1rem' }}>{parsed.created}</div></div>
      </>}
    </div>

    {parsed.mixedUnits ? <div className="small" style={{ color: 'var(--yellow)', marginBottom: 10 }}>
      {t('The file mixes kg and lb — each set is converted to {0}.', st.unit)}
    </div> : parsed.converted ? <div className="small" style={{ color: 'var(--yellow)', marginBottom: 10 }}>
      {t('The file is in {0} and your profile is in {1} — weights will be converted.', parsed.fileUnit, st.unit)}
    </div> : null}
    {!isBW && !parsed.fileUnit && !parsed.mixedUnits && <div className="small dim" style={{ marginBottom: 10 }}>
      {t('The file does not say which unit it uses — numbers are imported as they are.')}
    </div>}
    {have > 0 && <div className="small dim" style={{ marginBottom: 10 }}>
      {t('{0} days already have data here and will be left alone.', have)}
    </div>}
    {/* The file rated its sets. Say so: the column is off by default, so the ratings would
        otherwise arrive invisibly and look like they had been dropped. */}
    {!isBW && (parsed.rirSets + parsed.rpeSets) > 0 && <div className="small dim" style={{ marginBottom: 10 }}>
      {t(effortOf(st) === 'none'
        ? '{0} sets bring an {1} with them — switch on Effort per set in Settings to see it.'
        : '{0} sets bring an {1} with them.',
      parsed.rirSets || parsed.rpeSets, parsed.rirSets ? 'RIR' : 'RPE')}
    </div>}
    {!isBW && parsed.unmatchedNames.length > 0 && <>
      <h4 className="sec">{t('Not in the library — added as your own exercises')}</h4>
      <div className="mchips" style={{ marginBottom: 12 }}>
        {parsed.unmatchedNames.slice(0, 12).map(n => <span key={n} className="mchip capitalize">{n}</span>)}
        {parsed.unmatchedNames.length > 12 && <span className="mchip">+{parsed.unmatchedNames.length - 12}</span>}
      </div>
    </>}

    <Button variant="primary" onClick={doImport} disabled={!fresh}>
      {fresh ? t('Import') : t('Nothing new to import')}
    </Button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" onClick={close}>{t('Cancel')}</Button>
  </>
}

/** Read a CSV/XML export, then show what it would do. */
export function importFromApp(file, onDone) {
  const rd = new FileReader()
  rd.onload = () => {
    let parsed
    try { parsed = parseImport(String(rd.result), { unit: S().unit }) }
    catch (e) { toast(t('Could not read that file')); return }
    if (parsed.error === 'empty') { toast(t('That file is empty')); return }
    if (parsed.error) { toast(t("That file's columns aren't recognised — see the docs for supported apps.")); return }
    if (parsed.kind === 'bodyweight' ? !parsed.bodyweight.length : !parsed.workouts.length) {
      toast(t('Nothing to import from that file')); return
    }
    ui().openSheet(close => <ImportSummary parsed={parsed} close={close} />)
    onDone && onDone()
  }
  rd.onerror = () => toast(t('Could not read that file'))
  rd.readAsText(file)
}

/* ============================ target weight ============================ */
export function bwDeltaColor(delta, currentW) {
  if (!delta) return 'var(--label-2)'
  if (!S().targetW) return 'var(--label)'
  const up = S().targetW > currentW
  return (delta > 0) === up ? 'var(--acc)' : 'var(--red)'
}
function GoalSheet({ close }) {
  const st = S()
  const bw = lastBW(st)
  const [v, setV] = useState(st.targetW || (bw ? bw.w : 70))
  return <>
    <h3>{t('Target weight')}</h3>
    <div className="muted small">{t('Your goal is drawn as a line through the weight charts, and gains/losses are colored by whether they move toward it.')}</div>
    <WeightInput value={v} setValue={setV} unit={st.unit} />
    <div style={{ height: 14 }} />
    <Button variant="primary" onClick={() => {
      const n = Math.round((v || 0) * 10) / 10
      if (!n || n <= 0) { toast(t('Enter a valid weight')); return }
      update(s => { s.targetW = n }); close()
      const b = lastBW(S()); toast(t('Goal set: {0}', fmtNum(n) + ' ' + st.unit) + (b ? ' (' + t('{0} to go', fmtNum(Math.abs(n - b.w))) + ')' : ''))
    }}>{t('Save goal')}</Button>
    {st.targetW && <><div style={{ height: 8 }} /><Button variant="danger" onClick={() => { update(s => { s.targetW = null }); close(); toast(t('Goal removed')) }}>{t('Remove goal')}</Button></>}
  </>
}
export const goalSheet = () => ui().openSheet(close => <GoalSheet close={close} />)

/* ============================ exercise detail ============================ */
// Estimated 1RM for one exercise (issue #18): what the log already implies, plus a calculator
// for a set you have not done — so the number is reachable before there is any history.
function OneRM({ ex }) {
  const st = useStore(s => s.S)
  const best = best1RM(st, ex.id)
  const [w, setW] = useState(best ? best.w : (st.exWeights[ex.id] || {}).w || 20)
  const [r, setR] = useState(best ? best.r : 5)
  const est = estimate1RM(w, r)
  return <>
    <h4 className="sec">{t('Estimated 1RM')}</h4>
    {best && <div className="small" style={{ marginBottom: 8 }}>
      {t('From your log:')} <b className="accent">{fmtNum(best.est)} {st.unit}</b>
      <span className="dim"> · {t('{0} × {1} on {2}', fmtNum(best.w) + ' ' + st.unit, best.r, fmtDate(best.d, true))}</span>
    </div>}
    <div className="row cfgrow" style={{ marginBottom: 10 }}>
      <Stepper label={t('Weight ({0})', st.unit)} value={w} step={2.5} onChange={setW} />
      <Stepper label={t('Reps')} value={r} step={1} decimal={false} onChange={setR} />
    </div>
    <div className="row between" style={{ marginBottom: 4 }}>
      <span className="muted small">{t('Estimate')}</span>
      <b className="accent" style={{ fontSize: 20 }}>{est === null ? '—' : fmtNum(est) + ' ' + st.unit}</b>
    </div>
    <div className="small dim">{est === null
      ? t('Enter a weight and 1–{0} reps — beyond that an estimate is guesswork.', REP_CAP)
      : t('Epley formula — a calculation from one set, not a tested max.')}</div>
  </>
}

function ExerciseDetail({ ex, close }) {
  const st = useStore(s => s.S)
  const toggleFavorite = useStore(s => s.toggleFavorite)
  const isFav = (st.favorites || []).includes(ex.id)
  const last = lastEntryFor(st, ex.id)
  const best = bestWeightFor(st, ex.id)
  return <>
    <div className="row between" style={{ marginBottom: 6 }}>
      <h3 className="capitalize" style={{ margin: 0 }}>{ex.n}</h3>
      <button
        className="iconbtn"
        style={{ width: 34, height: 34, fontSize: 16, color: isFav ? 'var(--yellow)' : 'var(--label-3)' }}
        onClick={() => toggleFavorite(ex.id)}
        aria-label={isFav ? t('Remove from favorites') : t('Add to favorites')}
      >
        <Icon name={isFav ? 'starFill' : 'star'} />
      </button>
    </div>
    <Media ex={ex} />
    <div className="row" style={{ gap: 6, flexWrap: 'wrap', margin: '10px 0' }}>
      <span className="tag acc">{t(ex.bp)}</span>
      {ex.tg && <span className="tag"><Icon name="target" />{t(ex.tg)}</span>}
      <span className="tag"><Icon name="dumbbell" />{t(ex.eq)}</span>
      {(ex.sm || []).slice(0, 3).map((s, i) => <span key={i} className="tag">{t(s)}</span>)}
    </div>
    {ex.desc && <div className="exnote">{ex.desc}</div>}
    {best > 0 && <div className="small row" style={{ marginBottom: 6, gap: 5 }}><Icon name="trophy" style={{ fontSize: 14, color: 'var(--yellow)' }} />{t('Best:')} <b className="accent">{fmtNum(best)} {st.unit}</b>{last ? ` · ${t('last')} ${fmtDate(last.d)}: ${last.sets.map(s => setLabel(ex.id, s, last.target)).join(', ')}` : ''}</div>}
    <Button variant="primary" icon="plus" style={{ margin: '10px 0 4px' }} onClick={() => addToRoutineSheet(ex)}>{t('Add to my plan')}</Button>
    {ex.custom && <div className="row" style={{ gap: 8, marginTop: 8 }}>
      <Button icon="pencil" style={{ flex: 1 }} onClick={() => { close(); customExSheet(ex) }}>{t('Edit')}</Button>
      <Button variant="danger" icon="trash" style={{ flex: 1 }} onClick={() => deleteCustomEx(ex, close)}>{t('Delete')}</Button>
    </div>}
    {!isCardio(ex) && <OneRM ex={ex} />}
    {instrFor(ex).length > 0 &&<><h4 className="sec">{t('How to')}{!INSTR_LANGS.includes(getLang()) && <span className="dim" style={{ textTransform: 'none', letterSpacing: 0 }}> · {t('instructions in English')}</span>}</h4><ol className="steps-list">{instrFor(ex).map((s, i) => <li key={i}>{s}</li>)}</ol></>}
  </>
}
export const exerciseDetailSheet = ex => ui().openSheet(close => <ExerciseDetail ex={ex} close={close} />)

/* ============================ add to routine ============================ */
function AddToRoutine({ ex, close }) {
  const st = useStore(s => s.S)
  const pick = rid => {
    close()
    const isNew = rid === '_new'
    exConfigSheet(ex, null, cfg => {
      update(s => {
        let r = isNew ? { id: uid(), name: t('New routine'), emoji: DEFAULT_GLYPH, ex: [] } : s.routines.find(x => x.id === rid)
        if (isNew) s.routines.push(r)
        if (r) r.ex.push({ id: ex.id, ...cfg })
      })
      const r = isNew ? S().routines[S().routines.length - 1] : st.routines.find(x => x.id === rid)
      toast(t('“{0}” added to {1}', ex.n, r ? r.name : t('routine')))
      if (isNew && r) nav('/plan/r/' + r.id)
    }, null, isNew ? null : st.routines.find(x => x.id === rid))
  }
  return <>
    <h3 className="capitalize">{t('Add “{0}”', ex.n)}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>{t('Pick a routine — sets, reps & weight come next.')}</div>
    <div className="list">
      {st.routines.map(r => <div key={r.id} className="item" onClick={() => pick(r.id)}>
        <span className="lrow-i"><Icon name={glyphOf(r.emoji)} /></span>
        <div className="grow"><div className="tt">{r.name}</div><div className="ss">{exCount(r.ex.length)}</div></div>
        {r.ex.some(e => e.id === ex.id) && <span className="tag">{t('already in')}</span>}<Icon name="plus" className="chev" />
      </div>)}
      <div className="item" onClick={() => pick('_new')}><span className="lrow-i" style={{ background: 'var(--surface-3)' }}><Icon name="sparkles" /></span>
        <div className="grow"><div className="tt">{t('New routine')}</div><div className="ss">{t('Create one and start with this exercise')}</div></div><Icon name="plus" className="chev" /></div>
    </div>
  </>
}
export const addToRoutineSheet = ex => ui().openSheet(close => <AddToRoutine ex={ex} close={close} />)

/* ============================ custom exercises (issue #11) ============================ */
// Name + body part is all it takes — the exercise then behaves like any built-in one
// (planning, logging, PRs, stats), just without an animation.
function CustomExForm({ existing, prefill, onDone, close }) {
  const [n, setN] = useState(existing ? existing.n : (prefill || ''))
  const [bp, setBp] = useState(existing ? existing.bp : '')
  const [desc, setDesc] = useState(existing ? (existing.desc || '') : '')
  const [customImage, setCustomImage] = useState(existing ? (existing.customImage || '') : '')
  const imgInputRef = useRef(null)

  const handleImgFile = e => {
    const file = e.target.files[0]
    if (!file) return
    const rd = new FileReader()
    rd.onload = () => {
      const img = new Image()
      img.onload = () => {
        const canvas = document.createElement('canvas')
        const maxDim = 400
        let w = img.width, h = img.height
        if (w > maxDim || h > maxDim) {
          if (w > h) { h = Math.round((h * maxDim) / w); w = maxDim }
          else { w = Math.round((w * maxDim) / h); h = maxDim }
        }
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        ctx.drawImage(img, 0, 0, w, h)
        setCustomImage(canvas.toDataURL('image/jpeg', 0.8))
      }
      img.src = rd.result
    }
    rd.readAsDataURL(file)
  }

  const save = () => {
    const name = n.trim()
    if (!name) { toast(t('Give it a name')); return }
    if (!bp) { toast(t('Pick a body part')); return }
    const dup = allExercises(S()).find(e => e.n.toLowerCase() === name.toLowerCase() && e.id !== (existing || {}).id)
    if (dup) { toast(t('“{0}” already exists', dup.n)); return }
    const d = desc.trim().slice(0, 1000)
    let id = existing && existing.id
    if (existing) update(s => {
      const c = (s.customEx || []).find(x => x.id === id)
      if (c) { c.n = name; c.bp = bp; c.desc = d; c.customImage = customImage }
    })
    else {
      id = 'c' + uid()
      update(s => {
        (s.customEx = s.customEx || []).push({ id, n: name, bp, desc: d, tg: '', eq: 'custom', custom: true, customImage })
      })
    }
    close()
    toast(existing ? t('Saved') : t('“{0}” created', name))
    onDone && onDone(EXIDX[id])
  }

  return <>
    <h3>{existing ? t('Edit custom exercise') : t('Create your own exercise')}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>{t('Name it, pick a body part, and optionally add cues or a photo.')}</div>
    <input className="input" placeholder={t('Exercise name')} value={n} onChange={e => setN(e.target.value)} />
    <div className="chips" style={{ margin: '12px 0' }}>
      {BODYPARTS.map(b => <button key={b} className={'chip' + (bp === b ? ' on' : '')} onClick={() => setBp(b)}>{t(b)}</button>)}
    </div>
    {bp === 'cardio' && <div className="small dim row" style={{ marginBottom: 10, gap: 5 }}><Icon name="figureRun" style={{ fontSize: 13 }} />{t('Cardio exercises log time + speed instead of weight × reps.')}</div>}
    
    <div style={{ marginBottom: 12 }}>
      <div className="small muted" style={{ marginBottom: 6 }}>{t('Exercise Photo (optional)')}</div>
      <div className="row" style={{ gap: 10, alignItems: 'center' }}>
        {customImage ? (
          <div style={{ position: 'relative' }}>
            <img src={customImage} alt="" style={{ width: 64, height: 64, objectFit: 'cover', borderRadius: 8, border: 'var(--hair) solid var(--sep)' }} />
            <button className="iconbtn" style={{ position: 'absolute', top: -6, right: -6, width: 22, height: 22, fontSize: 11, background: 'var(--red)', color: '#fff' }} onClick={() => setCustomImage('')} aria-label="Remove image">
              <Icon name="xmark" />
            </button>
          </div>
        ) : (
          <div className="thumb thumb-x" style={{ width: 64, height: 64, borderRadius: 8 }}><Icon name="camera" /></div>
        )}
        <div>
          <Button size="sm" icon="camera" onClick={() => imgInputRef.current?.click()}>{customImage ? t('Change photo') : t('Upload photo')}</Button>
          <input ref={imgInputRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handleImgFile} />
        </div>
      </div>
    </div>

    <textarea className="input" rows={3} maxLength={1000} placeholder={t('Description (optional) — setup, cues, anything you want to remember')}
      value={desc} onChange={e => setDesc(e.target.value)} />
    <div style={{ height: 14 }} />
    <Button variant="primary" onClick={save}>{existing ? t('Save') : t('Create exercise')}</Button>
    {existing && <><div style={{ height: 8 }} /><Button variant="danger" icon="trash" onClick={() => { close(); deleteCustomEx(existing) }}>{t('Delete exercise')}</Button></>}
  </>
}
export const customExSheet = (existing, onDone, prefill) => ui().openSheet(close => <CustomExForm existing={existing} prefill={prefill} onDone={onDone} close={close} />)

export function deleteCustomEx(ex, afterDelete) {
  if (S().active?.entries.some(e => e.id === ex.id)) { toast(t('Finish your current workout first')); return }
  confirmSheet({
    title: t('Delete “{0}”?', ex.n),
    message: t('It will be removed from your routines. Already-logged workouts keep their sets.'),
    confirmText: t('Delete'), danger: true,
    onConfirm: () => {
      update(s => {
        s.customEx = (s.customEx || []).filter(x => x.id !== ex.id)
        s.routines.forEach(r => { r.ex = r.ex.filter(e => e.id !== ex.id); cleanupSg(r.ex) })
        // stamp the name into history entries so past workouts stay readable
        s.workouts.forEach(w => w.entries.forEach(e => { if (e.id === ex.id) e.n = ex.n }))
        delete s.exWeights[ex.id]
      })
      toast(t('Exercise deleted'))
      afterDelete && afterDelete()
    }
  })
}

/* ============================ exercise picker ============================ */
// Exercises already used in your routines or past workouts (for the "Chosen" filter + a marker).
function usageMap(st) {
  const u = {}
  st.routines.forEach(r => r.ex.forEach(e => { u[e.id] = (u[e.id] || 0) + 1 }))
  st.workouts.forEach(w => w.entries.forEach(e => { u[e.id] = (u[e.id] || 0) + 1 }))
  return u
}
function ExercisePicker({ onPick, close }) {
  const st = useStore(s => s.S)
  const usage = usageMap(st)
  const favorites = st.favorites || []
  const [q, setQ] = useState('')
  const [bp, setBp] = useState('')          // '' = all, 'fav' = favorites, '★' = chosen, else a body part
  const [eq, setEq] = useState('')          // '' = any equipment
  const [shown, setShown] = useState(50)
  const ql = q.toLowerCase().trim()
  const all = allExercises(st)
  let base = all.filter(e => {
    if (!e) return false
    const matchBp = bp === 'fav' ? favorites.includes(e.id) : bp === '★' ? usage[e.id] : (!bp || e.bp === bp)
    if (!matchBp) return false
    if (!ql) return true
    const name = String(e.n || e.name || '').toLowerCase()
    const tg = String(e.tg || e.target || '').toLowerCase()
    const eqStr = String(e.eq || e.equipment || '').toLowerCase()
    const desc = String(e.desc || e.description || '').toLowerCase()
    return name.includes(ql) || tg.includes(ql) || eqStr.includes(ql) || desc.includes(ql)
  })
  if (bp === '★') base = [...base].sort((a, b) => (usage[b.id] - usage[a.id]) || (String(a.n || a.name || '') < String(b.n || b.name || '') ? -1 : 1))
  const eqOpts = equipmentOf(base)
  // Drop the equipment filter if the search narrowed it away, so you never hit a dead end.
  const eqOn = eqOpts.includes(eq) ? eq : ''
  const f = eqOn ? base.filter(e => e.eq === eqOn) : base
  const chosenCount = Object.keys(usage).length
  return <>
    <h3>{t('Add exercise')}</h3>
    <div className="search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>
      <input className="input" placeholder={t('Search {0} exercises…', all.length)} value={q} onChange={e => { setQ(e.target.value); setShown(50) }} /></div>
    <div className="chips" style={{ margin: eqOpts.length > 1 ? '10px 0 6px' : '10px 0' }}>
      {favorites.length > 0 && <button className={'chip' + (bp === 'fav' ? ' on' : '')} onClick={() => { setBp('fav'); setEq(''); setShown(50) }}>
        <Icon name="starFill" style={{ fontSize: 12, marginRight: 4, display: 'inline-block' }} />{t('Favorites')} ({favorites.length})
      </button>}
      {chosenCount > 0 && <button className={'chip' + (bp === '★' ? ' on' : '')} onClick={() => { setBp('★'); setEq(''); setShown(50) }}><Icon name="starFill" style={{ fontSize: 12, display: 'inline-block', marginRight: 4, verticalAlign: '-1px' }} />{t('Chosen')} ({chosenCount})</button>}
      <button className={'chip nocap' + (!bp ? ' on' : '')} onClick={() => { setBp(''); setEq(''); setShown(50) }}>{t('All')}</button>
      {BODYPARTS.map(b => <button key={b} className={'chip' + (bp === b ? ' on' : '')} onClick={() => { setBp(b); setEq(''); setShown(50) }}>{t(b)}</button>)}
    </div>
    {eqOpts.length > 1 && <div className="chips" style={{ marginBottom: 10 }}>
      <button className={'chip nocap' + (!eqOn ? ' on' : '')} onClick={() => { setEq(''); setShown(50) }}>{t('Any equipment')}</button>
      {eqOpts.map(x => <button key={x} className={'chip' + (eqOn === x ? ' on' : '')} onClick={() => { setEq(x); setShown(50) }}>{t(x)}</button>)}
    </div>}
    <div className="list">
      {bp !== '★' && <div className="item" onClick={() => customExSheet(null, ex => onPick(ex), q.trim())}>
        <div className="thumb thumb-x"><Icon name="sparkles" /></div>
        <div className="grow"><div className="tt">{t('Create your own exercise')}</div><div className="ss">{t('name + body part, no animation')}</div></div><Icon name="plus" className="chev" />
      </div>}
      {f.slice(0, shown).map(e => <div key={e.id} className="item" onClick={() => onPick(e)}>
        <Thumb ex={e} /><div className="grow"><div className="tt capitalize">{e.n}</div><div className="ss capitalize">{t(e.tg || e.bp)} · {t(e.eq)}</div></div>
        {usage[e.id] && <span className="tag acc"><Icon name="starFill" /></span>}<Icon name="plus" className="chev" />
      </div>)}
      {f.length === 0 && bp === '★' && <div className="empty">{t('Nothing chosen yet — add exercises and they’ll show up here.')}</div>}
    </div>
    {f.length > shown && <><div style={{ height: 8 }} /><Button onClick={() => setShown(s => s + 50)}>{t('Show more')}</Button></>}
  </>
}
export const exercisePicker = onPick => ui().openSheet(close => <ExercisePicker onPick={onPick} close={close} />)

/* ============================ exercise config ============================ */
// Progression settings for one exercise (issue #17). Shown inside the config sheet because
// "how does this lift go up" belongs next to sets and reps, not in a separate screen. Left
// on "follow the routine" it inherits, so most people never touch it.
function ProgressionFields({ ex, mode, c, setC, routine, unit }) {
  const options = POLICIES_FOR[mode] || ['off']
  if (options.length < 2) return null
  const inherited = policyFor({ id: ex.id }, routine, mode)
  const active = policyFor({ ...c, id: ex.id }, routine, mode)
  const inc = c.inc > 0 ? c.inc : (mode === 'time' ? 5 : defaultIncrement(ex.id, unit))
  return <>
    <h4 className="sec">{t('Progression')}</h4>
    <div className="sect-b" style={{ marginBottom: 8 }}>
      <SelectRow title={t('Rule')} sheetTitle={t('Progression')} value={c.prog || ''} onChange={v => setC(x => ({ ...x, prog: v || undefined }))}
        options={[{ value: '', label: t('Follow the routine ({0})', t(POLICY_NAME[inherited])) },
          ...options.map(p => ({ value: p, label: t(POLICY_NAME[p]) }))]} />
    </div>
    <div className="small dim" style={{ marginBottom: active === 'off' ? 18 : 10 }}>{t(POLICY_DESC[active])}</div>
    {active !== 'off' && <div className="row cfgrow" style={{ marginBottom: 18 }}>
      <Stepper label={mode === 'time' ? t('Step (seconds)') : t('Step ({0})', unit)} value={inc}
        step={mode === 'time' ? 5 : 1.25} decimal={mode !== 'time'} onChange={v => setC(x => ({ ...x, inc: v }))} />
      {active === 'double' && <Stepper label={t('Reps from')} value={c.repsMin || Math.max(1, (c.reps || 10) - 2)}
        step={1} decimal={false} onChange={v => setC(x => ({ ...x, repsMin: v }))} />}
    </div>}
  </>
}

function ExConfig({ ex, existing, onSave, onDelete, close, routine, onReplace }) {
  const st = useStore(s => s.S)
  const cardio = isCardio(ex.id)
  const [c, setC] = useState(existing || defaultConfig(ex.id))
  // Cardio keeps its own duration+speed form; the reps/time choice (issue #16) is offered for
  // everything else, which is where the gap was — planks, hangs, wall sits, loaded carries.
  const mode = cardio ? 'cardio' : modeOf({ ...c, id: ex.id })
  // Keep whatever the other mode already had (sets, weight) and fill only what is missing.
  const setMode = m => setC(x => ({ ...defaultConfig(ex.id, m), ...x, mode: m }))
  const save = () => {
    close()
    const sets = Math.max(1, Math.round(c.sets) || (cardio ? 1 : 3))
    // Only carry progression settings that differ from the inherited default, so a plan file
    // stays readable and "follow the routine" keeps meaning exactly that.
    const prog = {}
    if (c.prog) prog.prog = c.prog
    if (c.inc > 0) prog.inc = c.inc
    if (cardio) onSave({ sets, min: Math.max(1, Math.round(c.min) || 20), speed: Math.max(0, c.speed || 8) })
    else if (mode === 'time') onSave({ sets, mode: 'time', sec: Math.max(1, Math.round(c.sec) || 45), weight: Math.max(0, c.weight || 0), ...prog })
    else {
      const reps = Math.max(1, Math.round(c.reps) || 10)
      const out = { sets, mode: 'reps', reps, weight: Math.max(0, c.weight || 0), ...prog }
      if (policyFor({ ...c, id: ex.id }, routine, 'reps') === 'double') out.repsMin = Math.min(reps, Math.max(1, Math.round(c.repsMin) || Math.max(1, reps - 2)))
      onSave(out)
    }
  }
  return <>
    <h3 className="capitalize">{ex.n}</h3>
    <Media ex={ex} />
    <div className="row" style={{ gap: 6, flexWrap: 'wrap', margin: '10px 0 14px' }}>
      {cardio && <span className="tag acc"><Icon name="figureRun" />{t('Cardio')}</span>}
      <span className="tag">{t(ex.tg || ex.bp)}</span><span className="tag">{t(ex.eq)}</span>
    </div>
    {ex.desc && <div className="exnote">{ex.desc}</div>}
    {!cardio && <div style={{ marginBottom: 14 }}>
      <Segmented className="seg-range" value={mode} onChange={setMode}
        options={[{ value: 'reps', label: t('Reps') }, { value: 'time', label: t('Time') }]} />
    </div>}
    <div className="row cfgrow" style={{ marginBottom: mode === 'time' ? 8 : 18 }}>
      {cardio ? <>
        <Stepper label={t('Intervals')} value={c.sets} step={1} decimal={false} onChange={v => setC(x => ({ ...x, sets: v }))} />
        <Stepper label={t('Minutes')} value={c.min} step={1} decimal={false} onChange={v => setC(x => ({ ...x, min: v }))} />
        <Stepper label={t('Speed (km/h)')} value={c.speed} step={0.5} onChange={v => setC(x => ({ ...x, speed: v }))} />
      </> : mode === 'time' ? <>
        <Stepper label={t('Sets')} value={c.sets} step={1} decimal={false} onChange={v => setC(x => ({ ...x, sets: v }))} />
        <Stepper label={t('Seconds')} value={c.sec} step={5} decimal={false} onChange={v => setC(x => ({ ...x, sec: v }))} />
        <Stepper label={t('Weight ({0})', st.unit)} value={c.weight} step={2.5} onChange={v => setC(x => ({ ...x, weight: v }))} />
      </> : <>
        <Stepper label={t('Sets')} value={c.sets} step={1} decimal={false} onChange={v => setC(x => ({ ...x, sets: v }))} />
        <Stepper label={t('Reps')} value={c.reps} step={1} decimal={false} onChange={v => setC(x => ({ ...x, reps: v }))} />
        <Stepper label={t('Weight ({0})', st.unit)} value={c.weight} step={2.5} onChange={v => setC(x => ({ ...x, weight: v }))} />
      </>}
    </div>
    {mode === 'time' && <div className="small dim" style={{ marginBottom: 18 }}>
      {t('A timer runs while you hold the set. Leave the weight at 0 for bodyweight holds.')}
    </div>}
    <ProgressionFields ex={ex} mode={mode} c={c} setC={setC} routine={routine} unit={st.unit} />
    <Button variant="primary" onClick={save}>{existing ? t('Save') : t('Add to routine')}</Button>
    {onReplace && <><div style={{ height: 8 }} /><Button icon="shuffle" onClick={() => { close(); onReplace() }}>{t('Replace exercise')}</Button></>}
    {ex.custom && <><div style={{ height: 8 }} /><Button icon="pencil" onClick={() => { close(); customExSheet(ex) }}>{t('Edit or delete this exercise')}</Button></>}
    {onDelete && <><div style={{ height: 8 }} /><Button variant="danger" onClick={() => { close(); onDelete() }}>{t('Remove from routine')}</Button></>}
  </>
}
export const exConfigSheet = (ex, existing, onSave, onDelete, routine, onReplace) => ui().openSheet(close => <ExConfig ex={ex} existing={existing} onSave={onSave} onDelete={onDelete} routine={routine} onReplace={onReplace} close={close} />)

/* ============================ glyph picker ============================ */
// Grouped by what the glyph means for a training day, so picking one is a scan
// of four short rows rather than a hunt through twenty loose icons.
export const glyphPicker = (current, onPick) => {
  const cur = glyphOf(current)
  return ui().openSheet(close => <>
    <h3>{t('Pick an icon')}</h3>
    {GLYPH_GROUPS.map(g => (
      <div key={g.key} style={{ marginBottom: 14 }}>
        <div className="sect-t" style={{ padding: '0 2px 7px' }}>{t(g.key)}</div>
        <div className="glyph-grid">
          {g.items.map(n => (
            <button key={n} className={'glyph-cell' + (n === cur ? ' on' : '')}
              onClick={() => { close(); onPick(n) }} aria-label={n}>
              <Icon name={n} />
            </button>
          ))}
        </div>
      </div>
    ))}
    <div style={{ height: 4 }} />
  </>)
}

/* ============================ share / print / import a plan ============================ */
export const planToolsSheet = () => ui().openSheet(close => <PlanTools close={close} />)

function PlanTools({ close }) {
  const st = useStore(s => s.S)
  const user = useStore(s => s.user)
  const fileRef = useRef(null)
  const hasRoutines = (st.routines || []).some(r => r.ex && r.ex.length)

  const exportFile = async () => {
    const bundle = buildPlanBundle(st, user?.name ? t('{0}’s plan', user.name) : '')
    const json = JSON.stringify(bundle, null, 2)
    const name = 'ironx-plan-' + todayISO() + '.json'
    if (MOBILE) { try { await shareExport(json, name) } catch (e) { /* dismissed */ } close(); return }
    const blob = new Blob([json], { type: 'application/json' })
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); URL.revokeObjectURL(a.href)
    close(); toast(t('Plan file saved — send it to a friend'))
  }
  const pickFile = ev => {
    const f = ev.target.files[0]; ev.target.value = ''; if (!f) return
    const rd = new FileReader()
    rd.onload = () => {
      try { const bundle = parsePlan(rd.result); close(); planImportSheet(bundle) }
      catch (e) { toast(t('Import failed: {0}', e.message)) }
    }
    rd.readAsText(f)
  }

  return <>
    <h3>{t('Share your plan')}</h3>
    <div className="muted small" style={{ marginBottom: 16 }}>{t('Send your routines to a friend, or put your week on paper.')}</div>
    <Button variant="primary" icon="upload" onClick={exportFile} disabled={!hasRoutines}>{t('Export plan file')}</Button>
    <div className="dim small" style={{ margin: '7px 2px 0', lineHeight: 1.4 }}>{t('A small file a friend imports into their own IRONX — routines only, none of your workouts or weigh-ins.')}</div>
    {!MOBILE && <>
      <div style={{ height: 12 }} />
      <Button variant="tinted" icon="download" onClick={() => { close(); printPlan(st, user?.name || '') }} disabled={!hasRoutines}>{t('Print / Save as PDF')}</Button>
      <div className="dim small" style={{ margin: '7px 2px 0', lineHeight: 1.4 }}>{t('A clean one-page-per-plan printout — no exercise ever splits across a page.')}</div>
    </>}
    {!hasRoutines && <div className="dim small" style={{ margin: '12px 2px 0' }}>{t('Add an exercise to a routine first — an empty plan has nothing to share.')}</div>}
    <h4 className="sec">{t('Got a plan from a friend?')}</h4>
    <Button variant="ghost" icon="folder" onClick={() => fileRef.current?.click()}>{t('Import a plan file')}</Button>
    <input ref={fileRef} type="file" accept="application/json,.json" onChange={pickFile} hidden />
  </>
}

export const planImportSheet = bundle => ui().openSheet(close => <PlanImport bundle={bundle} close={close} />)

function PlanImport({ bundle, close }) {
  const [schedule, setSchedule] = useState(false)
  const apply = () => {
    update(s => mergePlan(s, bundle, { schedule }))
    close()
    toast(t('Added {0} routines to your plan', bundle.routineCount))
    nav('/plan')
  }
  return <>
    <h3>{bundle.name ? t('Import “{0}”', bundle.name) : t('Import this plan')}</h3>
    <div className="muted small" style={{ marginBottom: 14 }}>
      {t(bundle.routineCount === 1 ? '{0} routine' : '{0} routines', bundle.routineCount)}
      {' · ' + exCount(bundle.exerciseCount)}
      {bundle.scheduledDays > 0
        ? ' · ' + t(bundle.scheduledDays === 1 ? 'scheduled on {0} day' : 'scheduled on {0} days', bundle.scheduledDays)
        : ''}
    </div>
    <div className="dim small" style={{ marginBottom: 14, lineHeight: 1.4 }}>{t('These are added as new routines — nothing you already have is changed.')}</div>
    {bundle.dropped > 0 && <div className="small" style={{ color: 'var(--yellow)', marginBottom: 14, lineHeight: 1.4 }}>
      {t(bundle.dropped === 1
        ? '{0} exercise in the file isn’t in your library and was left out.'
        : '{0} exercises in the file aren’t in your library and were left out.', bundle.dropped)}
    </div>}
    {bundle.scheduledDays > 0 && <div className="row between" style={{ padding: '10px 2px', borderTop: '1px solid var(--sep)', borderBottom: '1px solid var(--sep)', marginBottom: 16, gap: 12 }}>
      <div><div className="tt" style={{ fontSize: 15 }}>{t('Use this weekly schedule')}</div><div className="small dim">{t('Replaces your current Mon–Sun assignments.')}</div></div>
      <Switch checked={schedule} onChange={setSchedule} />
    </div>}
    <Button variant="primary" onClick={apply}>{t('Add to my plan')}</Button>
    <div style={{ height: 8 }} />
    <Button variant="ghost" className="dim" onClick={close}>{t('Cancel')}</Button>
  </>
}

/* ============================ day override / assign ============================ */
function DayOverride({ iso, close }) {
  const st = useStore(s => s.S)
  const wd = new Date(iso + 'T12:00:00').getDay()
  const weeklyR = st.routines.find(r => r.id === st.week[wd])
  const hasOvr = st.dayPlan[iso] !== undefined
  const effId = effectiveRoutineId(st, iso)
  const set = v => {
    update(s => { if (!v) delete s.dayPlan[iso]; else s.dayPlan[iso] = v })
    close()
    toast(v === '' ? t('Back to weekly plan') : v === 'rest' ? t('{0} set to rest', fmtDate(iso)) : t('{0} planned for {1}', (st.routines.find(r => r.id === v) || {}).name, fmtDate(iso)))
  }
  return <>
    <h3>{fmtDate(iso, true)}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>{t('Weekly plan:')} {weeklyR ? weeklyR.name : t('Rest')}{hasOvr && <span style={{ color: 'var(--orange)' }}> · {t('changed for this day')}</span>}<br />{t('Sick, missed a day or want a different session? Pick what to train instead.')}</div>
    <div className="list">
      {st.routines.map(r => <div key={r.id} className="item" onClick={() => set(r.id)}>
        <span className="lrow-i"><Icon name={glyphOf(r.emoji)} /></span>
        <div className="grow"><div className="tt">{r.name}</div><div className="ss">{exCount(r.ex.length)}</div></div>
        {effId === r.id && <Icon name="check" className="accent" />}</div>)}
      <div className="item" onClick={() => set('rest')}><span className="lrow-i" style={{ background: 'var(--surface-3)' }}><Icon name="moon" /></span><div className="grow"><div className="tt">{t('Rest / skip this day')}</div></div>{effId === null && <Icon name="check" className="accent" />}</div>
      {hasOvr && <div className="item" onClick={() => set('')}><span className="lrow-i" style={{ background: 'var(--surface-3)' }}><Icon name="reset" /></span><div className="grow"><div className="tt">{t('Back to weekly plan')}</div></div></div>}
    </div>
  </>
}
export const dayOverrideSheet = iso => ui().openSheet(close => <DayOverride iso={iso} close={close} />)

function DayAssign({ day, close }) {
  const st = useStore(s => s.S)
  const set = v => { update(s => { if (v) s.week[day] = v; else delete s.week[day] }); close() }
  return <>
    <h3>{t(DAYN[day])}</h3>
    <div className="list">
      <div className="item" onClick={() => set('')}><span className="lrow-i" style={{ background: 'var(--surface-3)' }}><Icon name="moon" /></span><div className="grow"><div className="tt">{t('Rest day')}</div></div>{!st.week[day] && <Icon name="check" className="accent" />}</div>
      {st.routines.map(r => <div key={r.id} className="item" onClick={() => set(r.id)}>
        <span className="lrow-i"><Icon name={glyphOf(r.emoji)} /></span>
        <div className="grow"><div className="tt">{r.name}</div><div className="ss">{exCount(r.ex.length)}</div></div>
        {st.week[day] === r.id && <Icon name="check" className="accent" />}</div>)}
    </div>
  </>
}
export const dayAssignSheet = day => ui().openSheet(close => <DayAssign day={day} close={close} />)

/* ============================ workout detail ============================ */
function WorkoutDetail({ w, close }) {
  const st = useStore(s => s.S)
  return <>
    <h3>{w.name}</h3>
    <div className="muted small" style={{ marginBottom: 12 }}>{[fmtDate(w.d, true), ...durPart(w.end - w.start), fmtVol(w.vol, st.unit), ...(w.bw ? [fmtNum(w.bw) + ' ' + st.unit] : [])].join(' · ')}</div>
    {w.entries.map((e, i) => {
      const ex = EXIDX[e.id]
      return <div key={i} className="row" style={{ marginBottom: 12, alignItems: 'flex-start' }}>
        {ex && <Thumb ex={ex} />}
        <div className="grow"><div className="tt capitalize" style={{ fontWeight: 600 }}>{(ex && !ex.missing) ? ex.n : (e.name || e.n || e.id)} {w.prs && w.prs.includes(e.id) && <span className="pr"><Icon name="trophy" />PR</span>}</div>
          {e.plannedExerciseId && e.plannedExerciseId !== e.id && (
            <div className="small muted capitalize" style={{ fontSize: 11 }}>{t('Planned')}: {e.plannedExerciseName || e.plannedExerciseId}</div>
          )}
          <div className="ss">{e.sets.filter(s => s.done).map(s => setLabel(e.id, s, e.target)).join('  ·  ') || t('no sets')}</div></div>
      </div>
    })}
    <Button variant="danger" onClick={() => confirmSheet({ title: t('Delete workout?'), message: t('This removes it from your history for good.'), confirmText: t('Delete'), danger: true, onConfirm: () => { update(s => { s.workouts = s.workouts.filter(x => x.id !== w.id) }); close(); toast(t('Workout deleted')) } })}>{t('Delete workout')}</Button>
  </>
}
export const workoutDetailSheet = w => ui().openSheet(close => <WorkoutDetail w={w} close={close} />)

/* ============================ calendar ============================ */
function Calendar({ start, close }) {
  const st = useStore(s => s.S)
  const [cur, setCur] = useState(() => { const d = start ? new Date(start) : new Date(); d.setDate(1); return d })
  const y = cur.getFullYear(), mo = cur.getMonth()
  const byDay = {}
  st.workouts.forEach(w => (byDay[w.d] = byDay[w.d] || []).push(w))
  const startOffset = (new Date(y, mo, 1).getDay() + 6) % 7
  const daysIn = new Date(y, mo + 1, 0).getDate()
  const monthWs = st.workouts.filter(w => w.d.startsWith(y + '-' + String(mo + 1).padStart(2, '0')))
  const monthVol = monthWs.reduce((a, w) => a + (w.vol || 0), 0)
  const monthMs = monthWs.reduce((a, w) => a + Math.max(0, (w.end || w.start) - w.start), 0)
  const cells = []
  for (let i = 0; i < startOffset; i++) cells.push(<div key={'e' + i} />)
  for (let d = 1; d <= daysIn; d++) {
    const iso = y + '-' + String(mo + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0')
    const ws = byDay[iso], effId = effectiveRoutineId(st, iso), ovr = st.dayPlan[iso] !== undefined
    const dotCls = ws ? 'done' : ovr && effId ? 'ovr' : effId ? 'plan' : ''
    cells.push(<button key={d} className={'cal-d' + (ws ? ' has' : '') + (iso === todayISO() ? ' today' : '')} onClick={() => {
      if (!ws) { close(); dayOverrideSheet(iso); return }
      if (ws.length === 1) { close(); workoutDetailSheet(ws[0]); return }
      close(); ui().openSheet(c2 => <><h3>{fmtDate(iso, true)}</h3><div className="list">{ws.map(w => <WorkoutRow key={w.id} w={w} onClick={() => { c2(); workoutDetailSheet(w) }} />)}</div></>)
    }}><span>{d}</span><i className={dotCls} /></button>)
  }
  return <>
    <div className="row between" style={{ marginBottom: 2 }}>
      <button className="iconbtn" onClick={() => setCur(new Date(y, mo - 1, 1))} aria-label="Previous month"><Icon name="chevronLeft" /></button>
      <h3 style={{ margin: 0 }}>{t(MONTHS_LONG[mo])} {y}</h3>
      <button className="iconbtn" onClick={() => setCur(new Date(y, mo + 1, 1))} aria-label="Next month"><Icon name="chevronRight" /></button>
    </div>
    <div className="small muted" style={{ textAlign: 'center' }}>{monthWs.length ? `${t(monthWs.length === 1 ? '{0} workout' : '{0} workouts', monthWs.length)} · ${fmtDur(monthMs)} · ${fmtVol(monthVol, st.unit)}` : t('No workouts this month')}</div>
    <div className="cal-grid">{['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map(l => <div key={l} className="cal-h">{t(l)}</div>)}{cells}</div>
    <div className="cal-legend">
      <span><i style={{ background: 'var(--acc)' }} />{t('Trained')}</span>
      <span><i style={{ background: 'var(--label-3)' }} />{t('Planned')}</span>
      <span><i style={{ background: 'var(--orange)' }} />{t('Rescheduled')}</span>
    </div>
    <div className="small dim" style={{ textAlign: 'center', marginTop: 10 }}>{t('Tap a trained day for details · tap any other day to plan a session')}</div>
  </>
}
export const calendarSheet = start => ui().openSheet(close => <Calendar start={start} close={close} />)

/* shared small workout row (used in lists) */
export function WorkoutRow({ w, onClick }) {
  const st = useStore(s => s.S)
  const glyph = glyphOf((st.routines.find(r => r.id === w.routineId) || {}).emoji)
  return <div className="item" onClick={onClick}>
    <span className="lrow-i" style={{ width: 34, height: 34, borderRadius: 8, fontSize: 19 }}><Icon name={glyph} /></span>
    <div className="grow"><div className="tt">{w.name}</div>
      <div className="ss">{[fmtDate(w.d, true), ...durPart(w.end - w.start), t('{0} sets', setsDone(w)), fmtVol(w.vol, st.unit)].join(' · ')}</div></div>
    {w.prs && w.prs.length > 0 && <span className="pr"><Icon name="trophy" />{w.prs.length} PR</span>}
    <Icon name="chevronRight" className="chev" />
  </div>
}

/* ============================ workout lifecycle ============================ */
export function startFlow(routineId) {
  bwSheet({ required: true, onDone: bw => beginWorkout(routineId, bw) })
}
export function beginWorkout(routineId, bw) {
  unlockAudio()
  const st = S()
  const r = routineId ? st.routines.find(x => x.id === routineId) : null
  // The prescription is applied as the session is built, so you walk up to the bar with the
  // right weight already on the screen instead of being told about it afterwards. `plan` is
  // kept on the entry purely so the workout can explain the number it chose.
  const entries = (r ? r.ex : []).map(cfg => {
    const plan = nextPrescription(st, cfg, r)
    return { id: cfg.id, sg: cfg.sg, target: { ...cfg }, plan, sets: applyPrescription(buildSets(st, cfg), plan) }
  })
  update(s => {
    s.active = { id: uid(), d: todayISO(), start: Date.now(), routineId, name: r ? r.name : t('Freestyle'), bw: bw || null, cur: 0, entries }
  })
  useUI.getState().stopRest()
  nav('/workout')
}
function TopWeight({ entryIdx, close }) {
  const st = useStore(s => s.S)
  const A = st.active
  // The workout can end underneath this sheet: finishing from the last exercise clears
  // `active`, and this re-renders before the sheet is torn down. Everything below is
  // read defensively and the sheet dismisses itself — reading A.entries straight took
  // the whole app down with it. Hooks still run unconditionally, so the bail-out has
  // to sit after every one of them.
  const entry = A ? A.entries[entryIdx] : null
  const ex = entry && EXIDX[entry.id]
  const maxSet = entry ? Math.max(0, ...entry.sets.filter(s => s.done).map(s => s.w || 0)) : 0
  const prevBest = entry ? Math.max((st.exWeights[entry.id] || {}).w || 0, bestWeightFor(st, entry.id)) : 0
  const [v, setV] = useState(entry ? (Math.max(maxSet, prevBest) || entry.target.weight || 0) : 0)
  useEffect(() => { if (!entry) close() }, [!entry])

  const units = supersetUnits(A ? A.entries : [])
  const unit = entry ? unitOf(units, entryIdx) : []
  const unitDone = !!entry && unit.every(i => A.entries[i].sets.every(s => s.done))
  const unitIdx = units.findIndex(u => u === unit)
  const isLastUnit = unitIdx === units.length - 1
  if (!entry || !ex) return null

  const commit = advance => {
    const n = Math.round((v || 0) * 10) / 10
    if (!isFinite(n) || n < 0) { toast(t('Enter a valid weight')); return }
    update(s => {
      s.active.entries[entryIdx].topW = n
      const cur = s.exWeights[entry.id]
      s.exWeights[entry.id] = { w: Math.max(n, cur ? cur.w : 0), d: todayISO() }
    })
    close()
    if (advance && unitDone) {
      if (isLastUnit) workoutCompleteSheet()               // whole workout done → finish/continue prompt
      else update(s => { s.active.cur = units[unitIdx + 1][0] })
    } else toast(t('Tracked — next time starts at {0}', fmtNum(S().exWeights[entry.id].w) + ' ' + st.unit))
  }
  return <>
    <h3 className="capitalize row" style={{ gap: 8 }}><Icon name="checkCircle" style={{ color: 'var(--acc)' }} />{t('{0} done', ex.n)}</h3>
    <div className="muted small">{t('Confirm the weight you worked with — your highest becomes the default next time.')}{!unitDone && unit.length > 1 ? ' ' + t('Then finish the superset partner.') : ''}</div>
    <WeightInput value={v} setValue={setV} unit={st.unit} />
    <div style={{ height: 10 }} />
    {prevBest > 0 ? <div className="small dim" style={{ textAlign: 'center', marginBottom: 12 }}>{t('Previous best:')} {fmtNum(prevBest)} {st.unit}{maxSet > prevBest && <span style={{ color: 'var(--yellow)' }}> — {t('new record!')}</span>}</div> : <div style={{ height: 4 }} />}
    {unitDone ? <>
      <Button variant="primary" trailingIcon={isLastUnit ? null : 'chevronRight'} onClick={() => commit(true)}>{isLastUnit ? t('Save') : t('Save & next exercise')}</Button>
      <div style={{ height: 8 }} /><Button variant="ghost" className="dim" onClick={() => commit(false)}>{t('Just close')}</Button>
    </> : <Button variant="primary" onClick={() => commit(false)}>{t('Save weight')}</Button>}
  </>
}
export const topWeightSheet = entryIdx => ui().openSheet(close => <TopWeight entryIdx={entryIdx} close={close} />)

// Shown when the last exercise's last set is checked — finish, or keep going.
function WorkoutComplete({ close }) {
  return <div style={{ textAlign: 'center', padding: '8px 0' }}>
    <div style={{ fontSize: 44, display: 'flex', justifyContent: 'center', color: 'var(--acc)' }}><Icon name="checkCircle" /></div>
    <h3 style={{ margin: '8px 0' }}>{t("That's the whole workout!")}</h3>
    <div className="muted small" style={{ marginBottom: 16 }}>{t('Every exercise done — great work. Finish up, or keep going and add another exercise.')}</div>
    <Button variant="primary" icon="flag" onClick={() => { close(); finishWorkout() }}>{t('Finish workout')}</Button>
    <div style={{ height: 8 }} />
    <Button onClick={() => { close(); useUI.getState().toast(t('Keep going — tap “+ Add exercise” below')) }}>{t('Continue workout')}</Button>
  </div>
}
export const workoutCompleteSheet = () => ui().openSheet(close => <WorkoutComplete close={close} />, { kind: 'center' })

// How the session felt, in one tap (F9). Optional forever — the Coach reads it when it is
// there and never asks twice. Stored on the finished workout itself, so a rating stays tied
// to the session it describes rather than living in a log nothing else can see.
function SessionRating({ w }) {
  const update = useStore(s => s.update)
  const [rating, setRating] = useState(w.rating || null)
  const [note, setNote] = useState('')
  const onWorkout = (s, fn) => { const rec = (s.workouts || []).find(x => x.id === w.id); if (rec) fn(rec) }
  const pick = v => {
    const next = v === rating ? null : v
    setRating(next)
    update(s => onWorkout(s, rec => { if (next) rec.rating = next; else delete rec.rating }))
  }
  const saveNote = () => update(s => onWorkout(s, rec => {
    const v = note.trim()
    if (v) rec.note = v.slice(0, 300); else delete rec.note
  }))
  return <div style={{ textAlign: 'left', marginTop: 16 }}>
    <h4 className="sec">{t('How did that feel?')}</h4>
    <Segmented
      options={[{ value: 'easy', label: t('Too easy') }, { value: 'right', label: t('About right') }, { value: 'hard', label: t('Brutal') }]}
      value={rating} onChange={pick} />
    {!!rating && <>
      <div style={{ height: 8 }} />
      <TextArea rows={2} maxLength={300} value={note} onChange={e => setNote(e.target.value)} onBlur={saveNote}
        placeholder={t('Anything worth remembering? (optional)')} />
    </>}
  </div>
}

export function FinishSummary({ w, prs = [], e1prs = [], progressionData, close }) {
  const st = useStore(s => s.S)
  const update = useStore(s => s.update)
  const coachOn = !!useStore(s => s.config)?.coach?.enabled && !!st.coach?.consent?.agreedAt
  const prList = progressionData?.prs || []

  const handleStartAgain = () => {
    confirmSheet({
      title: t('Start Workout Again?'),
      message: t('A new workout session will begin with fresh, incomplete sets. Your previous completed session "{0}" is safely preserved in History with all sets, weights, and Personal Records.', w.name || t('Strength Workout')),
      confirmText: t('Start New Session'),
      cancelText: t('Cancel'),
      onConfirm: () => {
        let currentUserId = null
        try {
          const u = JSON.parse(localStorage.getItem('gym_user'))
          if (u?.id) currentUserId = u.id
        } catch {}

        const newSession = {
          id: uid(),
          userId: currentUserId || st.user?.id || null,
          d: todayISO(),
          start: Date.now(),
          routineId: w.routineId || null,
          name: w.name || t('Strength Workout'),
          bw: w.bw || null,
          cur: 0,
          entries: (w.entries || []).map(e => ({
            id: e.id,
            exerciseId: e.id,
            name: e.name || (EXIDX[e.id] || {}).n || e.id,
            category: e.category || 'other',
            bodyPart: e.bodyPart || 'other',
            target: e.target ? { ...e.target } : null,
            sets: (e.sets || []).map((s, idx) => ({
              setNumber: idx + 1,
              w: s.w != null ? Number(s.w) : 0,
              r: s.r != null ? Number(s.r) : 10,
              done: false,
              completed: false,
              warmup: !!s.warmup
            }))
          }))
        }

        update(s => {
          s.active = newSession
        })
        saveActiveWorkoutLocally(newSession, currentUserId)
        try {
          useStore.getState().syncActiveWorkout(newSession)
        } catch {}

        try {
          localStorage.removeItem('gym_last_completed_workout')
        } catch {}

        close()
        nav('/workout')
        toast(t('Started fresh session: {0}', newSession.name))
      }
    })
  }

  const handleResetWorkoutStatus = () => {
    confirmSheet({
      title: t('Reset Workout Status?'),
      message: t('This will reset the completed status of "{0}" for today so it appears pending again. Your previous workout history, sets, and Personal Records will remain safely preserved in History.', w.name || t('Strength Workout')),
      confirmText: t('Reset Status'),
      cancelText: t('Cancel'),
      onConfirm: () => {
        update(s => {
          const targetW = (s.workouts || []).find(item => item.id === w.id)
          if (targetW) {
            targetW.resetStatus = true
          }
        })

        try {
          localStorage.removeItem('gym_last_completed_workout')
        } catch {}

        close()
        toast(t('Workout status reset. Previous history safely preserved.'))
        nav('/home')
      }
    })
  }

  return <div className="finish-summary-content" style={{ textAlign: 'center', padding: '8px 0 calc(20px + var(--sab))' }}>
    <div style={{ fontSize: 44, display: 'flex', justifyContent: 'center', color: 'var(--acc)' }}><Icon name="trophy" /></div>
    <h3 style={{ margin: '8px 0' }}>{t('Workout complete!')}</h3>
    <div className="tiles" style={{ textAlign: 'left' }}>
      <div className="tile"><div className="l">{t('Duration')}</div><div className="v" style={{ fontSize: '1.1rem' }}>{fmtDur(w.end - w.start)}</div></div>
      <div className="tile"><div className="l">{t('Exercises')}</div><div className="v" style={{ fontSize: '1.1rem' }}>{w.entries?.length || 0}</div></div>
      <div className="tile"><div className="l">{t('Sets')}</div><div className="v" style={{ fontSize: '1.1rem' }}>{setsDone(w)}</div></div>
      <div className="tile"><div className="l">{t('PRs')}</div><div className="v" style={{ fontSize: 20 }}>{prList.length || prs.length || '—'}</div></div>
    </div>
    {/* Progression Breakdown: Weight PRs, Rep PRs, Estimated 1RM PRs */}
    {prList.length > 0 ? (
      <div style={{ textAlign: 'left', marginBottom: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
        {prList.map((p, idx) => (
          <div key={idx} className="small accent capitalize row" style={{ gap: 6, background: 'var(--surface-2)', padding: '6px 10px', borderRadius: 8, border: '1px solid var(--borders)' }}>
            <Icon name={p.type === 'WEIGHT_PR' ? 'trophy' : p.type === 'REP_PR' ? 'flame' : 'chartLine'} style={{ fontSize: 13, flex: 'none' }} />
            <div>
              <strong>{p.exerciseName}</strong>: {p.message}
              <span className="muted small" style={{ marginLeft: 6, fontSize: 10, textTransform: 'uppercase' }}>({p.muscleGroup})</span>
            </div>
          </div>
        ))}
      </div>
    ) : (prs.length > 0 || e1prs.length > 0) && (
      <div style={{ textAlign: 'left', marginBottom: 12 }}>
        {prs.map(id => <div key={id} className="small accent capitalize row" style={{ gap: 5 }}><Icon name="trophy" style={{ fontSize: 13 }} />{t('New PR:')} {(EXIDX[id] || {}).n || id}</div>)}
        {e1prs.map(p => <div key={p.id} className="small accent capitalize row" style={{ gap: 5 }}><Icon name="chartLine" style={{ fontSize: 13 }} />{t('Best estimated 1RM:')} {(EXIDX[p.id] || {}).n || p.id} · {fmtNum(p.est)} {st.unit}</div>)}
      </div>
    )}

    {/* Workout Summary Details: Group, Date, Completion Status, Exercises with sets, reps, weight */}
    <div className="card" style={{ textAlign: 'left', background: 'var(--surface-2)', padding: '12px 14px', borderRadius: 12, marginTop: 12, marginBottom: 12 }}>
      <div className="row between" style={{ alignItems: 'center', marginBottom: 6 }}>
        <div>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--label-2)' }}>{t('Workout Group')}</div>
          <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--label)' }}>{w.name || t('Strength Workout')}</div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <span className="tag acc" style={{ fontSize: 11 }}>✓ {t('Completed')}</span>
          <div className="muted small" style={{ fontSize: 11, marginTop: 2 }}>{fmtDate(w.d)}</div>
        </div>
      </div>

      <div style={{ borderTop: '1px solid var(--sep)', paddingTop: 8, marginTop: 6 }}>
        <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--label-2)', marginBottom: 6 }}>{t('Completed Exercises')}</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {w.entries.map((e, idx) => {
            const exName = (EXIDX[e.id] || {}).n || e.name || e.id
            const doneSets = (e.sets || []).filter(s => s.done)
            const totalReps = doneSets.reduce((sum, s) => sum + (Number(s.r) || 0), 0)
            const topW = Math.max(0, ...doneSets.map(s => Number(s.w) || 0))
            return (
              <div key={idx} className="row between" style={{ fontSize: 12, borderBottom: idx < w.entries.length - 1 ? '1px dashed var(--sep)' : 'none', paddingBottom: 4 }}>
                <span style={{ fontWeight: 600, textTransform: 'capitalize' }}>
                  {exName}
                  {e.plannedExerciseId && e.plannedExerciseId !== e.id && (
                    <span className="muted" style={{ fontWeight: 400, fontSize: 11, marginLeft: 6 }}>
                      ({t('Planned')}: {e.plannedExerciseName || e.plannedExerciseId})
                    </span>
                  )}
                </span>
                <span className="muted">
                  {doneSets.length} {t('sets')} {totalReps > 0 ? `· ${totalReps} ${t('reps')}` : ''} {topW > 0 ? `· ${topW} ${st.unit}` : ''}
                </span>
              </div>
            )
          })}
        </div>
      </div>
    </div>

    <h4 className="sec" style={{ textAlign: 'left', marginBottom: 8 }}>{t('What you just trained')}</h4>
    <InteractiveMuscleViewer
      load={loadOfWorkouts([w])}
      body={st.body}
      workoutTitle={w.name || t('Strength Workout')}
      workoutDate={w.d ? fmtDate(w.d) : todayISO()}
    />
    {coachOn && <SessionRating w={w} />}
    <div style={{ height: 16 }} />
    <Button
      variant="primary"
      onClick={() => {
        try {
          localStorage.removeItem('gym_last_completed_workout')
        } catch {}
        close()
        nav('/home')
      }}
      style={{ width: '100%', marginBottom: 8 }}
    >
      {t('Nice!')}
    </Button>

    <Button
      variant="secondary"
      onClick={handleStartAgain}
      style={{ width: '100%', marginBottom: 8 }}
    >
      <Icon name="refresh" size={14} style={{ marginRight: 6 }} />
      {t('Start Again')}
    </Button>

    <div>
      <button
        type="button"
        onClick={handleResetWorkoutStatus}
        style={{
          background: 'transparent',
          border: 'none',
          color: 'var(--label-2)',
          fontSize: 12,
          textDecoration: 'underline',
          cursor: 'pointer',
          padding: '8px 12px'
        }}
      >
        {t('Reset Workout Status')}
      </button>
    </div>
  </div>
}
export function finishWorkout() {
  const A = S().active
  if (!A) return
  const done = setsDoneActive(A)
  const total = A.entries.reduce((n, e) => n + e.sets.length, 0)
  if (!done) { confirmSheet({ title: t('Nothing logged yet'), message: t('You haven’t checked off any sets. Finish the workout anyway?'), confirmText: t('Finish anyway'), onConfirm: doFinishWorkout }); return }
  if (done < total) { confirmSheet({ title: t('Finish early?'), message: t(total - done === 1 ? '{0} set still unchecked. Finish the workout now?' : '{0} sets still unchecked. Finish the workout now?', total - done), confirmText: t('Finish workout'), onConfirm: doFinishWorkout }); return }
  doFinishWorkout()
}
function doFinishWorkout() {
  const st = S()
  const A = st.active
  if (!A) return
  const progressionData = evaluateWorkoutProgression(A, st.workouts || [], { unit: st.unit || 'kg' })
  const prs = []
  const e1prs = []
  A.entries.forEach(e => {
    const mx = Math.max(0, ...e.sets.filter(s => s.done && !s.warmup).map(s => s.w))
    if (mx > 0 && mx > bestWeightFor(st, e.id)) prs.push(e.id)
    const rec = is1RMRecord(st, e.id, e)
    if (rec && !prs.includes(e.id)) e1prs.push({ id: e.id, ...rec })
  })
  let currentUserId = null
  try {
    const u = JSON.parse(localStorage.getItem('gym_user'))
    if (u?.id) currentUserId = u.id
  } catch {}

  const w = {
    id: A.id,
    userId: currentUserId || st.user?.id || null,
    d: (A.d || todayISO()).slice(0, 10),
    start: A.start,
    end: Date.now(),
    routineId: A.routineId,
    name: A.name,
    bw: A.bw,
    completed: true,
    // `target` (what the session prescribed) is kept alongside the sets: without it a
    // finished workout cannot say whether it hit its reps, and a timed session reads back
    // as "0 reps". It is what the progression engine works from.
    // Preserving resolved exercise name, category, bodyPart, and muscle breakdown
    // guarantees 100% muscle balance persistence in cloud storage and exports.
    entries: A.entries
      .filter(e => e.sets && e.sets.some(s => s && s.done))
      .map(e => {
        const breakdown = getExerciseMuscleBreakdown(e.id, e, st.customEx)
        const meta = breakdown.meta
        return {
          id: e.id,
          exerciseId: e.id,
          variationId: e.variationId || e.id,
          name: e.name || e.n || meta?.n || e.id,
          plannedExerciseId: e.plannedExerciseId || e.id,
          plannedExerciseName: e.plannedExerciseName || e.name || e.n || meta?.n || e.id,
          wasReplaced: !!(e.plannedExerciseId && e.plannedExerciseId !== e.id),
          replacedFrom: e.replacedFrom || null,
          replacementHistory: Array.isArray(e.replacementHistory) ? e.replacementHistory : undefined,
          category: e.category || e.bodyPart || meta?.bp || 'other',
          bodyPart: e.bodyPart || e.category || meta?.bp || 'other',
          muscleGroup: meta?.tg || e.muscleGroup || '',
          targetMuscles: meta?.tg || '',
          primaryMuscles: breakdown.primary,
          secondaryMuscles: breakdown.secondary,
          sets: e.sets.map((s, sIdx) => ({
            ...s,
            setNumber: s.setNumber || sIdx + 1,
            completed: !!s.done,
            completedAt: s.completedAt || Date.now(),
            w: s.w != null ? Number(s.w) : 0,
            r: s.r != null ? Number(s.r) : 0
          })),
          topW: e.topW || null,
          target: e.target || null
        }
      }),
    prs
  }
  w.dur = w.end - w.start
  w.vol = workoutVolume(w)

  // Sync to daily health log storage so Daily Health Log and PDF export capture completed workouts
  try {
    try {
      const u = JSON.parse(localStorage.getItem('gym_user'))
      if (u?.id) currentUserId = u.id
    } catch {}
    const healthKey = getHealthStorageKey(currentUserId, w.d)
    const rawHealth = typeof localStorage !== 'undefined' ? localStorage.getItem(healthKey) : null
    const healthData = rawHealth ? JSON.parse(rawHealth) : { foods: [], water: [], cardio: [], strength: [] }
    const durMin = Math.max(1, Math.round((w.end - w.start) / 60000))
    const totalSets = w.entries.reduce((acc, e) => acc + (e.sets ? e.sets.filter(s => s.done).length : 0), 0)
    const isCardio = w.routineId?.toLowerCase().includes('cardio') || w.name?.toLowerCase().includes('cardio')

    if (isCardio) {
      if (!healthData.cardio) healthData.cardio = []
      if (!healthData.cardio.some(c => c.workout_id === w.id)) {
        healthData.cardio.push({
          id: 'cardio_' + w.id,
          workout_id: w.id,
          activity_type: w.name || 'Cardio Session',
          duration_min: durMin,
          distance_km: null,
          steps: null,
          calories_burned: null,
          notes: `${totalSets} sets performed`
        })
      }
    } else {
      if (!healthData.strength) healthData.strength = []
      if (!healthData.strength.some(s => s.workout_id === w.id)) {
        healthData.strength.push({
          id: 'str_' + w.id,
          workout_id: w.id,
          workout_name: w.name || 'Strength Workout',
          duration_min: durMin,
          exercises_count: w.entries.length,
          sets_count: totalSets,
          volume_kg: w.vol || 0,
          notes: ''
        })
      }
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(healthKey, JSON.stringify(healthData))
    }
  } catch (e) {}
  update(s => {
    if (s.workouts.some(item => item.id === w.id)) {
      s.active = null
      return
    }
    w.entries.forEach(e => {
      const mx = Math.max(0, ...e.sets.filter(x => x.done && !x.warmup).map(x => x.w || 0), e.topW || 0)
      if (mx > 0) { const cur = s.exWeights[e.id]; if (!cur || mx > cur.w) s.exWeights[e.id] = { w: mx, d: w.d } }
    })
    s.workouts.push(w)
    s.active = null

    // Advance flexible rotation schedule cursor idempotently
    advanceScheduleOnCompletion(fn => fn(s), w)

    // 1. Award +100 XP for workout completion
    const wRes = awardXPEvent(s.xp || 0, s.xpHistory || [], 'workout:' + w.id, 'WORKOUT_COMPLETE', 100, 'Completed ' + w.name)
    if (wRes.awarded) {
      s.xp = wRes.newTotal
      s.xpHistory = wRes.history
    }

    // 2. Personal Record Vault scan
    const { vault, newRecords } = detectPersonalRecords(s.workouts, s.prVault || [])
    s.prVault = vault
    for (const pr of newRecords) {
      const pRes = awardXPEvent(s.xp || 0, s.xpHistory || [], 'pr:' + pr.exId + ':' + pr.metric + ':' + pr.value, 'NEW_PR', 75, `PR: ${pr.exName} (${pr.value})`)
      if (pRes.awarded) {
        s.xp = pRes.newTotal
        s.xpHistory = pRes.history
      }
    }

    // 3. Weekly consistency streak check
    const consistency = calcWeeklyConsistency(s.workouts, s.weeklyTarget || 4)
    if (consistency.isTargetMet) {
      const cRes = awardXPEvent(s.xp || 0, s.xpHistory || [], 'weekly:' + consistency.currentWeek, 'WEEKLY_TARGET', 50, `Weekly target reached (${consistency.completed}/${consistency.target})`)
      if (cRes.awarded) {
        s.xp = cRes.newTotal
        s.xpHistory = cRes.history
      }
    }
  })
  saveActiveWorkoutLocally(null, currentUserId)
  try { api('/api/workout/active', { method: 'DELETE' }).catch(() => {}) } catch {}
  try {
    localStorage.setItem('gym_last_completed_workout', JSON.stringify({
      workoutId: w.id,
      timestamp: Date.now(),
      w,
      prs,
      e1prs,
      progressionData
    }))
  } catch {}
  useUI.getState().stopRest()
  beep(snd(), 880, 0.15); beep(snd(), 1100, 0.15, 0.18); beep(snd(), 1320, 0.3, 0.36)
  ui().openSheet(close => <PostWorkoutWeightPrompt w={w} prs={prs} e1prs={e1prs} progressionData={progressionData} close={close} />, { kind: 'center', locked: true })
}

function PostWorkoutWeightPrompt({ w, prs, e1prs, progressionData, close }) {
  const st = useStore(s => s.S)
  const update = useStore(s => s.update)
  const unit = st.unit || 'kg'
  const [val, setVal] = useState('')

  const handleSaveWeight = () => {
    const num = parseFloat(val)
    if (!isNaN(num) && num > 0) {
      const n = Math.round(num * 10) / 10
      update(s => {
        s.bodyweight = s.bodyweight || []
        const iso = w.d || todayISO()
        const ex = s.bodyweight.find(b => b.d === iso)
        if (ex) {
          ex.w = n
          ex.u = unit
          ex.t = Date.now()
        } else {
          s.bodyweight.push({ d: iso, w: n, u: unit, t: Date.now() })
        }
        s.bodyweight.sort((a, b) => (a.d < b.d ? -1 : (a.d > b.d ? 1 : 0)))
      })
      useUI.getState().toast(t('Weight saved'))
    }
    close()
    ui().openSheet(c => <FinishSummary w={w} prs={prs} e1prs={e1prs} progressionData={progressionData} close={c} />, { kind: 'center', locked: true, className: 'finish-summary-modal' })
  }

  const handleSkip = () => {
    close()
    ui().openSheet(c => <FinishSummary w={w} prs={prs} e1prs={e1prs} progressionData={progressionData} close={c} />, { kind: 'center', locked: true, className: 'finish-summary-modal' })
  }

  return (
    <div style={{ textAlign: 'center', padding: '16px 8px' }}>
      <div style={{ fontSize: 36, marginBottom: 8, color: 'var(--theme-accent, #E8B477)', display: 'flex', justifyContent: 'center' }}>
        <Icon name="scale" size={38} />
      </div>
      <h3 style={{ margin: '0 0 6px 0', fontSize: 20, fontWeight: 800, color: 'var(--label)' }}>
        {t('Would you like to record your body weight today?')}
      </h3>
      <p style={{ fontSize: 13, color: 'var(--label-2)', margin: '0 0 20px 0', lineHeight: 1.4 }}>
        {t('Keep your progress graph accurate by logging your actual weight.')}
      </p>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, marginBottom: 20 }}>
        <input
          type="number"
          step="0.1"
          placeholder="0.0"
          value={val}
          onChange={e => setVal(e.target.value)}
          autoFocus
          style={{
            width: 140,
            fontSize: 24,
            fontWeight: 800,
            textAlign: 'center',
            padding: '10px 14px',
            borderRadius: 14,
            background: 'var(--surface-2)',
            border: '1.5px solid var(--theme-accent-border, rgba(232, 180, 119, 0.4))',
            color: 'var(--label)',
            outline: 'none'
          }}
        />
        <span style={{ fontSize: 16, fontWeight: 700, color: 'var(--theme-accent, #E8B477)' }}>
          {unit}
        </span>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 300, margin: '0 auto' }}>
        <Button
          variant="primary"
          onClick={handleSaveWeight}
          disabled={!val || isNaN(parseFloat(val)) || parseFloat(val) <= 0}
          style={{ padding: '12px', fontWeight: 800 }}
        >
          {t('Save Weight')}
        </Button>
        <Button
          variant="ghost"
          className="dim"
          onClick={handleSkip}
          style={{ padding: '10px', fontSize: 13 }}
        >
          {t('Skip for Now')}
        </Button>
      </div>
    </div>
  )
}

export function gpsCardioTrackerSheet(onSaved = null) {
  ui().openSheet(close => (
    <CardioTracker onClose={close} onSaved={onSaved} />
  ))
}

export function cardioRouteDetailSheet(session) {
  ui().openSheet(close => (
    <CardioRouteDetailModal session={session} onClose={close} />
  ))
}

export function aiCameraWorkoutSheet(exerciseId, onSaved = null, coachPlan = null) {
  ui().openSheet(close => (
    <AiCameraWorkout exerciseId={exerciseId} coachPlan={coachPlan} onClose={close} onSaved={onSaved} />
  ))
}

export function cardioSheet(initialEntry = null, defaultDate = null, onSaved = null) {
  ui().openSheet(close => (
    <CardioModal initialEntry={initialEntry} defaultDate={defaultDate} onClose={close} onSaved={onSaved} />
  ))
}

export function workoutGroupPickerSheet({ title, currentGroupId, onSelect }) {
  ui().openSheet(close => (
    <div style={{ textAlign: 'left', maxWidth: 460, margin: '0 auto' }}>
      <div className="row between" style={{ marginBottom: 14, alignItems: 'center' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>{title || t('Choose Workout Group')}</h3>
          <div className="muted small" style={{ fontSize: 12 }}>{t('Select any training category or rest')}</div>
        </div>
        <button className="iconbtn" onClick={close}><Icon name="xmark" /></button>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
        {PREDEFINED_WORKOUT_GROUPS.map((g, idx) => {
          const isSelected = currentGroupId === g.id
          return (
            <div
              key={g.id + '_' + idx}
              className="card tappable"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '12px 14px',
                margin: 0,
                borderRadius: 12,
                cursor: 'pointer',
                border: isSelected ? '2px solid var(--mint)' : '1px solid var(--sep)',
                background: isSelected ? 'var(--mint-light)' : 'var(--surface-1)'
              }}
              onClick={() => {
                close()
                if (onSelect) onSelect(g)
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span
                  className="lrow-i"
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 10,
                    background: g.type === 'cardio' ? 'var(--mint-light)' : 'var(--surface-2)',
                    color: g.type === 'cardio' ? 'var(--mint)' : 'var(--label)',
                    fontSize: 18
                  }}
                >
                  <Icon name={g.type === 'cardio' ? 'figureRun' : 'dumbbell'} />
                </span>
                <div>
                  <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--label)' }}>
                    {g.name}
                  </div>
                  <div className="muted small" style={{ fontSize: 12 }}>
                    {g.type === 'cardio' ? t('Walking · Running · Jogging') : t('Predefined Exercise Template')}
                  </div>
                </div>
              </div>
              <span className="tag" style={{ fontSize: 11, background: 'var(--surface-2)' }}>
                {g.type === 'cardio' ? t('Cardio') : t('Strength')}
              </span>
            </div>
          )
        })}

        {/* Rest Day Option */}
        <div
          className="card tappable"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '12px 14px',
            margin: 0,
            borderRadius: 12,
            cursor: 'pointer',
            border: currentGroupId === 'rest' ? '2px solid var(--mint)' : '1px solid var(--sep)',
            background: currentGroupId === 'rest' ? 'var(--mint-light)' : 'var(--surface-1)'
          }}
          onClick={() => {
            close()
            if (onSelect) onSelect({ id: 'rest', name: 'Rest Day', type: 'rest', category: 'Rest' })
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span
              className="lrow-i"
              style={{
                width: 36,
                height: 36,
                borderRadius: 10,
                background: 'var(--surface-2)',
                color: 'var(--label-2)',
                fontSize: 18
              }}
            >
              <Icon name="moon" />
            </span>
            <div>
              <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--label)' }}>
                {t('Rest Day')}
              </div>
              <div className="muted small" style={{ fontSize: 12 }}>
                {t('Recovery and muscle repair')}
              </div>
            </div>
          </div>
          <span className="tag" style={{ fontSize: 11, background: 'var(--surface-2)' }}>
            {t('Rest')}
          </span>
        </div>
      </div>
    </div>
  ))
}
