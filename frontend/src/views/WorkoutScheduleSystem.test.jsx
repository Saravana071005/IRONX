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
      { id: 'tpl_sh', name: 'Shoulders', exercises: [{ id: 'ex_1', name: 'Overhead Press', sets: 4, reps: 10, weight: 60 }] },
      { id: 'tpl_ch', name: 'Chest', exercises: [{ id: 'ex_2', name: 'Bench Press', sets: 4, reps: 8, weight: 80 }] },
      { id: 'tpl_bb', name: 'Back + Biceps', exercises: [{ id: 'ex_3', name: 'Lat Pulldown', sets: 4, reps: 12, weight: 70 }] },
      { id: 'tpl_leg', name: 'Legs', exercises: [{ id: 'ex_4', name: 'Squat', sets: 4, reps: 8, weight: 100 }] },
      { id: 'tpl_abs', name: 'Core / Abs', exercises: [{ id: 'ex_5', name: 'Plank', sets: 3, reps: 60, weight: 0 }] }
    ]
    mockState.workouts = []
    mockState.scheduleConfig = {
      mode: SCHEDULE_MODES.FLEXIBLE_ROTATION,
      missedWorkoutPolicy: MISSED_WORKOUT_POLICIES.KEEP_FIXED,
      restDays: [0], // Sunday is rest
      rotationSequence: [
        { id: 'seq_1', name: 'Shoulders', muscleGroups: ['Shoulders'], templateId: 'tpl_sh' },
        { id: 'seq_2', name: 'Chest', muscleGroups: ['Chest'], templateId: 'tpl_ch' },
        { id: 'seq_3', name: 'Back + Biceps', muscleGroups: ['Back', 'Biceps'], templateId: 'tpl_bb' },
        { id: 'seq_4', name: 'Legs', muscleGroups: ['Legs'], templateId: 'tpl_leg' }
      ],
      cursor: 0,
      lastAdvancedAt: null,
      lastCompletedWorkoutId: null,
      statusOverrides: {}
    }
    useStore.setState({ S: mockState, user: mockState.user })
    useUI.setState({ sheets: [], toastMsg: '' })
  })

  // ==================== TEST A: ROLLING SEQUENCE ====================
  it('Test A: Rolling sequence continues seamlessly across week boundaries without resetting on Monday', () => {
    const update = fn => {
      const s = useStore.getState().S
      fn(s)
      useStore.setState({ S: { ...s } })
    }

    // Day 1: Monday - Shoulder (index 0)
    let todayWorkout = getTodayScheduledWorkout(useStore.getState().S, '2026-11-16')
    expect(todayWorkout.name).toBe('Shoulders')
    expect(todayWorkout.sequenceIndex).toBe(0)
    advanceScheduleOnCompletion(update, { id: 'w_mon', name: 'Shoulders' })

    // Day 2: Tuesday - Chest (index 1)
    let s = useStore.getState().S
    todayWorkout = getTodayScheduledWorkout(s, '2026-11-17')
    expect(todayWorkout.name).toBe('Chest')
    expect(todayWorkout.sequenceIndex).toBe(1)
    advanceScheduleOnCompletion(update, { id: 'w_tue', name: 'Chest' })

    // Day 3: Wednesday - Back + Biceps (index 2)
    s = useStore.getState().S
    todayWorkout = getTodayScheduledWorkout(s, '2026-11-18')
    expect(todayWorkout.name).toBe('Back + Biceps')
    expect(todayWorkout.sequenceIndex).toBe(2)
    advanceScheduleOnCompletion(update, { id: 'w_wed', name: 'Back + Biceps' })

    // Day 4: Thursday - Legs (index 3)
    s = useStore.getState().S
    todayWorkout = getTodayScheduledWorkout(s, '2026-11-19')
    expect(todayWorkout.name).toBe('Legs')
    expect(todayWorkout.sequenceIndex).toBe(3)
    advanceScheduleOnCompletion(update, { id: 'w_thu', name: 'Legs' })

    // Day 5: Friday - Wraps to Shoulders (index 0)
    s = useStore.getState().S
    todayWorkout = getTodayScheduledWorkout(s, '2026-11-20')
    expect(todayWorkout.name).toBe('Shoulders')
    expect(todayWorkout.sequenceIndex).toBe(0)
    advanceScheduleOnCompletion(update, { id: 'w_fri', name: 'Shoulders' })

    // Day 6: Saturday - Chest (index 1)
    s = useStore.getState().S
    todayWorkout = getTodayScheduledWorkout(s, '2026-11-21')
    expect(todayWorkout.name).toBe('Chest')
    expect(todayWorkout.sequenceIndex).toBe(1)
    advanceScheduleOnCompletion(update, { id: 'w_sat', name: 'Chest' })

    // Day 7: Sunday - Rest Day (day 0)
    s = useStore.getState().S
    const sundayWorkout = getTodayScheduledWorkout(s, '2026-11-22')
    expect(sundayWorkout.isRest).toBe(true)
    expect(s.scheduleConfig.cursor).toBe(2) // Cursor remains at 2 (Back + Biceps)!

    // Next Week Day 8: Next Monday - Back + Biceps (index 2)!
    // CRUCIAL: Must NOT reset back to Shoulders on Monday!
    const nextMondayWorkout = getTodayScheduledWorkout(s, '2026-11-23')
    expect(nextMondayWorkout.isRest).toBe(false)
    expect(nextMondayWorkout.name).toBe('Back + Biceps')
    expect(nextMondayWorkout.sequenceIndex).toBe(2)
  })

  // ==================== TEST B: MISSED WORKOUT HANDLING ====================
  it('Test B: Missed workout moves to next available training day without skipping muscle groups', () => {
    const update = fn => {
      const s = useStore.getState().S
      fn(s)
      useStore.setState({ S: { ...s } })
    }

    // Mon: Complete Shoulder -> cursor becomes 1
    advanceScheduleOnCompletion(update, { id: 'w_mon', name: 'Shoulders' })
    // Tue: Complete Chest -> cursor becomes 2
    advanceScheduleOnCompletion(update, { id: 'w_tue', name: 'Chest' })
    // Wed: Complete Back + Biceps -> cursor becomes 3
    advanceScheduleOnCompletion(update, { id: 'w_wed', name: 'Back + Biceps' })

    // Thursday: Legs missed! (User did not work out or marked Missed)
    markWorkoutStatus(update, '2026-11-19', WORKOUT_STATUSES.MISSED, { workoutName: 'Legs' })
    let s = useStore.getState().S
    // Cursor MUST remain at 3 (Legs)
    expect(s.scheduleConfig.cursor).toBe(3)

    // Friday: Open planner -> Legs remains the next pending workout!
    const fridayWorkout = getTodayScheduledWorkout(s, '2026-11-20')
    expect(fridayWorkout.name).toBe('Legs')
    expect(fridayWorkout.sequenceIndex).toBe(3)

    // Complete Legs on Friday
    advanceScheduleOnCompletion(update, { id: 'w_fri_legs', name: 'Legs' })
    s = useStore.getState().S
    expect(s.scheduleConfig.cursor).toBe(0) // advances to Shoulders (0)

    // Saturday: Shoulders
    const saturdayWorkout = getTodayScheduledWorkout(s, '2026-11-21')
    expect(saturdayWorkout.name).toBe('Shoulders')
    expect(saturdayWorkout.sequenceIndex).toBe(0)
    advanceScheduleOnCompletion(update, { id: 'w_sat_sh', name: 'Shoulders' })

    // Sunday: Rest Day
    s = useStore.getState().S
    const sundayRes = getTodayScheduledWorkout(s, '2026-11-22')
    expect(sundayRes.isRest).toBe(true)

    // Next Monday: Chest
    const nextMonRes = getTodayScheduledWorkout(s, '2026-11-23')
    expect(nextMonRes.name).toBe('Chest')
    expect(nextMonRes.sequenceIndex).toBe(1)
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

    // Assign specific templates:
    // Monday (1): Shoulders, Tuesday (2): Chest, Wednesday (3): Back+Biceps, Thursday (4): Legs, Friday (5): Shoulders, Saturday (6): Chest, Sunday (0): Rest
    update(s => {
      s.weeklySchedule = {
        1: 'tpl_sh',
        2: 'tpl_ch',
        3: 'tpl_bb',
        4: 'tpl_leg',
        5: 'tpl_sh',
        6: 'tpl_ch',
        0: 'rest'
      }
    })

    const s = useStore.getState().S
    expect(s.scheduleConfig.mode).toBe(SCHEDULE_MODES.FIXED_WEEKLY)

    const monRes = getTodayScheduledWorkout(s, '2026-11-16')
    expect(monRes.templateId).toBe('tpl_sh')
    expect(monRes.name).toBe('Shoulders')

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
        2: 'tpl_ch',
        3: 'tpl_bb',
        4: 'tpl_leg',
        5: 'tpl_sh',
        6: 'tpl_ch',
        0: 'rest'
      }
      // Lifter completed Mon, Tue, Wed
      s.workouts = [
        { id: 'w1', d: '2026-11-16', completed: true },
        { id: 'w2', d: '2026-11-17', completed: true },
        { id: 'w3', d: '2026-11-18', completed: true }
      ]
      // Thursday (2026-11-19) was missed!
    })

    const s = useStore.getState().S
    // Friday (2026-11-20): Under shift_remaining, Thursday's missed Legs moves to Friday
    const fridayShifted = getTodayScheduledWorkout(s, '2026-11-20')
    expect(fridayShifted.templateId).toBe('tpl_leg')
    expect(fridayShifted.name).toBe('Legs')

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

    // Complete Shoulders (w_first)
    advanceScheduleOnCompletion(update, { id: 'w_first', name: 'Shoulders' })
    let s = useStore.getState().S
    expect(s.scheduleConfig.cursor).toBe(1)
    expect(s.scheduleConfig.lastCompletedWorkoutId).toBe('w_first')

    // If the same workout session completes again or page re-renders:
    advanceScheduleOnCompletion(update, { id: 'w_first', name: 'Shoulders' })
    s = useStore.getState().S
    // Cursor must NOT increment again!
    expect(s.scheduleConfig.cursor).toBe(1)

    // Simulate page reload / state export-import
    const serialized = JSON.stringify(s)
    const restored = JSON.parse(serialized)

    useStore.setState({ S: restored })
    const restoredWorkout = getTodayScheduledWorkout(useStore.getState().S, '2026-11-17')
    expect(restoredWorkout.name).toBe('Chest')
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

  // ==================== TEST G: SEQUENCE MANIPULATION ====================
  it('Test G: Adding and removing custom workout groups adapts rotation sequence length dynamically', () => {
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
    expect(s.scheduleConfig.rotationSequence[0].name).toBe('Chest')
  })

  // ==================== TEST H: UI RENDERING ====================
  it('Test H: WeeklyPlanner renders both scheduling modes, sequence controls, and 7-day grid', () => {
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

    // Sequence Controls & Days
    expect(html).toContain('Rolling Workout Sequence')
    expect(html).toContain('Add Workout Group')
    expect(html).toContain('Monday')
    expect(html).toContain('Sunday')
    expect(html).toContain('Save Plan')
  })
})
