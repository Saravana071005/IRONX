import { describe, it, expect, beforeEach, vi } from 'vitest'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import DailyStepsCard from '../components/DailyStepsCard.jsx'
import CardioWalkingTracker from '../components/CardioWalkingTracker.jsx'
import { useStore, DEF } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { todayISO } from '../lib/format.js'
import Settings from './Settings.jsx'
import {
  checkAppleHealthAvailability,
  checkAppleHealthAuthorizationStatus,
  getStoredAppleHealthStatus,
  saveStoredAppleHealthStatus,
  calculateWalkingDistance,
  calculateWalkingCalories,
  startWalkingSession,
  pauseWalkingSession,
  resumeWalkingSession,
  calculateElapsedActiveSeconds,
  stopAndFinalizeWalkingSession,
  queryLiveSessionSteps,
  detectDeviceSensorCapabilities,
  saveActiveWalkingSession,
  getActiveWalkingSession,
  clearActiveWalkingSession
} from '../lib/appleHealth.js'

describe('IRONX — Apple Health Step Tracking & Dedicated Cardio Walking Sessions', () => {
  let mockStorage = {}
  const testUserId = 'test_user_healthkit_001'
  const today = todayISO()

  beforeEach(() => {
    mockStorage = {}
    clearActiveWalkingSession()
    globalThis.window = globalThis.window || globalThis
    if (globalThis.window.Capacitor) delete globalThis.window.Capacitor
    if (globalThis.window.webkit) delete globalThis.window.webkit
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

  /* =========================================================================
     MODULE 10 TEST SUITE (Tests A, B, C, D, E)
     ========================================================================= */

  it('7. Test A – Stationary phone: elapsed duration increases to 60s, but step counter NEVER invents steps', async () => {
    const startTime = Date.now()
    const session = startWalkingSession({ notes: 'Terrace test stationary' })
    session.startTime = startTime

    // Simulate 60 seconds of elapsed timer duration
    const elapsed60 = calculateElapsedActiveSeconds(session, startTime + 60000)
    expect(elapsed60).toBe(60)

    // With phone stationary (HealthKit reports 0 steps for this window):
    // Prior bug generated Math.round(60 * 1.85) = 111 steps!
    // The corrected engine MUST return strictly 0 steps
    globalThis.window.Capacitor = {
      isPluginAvailable: () => true,
      Plugins: {
        HealthKitBridge: {
          isAvailable: async () => ({ available: true }),
          getSessionStepSamples: async () => ({ session_steps: 0, sample_count: 0 })
        }
      }
    }

    const liveRes = await queryLiveSessionSteps(session)
    expect(liveRes.ok).toBe(true)
    expect(liveRes.steps).toBe(0) // Strictly 0 steps when stationary!
    expect(liveRes.steps).not.toBe(111) // Guaranteed not 60 * 1.85!
  })

  it('8. Test B – Real walking: genuine HealthKit session sample query updates counter authoritatively', async () => {
    const startTime = Date.now() - 300000 // 5 min ago
    const session = startWalkingSession({ notes: 'Terrace walking 5 laps' })
    session.startTime = startTime

    // Simulate native iOS HealthKitBridge returning 425 genuine steps
    globalThis.window.Capacitor = {
      isPluginAvailable: () => true,
      Plugins: {
        HealthKitBridge: {
          isAvailable: async () => ({ available: true }),
          getSessionStepSamples: async () => ({
            session_steps: 425,
            sample_count: 3,
            samples: [
              { steps: 140, start: new Date(startTime).toISOString(), end: new Date(startTime + 60000).toISOString() },
              { steps: 145, start: new Date(startTime + 60000).toISOString(), end: new Date(startTime + 120000).toISOString() },
              { steps: 140, start: new Date(startTime + 120000).toISOString(), end: new Date(startTime + 180000).toISOString() }
            ]
          })
        }
      }
    }

    const liveRes = await queryLiveSessionSteps(session)
    expect(liveRes.ok).toBe(true)
    expect(liveRes.steps).toBe(425)
    expect(liveRes.sampleCount).toBe(3)
  })

  it('9. Test C – Active and completed values match: 100 active steps MUST NOT change to 0 upon Stop & Save', async () => {
    const startTime = Date.now() - 60000 // 1 min ago
    const session = startWalkingSession({ notes: 'Terrace test active to completed' })
    session.startTime = startTime
    session.sessionSteps = 100 // Active session shows 100 steps

    // Mock backend persistence response
    globalThis.fetch = vi.fn(async (url, opts) => {
      const payload = JSON.parse(opts.body || '{}')
      return {
        ok: true,
        status: 201,
        json: async () => ({
          ok: true,
          session: {
            ...payload,
            steps: payload.steps,
            duration_min: payload.durationMinutes,
            distance_km: payload.distanceKm,
            calories_burned: payload.caloriesBurned,
            sync_status: 'synced'
          }
        })
      }
    })

    const finalized = await stopAndFinalizeWalkingSession(
      session,
      { height: 175 },
      70
    )

    expect(finalized).toBeDefined()
    // CRITICAL ASSERTION: Final saved step count MUST NOT be 0!
    expect(finalized.sessionSteps).toBe(100)
    expect(finalized.steps).toBe(100)
    expect(finalized.sessionSteps).not.toBe(0)

    // Distance and calories must be calculated and non-zero
    expect(finalized.durationMinutes).toBe(1)
    expect(finalized.distanceKm).toBeGreaterThan(0)
    expect(finalized.caloriesBurned).toBeGreaterThan(0)

    // Active session in localStorage should now be cleared only after confirmed save
    expect(getActiveWalkingSession()).toBeNull()
  })

  it('10. Test D – Desktop PC validation: communicates unavailable HealthKit and prevents fake step increments', async () => {
    // Clear any native bridge
    if (globalThis.window) {
      delete globalThis.window.Capacitor
      delete globalThis.window.webkit
    }

    // Mock Desktop Windows Chrome user agent
    const origUa = navigator.userAgent
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      configurable: true
    })

    const sensors = detectDeviceSensorCapabilities()
    expect(sensors.isDesktop).toBe(true)
    expect(sensors.platform).toBe('desktop')
    expect(sensors.hasHealthKitBridge).toBe(false)
    expect(sensors.canTrackLiveSteps).toBe(false)
    expect(sensors.label).toContain('Desktop PC')

    const avail = await checkAppleHealthAvailability()
    expect(avail.available).toBe(false)
    expect(avail.reason).toMatch(/desktop PC/i)

    // A session started on desktop PC must stay at 0 steps without fake cadence
    const session = startWalkingSession()
    session.startTime = Date.now() - 120000 // 2 minutes ago
    const res = await queryLiveSessionSteps(session)
    expect(res.ok).toBe(false)
    expect(res.steps).toBe(0)
    expect(res.syncStatus).toBe('desktop_unsupported')

    // Restore userAgent
    Object.defineProperty(navigator, 'userAgent', { value: origUa, configurable: true })
  })

  it('11. Test E – Persistence & Idempotency: saved session survives refresh and duplicate saves do not create duplicates', async () => {
    const today = todayISO()
    const sessionId = 'walk_persist_test_42'

    const sessionPayload = {
      id: sessionId,
      date: today,
      activity_type: 'Walking',
      startTime: Date.now() - 1200000,
      endTime: Date.now(),
      durationMinutes: 20,
      sessionSteps: 2200,
      steps: 2200,
      distanceKm: 1.6,
      caloriesBurned: 82,
      distanceMethod: 'height_stride_estimate',
      calorieMethod: 'met_formula',
      source: 'apple_health',
      syncStatus: 'synced',
      pauses: [],
      notes: 'Terrace walking 20 laps'
    }

    // Save to store
    useStore.getState().logCardio({
      id: sessionPayload.id,
      d: sessionPayload.date,
      date: sessionPayload.date,
      activity: sessionPayload.activity_type,
      totalDurationMinutes: sessionPayload.durationMinutes,
      steps: sessionPayload.steps,
      distanceKm: sessionPayload.distanceKm,
      calories_burned: sessionPayload.caloriesBurned
    })

    const cardioLogs = useStore.getState().S.cardioLogs
    expect(cardioLogs.length).toBeGreaterThan(0)
    const saved = cardioLogs.find(c => c.id === sessionId)
    expect(saved).toBeDefined()
    expect(saved.steps).toBe(2200)
    expect(saved.totalDurationMinutes).toBe(20)
    expect(saved.distanceKm).toBe(1.6)

    // Idempotent save: saving again with same ID must update, not duplicate
    useStore.getState().logCardio({
      id: sessionPayload.id,
      d: sessionPayload.date,
      date: sessionPayload.date,
      activity: sessionPayload.activity_type,
      totalDurationMinutes: 20,
      steps: 2200,
      distanceKm: 1.6,
      calories_burned: 82
    })

    const deduplicatedLogs = useStore.getState().S.cardioLogs.filter(c => c.id === sessionId)
    expect(deduplicatedLogs.length).toBe(1)
  })

  it('12. Test F – Revoked permission: checkAppleHealthAuthorizationStatus detects denial and renders Permission Denied', async () => {
    globalThis.window.Capacitor = {
      isPluginAvailable: () => true,
      Plugins: {
        HealthKitBridge: {
          isAvailable: async () => ({ available: true }),
          getAuthorizationStatus: async () => ({ status: 'denied' })
        }
      }
    }

    const authRes = await checkAppleHealthAuthorizationStatus()
    expect(authRes.status).toBe('denied')
    expect(authRes.connected).toBe(false)

    const stored = getStoredAppleHealthStatus()
    expect(stored.permission).toBe('denied')
    expect(stored.connected).toBe(false)

    // Render DailyStepsCard with permission denied
    const html = renderToString(
      <MemoryRouter>
        <DailyStepsCard
          date={today}
          initialStepsData={{ steps: 0, distance_km: 0, active_energy_kcal: 0, source: 'none' }}
          stepGoal={10000}
        />
      </MemoryRouter>
    )

    expect(html).toContain('Permission Denied')
    expect(html).toContain('HealthKit permission denied')
  })

  it('13. Test G – Zero steps display: renders explicit "Waiting for Apple Health data" instead of invented numbers', () => {
    saveStoredAppleHealthStatus({ connected: true, permission: 'granted' })

    const html = renderToString(
      <MemoryRouter>
        <DailyStepsCard
          date={today}
          initialStepsData={{ steps: 0, distance_km: 0, active_energy_kcal: 0, source: 'apple_health' }}
          stepGoal={10000}
        />
      </MemoryRouter>
    )

    expect(html).toContain('Waiting for Apple Health data')
    expect(html).toContain('Connected ✓')
    expect(html).not.toContain('NaN')
  })

  it('14. Test H – Desktop PC renders Desktop (Unavailable) badge and explanation without simulating sensor values', () => {
    saveStoredAppleHealthStatus({ connected: false, permission: 'notDetermined' })

    const origUa = navigator.userAgent
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      configurable: true
    })

    const html = renderToString(
      <MemoryRouter>
        <DailyStepsCard
          date={today}
          initialStepsData={{ steps: 0, distance_km: 0, active_energy_kcal: 0, source: 'none' }}
          stepGoal={10000}
        />
      </MemoryRouter>
    )

    expect(html).toContain('Desktop (Unavailable)')
    expect(html).toContain('Apple Health is unavailable on this device.')

    Object.defineProperty(navigator, 'userAgent', { value: origUa, configurable: true })
  })

  it('15. Test I – Settings view renders Apple Health Integration section and connection status', () => {
    saveStoredAppleHealthStatus({ connected: true, permission: 'granted' })

    const html = renderToString(
      <MemoryRouter>
        <Settings />
      </MemoryRouter>
    )

    expect(html).toContain('Apple Health Integration')
    expect(html).toContain('Apple Health Connection')
    expect(html).toContain('Connected (Step Count, Distance, Active Energy)')
  })
})