/**
 * IRONX Apple Health & HealthKit Service
 * Complete integration layer for Daily Step Tracking, Dedicated Cardio Walking Sessions,
 * and deterministic distance / calorie expenditure calculations.
 *
 * Supports native iOS HealthKit via Capacitor / WebKit bridge, with graceful status
 * handling and backend cross-device synchronization on web.
 */

import { api } from './api.js'
import { todayISO, uid } from './format.js'

const HEALTH_STATUS_KEY = 'ironx_apple_health_status'
const ACTIVE_WALK_KEY = 'ironx_active_walking_session'

export const APPLE_HEALTH_PERMISSIONS = [
  {
    id: 'stepCount',
    name: 'Step Count',
    purpose: 'Automatically tracks your daily total steps and dedicated cardio walking session steps.'
  },
  {
    id: 'distanceWalkingRunning',
    name: 'Walking & Running Distance',
    purpose: 'Measures your terrace and outdoor walking distance without needing GPS.'
  },
  {
    id: 'activeEnergyBurned',
    name: 'Active Energy Burned',
    purpose: 'Accurately measures calories burned during your walking sessions.'
  }
]

/**
 * Checks whether Apple Health / HealthKit native bridge is available in current environment.
 */
export async function checkAppleHealthAvailability() {
  if (typeof window === 'undefined') {
    return { available: false, reason: 'Apple Health (HealthKit) is not available in server environment.', platform: 'server' }
  }

  // 1. Check Capacitor HealthKitBridge plugin
  if (window.Capacitor?.isPluginAvailable?.('HealthKitBridge')) {
    try {
      const bridge = window.Capacitor.Plugins.HealthKitBridge
      const res = await bridge.isAvailable()
      return { available: !!res?.available, platform: 'ios_native', bridge: 'capacitor' }
    } catch (e) {
      return { available: false, reason: e.message, platform: 'ios_native' }
    }
  }

  // 2. Check WebKit script message handlers (custom iOS wrapper)
  if (window.webkit?.messageHandlers?.healthKit) {
    return { available: true, platform: 'ios_native', bridge: 'webkit' }
  }

  // 3. Web browser / PWA environment
  const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent || '')
  return {
    available: false,
    reason: isIos
      ? 'Apple Health integration requires the native IRONX iOS app.'
      : 'Apple Health is only available on Apple iOS devices.',
    platform: isIos ? 'ios_web' : 'desktop_or_android'
  }
}

/**
 * Retrieves saved Apple Health connection and authorization state from localStorage.
 */
export function getStoredAppleHealthStatus() {
  if (typeof localStorage === 'undefined') return { connected: false, permission: 'notDetermined' }
  try {
    const raw = localStorage.getItem(HEALTH_STATUS_KEY)
    if (raw) return JSON.parse(raw)
  } catch (e) {}
  return { connected: false, permission: 'notDetermined', lastSynced: null }
}

/**
 * Saves Apple Health connection state to localStorage.
 */
export function saveStoredAppleHealthStatus(status) {
  if (typeof localStorage === 'undefined') return
  try {
    const prev = getStoredAppleHealthStatus()
    localStorage.setItem(HEALTH_STATUS_KEY, JSON.stringify({ ...prev, ...status, updatedAt: Date.now() }))
  } catch (e) {}
}

/**
 * Requests Apple Health authorization from user via native bridge.
 */
export async function requestAppleHealthPermissions() {
  const avail = await checkAppleHealthAvailability()
  if (!avail.available) {
    return {
      success: false,
      status: 'unavailable',
      reason: avail.reason || 'HealthKit unavailable in this environment'
    }
  }

  try {
    const bridge = window.Capacitor?.Plugins?.HealthKitBridge
    if (bridge) {
      const res = await bridge.requestPermissions()
      const isGranted = res?.success || res?.status === 'granted'
      saveStoredAppleHealthStatus({
        connected: isGranted,
        permission: isGranted ? 'granted' : 'denied',
        lastRequested: Date.now()
      })
      return { success: isGranted, status: isGranted ? 'granted' : 'denied' }
    }
  } catch (err) {
    saveStoredAppleHealthStatus({ connected: false, permission: 'denied', error: err.message })
    return { success: false, status: 'denied', error: err.message }
  }

  return { success: false, status: 'unavailable', reason: 'Native bridge unavailable' }
}

/**
 * Queries daily cumulative steps, distance (km), and active energy (kcal) from HealthKit or backend.
 */
export async function fetchDailyStepSummary(date = todayISO()) {
  const avail = await checkAppleHealthAvailability()

  if (avail.available && window.Capacitor?.Plugins?.HealthKitBridge) {
    try {
      const bridge = window.Capacitor.Plugins.HealthKitBridge
      const summary = await bridge.getDailyStepSummary({ date })
      if (summary) {
        // Synchronize authoritative result with backend
        await syncDailyStepsToBackend(summary).catch(() => {})
        saveStoredAppleHealthStatus({ connected: true, lastSynced: Date.now() })
        return {
          ok: true,
          steps: Math.round(Number(summary.steps) || 0),
          distance_km: Number(summary.distance_km) || 0,
          active_energy_kcal: Number(summary.active_energy_kcal) || 0,
          source: 'apple_health',
          synced_at: summary.last_synced_at || new Date().toISOString()
        }
      }
    } catch (e) {
      console.warn('Native HealthKit daily query failed, falling back to backend:', e.message)
    }
  }

  // Fallback: Retrieve stored summary from backend API
  try {
    const res = await api(`/api/healthkit/daily-steps?date=${date}`)
    if (res?.ok && res.data) {
      return {
        ok: true,
        steps: Math.round(Number(res.data.steps) || 0),
        distance_km: Number(res.data.distance_km) || 0,
        active_energy_kcal: Number(res.data.active_energy_kcal) || 0,
        source: res.data.source || 'apple_health',
        synced_at: res.data.synced_at || new Date().toISOString()
      }
    }
  } catch (err) {
    // offline or not signed in
  }

  return {
    ok: false,
    steps: 0,
    distance_km: 0,
    active_energy_kcal: 0,
    source: 'none',
    synced_at: null
  }
}

/**
 * Synchronizes daily steps record to backend (MongoDB / SQLite).
 */
export async function syncDailyStepsToBackend(summary) {
  if (!summary || !summary.date) return null
  return api('/api/healthkit/daily-steps', {
    method: 'POST',
    body: JSON.stringify({
      date: summary.date,
      steps: Math.round(Number(summary.steps) || 0),
      distance_km: summary.distance_km != null ? Number(summary.distance_km) : null,
      active_energy_kcal: summary.active_energy_kcal != null ? Number(summary.active_energy_kcal) : null,
      source: summary.source || 'apple_health',
      synced_at: summary.last_synced_at || new Date().toISOString()
    })
  })
}

/* =========================================================================
   DEDICATED CARDIO WALKING SESSION ENGINE (Module 4 & 5)
   ========================================================================= */

/**
 * Initializes a new Dedicated Cardio Walking Session.
 */
export function startWalkingSession(options = {}) {
  const sessionId = 'walk_' + uid()
  const now = Date.now()
  const today = todayISO()

  const session = {
    id: sessionId,
    date: today,
    activityType: 'Walking',
    status: 'active', // 'active' | 'paused' | 'completed' | 'waiting_sync'
    startTime: now,
    endTime: null,
    pauses: [], // Array of { pause: timestamp, resume: timestamp | null }
    startStepBaseline: options.startStepBaseline != null ? Number(options.startStepBaseline) : null,
    sessionSteps: 0,
    distanceKm: 0,
    caloriesBurned: 0,
    notes: options.notes || 'Terrace walking laps',
    distanceMethod: 'pending',
    calorieMethod: 'pending',
    source: 'apple_health',
    syncStatus: 'active',
    createdAt: new Date().toISOString()
  }

  saveActiveWalkingSession(session)
  return session
}

/**
 * Pauses the active walking session without losing elapsed time or steps.
 */
export function pauseWalkingSession(session) {
  if (!session || session.status !== 'active') return session

  const now = Date.now()
  const pauses = Array.isArray(session.pauses) ? [...session.pauses] : []
  pauses.push({ pause: now, resume: null })

  const updated = {
    ...session,
    status: 'paused',
    pauses
  }

  saveActiveWalkingSession(updated)
  return updated
}

/**
 * Resumes a paused walking session.
 */
export function resumeWalkingSession(session) {
  if (!session || session.status !== 'paused') return session

  const now = Date.now()
  const pauses = Array.isArray(session.pauses) ? [...session.pauses] : []

  if (pauses.length > 0 && pauses[pauses.length - 1].resume === null) {
    pauses[pauses.length - 1].resume = now
  }

  const updated = {
    ...session,
    status: 'active',
    pauses
  }

  saveActiveWalkingSession(updated)
  return updated
}

/**
 * Calculates active session seconds strictly excluding paused intervals.
 * Timestamp-based: Reconstructs accurately across background suspensions.
 */
export function calculateElapsedActiveSeconds(session, now = Date.now()) {
  if (!session || !session.startTime) return 0

  const endTimestamp = session.endTime || now
  const totalElapsedMs = Math.max(0, endTimestamp - session.startTime)

  let pausedMs = 0
  const pauses = Array.isArray(session.pauses) ? session.pauses : []

  for (const p of pauses) {
    if (!p.pause) continue
    const pauseEnd = p.resume || (session.status === 'paused' ? now : session.endTime || now)
    if (pauseEnd > p.pause) {
      pausedMs += (pauseEnd - p.pause)
    }
  }

  const activeMs = Math.max(0, totalElapsedMs - pausedMs)
  return Math.floor(activeMs / 1000)
}

/**
 * Finalizes and saves a completed walking session:
 * Queries HealthKit discrete step samples for [startTime, endTime],
 * calculates distance, estimated calories using body weight, and posts to backend.
 */
export async function stopAndFinalizeWalkingSession(session, userProfile = {}, bodyWeightKg = 70) {
  if (!session) return null

  const endTime = Date.now()
  const activeSeconds = calculateElapsedActiveSeconds(session, endTime)
  const durationMinutes = Math.max(1, Math.round(activeSeconds / 60))

  let sessionSteps = 0
  let distanceKm = 0
  let caloriesBurned = 0
  let distanceMethod = 'height_stride_estimate'
  let calorieMethod = 'met_formula'
  let syncStatus = 'synced'

  // 1. Query discrete HealthKit samples for session window [startTime, endTime]
  const avail = await checkAppleHealthAvailability()
  if (avail.available && window.Capacitor?.Plugins?.HealthKitBridge) {
    try {
      const bridge = window.Capacitor.Plugins.HealthKitBridge
      const sampleResult = await bridge.getSessionStepSamples({
        startTime: session.startTime,
        endTime
      })

      if (sampleResult && sampleResult.session_steps > 0) {
        sessionSteps = Math.round(sampleResult.session_steps)
      }

      // Query session distance & energy
      const deResult = await bridge.getSessionDistanceAndEnergy({
        startTime: session.startTime,
        endTime
      })

      if (deResult?.distance_km > 0) {
        distanceKm = deResult.distance_km
        distanceMethod = 'apple_health'
      }

      if (deResult?.active_energy_kcal > 0) {
        caloriesBurned = Math.round(deResult.active_energy_kcal)
        calorieMethod = 'apple_health'
      }
    } catch (e) {
      console.warn('HealthKit session sample query error:', e.message)
      syncStatus = 'waiting_sync'
    }
  }

  // 2. Deterministic Stride-Length Distance Calculation (if HealthKit distance was unavailable)
  if (distanceKm <= 0 && sessionSteps > 0) {
    const heightCm = Number(userProfile?.height) || 175
    distanceKm = calculateWalkingDistance(sessionSteps, heightCm)
    distanceMethod = 'height_stride_estimate'
  }

  // 3. Deterministic MET Calorie Calculation (if HealthKit active energy was unavailable)
  if (caloriesBurned <= 0) {
    const weight = Number(bodyWeightKg) || 70
    caloriesBurned = calculateWalkingCalories(durationMinutes, weight)
    calorieMethod = 'met_formula'
  }

  const completedSession = {
    ...session,
    status: 'completed',
    endTime,
    durationMinutes,
    sessionSteps,
    steps: sessionSteps,
    distanceKm,
    distance_km: distanceKm,
    caloriesBurned,
    calories_burned: caloriesBurned,
    distanceMethod,
    calorieMethod,
    syncStatus,
    updatedAt: new Date().toISOString()
  }

  // Persist to backend
  try {
    await api('/api/healthkit/cardio-session', {
      method: 'POST',
      body: JSON.stringify({
        id: completedSession.id,
        date: completedSession.date,
        activity_type: 'Walking',
        startTime: completedSession.startTime,
        endTime: completedSession.endTime,
        durationMinutes: completedSession.durationMinutes,
        steps: completedSession.sessionSteps,
        distanceKm: completedSession.distanceKm,
        caloriesBurned: completedSession.caloriesBurned,
        distanceMethod: completedSession.distanceMethod,
        calorieMethod: completedSession.calorieMethod,
        source: 'apple_health',
        syncStatus: completedSession.syncStatus,
        pauses: completedSession.pauses,
        notes: completedSession.notes
      })
    })
  } catch (err) {
    console.warn('Failed to sync walking session to backend:', err.message)
  }

  clearActiveWalkingSession()
  return completedSession
}

/**
 * Calculates walking distance from step count using height-based stride length formula.
 * Stride length ≈ height (cm) * 0.415 for walking.
 */
export function calculateWalkingDistance(steps, heightCm = 175) {
  if (!steps || steps <= 0) return 0
  const h = Number(heightCm) || 175
  const strideMeters = (h * 0.415) / 100
  const totalMeters = steps * strideMeters
  return Math.round((totalMeters / 1000) * 100) / 100
}

/**
 * Calculates estimated walking calories burned using MET formula.
 * Moderate walking on terrace/flat ground has an established MET of 3.5.
 * Calories (kcal) = MET * weightKg * (durationMinutes / 60)
 */
export function calculateWalkingCalories(durationMinutes, weightKg = 70) {
  if (!durationMinutes || durationMinutes <= 0) return 0
  const met = 3.5
  const w = Number(weightKg) || 70
  const hours = Number(durationMinutes) / 60
  return Math.round(met * w * hours)
}

/**
 * LocalStorage management for active walking session.
 */
export function getActiveWalkingSession() {
  if (typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(ACTIVE_WALK_KEY)
    if (raw) return JSON.parse(raw)
  } catch (e) {}
  return null
}

export function saveActiveWalkingSession(session) {
  if (typeof localStorage === 'undefined') return
  try {
    if (session) {
      localStorage.setItem(ACTIVE_WALK_KEY, JSON.stringify(session))
    } else {
      localStorage.removeItem(ACTIVE_WALK_KEY)
    }
  } catch (e) {}
}

export function clearActiveWalkingSession() {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.removeItem(ACTIVE_WALK_KEY)
  } catch (e) {}
}
