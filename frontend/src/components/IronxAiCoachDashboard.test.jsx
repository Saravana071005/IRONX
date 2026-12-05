import { describe, it, expect, beforeEach } from 'vitest'
import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import Cardio from '../views/Cardio.jsx'
import IronxAiCoachDashboard from './IronxAiCoachDashboard.jsx'
import { QUICK_COACH_PROMPTS, resolveCoachExerciseVisual } from '../lib/aiCoachClient.js'
import { useStore, DEF } from '../store/useStore.js'
import fs from 'node:fs'
import path from 'node:path'

describe('IRONX AI Fitness Coach (Claude Integration) Dashboard & Cardio Mount', () => {
  beforeEach(() => {
    const s = useStore.getState()
    s.S = JSON.parse(JSON.stringify(DEF))
    s.user = { id: 'u_cardio_ai', name: 'Sam Coach' }
  })

  it('mounts prominent IRONX AI FITNESS COACH entry inside Cardio -> AI Home Workout Coach', () => {
    const html = renderToString(
      <MemoryRouter>
        <Cardio />
      </MemoryRouter>
    )

    expect(html).toContain('IRONX AI FITNESS COACH')
    expect(html).toContain('Your personal fitness coach, powered by Claude.')
    // Existing Cardio sections preserved
    expect(html).toContain('AI HOME WORKOUT COACH')
    expect(html).toContain('GPS Activities')
    expect(html).toContain('Open GPS Tracker')
  })

  it('prompts unauthenticated guest cleanly without crashing or exposing secrets', () => {
    useStore.setState({ user: null })
    const html = renderToString(<IronxAiCoachDashboard />)
    expect(html).toContain('IRONX AI FITNESS COACH')
    expect(html).toContain('Sign in with your IRONX account')
  })

  it('provides all 5 required beginner quick prompts', () => {
    expect(QUICK_COACH_PROMPTS).toEqual([
      'What should I do today?',
      'Suggest my cardio.',
      'Analyze my food today.',
      'Am I recovering properly?',
      'Review my weekly progress.'
    ])
  })

  it('maps Claude recommended exercises to 3D/SVG muscles and ExerciseDemoModal guides', () => {
    const squatVis = resolveCoachExerciseVisual({ name: 'Bodyweight Squats' })
    expect(squatVis.muscleSlugs).toContain('quadriceps')
    expect(squatVis.view).toBe('front')
    expect(squatVis.demoExercise?.id).toBe('squats')

    const latVis = resolveCoachExerciseVisual({ name: 'Lat Pulldown' })
    expect(latVis.muscleSlugs).toContain('lats')
    expect(latVis.view).toBe('back')
  })

  it('never references or embeds ANTHROPIC_API_KEY anywhere in frontend source files', () => {
    const frontendSrc = path.resolve(process.cwd(), 'src')
    const walk = (dir) => {
      const entries = fs.readdirSync(dir, { withFileTypes: true })
      let files = []
      for (const e of entries) {
        const full = path.join(dir, e.name)
        if (e.isDirectory()) files = files.concat(walk(full))
        else if (/\.(js|jsx|ts|tsx)$/.test(e.name) && !e.name.includes('.test.')) files.push(full)
      }
      return files
    }
    const allSrc = walk(frontendSrc)
    for (const file of allSrc) {
      const content = fs.readFileSync(file, 'utf8')
      expect(content).not.toContain('VITE_ANTHROPIC')
      expect(content).not.toContain('sk-ant-')
    }
  })
})
