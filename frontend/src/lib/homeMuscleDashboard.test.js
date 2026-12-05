import { describe, it, expect } from 'vitest'
import {
  DASHBOARD_MUSCLES,
  BALANCE_GROUPS,
  resolveDashboardExerciseMuscles,
  computeHomeMuscleDashboard,
  computeMuscleBalanceSummary
} from './homeMuscleDashboard.js'
import { todayISO } from './format.js'

describe('Home 3D Muscle Dashboard & Muscle Training Balance Logic', () => {
  const today = todayISO()

  it('defines all 14 required Front and Back anatomical muscle groups', () => {
    const ids = DASHBOARD_MUSCLES.map(m => m.id)
    expect(ids).toEqual([
      'chest',
      'front-delts',
      'side-delts',
      'biceps',
      'abs',
      'quadriceps',
      'traps',
      'rear-delts',
      'lats',
      'lower-back',
      'triceps',
      'glutes',
      'hamstrings',
      'calves'
    ])
  })

  it('maps Back & Biceps, Chest & Triceps, Shoulder splits, and Leg exercises cleanly', () => {
    const row = resolveDashboardExerciseMuscles({ name: 'Barbell Row' })
    expect(row.lats).toBeGreaterThanOrEqual(0.8)
    expect(row.traps).toBeGreaterThan(0)
    expect(row.biceps).toBeGreaterThan(0)

    const bench = resolveDashboardExerciseMuscles({ name: 'Barbell Bench Press' })
    expect(bench.chest).toBe(1)
    expect(bench.triceps).toBeGreaterThan(0)
    expect(bench['front-delts']).toBeGreaterThan(0)

    const latRaise = resolveDashboardExerciseMuscles({ name: 'Dumbbell Lateral Raise' })
    expect(latRaise['side-delts']).toBe(1)
    expect(latRaise['rear-delts']).toBeUndefined()

    const facePull = resolveDashboardExerciseMuscles({ name: 'Cable Face Pull' })
    expect(facePull['rear-delts']).toBe(1)
    expect(facePull.traps).toBeGreaterThan(0)

    const ohp = resolveDashboardExerciseMuscles({ name: 'Overhead Press' })
    expect(ohp['front-delts']).toBe(1)

    const rdl = resolveDashboardExerciseMuscles({ name: 'Romanian Deadlift' })
    expect(rdl.hamstrings).toBe(1)
    expect(rdl.glutes).toBeGreaterThan(0)
    expect(rdl['lower-back']).toBeGreaterThan(0)

    const legs = resolveDashboardExerciseMuscles({ name: 'Barbell Squat' })
    expect(legs.quadriceps).toBe(1)
    expect(legs.glutes).toBeGreaterThan(0)

    const calf = resolveDashboardExerciseMuscles({ name: 'Standing Calf Raise' })
    expect(calf.calves).toBe(1)
  })

  it('distinguishes BEFORE workout (planned targets only) from AFTER completed workout', () => {
    const d = new Date(2026, 11, 5) // Saturday Dec 5, 2026
    const iso = '2026-12-05'

    // Before completing workout: scheduled Back & Biceps + merely opened Workout screen (S.active with done: false)
    const beforeState = {
      workouts: [],
      workoutTemplates: [
        {
          id: 'tpl-back-bi',
          name: 'Back & Biceps',
          exercises: [
            { id: 'lat-pulldown', name: 'Lat Pulldown', sets: 3, reps: 10 },
            { id: 'barbell-curl', name: 'Barbell Curl', sets: 3, reps: 12 }
          ]
        }
      ],
      weeklySchedule: { [d.getDay()]: 'tpl-back-bi' },
      active: {
        id: 'opened-only',
        name: 'Back & Biceps',
        entries: [
          { id: 'lat-pulldown', name: 'Lat Pulldown', sets: [{ w: 50, r: 10, done: false }] }
        ]
      }
    }

    const beforeDash = computeHomeMuscleDashboard(beforeState, iso)
    expect(beforeDash.hasCompletedWorkout).toBe(false)
    expect(beforeDash.hasPlannedWorkout).toBe(true)
    expect(beforeDash.muscles.lats.status).toBe('planned')
    expect(beforeDash.muscles.biceps.status).toBe('planned')
    expect(beforeDash.muscles.lats.recentStatusLabel).toBe('Planned Today')
    // Must not highlight completed muscles merely because workout screen was opened
    expect(beforeDash.completedMuscleIds).toEqual([])
    expect(beforeDash.muscles.chest.status).toBe('untrained')

    // After saving completed workout
    const afterState = {
      ...beforeState,
      active: null,
      workouts: [
        {
          id: 'w-done-back',
          name: 'Back & Biceps',
          d: iso,
          entries: [
            {
              id: 'lat-pulldown',
              name: 'Lat Pulldown',
              sets: [
                { w: 55, r: 10, done: true },
                { w: 55, r: 10, done: true }
              ]
            },
            {
              id: 'barbell-curl',
              name: 'Barbell Curl',
              sets: [{ w: 30, r: 12, done: true }]
            }
          ]
        }
      ]
    }

    const afterDash = computeHomeMuscleDashboard(afterState, iso)
    expect(afterDash.hasCompletedWorkout).toBe(true)
    expect(afterDash.muscles.lats.status).toBe('completed')
    expect(afterDash.muscles.lats.recentStatusLabel).toBe('Workout Completed')
    expect(afterDash.muscles.lats.todayCompletedSets).toBe(2)
    expect(afterDash.muscles.lats.todayCompletedReps).toBe(20)
    expect(afterDash.muscles.biceps.status).toBe('completed')
    expect(afterDash.muscles.chest.status).toBe('untrained')
  })

  it('computes 6-group Muscle Training Balance and blocks retrain during recovery window', () => {
    expect(BALANCE_GROUPS.map(g => g.label)).toEqual([
      'Chest',
      'Back',
      'Shoulders',
      'Arms',
      'Core',
      'Legs'
    ])

    const S = {
      workouts: [
        {
          id: 'w-chest-yesterday',
          d: '2026-12-04',
          entries: [
            { name: 'Barbell Bench Press', sets: [{ done: true, w: 80, r: 8 }] }
          ]
        },
        {
          id: 'w-legs-4d-ago',
          d: '2026-12-01',
          entries: [
            { name: 'Barbell Squat', sets: [{ done: true, w: 100, r: 6 }] }
          ]
        },
        {
          id: 'w-core-today',
          d: '2026-12-05',
          entries: [
            { name: 'Plank', sets: [{ done: true, r: 60 }] }
          ]
        }
      ]
    }

    const summary = computeMuscleBalanceSummary(S, '2026-12-05')
    const byKey = Object.fromEntries(summary.map(x => [x.key, x]))

    expect(byKey.core.status).toBe('Trained')
    expect(byKey.chest.status).toBe('Recovery')
    expect(byKey.chest.recoveryBlocked).toBe(true)
    expect(byKey.legs.status).toBe('Recently Trained')
    expect(byKey.legs.recoveryBlocked).toBe(false)
    expect(byKey.back.status).toBe('Not Trained Yet')
    expect(byKey.back.sessions7d).toBe(0)
  })
})
