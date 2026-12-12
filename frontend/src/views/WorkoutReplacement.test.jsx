import { describe, it, expect, beforeEach } from 'vitest'
import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import Workout from './Workout.jsx'
import History from './History.jsx'
import ReplaceExerciseModal from '../components/ReplaceExerciseModal.jsx'
import { useStore, DEF } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { finishWorkout, FinishSummary } from '../sheets.jsx'
import { DEFAULT_WORKOUT_TEMPLATES, createSessionFromTemplate } from '../lib/customPlanner.js'
import { EXIDX } from '../lib/exercises.js'
import { applySessionExerciseReplacement } from '../lib/exerciseReplacement.js'

describe('IRONX Smart Workout Replacement UI & Lifecycle Integration', () => {
  let mockStorage = {}

  beforeEach(() => {
    mockStorage = {}
    globalThis.localStorage = {
      getItem: k => mockStorage[k] || null,
      setItem: (k, v) => { mockStorage[k] = String(v) },
      removeItem: k => { delete mockStorage[k] },
      clear: () => { mockStorage = {} },
      get length() { return Object.keys(mockStorage).length },
      key: i => Object.keys(mockStorage)[i] || null
    }
    useUI.setState({ sheets: [], toastMsg: '', timer: null, work: null })

    const fresh = JSON.parse(JSON.stringify(DEF))
    const shoulderTpl = JSON.parse(JSON.stringify(DEFAULT_WORKOUT_TEMPLATES.shoulder))
    shoulderTpl.exercises = [
      { id: '0310', name: 'dumbbell front raise', sets: 3, reps: 12, weight: 10, rest: 60 },
      { id: 'lib_sh_lat_raise', name: 'Lateral Raise', sets: 3, reps: 15, weight: 8, rest: 60 }
    ]
    fresh.workoutTemplates = [shoulderTpl]
    fresh.weeklySchedule = { 1: 'shoulder' }
    useStore.setState({ S: fresh, user: null, config: {} })
  })

  it('renders Replace Exercise button on active workout cards and displays targeted replacements in modal', () => {
    const S = useStore.getState().S
    const active = createSessionFromTemplate(S, 'shoulder', '2026-12-12')
    useStore.setState({ S: { ...S, active } })

    const workoutHtml = renderToString(
      <MemoryRouter>
        <Workout />
      </MemoryRouter>
    )
    expect(workoutHtml).toContain('dumbbell front raise')
    expect(workoutHtml).toContain('Replace Exercise')
    expect(workoutHtml).toContain('Anterior Deltoid')

    const modalHtml = renderToString(
      <ReplaceExerciseModal
        open
        entry={active.entries[0]}
        state={useStore.getState().S}
        onSelectReplacement={() => {}}
        onRestoreOriginal={() => {}}
        onClose={() => {}}
      />
    )
    expect(modalHtml).toContain('Original Exercise')
    expect(modalHtml).toContain('Anterior Deltoid')
    expect(modalHtml).toContain('barbell front raise')
    expect(modalHtml).toContain('cable front raise')
    expect(modalHtml).toContain('band front raise')
    expect(modalHtml).toContain('plate front raise')
    expect(modalHtml).toContain('Select Replacement')
    expect(modalHtml).toContain('Targets the same Anterior Deltoid muscle')
  })

  it('completes workout after session replacement, records planned & performed exercises, keeps template unchanged, and renders in History', () => {
    const initialS = useStore.getState().S
    const active = createSessionFromTemplate(initialS, 'shoulder', '2026-12-12')

    // Swap Dumbbell Front Raise -> Barbell Front Raise for this session only
    const swapped = applySessionExerciseReplacement(active, 0, EXIDX['0041'], initialS, {
      reason: 'Targets the same Anterior Deltoid muscle with the same movement pattern using barbells.'
    })
    expect(swapped).toBeTruthy()
    swapped.nextActive.entries.forEach(entry => {
      entry.sets.forEach(s => {
        s.done = true
        s.w = 20
        s.r = 12
      })
    })
    useStore.setState({ S: { ...initialS, active: swapped.nextActive } })

    // Swapped Active Workout card renders replacement badge & Restore Original option
    const activeHtml = renderToString(
      <MemoryRouter>
        <Workout />
      </MemoryRouter>
    )
    expect(activeHtml).toContain('barbell front raise')
    expect(activeHtml).toContain('Session replacement')
    expect(activeHtml).toContain('Planned')
    expect(activeHtml).toContain('dumbbell front raise')
    expect(activeHtml).toContain('Restore Original')

    // Finish workout synchronously (all sets done -> no confirm dialog needed)
    finishWorkout()

    const afterS = useStore.getState().S
    expect(afterS.active).toBeNull()
    expect(afterS.workouts).toHaveLength(1)

    const completedEntry = afterS.workouts[0].entries[0]
    expect(completedEntry.id).toBe('0041')
    expect(completedEntry.name).toBe('barbell front raise')
    expect(completedEntry.plannedExerciseId).toBe('0310')
    expect(completedEntry.plannedExerciseName).toBe('dumbbell front raise')
    expect(completedEntry.wasReplaced).toBe(true)

    // Saved template & Monday future schedule MUST still have Dumbbell Front Raise
    expect(afterS.workoutTemplates[0].exercises[0].id).toBe('0310')
    expect(afterS.workoutTemplates[0].exercises[0].name).toBe('dumbbell front raise')
    expect(afterS.weeklySchedule[1]).toBe('shoulder')

    // FinishSummary & History render both performed and planned lineage without duplicates
    const summaryHtml = renderToString(
      <FinishSummary w={afterS.workouts[0]} prs={[]} e1prs={[]} close={() => {}} />
    )
    expect(summaryHtml).toContain('barbell front raise')
    expect(summaryHtml).toContain('dumbbell front raise')

    const historyHtml = renderToString(
      <MemoryRouter>
        <History />
      </MemoryRouter>
    )
    expect(historyHtml).toContain('barbell front raise')
    expect(historyHtml).toContain('Planned')
    expect(historyHtml).toContain('dumbbell front raise')
  })
})
