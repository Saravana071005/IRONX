import { describe, it, expect } from 'vitest'
import { renderToString } from 'react-dom/server'
import HomeMuscleDashboard from './HomeMuscleDashboard.jsx'
import { todayISO } from '../lib/format.js'

describe('Home Muscle Training Balance card', () => {
  const today = todayISO()

  it('renders the six balance groups with no 3D anatomy viewer when nothing is trained', () => {
    const html = renderToString(<HomeMuscleDashboard S={{ workouts: [], active: null }} />)

    expect(html).toContain('Muscle Training Balance')
    for (const group of ['Chest', 'Back', 'Shoulders', 'Arms', 'Core', 'Legs']) {
      expect(html).toContain(group)
    }
    expect(html).not.toContain('ironx-3d-muscle-dashboard')
    expect(html).not.toContain('Front View')
    expect(html).not.toContain('Back View')
    expect(html).not.toContain('<canvas')
    expect(html).not.toContain('>Trained<')
  })

  it('marks groups trained from a saved completed workout and respects recovery', () => {
    const html = renderToString(
      <HomeMuscleDashboard
        S={{
          workouts: [
            {
              id: 'w-today',
              d: today,
              name: 'Back & Biceps',
              entries: [
                { id: 'lat-pulldown', name: 'Lat Pulldown', sets: [{ w: 60, r: 10, done: true }, { w: 60, r: 10, done: true }] },
                { id: 'barbell-curl', name: 'Barbell Curl', sets: [{ w: 30, r: 12, done: true }] }
              ]
            }
          ]
        }}
      />
    )

    expect(html).toContain('Trained')
    expect(html).toContain('Recovering — allow rest before retraining')
  })
})
