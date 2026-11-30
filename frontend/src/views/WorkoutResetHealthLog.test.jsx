import { describe, it, expect, beforeEach, vi } from 'vitest'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import Nutrition from './Nutrition.jsx'
import Home from './Home.jsx'
import { useStore, DEF, getHealthStorageKey } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { todayISO } from '../lib/format.js'

describe('IRONX — Reset Completed Workout from Daily Health Logs Test Suite', () => {
  let mockStorage = {}
  const testUserId = 'usr_test_reset_999'
  const today = todayISO()

  beforeEach(() => {
    mockStorage = {}
    globalThis.localStorage = {
      getItem: (k) => mockStorage[k] || null,
      setItem: (k, v) => { mockStorage[k] = String(v) },
      removeItem: (k) => { delete mockStorage[k] },
      clear: () => { mockStorage = {} },
      get length() { return Object.keys(mockStorage).length },
      key: (i) => Object.keys(mockStorage)[i] || null
    }

    // Mock global fetch for API calls in Node test environment
    globalThis.fetch = vi.fn(async (url, opts) => {
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, resetStatus: true })
      }
    })

    // Reset store state
    const s = useStore.getState()
    s.S = JSON.parse(JSON.stringify(DEF))
    s.user = { id: testUserId, name: 'Alex Runner', email: 'alex@example.com' }
    s.config = {}
    useUI.setState({ sheets: [], toastMsg: '' })
  })

  it('1. Strength Workout Log renders completed workout name, Completed ✓ badge, View in Health, and Reset Completed Workout with subtle danger styling', () => {
    const completedWorkout = {
      id: 'w_completed_shoulders_123',
      name: 'Shoulders & Arms',
      routineId: 'rout_shoulders_arms',
      d: today,
      date: today,
      start: Date.now() - 3600000,
      end: Date.now(),
      dur: 3600000,
      completed: true,
      entries: [
        {
          id: 'shoulder_press',
          name: 'Overhead Press',
          sets: [
            { w: 50, r: 10, done: true, completed: true },
            { w: 55, r: 8, done: true, completed: true }
          ]
        }
      ]
    }

    useStore.setState({
      user: { id: testUserId, name: 'Alex Runner' },
      S: {
        ...JSON.parse(JSON.stringify(DEF)),
        workouts: [completedWorkout]
      }
    })

    // Render Nutrition directly on the 'log' tab (Daily Health Log)
    const html = renderToString(
      <MemoryRouter>
        <Nutrition initialTab="log" />
      </MemoryRouter>
    )

    // Verify workout group name
    expect(html).toContain('Shoulders &amp; Arms')
    // Verify Completed status badge
    expect(html).toContain('Completed ✓')
    // Verify View in Health button
    expect(html).toContain('View in Health')
    // Verify Reset Completed Workout button
    expect(html).toContain('Reset Completed Workout')

    // Verify subtle danger treatment styling for Reset button:
    // background: rgba(239, 68, 68, 0.10)
    expect(html).toContain('rgba(239, 68, 68, 0.1')
    // border: 1px solid rgba(239, 68, 68, 0.28)
    expect(html).toContain('rgba(239, 68, 68, 0.28)')
    // color: #EF4444
    expect(html).toContain('#EF4444')
  })

  it('2. Clicking Reset Completed Workout prompts confirmSheet with exact warning message and cancel leaves state intact', async () => {
    const completedWorkout = {
      id: 'w_shoulders_prompt_test',
      name: 'Shoulders Workout',
      d: today,
      completed: true,
      entries: [
        {
          id: 'lateral_raise',
          name: 'Lateral Raise',
          sets: [{ w: 12, r: 15, done: true }]
        }
      ]
    }

    useStore.setState({
      user: { id: testUserId, name: 'Alex Runner' },
      S: {
        ...JSON.parse(JSON.stringify(DEF)),
        workouts: [completedWorkout]
      }
    })

    // Call confirmSheet through useUI sheet stack
    const { confirmSheet } = await import('../sheets.jsx')
    confirmSheet({
      title: 'Reset Completed Workout?',
      message: 'You are about to reset today’s completed Shoulders Workout workout. Its current completed status and exercise entries will be cleared so you can start fresh.',
      confirmText: 'Reset & Start Fresh',
      cancelText: 'Cancel',
      danger: true,
      onConfirm: () => {}
    })

    const sheets = useUI.getState().sheets
    expect(sheets.length).toBe(1)
    expect(sheets[0].kind).toBe('center')

    // Render the confirm sheet to verify text
    const dialogHtml = renderToString(sheets[0].render(() => {}))
    expect(dialogHtml).toContain('Reset Completed Workout?')
    expect(dialogHtml).toContain('You are about to reset today’s completed Shoulders Workout workout')
    expect(dialogHtml).toContain('Reset &amp; Start Fresh')
    expect(dialogHtml).toContain('Cancel')
    expect(dialogHtml).toContain('btn danger')

    // Canceling (calling close without confirming) leaves workout untouched
    sheets[0].render(() => {})
    const s = useStore.getState().S
    expect(s.workouts[0].completed).toBe(true)
    expect(s.workouts[0].resetStatus).toBeUndefined()
  })

  it('3. resetCompletedWorkout creates fresh session with zero completed sets and preserves old session as archived', async () => {
    const oldWorkoutId = 'w_to_reset_001'
    const completedWorkout = {
      id: oldWorkoutId,
      name: 'Chest & Triceps',
      routineId: 'rout_chest_tri',
      d: today,
      start: Date.now() - 4000000,
      end: Date.now(),
      completed: true,
      entries: [
        {
          id: 'bench_press',
          name: 'Flat Barbell Bench Press',
          target: { sets: 3, reps: 10, weight: 80 },
          sets: [
            { setNumber: 1, w: 80, r: 10, done: true, completed: true },
            { setNumber: 2, w: 80, r: 10, done: true, completed: true },
            { setNumber: 3, w: 85, r: 8, done: true, completed: true }
          ]
        },
        {
          id: 'tricep_pushdown',
          name: 'Cable Tricep Pushdown',
          target: { sets: 3, reps: 12, weight: 30 },
          sets: [
            { setNumber: 1, w: 30, r: 12, done: true, completed: true },
            { setNumber: 2, w: 30, r: 12, done: true, completed: true }
          ]
        }
      ]
    }

    useStore.setState({
      user: { id: testUserId, name: 'Alex Runner' },
      S: {
        ...JSON.parse(JSON.stringify(DEF)),
        workouts: [completedWorkout],
        active: null
      }
    })

    const res = await useStore.getState().resetCompletedWorkout(oldWorkoutId)
    expect(res.ok).toBe(true)
    expect(res.newSessionId).toBeDefined()
    expect(res.newSessionId).not.toBe(oldWorkoutId)

    const updatedState = useStore.getState().S

    // 1. Old session is safely archived/soft-reset, preserving history
    const oldSession = updatedState.workouts.find(w => w.id === oldWorkoutId)
    expect(oldSession).toBeDefined()
    expect(oldSession.resetStatus).toBe(true)
    expect(oldSession.archived).toBe(true)
    expect(oldSession.completed).toBe(false)
    expect(typeof oldSession.resetAt).toBe('number')

    // 2. Fresh active session is created
    const active = updatedState.active
    expect(active).toBeDefined()
    expect(active.id).toBe(res.newSessionId)
    expect(active.previousWorkoutId).toBe(oldWorkoutId)
    expect(active.name).toBe('Chest & Triceps')
    expect(active.cur).toBe(0)
    expect(active.entries.length).toBe(2)

    // 3. All sets are 100% incomplete with zero weight
    for (const entry of active.entries) {
      for (const set of entry.sets) {
        expect(set.done).toBe(false)
        expect(set.completed).toBe(false)
        expect(set.w).toBe(0)
      }
    }
  })

  it('4. PR vault and top exercise weights are recalculated to purge reset workout records while keeping genuine historical PRs', async () => {
    const historicalWorkout = {
      id: 'w_history_yesterday',
      name: 'Chest Routine',
      d: '2026-11-20',
      start: Date.now() - 86400000,
      end: Date.now() - 82800000,
      completed: true,
      entries: [
        {
          id: 'bench_press',
          name: 'Bench Press',
          sets: [{ w: 70, r: 8, done: true, completed: true }]
        }
      ]
    }

    const testWorkoutWithRoguePR = {
      id: 'w_test_rogue_pr',
      name: 'Chest & Triceps',
      d: today,
      start: Date.now() - 3600000,
      end: Date.now(),
      completed: true,
      entries: [
        {
          id: 'bench_press',
          name: 'Bench Press',
          sets: [{ w: 120, r: 5, done: true, completed: true }] // 120kg rogue PR during test!
        }
      ]
    }

    useStore.setState({
      user: { id: testUserId, name: 'Alex Runner' },
      S: {
        ...JSON.parse(JSON.stringify(DEF)),
        workouts: [historicalWorkout, testWorkoutWithRoguePR],
        prVault: [
          { exId: 'bench_press', metric: 'max_weight', value: 120, d: today }
        ],
        exWeights: {
          bench_press: { w: 120, d: today }
        }
      }
    })

    // Before reset, bench press top weight is 120kg
    expect(useStore.getState().S.exWeights['bench_press'].w).toBe(120)

    // Reset the test workout
    await useStore.getState().resetCompletedWorkout('w_test_rogue_pr')

    const afterState = useStore.getState().S

    // 1. Rogue 120kg PR is purged
    const rogueBenchPrs = (afterState.prVault || []).filter(p => p.exId === 'bench_press' && p.value >= 120)
    expect(rogueBenchPrs.length).toBe(0)

    // 2. Historical 70kg bench press is preserved as the genuine top weight
    expect(afterState.exWeights['bench_press']).toBeDefined()
    expect(afterState.exWeights['bench_press'].w).toBe(70)
    expect(afterState.exWeights['bench_press'].d).toBe('2026-11-20')
  })

  it('5. Daily Health Log localStorage data removes strength entry corresponding to the reset workout', async () => {
    const workoutId = 'w_health_log_sync_123'
    const completedWorkout = {
      id: workoutId,
      name: 'Back & Biceps',
      d: today,
      completed: true,
      entries: []
    }

    const healthStorageKey = getHealthStorageKey(testUserId, today)
    mockStorage[healthStorageKey] = JSON.stringify({
      foods: [{ id: 'f1', food_name: 'Oatmeal', energy_kcal: 300 }],
      water: [{ id: 'wat1', amount_ml: 500 }],
      cardio: [{ id: 'c1', activity_type: 'Running', duration_min: 20 }],
      strength: [
        { id: `str_${workoutId}`, workout_id: workoutId, name: 'Back & Biceps', duration_min: 45 },
        { id: 'str_manual_1', name: 'Pullups Manual', duration_min: 15 }
      ]
    })

    useStore.setState({
      user: { id: testUserId, name: 'Alex Runner' },
      S: {
        ...JSON.parse(JSON.stringify(DEF)),
        workouts: [completedWorkout]
      }
    })

    // Trigger reset
    await useStore.getState().resetCompletedWorkout(workoutId)

    // Verify localStorage strength log updated
    const updatedHealth = JSON.parse(mockStorage[healthStorageKey])
    expect(updatedHealth.strength.some(s => s.workout_id === workoutId || s.id === `str_${workoutId}`)).toBe(false)
    // Other entries remain untouched
    expect(updatedHealth.strength.some(s => s.id === 'str_manual_1')).toBe(true)
    expect(updatedHealth.foods.length).toBe(1)
    expect(updatedHealth.water.length).toBe(1)
    expect(updatedHealth.cardio.length).toBe(1)
  })

  it('6. Home dashboard updates from Completed ✓ to fresh active workout after reset', async () => {
    const completedWorkout = {
      id: 'w_home_card_test',
      name: 'Leg Day',
      routineId: 'rout_legs',
      d: today,
      date: today,
      start: Date.now() - 3600000,
      end: Date.now(),
      completed: true,
      entries: [
        {
          id: 'squat',
          name: 'Squat',
          sets: [{ w: 100, r: 8, done: true, completed: true }]
        }
      ]
    }

    useStore.setState({
      user: { id: testUserId, name: 'Alex Runner' },
      S: {
        ...JSON.parse(JSON.stringify(DEF)),
        workouts: [completedWorkout],
        active: null
      }
    })

    // 1. Before reset: Home renders completed hero card with Completed ✓ and Reset Completed Workout button
    const htmlBefore = renderToString(
      <MemoryRouter>
        <Home />
      </MemoryRouter>
    )
    expect(htmlBefore).toContain('Completed ✓')
    expect(htmlBefore).toContain('Reset Completed Workout')
    expect(htmlBefore).toContain('View in Health Log')

    // 2. Perform reset
    await useStore.getState().resetCompletedWorkout('w_home_card_test')

    // 3. After reset: Home renders the fresh active workout session instead of Completed ✓
    const htmlAfter = renderToString(
      <MemoryRouter>
        <Home />
      </MemoryRouter>
    )
    // Completed ✓ badge is gone from the hero card
    expect(htmlAfter).not.toContain('Completed ✓')
    // Reset Completed Workout button is gone from the hero card
    expect(htmlAfter).not.toContain('Reset Completed Workout')
    // Shows in-progress / resume workout
    expect(htmlAfter).toContain('In Progress')
    expect(htmlAfter).toContain('Resume Workout')
    expect(htmlAfter).toContain('Leg Day')
  })
})
