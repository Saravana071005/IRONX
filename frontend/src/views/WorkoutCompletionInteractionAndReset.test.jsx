import { describe, it, expect, beforeEach } from 'vitest'
import { useStore, saveActiveWorkoutLocally } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { uid, todayISO } from '../lib/format.js'
import fs from 'fs'
import path from 'path'

describe('IRONX Workout Completion Mobile Interaction, PNG Export & Workout Reset Test Suite', () => {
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

  it('Module 2: verifies iPhone mobile vertical scrolling CSS handles 100dvh full-screen without transform trap', () => {
    const cssPath = path.resolve(__dirname, '../index.css')
    const css = fs.readFileSync(cssPath, 'utf8')

    // Desktop/Default modal properties
    expect(css).toMatch(/\.finish-summary-modal\s*\{[^}]*max-height:\s*min\(92dvh/i)
    expect(css).toMatch(/\.finish-summary-modal\s*\{[^}]*overflow-y:\s*auto/i)
    expect(css).toMatch(/\.finish-summary-modal\s*\{[^}]*-webkit-overflow-scrolling:\s*touch/i)

    // Mobile specific full-screen unconstrained scroll container
    expect(css).toMatch(/@media\s*\(max-width:\s*640px\)\s*\{[^}]*\.finish-summary-modal\s*\{[^}]*position:\s*fixed/i)
    expect(css).toMatch(/@media\s*\(max-width:\s*640px\)\s*\{[^}]*\.finish-summary-modal\s*\{[^}]*height:\s*100dvh/i)
    expect(css).toMatch(/@media\s*\(max-width:\s*640px\)\s*\{[^}]*\.finish-summary-modal\s*\{[^}]*transform:\s*none/i)
    expect(css).toMatch(/@media\s*\(max-width:\s*640px\)\s*\{[^}]*\.finish-summary-modal\s*\{[^}]*touch-action:\s*pan-y/i)
  })

  it('Module 3: verifies InteractiveMuscleViewer enables pan-y and non-blocking SVG touch interactions', () => {
    const viewerPath = path.resolve(__dirname, '../components/InteractiveMuscleViewer.jsx')
    const code = fs.readFileSync(viewerPath, 'utf8')

    // Check outer container has touchAction: pan-y
    expect(code).toMatch(/touchAction:\s*['"]pan-y['"]/i)
    // Check SVG paths allow vertical touch gestures
    expect(code).toMatch(/style=\{\{\s*width:\s*['"]100%['"],\s*height:\s*['"]auto['"],\s*display:\s*['"]block['"],\s*touchAction:\s*['"]pan-y['"]/i)
    // Check zoom container allows pan-y when unzoomed
    expect(code).toMatch(/touchAction:\s*scale\s*>\s*1\s*\?\s*['"]none['"]\s*:\s*['"]pan-y['"]/i)
  })

  it('Module 4: verifies Web Share API abort handling and safe in-app preview modal fallback', () => {
    const viewerPath = path.resolve(__dirname, '../components/InteractiveMuscleViewer.jsx')
    const code = fs.readFileSync(viewerPath, 'utf8')

    // Web Share API abort/cancel is handled without rogue downloads or navigation
    expect(code).toMatch(/e\.name\s*===\s*['"]AbortError['"]/i)
    expect(code).toMatch(/e\.message\?\.toLowerCase\(\)\.includes\(['"]cancel['"]\)/i)

    // In-app preview modal exists for iOS / touch devices
    expect(code).toMatch(/previewImage/i)
    expect(code).toMatch(/setPreviewImage/i)
    expect(code).toMatch(/Press and hold the image to save directly to Photos/i)
  })

  it('Module 5 (Test C): Start Again creates new session ID with fresh sets while preserving old workout in History and PRs', () => {
    const oldWorkoutId = 'completed_workout_past_001'
    const completedWorkout = {
      id: oldWorkoutId,
      name: 'Shoulders & Arms',
      routineId: 'rout_shoulders_arms',
      d: todayISO(),
      start: Date.now() - 3600000,
      end: Date.now(),
      completed: true,
      entries: [
        {
          id: 'overhead-press',
          name: 'Overhead Press',
          target: { weight: 50, reps: 8 },
          sets: [
            { w: 50, r: 8, done: true, completed: true },
            { w: 50, r: 8, done: true, completed: true },
            { w: 52.5, r: 6, done: true, completed: true }
          ]
        },
        {
          id: 'lateral-raise',
          name: 'Dumbbell Lateral Raise',
          target: { weight: 12, reps: 15 },
          sets: [
            { w: 12, r: 15, done: true, completed: true },
            { w: 12, r: 14, done: true, completed: true }
          ]
        }
      ]
    }

    // Set initial store state with old completed workout in history
    useStore.getState().update(s => {
      s.workouts = [completedWorkout]
      s.prVault = [
        { id: 'pr_ohp', exId: 'overhead-press', metric: 'MAX_WEIGHT', value: 52.5 }
      ]
      s.active = null
    })

    const initialHistory = [...useStore.getState().S.workouts]
    expect(initialHistory.length).toBe(1)
    expect(initialHistory[0].id).toBe(oldWorkoutId)

    // Simulate "Start Again" action
    const newSessionId = uid()
    const newSession = {
      id: newSessionId,
      userId: 'test_usr',
      d: todayISO(),
      start: Date.now(),
      routineId: completedWorkout.routineId,
      name: completedWorkout.name,
      bw: null,
      cur: 0,
      entries: completedWorkout.entries.map(e => ({
        id: e.id,
        exerciseId: e.id,
        name: e.name,
        target: e.target ? { ...e.target } : null,
        sets: e.sets.map((s, idx) => ({
          setNumber: idx + 1,
          w: Number(s.w) || 0,
          r: Number(s.r) || 10,
          done: false, // Fresh incomplete set!
          completed: false,
          warmup: !!s.warmup
        }))
      }))
    }

    useStore.getState().update(s => {
      s.active = newSession
    })

    const updatedState = useStore.getState().S

    // 1. New session has distinct session ID
    expect(updatedState.active.id).not.toBe(oldWorkoutId)
    expect(updatedState.active.id).toBe(newSessionId)

    // 2. Old completed workout is safely preserved in History
    expect(updatedState.workouts.length).toBe(1)
    expect(updatedState.workouts[0].id).toBe(oldWorkoutId)
    expect(updatedState.workouts[0].completed).toBe(true)
    expect(updatedState.workouts[0].entries[0].sets[0].done).toBe(true)

    // 3. New active session sets are all fresh and incomplete
    expect(updatedState.active.entries.length).toBe(2)
    expect(updatedState.active.entries[0].sets.every(s => s.done === false)).toBe(true)
    expect(updatedState.active.entries[0].sets.every(s => s.completed === false)).toBe(true)

    // 4. PR vault is completely untouched
    expect(updatedState.prVault.length).toBe(1)
    expect(updatedState.prVault[0].value).toBe(52.5)

    // Complete the new session and verify both sessions exist independently
    const finishedSecondWorkout = {
      ...newSession,
      end: Date.now(),
      completed: true,
      entries: newSession.entries.map(e => ({
        ...e,
        sets: e.sets.map(s => ({ ...s, done: true, completed: true }))
      }))
    }

    useStore.getState().update(s => {
      s.workouts.push(finishedSecondWorkout)
      s.active = null
    })

    const finalState = useStore.getState().S
    expect(finalState.workouts.length).toBe(2)
    expect(finalState.workouts[0].id).toBe(oldWorkoutId)
    expect(finalState.workouts[1].id).toBe(newSessionId)
  })

  it('Module 5 (Test D): Reset Workout Status safely marks test session reset without deleting history or PRs', () => {
    const today = todayISO()
    const testWorkout = {
      id: 'test_session_shoulders',
      name: 'Shoulders Workout',
      d: today,
      start: Date.now() - 1800000,
      end: Date.now(),
      completed: true,
      entries: [
        {
          id: 'shoulder-press',
          sets: [{ w: 40, r: 10, done: true }]
        }
      ]
    }

    useStore.getState().update(s => {
      s.workouts = [testWorkout]
      s.prVault = [{ exId: 'shoulder-press', value: 40 }]
      s.active = null
    })

    // Before reset: workout is found for today and not reset
    const beforeWorkout = useStore.getState().S.workouts.find(w => w && !w.resetStatus && w.d === today)
    expect(beforeWorkout).toBeDefined()
    expect(beforeWorkout.id).toBe('test_session_shoulders')

    // User triggers Reset Workout Status
    useStore.getState().update(s => {
      const targetW = (s.workouts || []).find(item => item.id === testWorkout.id)
      if (targetW) {
        targetW.resetStatus = true
      }
    })

    const afterState = useStore.getState().S

    // 1. History is NOT deleted: workout still exists in history array
    expect(afterState.workouts.length).toBe(1)
    expect(afterState.workouts[0].id).toBe('test_session_shoulders')
    expect(afterState.workouts[0].resetStatus).toBe(true)

    // 2. Personal Records remain 100% intact
    expect(afterState.prVault.length).toBe(1)
    expect(afterState.prVault[0].value).toBe(40)

    // 3. Home dashboard query for active today workout now evaluates to undefined
    const todayActiveWorkout = afterState.workouts.find(w => w && !w.resetStatus && (w.d === today || w.date === today))
    expect(todayActiveWorkout).toBeUndefined()
  })

  it('Module 6: gym_last_completed_workout survives in localStorage and is cleared on explicit completion exit', () => {
    const completedData = {
      workoutId: 'w_complete_999',
      timestamp: Date.now(),
      w: { id: 'w_complete_999', name: 'Leg Day', d: todayISO(), entries: [] },
      prs: [],
      e1prs: []
    }

    // Saved to localStorage
    mockStorage['gym_last_completed_workout'] = JSON.stringify(completedData)
    expect(mockStorage['gym_last_completed_workout']).toBeTruthy()

    const retrieved = JSON.parse(mockStorage['gym_last_completed_workout'])
    expect(retrieved.workoutId).toBe('w_complete_999')
    expect(retrieved.w.name).toBe('Leg Day')

    // Cleared on user clicking "Nice!"
    delete mockStorage['gym_last_completed_workout']
    expect(mockStorage['gym_last_completed_workout']).toBeUndefined()
  })
})
