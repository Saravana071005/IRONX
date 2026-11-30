import { describe, it, expect, beforeEach, vi } from 'vitest'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import WeeklyPlanner from './WeeklyPlanner.jsx'
import { useStore, DEF } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import {
  SCHEDULE_MODES,
  MISSED_WORKOUT_POLICIES,
  WORKOUT_STATUSES,
  DEFAULT_ROTATION_SEQUENCE,
  getScheduleConfig,
  saveScheduleConfig,
  getTodayScheduledWorkout,
  getResolvedWeekSchedule,
  advanceScheduleOnCompletion,
  skipCurrentWorkout,
  markWorkoutStatus,
  addSequenceGroup,
  removeSequenceGroup,
  reorderSequenceGroups,
  setSchedulingMode,
  setMissedWorkoutPolicy
} from '../lib/workoutSchedule.js'

describe('IRONX — Advanced Workout Planner: Flexible Rotation & Fixed Weekly Schedule', () => {
  let mockState = null

  beforeEach(() => {
    mockState = JSON.parse(JSON.stringify(DEF))
    mockState.user = { id: 'test_lifter_01', name: 'Alex Lift', email: 'alex@example.com' }
    mockState.workoutTemplates = [
      { id: 'tpl_sh', name: 'Shoulder', exercises: [{ id: 'ex_1', name: 'Dumbbell Shoulder Press', sets: 4, reps: 10, weight: 60 }] },
      { id: 'tpl_ct', name: 'Chest + Triceps', exercises: [{ id: 'ex_2', name: 'Bench Press', sets: 4, reps: 8, weight: 80 }] },
      { id: 'tpl_bb', name: 'Back + Biceps', exercises: [{ id: 'ex_3', name: 'Lat Pulldown', sets: 4, reps: 12, weight: 70 }] },
      { id: 'tpl_la', name: 'Legs + Abs', exercises: [{ id: 'ex_4', name: 'Squat', sets: 4, reps: 8, weight: 100 }] },
      { id: 'tpl_abs', name: 'Core / Abs', exercises: [{ id: 'ex_5', name: 'Plank', sets: 3, reps: 60, weight: 0 }] }
    ]
    mockState.workouts = []
    mockState.scheduleConfig = {
      mode: SCHEDULE_MODES.FLEXIBLE_ROTATION,
      missedWorkoutPolicy: MISSED_WORKOUT_POLICIES.KEEP_FIXED,
      restDays: [0], // Sunday is rest
      startDate: '2026-11-16',
      rotationSequence: [
        { id: 'seq_1', name: 'Shoulder', category: 'Shoulder', muscleGroups: ['Shoulder'], templateId: 'tpl_sh' },
        { id: 'seq_2', name: 'Chest + Triceps', category: 'Chest + Triceps', muscleGroups: ['Chest', 'Triceps'], templateId: 'tpl_ct' },
        { id: 'seq_3', name: 'Back + Biceps', category: 'Back + Biceps', muscleGroups: ['Back', 'Biceps'], templateId: 'tpl_bb' },
        { id: 'seq_4', name: 'Legs + Abs', category: 'Legs + Abs', muscleGroups: ['Legs', 'Abs'], templateId: 'tpl_la' }
      ],
      cursor: 0,
      lastAdvancedAt: null,
      lastCompletedWorkoutId: null,
      statusOverrides: {}
    }
    useStore.setState({ S: mockState, user: mockState.user })
    useUI.setState({ sheets: [], toastMsg: '' })
  })

  // ==================== TEST A1: MULTI-WEEK CONTINUOUS SCHEDULE ====================
  it('Test A1: Exact continuous schedule projection across Weeks 1, 2, and 3 without restarting on Monday', () => {
    const s = useStore.getState().S

    // --- Week 1 (Monday Nov 16 to Sunday Nov 22, 2026) ---
    const week1 = getResolvedWeekSchedule(s, '2026-11-16')
    expect(week1).toHaveLength(7)
    expect(week1[0].name).toBe('Shoulder')
    expect(week1[0].sequenceIndex).toBe(0)
    expect(week1[1].name).toBe('Chest + Triceps')
    expect(week1[1].sequenceIndex).toBe(1)
    expect(week1[2].name).toBe('Back + Biceps')
    expect(week1[2].sequenceIndex).toBe(2)
    expect(week1[3].name).toBe('Legs + Abs')
    expect(week1[3].sequenceIndex).toBe(3)
    expect(week1[4].name).toBe('Shoulder')
    expect(week1[4].sequenceIndex).toBe(0)
    expect(week1[5].name).toBe('Chest + Triceps')
    expect(week1[5].sequenceIndex).toBe(1)
    expect(week1[6].isRest).toBe(true)

    // --- Week 2 (Monday Nov 23 to Sunday Nov 29, 2026) ---
    // Monday of Week 2 MUST start with Back + Biceps (index 2)! Never restart at Shoulder!
    const week2 = getResolvedWeekSchedule(s, '2026-11-23')
    expect(week2).toHaveLength(7)
    expect(week2[0].name).toBe('Back + Biceps')
    expect(week2[0].sequenceIndex).toBe(2)
    expect(week2[1].name).toBe('Legs + Abs')
    expect(week2[1].sequenceIndex).toBe(3)
    expect(week2[2].name).toBe('Shoulder')
    expect(week2[2].sequenceIndex).toBe(0)
    expect(week2[3].name).toBe('Chest + Triceps')
    expect(week2[3].sequenceIndex).toBe(1)
    expect(week2[4].name).toBe('Back + Biceps')
    expect(week2[4].sequenceIndex).toBe(2)
    expect(week2[5].name).toBe('Legs + Abs')
    expect(week2[5].sequenceIndex).toBe(3)
    expect(week2[6].isRest).toBe(true)

    // --- Week 3 (Monday Nov 30 to Sunday Dec 06, 2026) ---
    // Monday of Week 3 rolls back to Shoulder (index 0) naturally by rotation math!
    const week3 = getResolvedWeekSchedule(s, '2026-11-30')
    expect(week3).toHaveLength(7)
    expect(week3[0].name).toBe('Shoulder')
    expect(week3[0].sequenceIndex).toBe(0)
    expect(week3[1].name).toBe('Chest + Triceps')
    expect(week3[1].sequenceIndex).toBe(1)
    expect(week3[2].name).toBe('Back + Biceps')
    expect(week3[2].sequenceIndex).toBe(2)
    expect(week3[3].name).toBe('Legs + Abs')
    expect(week3[3].sequenceIndex).toBe(3)
    expect(week3[4].name).toBe('Shoulder')
    expect(week3[4].sequenceIndex).toBe(0)
    expect(week3[5].name).toBe('Chest + Triceps')
    expect(week3[5].sequenceIndex).toBe(1)
    expect(week3[6].isRest).toBe(true)
  })

  // ==================== TEST A2: STEP-BY-STEP ROLLING SEQUENCE ====================
  it('Test A2: Rolling sequence step-by-step cursor progression seamlessly advances across week boundary', () => {
    const update = fn => {
      const s = useStore.getState().S
      fn(s)
      useStore.setState({ S: { ...s } })
    }

    // Day 1: Monday - Shoulder (index 0)
    let todayWorkout = getTodayScheduledWorkout(useStore.getState().S, '2026-11-16')
    expect(todayWorkout.name).toBe('Shoulder')
    expect(todayWorkout.sequenceIndex).toBe(0)
    advanceScheduleOnCompletion(update, { id: 'w_mon', name: 'Shoulder' })

    // Day 2: Tuesday - Chest + Triceps (index 1)
    let s = useStore.getState().S
    todayWorkout = getTodayScheduledWorkout(s, '2026-11-17')
    expect(todayWorkout.name).toBe('Chest + Triceps')
    expect(todayWorkout.sequenceIndex).toBe(1)
    advanceScheduleOnCompletion(update, { id: 'w_tue', name: 'Chest + Triceps' })

    // Day 3: Wednesday - Back + Biceps (index 2)
    s = useStore.getState().S
    todayWorkout = getTodayScheduledWorkout(s, '2026-11-18')
    expect(todayWorkout.name).toBe('Back + Biceps')
    expect(todayWorkout.sequenceIndex).toBe(2)
    advanceScheduleOnCompletion(update, { id: 'w_wed', name: 'Back + Biceps' })

    // Day 4: Thursday - Legs + Abs (index 3)
    s = useStore.getState().S
    todayWorkout = getTodayScheduledWorkout(s, '2026-11-19')
    expect(todayWorkout.name).toBe('Legs + Abs')
    expect(todayWorkout.sequenceIndex).toBe(3)
    advanceScheduleOnCompletion(update, { id: 'w_thu', name: 'Legs + Abs' })

    // Day 5: Friday - Wraps to Shoulder (index 0)
    s = useStore.getState().S
    todayWorkout = getTodayScheduledWorkout(s, '2026-11-20')
    expect(todayWorkout.name).toBe('Shoulder')
    expect(todayWorkout.sequenceIndex).toBe(0)
    advanceScheduleOnCompletion(update, { id: 'w_fri', name: 'Shoulder' })

    // Day 6: Saturday - Chest + Triceps (index 1)
    s = useStore.getState().S
    todayWorkout = getTodayScheduledWorkout(s, '2026-11-21')
    expect(todayWorkout.name).toBe('Chest + Triceps')
    expect(todayWorkout.sequenceIndex).toBe(1)
    advanceScheduleOnCompletion(update, { id: 'w_sat', name: 'Chest + Triceps' })

    // Day 7: Sunday - Rest Day (day 0)
    s = useStore.getState().S
    const sundayWorkout = getTodayScheduledWorkout(s, '2026-11-22')
    expect(sundayWorkout.isRest).toBe(true)
    expect(s.scheduleConfig.cursor).toBe(2) // Cursor remains at 2 (Back + Biceps)!

    // Next Week Day 8: Next Monday - Back + Biceps (index 2)!
    // CRUCIAL: Must NOT reset back to Shoulder on Monday!
    const nextMondayWorkout = getTodayScheduledWorkout(s, '2026-11-23')
    expect(nextMondayWorkout.isRest).toBe(false)
    expect(nextMondayWorkout.name).toBe('Back + Biceps')
    expect(nextMondayWorkout.sequenceIndex).toBe(2)
  })

  // ==================== TEST B: MISSED WORKOUT HANDLING ====================
  it('Test B: Missed Thursday workout moves to Friday, Saturday becomes Shoulder, Sunday Rest, Mon Week 2 Chest + Triceps', () => {
    const update = fn => {
      const s = useStore.getState().S
      fn(s)
      useStore.setState({ S: { ...s } })
    }

    // Complete Mon, Tue, Wed
    update(s => {
      s.workouts = [
        { id: 'w_mon', d: '2026-11-16', name: 'Shoulder', completed: true },
        { id: 'w_tue', d: '2026-11-17', name: 'Chest + Triceps', completed: true },
        { id: 'w_wed', d: '2026-11-18', name: 'Back + Biceps', completed: true }
      ]
      s.scheduleConfig.cursor = 3 // due for Legs + Abs
    })

    // On Thursday (2026-11-19), user does NOT work out (marks Missed)
    markWorkoutStatus(update, '2026-11-19', WORKOUT_STATUSES.MISSED, { workoutName: 'Legs + Abs' })
    let s = useStore.getState().S

    // Invariant: Cursor must NOT advance on missed workout!
    expect(s.scheduleConfig.cursor).toBe(3)

    // Inspect Week 1 resolved schedule
    const week1 = getResolvedWeekSchedule(s, '2026-11-16')
    // Thursday was missed
    expect(week1[3].isMissed).toBe(true)
    expect(week1[3].name).toBe('Legs + Abs')

    // Friday must NOT display Shoulder; Friday must display Legs + Abs (the missed workout)
    expect(week1[4].name).toBe('Legs + Abs')
    expect(week1[4].sequenceIndex).toBe(3)

    // Saturday must display Shoulder
    expect(week1[5].name).toBe('Shoulder')
    expect(week1[5].sequenceIndex).toBe(0)

    // Sunday remains Rest Day
    expect(week1[6].isRest).toBe(true)

    // Monday of Week 2 must display Chest + Triceps!
    const week2 = getResolvedWeekSchedule(s, '2026-11-23')
    expect(week2[0].name).toBe('Chest + Triceps')
    expect(week2[0].sequenceIndex).toBe(1)
    expect(week2[1].name).toBe('Back + Biceps')
    expect(week2[1].sequenceIndex).toBe(2)
  })

  // ==================== TEST C: FIXED WEEKLY SCHEDULE ====================
  it('Test C: Fixed Weekly Schedule maintains independent weekday assignments and persists', () => {
    const update = fn => {
      const s = useStore.getState().S
      fn(s)
      useStore.setState({ S: { ...s } })
    }

    setSchedulingMode(update, SCHEDULE_MODES.FIXED_WEEKLY)
    saveScheduleConfig(update, {
      mode: SCHEDULE_MODES.FIXED_WEEKLY,
      missedWorkoutPolicy: MISSED_WORKOUT_POLICIES.KEEP_FIXED
    })

    update(s => {
      s.weeklySchedule = {
        1: 'tpl_sh',
        2: 'tpl_ct',
        3: 'tpl_bb',
        4: 'tpl_la',
        5: 'tpl_sh',
        6: 'tpl_ct',
        0: 'rest'
      }
    })

    const s = useStore.getState().S
    expect(s.scheduleConfig.mode).toBe(SCHEDULE_MODES.FIXED_WEEKLY)

    const monRes = getTodayScheduledWorkout(s, '2026-11-16')
    expect(monRes.templateId).toBe('tpl_sh')
    expect(monRes.name).toBe('Shoulder')

    const wedRes = getTodayScheduledWorkout(s, '2026-11-18')
    expect(wedRes.templateId).toBe('tpl_bb')
    expect(wedRes.name).toBe('Back + Biceps')

    const sunRes = getTodayScheduledWorkout(s, '2026-11-22')
    expect(sunRes.isRest).toBe(true)
  })

  // ==================== TEST D: MISSED WORKOUT POLICIES ====================
  it('Test D: Fixed Weekly Schedule shift_remaining moves missed workout forward without mutating recurring template', () => {
    const update = fn => {
      const s = useStore.getState().S
      fn(s)
      useStore.setState({ S: { ...s } })
    }

    setSchedulingMode(update, SCHEDULE_MODES.FIXED_WEEKLY)
    setMissedWorkoutPolicy(update, MISSED_WORKOUT_POLICIES.SHIFT_REMAINING)

    update(s => {
      s.weeklySchedule = {
        1: 'tpl_sh',
        2: 'tpl_ct',
        3: 'tpl_bb',
        4: 'tpl_la',
        5: 'tpl_sh',
        6: 'tpl_ct',
        0: 'rest'
      }
      s.workouts = [
        { id: 'w1', d: '2026-11-16', completed: true },
        { id: 'w2', d: '2026-11-17', completed: true },
        { id: 'w3', d: '2026-11-18', completed: true }
      ]
      // Thursday (2026-11-19) was missed
    })

    const s = useStore.getState().S
    // Friday (2026-11-20): Under shift_remaining, Thursday's missed Legs+Abs moves to Friday
    const fridayShifted = getTodayScheduledWorkout(s, '2026-11-20')
    expect(fridayShifted.templateId).toBe('tpl_la')
    expect(fridayShifted.name).toBe('Legs + Abs')

    // Original recurring weeklySchedule must NOT be overwritten!
    expect(s.weeklySchedule[5]).toBe('tpl_sh')
  })

  // ==================== TEST E: PERSISTENCE & IDEMPOTENCY ====================
  it('Test E: Persistence across reloads and protection against duplicate completion advancements', () => {
    const update = fn => {
      const s = useStore.getState().S
      fn(s)
      useStore.setState({ S: { ...s } })
    }

    // Complete Shoulder (w_first)
    advanceScheduleOnCompletion(update, { id: 'w_first', name: 'Shoulder' })
    let s = useStore.getState().S
    expect(s.scheduleConfig.cursor).toBe(1)
    expect(s.scheduleConfig.lastCompletedWorkoutId).toBe('w_first')

    // If the same workout session completes again or page re-renders:
    advanceScheduleOnCompletion(update, { id: 'w_first', name: 'Shoulder' })
    s = useStore.getState().S
    // Cursor must NOT increment again!
    expect(s.scheduleConfig.cursor).toBe(1)

    // Simulate page reload / state export-import
    const serialized = JSON.stringify(s)
    const restored = JSON.parse(serialized)

    useStore.setState({ S: restored })
    const restoredWorkout = getTodayScheduledWorkout(useStore.getState().S, '2026-11-17')
    expect(restoredWorkout.name).toBe('Chest + Triceps')
    expect(restoredWorkout.sequenceIndex).toBe(1)
  })

  // ==================== TEST F: MANUAL MARKING & SKIP CONFIRMATION ====================
  it('Test F: Explicit Skip advances sequence cursor; Mark Rest does not advance cursor', () => {
    const update = fn => {
      const s = useStore.getState().S
      fn(s)
      useStore.setState({ S: { ...s } })
    }

    expect(useStore.getState().S.scheduleConfig.cursor).toBe(0)

    // Mark as Rest Day: cursor remains 0
    markWorkoutStatus(update, '2026-11-16', WORKOUT_STATUSES.REST)
    expect(useStore.getState().S.scheduleConfig.cursor).toBe(0)

    // Skip workout: cursor advances to 1
    skipCurrentWorkout(update, '2026-11-16', 'Travel day')
    expect(useStore.getState().S.scheduleConfig.cursor).toBe(1)
    expect(useStore.getState().S.scheduleConfig.statusOverrides['2026-11-16'].status).toBe(WORKOUT_STATUSES.SKIPPED)
  })

  // ==================== TEST G: CONFIGURABLE REST DAY ====================
  it('Test G: Configurable rest day (Wednesday rest) rolls continuously across 6 training days without interruption', () => {
    const update = fn => {
      const s = useStore.getState().S
      fn(s)
      useStore.setState({ S: { ...s } })
    }

    // Configure Wednesday (day 3) as the weekly rest day
    saveScheduleConfig(update, { restDays: [3], startDate: '2026-11-16' })
    const s = useStore.getState().S

    const week1 = getResolvedWeekSchedule(s, '2026-11-16')
    // Monday (0) -> Shoulder
    expect(week1[0].name).toBe('Shoulder')
    expect(week1[0].sequenceIndex).toBe(0)

    // Tuesday (1) -> Chest + Triceps
    expect(week1[1].name).toBe('Chest + Triceps')
    expect(week1[1].sequenceIndex).toBe(1)

    // Wednesday (2) -> REST DAY!
    expect(week1[2].isRest).toBe(true)

    // Thursday (3) -> Back + Biceps (index 2)
    expect(week1[3].name).toBe('Back + Biceps')
    expect(week1[3].sequenceIndex).toBe(2)

    // Friday (4) -> Legs + Abs (index 3)
    expect(week1[4].name).toBe('Legs + Abs')
    expect(week1[4].sequenceIndex).toBe(3)

    // Saturday (5) -> Shoulder (index 0)
    expect(week1[5].name).toBe('Shoulder')
    expect(week1[5].sequenceIndex).toBe(0)

    // Sunday (6) -> Training Day! Chest + Triceps (index 1)
    expect(week1[6].isRest).toBe(false)
    expect(week1[6].name).toBe('Chest + Triceps')
    expect(week1[6].sequenceIndex).toBe(1)
  })

  // ==================== TEST H: SEQUENCE MANIPULATION ====================
  it('Test H: Adding and removing custom workout groups adapts rotation sequence length dynamically', () => {
    const update = fn => {
      const s = useStore.getState().S
      fn(s)
      useStore.setState({ S: { ...s } })
    }

    expect(useStore.getState().S.scheduleConfig.rotationSequence.length).toBe(4)

    // Add 5th group: Abs
    addSequenceGroup(update, { name: 'Core / Abs', muscleGroups: ['Abs'], templateId: 'tpl_abs' })
    let s = useStore.getState().S
    expect(s.scheduleConfig.rotationSequence.length).toBe(5)
    expect(s.scheduleConfig.rotationSequence[4].name).toBe('Core / Abs')

    // Add 6th group: Custom Arms
    addSequenceGroup(update, { name: 'Biceps + Triceps', muscleGroups: ['Biceps', 'Triceps'] })
    s = useStore.getState().S
    expect(s.scheduleConfig.rotationSequence.length).toBe(6)

    // Remove group
    const idToRemove = s.scheduleConfig.rotationSequence[0].id
    removeSequenceGroup(update, idToRemove)
    s = useStore.getState().S
    expect(s.scheduleConfig.rotationSequence.length).toBe(5)
    expect(s.scheduleConfig.rotationSequence[0].name).toBe('Chest + Triceps')
  })

  // ==================== TEST I: UI RENDERING ====================
  it('Test I: WeeklyPlanner renders week navigation, both scheduling modes, sequence controls, and 7-day grid', () => {
    const s = JSON.parse(JSON.stringify(mockState))
    s.scheduleConfig = {
      mode: SCHEDULE_MODES.FLEXIBLE_ROTATION,
      rotationSequence: DEFAULT_ROTATION_SEQUENCE,
      cursor: 0,
      restDays: [0],
      statusOverrides: {}
    }
    useStore.setState({ S: s })

    const html = renderToString(
      <MemoryRouter>
        <WeeklyPlanner />
      </MemoryRouter>
    )

    // Header & Modes
    expect(html).toContain('Weekly Workout Planner')
    expect(html).toContain('Workout Scheduling Mode')
    expect(html).toContain('Flexible Rotation')
    expect(html).toContain('Fixed Weekly Schedule')

    // Week Navigation Controls
    expect(html).toContain('Previous Week')
    expect(html).toContain('Next Week')
    expect(html).toContain('Week of')

    // Sequence Controls & Days
    expect(html).toContain('Rolling Workout Sequence')
    expect(html).toContain('Add Workout Group')
    expect(html).toContain('Weekly Rest Day')
    expect(html).toContain('Monday')
    expect(html).toContain('Sunday')
    expect(html).toContain('Save Plan')
  })
})
