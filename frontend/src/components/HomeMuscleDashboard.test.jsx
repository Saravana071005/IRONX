import { describe, it, expect, vi } from 'vitest'
import { renderToString } from 'react-dom/server'
import HomeMuscleDashboard from './HomeMuscleDashboard.jsx'
import MuscleAnatomyFallback from './MuscleAnatomyFallback.jsx'
import { createMannequinScene } from './Anatomy3DCanvas.jsx'
import { computeHomeMuscleDashboard, DASHBOARD_MUSCLES } from '../lib/homeMuscleDashboard.js'
import { todayISO } from '../lib/format.js'

describe('HomeMuscleDashboard & Anatomical Fallback / 3D Component Contract', () => {
  const today = todayISO()

  it('renders 2D SVG anatomical fallback with Front and Back selectable muscle groups', () => {
    const dash = computeHomeMuscleDashboard({
      workouts: [
        {
          id: 'w1',
          d: today,
          name: 'Chest & Triceps',
          entries: [
            { name: 'Barbell Bench Press', sets: [{ done: true, w: 80, r: 8 }] }
          ]
        }
      ]
    })

    const htmlFront = renderToString(
      <MuscleAnatomyFallback muscleStatuses={dash.muscles} view="front" selectedMuscle="chest" onSelectMuscle={vi.fn()} />
    )
    expect(htmlFront).toContain('Chest')
    expect(htmlFront).toContain('Front Shoulders')
    expect(htmlFront).toContain('Quadriceps')

    const htmlBack = renderToString(
      <MuscleAnatomyFallback muscleStatuses={dash.muscles} view="back" selectedMuscle="lats" onSelectMuscle={vi.fn()} />
    )
    expect(htmlBack).toContain('Lats')
    expect(htmlBack).toContain('Trapezius')
    expect(htmlBack).toContain('Hamstrings')
    expect(htmlBack).toContain('Glutes')
  })

  it('renders neutral Before-Workout dashboard cleanly when no workout is completed', () => {
    const dow = new Date().getDay()
    const html = renderToString(
      <HomeMuscleDashboard
        S={{
          workouts: [],
          workoutTemplates: [
            {
              id: 'tpl-back',
              name: 'Back & Biceps',
              exercises: [
                { id: 'lat-pulldown', name: 'Lat Pulldown', sets: 3, reps: 10 },
                { id: 'barbell-curl', name: 'Barbell Curl', sets: 3, reps: 12 }
              ]
            }
          ],
          weeklySchedule: { [dow]: 'tpl-back' },
          active: null
        }}
      />
    )

    expect(html).toContain('Front View')
    expect(html).toContain('Back View')
    expect(html).toContain('Not Trained Yet')
    expect(html).toContain('Planned Targets')
    expect(html).toContain('Muscle Training Balance')
    expect(html).toContain('Chest')
    expect(html).toContain('Back')
    expect(html).toContain('Shoulders')
    expect(html).toContain('Arms')
    expect(html).toContain('Core')
    expect(html).toContain('Legs')
    // Must not falsely display completed highlights
    expect(html).not.toContain('✓ Workout Completed')
  })

  it('renders After-Workout highlights and Muscle Training Balance when workout is saved completed', () => {
    const html = renderToString(
      <HomeMuscleDashboard
        S={{
          workouts: [
            {
              id: 'w-today',
              d: today,
              name: 'Back & Biceps',
              entries: [
                {
                  id: 'lat-pulldown',
                  name: 'Lat Pulldown',
                  sets: [
                    { w: 60, r: 10, done: true },
                    { w: 60, r: 10, done: true }
                  ]
                },
                {
                  id: 'barbell-curl',
                  name: 'Barbell Curl',
                  sets: [
                    { w: 30, r: 12, done: true }
                  ]
                }
              ]
            }
          ]
        }}
      />
    )

    expect(html).toContain('Workout Completed')
    expect(html).toContain('Lats – Workout Completed')
    expect(html).toContain('Biceps – Workout Completed')
    expect(html).toContain('Trained')
    expect(html).toContain('Recovering — allow rest before retraining')
  })

  it('constructs a real Three.js mannequin scene with 14 individually selectable muscle-group meshes', () => {
    expect(DASHBOARD_MUSCLES).toHaveLength(14)
    const muscleMap = {}
    const group = createMannequinScene(muscleMap)
    expect(group).toBeTruthy()
    expect(Object.keys(muscleMap).sort()).toEqual(DASHBOARD_MUSCLES.map(m => m.id).sort())

    for (const def of DASHBOARD_MUSCLES) {
      const entry = muscleMap[def.id]
      expect(entry.material).toBeDefined()
      expect(entry.meshes.length).toBeGreaterThan(0)
      for (const mesh of entry.meshes) {
        expect(mesh.userData.muscleId).toBe(def.id)
      }
    }
  })
})
