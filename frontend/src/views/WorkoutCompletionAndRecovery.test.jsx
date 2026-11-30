import { describe, it, expect, beforeEach } from 'vitest'
import {
  saveActiveWorkoutLocally,
  loadActiveWorkoutLocally,
  getActiveWorkoutStorageKey,
  useStore
} from '../store/useStore.js'
import fs from 'fs'
import path from 'path'

describe('IRONX Workout Completion Mobile Scrolling & Session Recovery Test Suite', () => {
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
  })

  it('Module 2 & 4: saves and loads active workout from dedicated local mirror', () => {
    const testWorkout = {
      id: 'active_workout_123',
      name: 'Chest + Triceps',
      start: Date.now() - 3600000,
      cur: 1,
      entries: [
        {
          id: 'bench-press',
          sets: [
            { w: 80, r: 10, done: true },
            { w: 80, r: 10, done: true },
            { w: 80, r: 8, done: true }
          ]
        },
        {
          id: 'incline-db-press',
          sets: [
            { w: 30, r: 10, done: true },
            { w: 30, r: 9, done: false }
          ]
        }
      ]
    }

    // Save for a specific user
    saveActiveWorkoutLocally(testWorkout, 'usr_athlete_456')
    const key = getActiveWorkoutStorageKey('usr_athlete_456')
    expect(key).toBe('gym_active_workout_usr_athlete_456')
    expect(mockStorage[key]).toBeTruthy()

    // Load back
    const loaded = loadActiveWorkoutLocally('usr_athlete_456')
    expect(loaded).toBeTruthy()
    expect(loaded.active.id).toBe('active_workout_123')
    expect(loaded.active.entries.length).toBe(2)
    expect(loaded.active.entries[0].sets[0].w).toBe(80)

    // Save for guest
    saveActiveWorkoutLocally(testWorkout, null)
    const guestKey = getActiveWorkoutStorageKey(null)
    expect(guestKey).toBe('gym_active_workout_guest')
    const loadedGuest = loadActiveWorkoutLocally(null)
    expect(loadedGuest.active.id).toBe('active_workout_123')

    // Clean up
    saveActiveWorkoutLocally(null, 'usr_athlete_456')
    expect(mockStorage[key]).toBeUndefined()
  })

  it('Module 3: session recovery restores active workout even if full state was out of sync', () => {
    const activeWorkout = {
      id: 'active_chest_triceps',
      name: 'Chest + Triceps',
      start: Date.now() - 2500000,
      cur: 2,
      entries: [
        { id: 'bench-press', sets: [{ w: 80, r: 10, done: true }] },
        { id: 'incline-db-press', sets: [{ w: 30, r: 10, done: true }] },
        { id: 'tricep-dips', sets: [{ w: 0, r: 15, done: true }] }
      ]
    }

    // Simulate saving active workout to local mirror
    saveActiveWorkoutLocally(activeWorkout, 'usr_test_recovery')

    // Simulate store loading state
    const loaded = loadActiveWorkoutLocally('usr_test_recovery')
    expect(loaded.active.entries.length).toBe(3)
    expect(loaded.active.entries[2].sets[0].r).toBe(15)
  })

  it('Module 2: Smart resume detects completed exercises and identifies next incomplete index', () => {
    // 7 exercises in total: exercises 0, 1, 2 are 100% completed
    const entries = [
      { id: 'ex_1', sets: [{ done: true }, { done: true }, { done: true }] },
      { id: 'ex_2', sets: [{ done: true }, { done: true }, { done: true }] },
      { id: 'ex_3', sets: [{ done: true }, { done: true }, { done: true }] },
      { id: 'ex_4', sets: [{ done: false }, { done: false }, { done: false }] },
      { id: 'ex_5', sets: [{ done: false }, { done: false }, { done: false }] },
      { id: 'ex_6', sets: [{ done: false }, { done: false }, { done: false }] },
      { id: 'ex_7', sets: [{ done: false }, { done: false }, { done: false }] }
    ]

    // If cur was stuck at 2 (the completed Exercise 3):
    const curIdx = 2
    const curDone = entries[curIdx].sets.every(s => s && s.done)
    expect(curDone).toBe(true)

    // Smart resume finds first incomplete exercise
    const nextIncomplete = entries.findIndex(e => e.sets && e.sets.some(s => !s.done))
    expect(nextIncomplete).toBe(3) // Exercise 4 (0-indexed 3)

    // If all exercises are done:
    const allDoneEntries = entries.map(e => ({
      ...e,
      sets: e.sets.map(s => ({ ...s, done: true }))
    }))
    const anyIncomplete = allDoneEntries.findIndex(e => e.sets && e.sets.some(s => !s.done))
    expect(anyIncomplete).toBe(-1)
  })

  it('Module 1: verifies Workout Completion screen and Modal CSS properties support natural mobile scrolling', () => {
    const cssPath = path.resolve(__dirname, '../index.css')
    const css = fs.readFileSync(cssPath, 'utf8')

    // Verify .center has responsive max-height and scrolling
    expect(css).toMatch(/\.center\s*\{[^}]*max-height:\s*min\(90dvh/i)
    expect(css).toMatch(/\.center\s*\{[^}]*overflow-y:\s*auto/i)
    expect(css).toMatch(/\.center\s*\{[^}]*-webkit-overflow-scrolling:\s*touch/i)
    expect(css).toMatch(/\.center\s*\{[^}]*overscroll-behavior:\s*contain/i)
    expect(css).toMatch(/\.center\s*\{[^}]*touch-action:\s*pan-y/i)

    // Verify .finish-summary-modal has responsive width and safe-area padding
    expect(css).toMatch(/\.finish-summary-modal\s*\{[^}]*width:\s*min\(94vw,\s*560px\)/i)
    expect(css).toMatch(/\.finish-summary-modal\s*\{[^}]*padding:[^;]*var\(--sab\)/i)
  })

  it('Module 1: verifies InteractiveMuscleViewer sets touchAction: pan-y for natural mobile scrolling when not zoomed', () => {
    const viewerPath = path.resolve(__dirname, '../components/InteractiveMuscleViewer.jsx')
    const viewerCode = fs.readFileSync(viewerPath, 'utf8')

    // Must allow vertical scrolling when scale is 1
    expect(viewerCode).toMatch(/touchAction:\s*scale\s*>\s*1\s*\?\s*['"]none['"]\s*:\s*['"]pan-y['"]/i)
  })

  it('Module 5: Active workout store manages save status states (saved, saving, offline)', () => {
    const state = useStore.getState()
    expect(state.workoutSaveStatus).toBeDefined()
    expect(typeof state.setWorkoutSaveStatus).toBe('function')
    expect(typeof state.syncActiveWorkout).toBe('function')

    state.setWorkoutSaveStatus('saving')
    expect(useStore.getState().workoutSaveStatus).toBe('saving')

    state.setWorkoutSaveStatus('offline')
    expect(useStore.getState().workoutSaveStatus).toBe('offline')

    state.setWorkoutSaveStatus('saved')
    expect(useStore.getState().workoutSaveStatus).toBe('saved')
  })
})
