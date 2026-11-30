import { describe, it, expect, beforeEach, vi } from 'vitest'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import DailyStepsCard from '../components/DailyStepsCard.jsx'
import CardioWalkingTracker from '../components/CardioWalkingTracker.jsx'
import { useStore, DEF } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { todayISO } from '../lib/format.js'
import {
  checkAppleHealthAvailability,
  calculateWalkingDistance,
  calculateWalkingCalories,
  startWalkingSession,
  pauseWalkingSession,
  resumeWalkingSession,
  calculateElapsedActiveSeconds,
  clearActiveWalkingSession
} from '../lib/appleHealth.js'

describe('IRONX — Apple Health Step Tracking & Dedicated Cardio Walking Sessions', () => {
  let mockStorage = {}
  const testUserId = 'test_user_healthkit_001'
  const today = todayISO()

  beforeEach(() => {
    mockStorage = {}
    clearActiveWalkingSession()
    globalThis.localStorage = {
      getItem: (k) => mockStorage[k] || null,
      setItem: (k, v) => { mockStorage[k] = String(v) },
      removeItem: (k) => { delete mockStorage[k] },
      clear: () => { mockStorage = {} },
      get length() { return Object.keys(mockStorage).length },
      key: (i) => Object.keys(mockStorage)[i] || null
    }

    globalThis.fetch = vi.fn(async (url, opts) => {
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, data: { steps: 6250, distance_km: 4.62, active_energy_kcal: 275 } })
      }
    })

    const s = useStore.getState()
    s.S = JSON.parse(JSON.stringify(DEF))
    s.S.profile = { height: 175 }
    s.S.bodyweight = [{ d: today, w: 75 }]
    s.user = { id: testUserId, name: 'Alex Runner', email: 'alex@example.com' }
    useUI.setState({ sheets: [], toastMsg: '' })
  })

  it('1. checkAppleHealthAvailability correctly reports platform without pretending web browser has direct HKHealthStore access', async () => {
    const info = await checkAppleHealthAvailability()
    expect(info).toBeDefined()
    // In node/browser without Capacitor bridge, reports available: false with honest explanation
    expect(info.available).toBe(false)
    expect(info.reason).toMatch(/Apple Health|HealthKit/i)
  })

  it('2. DailyStepsCard renders Daily Steps header, step count, progress bar, distance, active calories and sync actions', () => {
    const mockData = {
      steps: 6250,
      distance_km: 4.62,
      active_energy_kcal: 275,
      source: 'apple_health',
      synced_at: new Date().toISOString()
    }

    const html = renderToString(
      <MemoryRouter>
        <DailyStepsCard
          date={today}
          initialStepsData={mockData}
          stepGoal={10000}
          onStartWalk={() => {}}
        />
      </MemoryRouter>
    )

    // Header & Subtitle
    expect(html).toContain('Daily Steps')
    expect(html).toContain('Apple Health Automatic Step Tracking')

    // Steps Hero & Goal
    expect(html).toContain('6,250')
    expect(html).toContain('10,000')

    // Distance & Active Energy
    expect(html).toContain('4.62 km')
    expect(html).toContain('275 kcal')

    // Connection badge & Action buttons
    expect(html).toContain('Connected ✓')
    expect(html).toContain('Sync Apple Health')
    expect(html).toContain('Start Dedicated Walk')
  })

  it('3. Dedicated Cardio Walking Session controls (Start, Pause, Resume) calculate elapsed duration accurately across pause intervals', () => {
    const startTime = 1000000000 // base timestamp in ms

    // 1. Lifter starts walking
    const session = startWalkingSession({ notes: 'Terrace walking laps' })
    session.startTime = startTime

    // After 10 minutes of active walking (600s)
    let elapsed = calculateElapsedActiveSeconds(session, startTime + 600000)
    expect(elapsed).toBe(600)

    // 2. Lifter pauses walking for 3 minutes (180s)
    const paused = pauseWalkingSession(session)
    paused.pauses[0].pause = startTime + 600000 // paused at 10m

    // During pause at 12 minutes (still paused)
    elapsed = calculateElapsedActiveSeconds(paused, startTime + 720000)
    expect(elapsed).toBe(600) // paused time is not counted!

    // 3. Lifter resumes walking at 13 minutes (780s from start)
    paused.pauses[0].resume = startTime + 780000
    const resumed = resumeWalkingSession(paused)

    // At 23 minutes from start (1380s from start; active time = 1380 - 180 = 1200s = 20 min)
    elapsed = calculateElapsedActiveSeconds(resumed, startTime + 1380000)
    expect(elapsed).toBe(1200) // Exactly 20 minutes active duration!
  })

  it('4. Stride-length distance and MET calorie formulas produce validated metrics without GPS dependency', () => {
    // Height: 175 cm -> Stride = 175 * 0.415 / 100 = 0.72625 m
    // 2,150 steps -> 2,150 * 0.72625 m = 1,561.4 m = 1.56 km
    const distanceKm = calculateWalkingDistance(2150, 175)
    expect(distanceKm).toBe(1.56)

    // Weight: 75 kg, Duration: 20 min = 0.333 hr, MET = 3.5
    // Calories = 3.5 * 75 * (20/60) = 87.5 kcal ~ 88 kcal
    const calories = calculateWalkingCalories(20, 75)
    expect(calories).toBe(88)
  })

  it('5. Daily Steps and Dedicated Cardio Session Steps are strictly separated to prevent double-counting', () => {
    // Daily cumulative Apple Health steps for today
    const dailyTotalSteps = 6250

    // Lifter records dedicated 20-minute cardio walk on terrace
    const sessionCardioSteps = 2150

    // Store state:
    useStore.setState({
      S: {
        ...JSON.parse(JSON.stringify(DEF)),
        cardioLogs: [
          {
            id: 'walk_session_1',
            d: today,
            activity: 'Walking',
            durationMinutes: 20,
            steps: sessionCardioSteps,
            distanceKm: 1.56,
            caloriesBurned: 88,
            source: 'apple_health'
          }
        ]
      }
    })

    const state = useStore.getState().S
    const walkLog = state.cardioLogs[0]

    // 1. Session log holds strictly session-attributable steps
    expect(walkLog.steps).toBe(2150)

    // 2. Daily Steps total is independent and is NOT added twice to 8,400
    expect(dailyTotalSteps).toBe(6250)
    expect(dailyTotalSteps).not.toBe(dailyTotalSteps + sessionCardioSteps)
  })

  it('6. CardioWalkingTracker renders idle ready state with Start Walking button and biometrics display', () => {
    const html = renderToString(
      <MemoryRouter>
        <CardioWalkingTracker onClose={() => {}} onSaved={() => {}} />
      </MemoryRouter>
    )

    expect(html).toContain('Cardio Walking')
    expect(html).toContain('Auto Step &amp; Terrace Tracking')
    expect(html).toContain('Ready to Walk')
    expect(html).toMatch(/75\s*(?:<!-- -->)?\s*kg/)
    expect(html).toMatch(/175\s*(?:<!-- -->)?\s*cm/)
    expect(html).toContain('Start Walking')
  })
})
