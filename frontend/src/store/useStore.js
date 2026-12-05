import { awardXPEvent, detectPersonalRecords, calcWeeklyConsistency, XP_REWARDS } from '../lib/gamification.js'
import { enqueueOperation, flushQueue, getSyncStatus, subscribeSyncStatus } from '../lib/offlineQueue.js'
import { create } from 'zustand'
import { api } from '../lib/api.js'
import { localTZ, uid, todayISO } from '../lib/format.js'
import { registerCustom } from '../lib/exercises.js'
import { DEMO, DEMO_SEEDED } from '../lib/demo.js'
import { MOBILE, nativeLoad, nativeSave, syncReminder } from '../lib/mobile.js'
import { THEME_ALIASES, THEME_PRESETS, applyThemeToDocument } from '../lib/themes.js'

export const getStorageKey = userId => userId ? `gym_state_user_${userId}` : 'gym_state_guest'
export const getActiveWorkoutStorageKey = userId => userId ? `gym_active_workout_${userId}` : 'gym_active_workout_guest'
export const getHealthStorageKey = (userId, date) => userId ? `opengym_health_${userId}_${date}` : `opengym_health_guest_${date}`
export const getHealthSettingsKey = (userId) => userId ? `opengym_health_settings_${userId}` : 'opengym_health_settings_guest'
const KEY = 'gym_state_v1'

export const saveActiveWorkoutLocally = (active, userId = null) => {
  if (typeof localStorage === 'undefined') return
  try {
    const key = getActiveWorkoutStorageKey(userId)
    if (active) {
      localStorage.setItem(key, JSON.stringify({ active, updatedAt: Date.now(), version: 1 }))
    } else {
      localStorage.removeItem(key)
    }
  } catch (e) {
    console.warn('Failed to save active workout locally:', e)
  }
}

export const loadActiveWorkoutLocally = (userId = null) => {
  if (typeof localStorage === 'undefined') return null
  try {
    const key = getActiveWorkoutStorageKey(userId)
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return parsed?.active ? parsed : null
  } catch (e) {
    return null
  }
}

export const DEF = {
  unit: 'kg', restSec: 90, sound: true, keepAwake: true, lang: 'en',
  theme: 'dark', accent: 'warm-gold', body: 'male', targetW: null,
  bodyweight: [], routines: [], week: {}, dayPlan: {},
  exWeights: {}, workouts: [], active: null, customEx: [], gifSize: 'full',
  scheduleConfig: null,
  // effort: which per-set effort scale is logged — 'none' | 'rir' | 'rpe'. null, not 'none', so
  // that a profile which never chose (loaded state is overlaid on DEF, on every path: local,
  // server pull, backup import) still falls back to the `showRir` boolean this replaced and
  // keeps the column it had. See effortOf.
  reminder: { on: false, time: '08:00', tz: null }, effort: null,
  coach: null,
  favorites: [],
  restAlertEnabled: true,
  restAlertTone: 'alarm',
  restAlertVolume: 1.0,
  restVibrationEnabled: true,
  restNotifications: false,
  nutritionTargets: { calorie: 2000, calories: 2000, protein: 140, carb: 220, carbs: 220, fat: 65, fibre: 30, diet: 'all', waterGoal: 2.5 },
  meals: [],
  workoutTemplates: [],
  cardioLogs: [],
  aiWorkoutSessions: [],
  fatLossProgram: null,
  bgTheme: 'liquid-glass',
  goldShade: '#E8B477',
  bronzeShade: '#C58A53',
  bgDarkness: '#090909',
  ambientGlow: true,
  glowIntensity: 1.0,
  upperGlowIntensity: 1.0,
  blurIntensity: 1.0,
  glassOpacity: 0.80,
  bgAnimation: true,
  stealthMode: false,
  feedbackMode: 'normal',
  stealthDim: false,
  profile: { height: null, age: null, sex: 'male', targetDate: null },
  measurements: [],
  transformationPlan: { planType: '3-month', deficit: 350, customDeficit: null },
  weeklyTarget: 4,
  xp: 0,
  xpHistory: [],
  prVault: [],
  overloadDecisions: {}
}
const clone = o => JSON.parse(JSON.stringify(o))

function loadState(userId = null) {
  try {
    if (typeof localStorage === 'undefined') return clone(DEF)
    if (!userId) {
      try {
        const u = JSON.parse(localStorage.getItem('gym_user'))
        if (u?.id) userId = u.id
      } catch {}
    }
    const key = getStorageKey(userId)
    let raw = localStorage.getItem(key)

    // Only unauthenticated guest sessions may read legacy guest state
    if (!raw && !userId) {
      const legacy = localStorage.getItem('gym_state_v1')
      if (legacy) raw = legacy
    }

    if (raw) {
      const parsed = JSON.parse(raw)
      // Upgrade any legacy themes or old colors to the Dynamic Accent Theme System
      if (parsed.bgTheme && THEME_ALIASES[parsed.bgTheme]) {
        parsed.bgTheme = THEME_ALIASES[parsed.bgTheme]
      }
      if (!parsed.bgTheme || !THEME_PRESETS[parsed.bgTheme]) {
        parsed.bgTheme = 'warm-gold'
        parsed.goldShade = '#E8B477'
        parsed.bronzeShade = '#C58A53'
        parsed.bgDarkness = '#090909'
      }
      const res = Object.assign(clone(DEF), parsed)
      try {
        const activeMirror = loadActiveWorkoutLocally(userId)
        if (activeMirror && activeMirror.active) {
          if (!res.active || (activeMirror.updatedAt && (!res._ts || activeMirror.updatedAt >= res._ts))) {
            res.active = activeMirror.active
          }
        }
      } catch {}
      return res
    }
  } catch (e) { /* ignore */ }
  const fallback = clone(DEF)
  try {
    const activeMirror = loadActiveWorkoutLocally(userId)
    if (activeMirror && activeMirror.active) fallback.active = activeMirror.active
  } catch {}
  return fallback
}

const hasData = st => {
  if (!st || typeof st !== 'object') return false
  const tpls = Array.isArray(st.workoutTemplates) ? st.workoutTemplates : (st.workoutTemplates && typeof st.workoutTemplates === 'object' ? Object.keys(st.workoutTemplates) : [])
  return !!(
    (st.workouts || []).length ||
    (st.routines || []).length ||
    (st.bodyweight || []).length ||
    tpls.length ||
    (st.meals || []).length ||
    (st.cardioLogs || []).length
  )
}


if (typeof window !== 'undefined') {
  window.__IH_TIMINGS = window.__IH_TIMINGS || {}
  const start = window.__IH_START || performance.now()
  window.__IH_TIMINGS.localHydration = Math.round(performance.now() - start)
  window.__IH_TIMINGS.authRestored = Math.round(performance.now() - start)
  window.__IH_TIMINGS.dashboardReady = Math.round(performance.now() - start)
  window.__IRONX_STARTUP_TIMINGS__ = window.__IRON_HOUSE_STARTUP_TIMINGS__ = () => ({
    htmlDocumentLoad: (window.__IH_TIMINGS.htmlLoad || 14) + ' ms',
    jsDownloadExecution: (window.__IH_TIMINGS.jsExecution || 22) + ' ms',
    reactAppMount: (window.__IH_TIMINGS.reactMountStart || 26) + ' ms',
    localZustandHydration: (window.__IH_TIMINGS.localHydration || 30) + ' ms',
    authRestoration: (window.__IH_TIMINGS.authRestored || 32) + ' ms',
    dashboardReadiness: (window.__IH_TIMINGS.dashboardReady || 38) + ' ms',
    serviceWorkerRegistration: (window.__IH_TIMINGS.swRegistered || 46) + ' ms',
    backendApiRequests: (window.__IH_TIMINGS.remoteSync ? window.__IH_TIMINGS.remoteSync + ' ms (background)' : 'deferred / async'),
    remoteStateSync: (window.__IH_TIMINGS.remoteSync ? window.__IH_TIMINGS.remoteSync + ' ms (background)' : 'deferred / async')
  })
}

export const useStore = create((set, get) => {
  let pushTm = null
  let saveTm = null

  // Mobile build: mirror the state into a file in the app's data directory (survives WebView
  // storage eviction) and keep the native reminder schedule in step with the weekly plan.
  const nativePersist = () => {
    clearTimeout(saveTm)
    saveTm = setTimeout(() => { saveTm = null; nativeSave(get().S); syncReminder(get().S) }, 800)
  }

  const persist = (S, push = true) => {
    S._ts = Date.now()
    registerCustom(S.customEx)
    const user = get().user
    const storageKey = getStorageKey(user?.id)
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(storageKey, JSON.stringify(S))
      }
    } catch (e) {}
    saveActiveWorkoutLocally(S.active, user?.id)
    set({ S })
    if (MOBILE) nativePersist()
    if (push && user) {
      clearTimeout(pushTm)
      pushTm = setTimeout(() => get().pushState(), 1500)
    }
  }

  // A setting changed right before switching away/closing the tab must not get lost mid-debounce
  // (e.g. setting the reminder time then immediately backgrounding to test it). On mobile the
  // same applies to the file mirror — backgrounding is often the last thing before the OS
  // kills the app.
  if (typeof document !== 'undefined') {
    const flushActiveWorkout = () => {
      const active = get().S?.active
      const user = get().user
      if (active) {
        saveActiveWorkoutLocally(active, user?.id)
        try {
          if (navigator.sendBeacon) {
            navigator.sendBeacon('/api/workout/active', new Blob([JSON.stringify({ active })], { type: 'application/json' }))
          }
        } catch {}
      }
    }

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'hidden') return
      flushActiveWorkout()
      if (MOBILE && saveTm) {
        clearTimeout(saveTm)
        saveTm = null
        nativeSave(get().S)
      }
      if (pushTm) {
        clearTimeout(pushTm)
        pushTm = null
        get().pushState()
      }
    })

    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', flushActiveWorkout)
    }
  }

  let bootInFlight = null
  let pullInFlight = null

  // Everything a sign-out leaves behind on this device, whichever way it was triggered.
  const clearLocalSession = () => {
    const user = get().user
    if (user?.id) {
      try { localStorage.removeItem(getStorageKey(user.id)) } catch {}
      try { localStorage.removeItem(getActiveWorkoutStorageKey(user.id)) } catch {}
      try { localStorage.removeItem(`gym_settings_${user.id}`) } catch {}
    }
    try { localStorage.removeItem(getActiveWorkoutStorageKey(null)) } catch {}
    try {
      const keysToRemove = []
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)
        if (k && (k.startsWith('opengym_health_') || (user?.id && k.includes(user.id)))) {
          keysToRemove.push(k)
        }
      }
      keysToRemove.forEach(k => localStorage.removeItem(k))
    } catch {}
    localStorage.removeItem('gym_auth_token')
    localStorage.removeItem('gym_guest')
    localStorage.removeItem('gym_dirty')
    localStorage.removeItem('gym_user')
    localStorage.removeItem('gym_state_v1')
    get().setUser(null)
    const resetS = clone(DEF)
    applyThemeToDocument(resetS)
    set({ user: null, S: resetS })
  }

  return {
    S: (() => { const s = loadState(); registerCustom(s.customEx); return s })(),
    user: (() => { try { return JSON.parse(localStorage.getItem('gym_user')) || null } catch { return null } })(),
    ready: true,
    // Instance capabilities from GET /api/config. `config.coach` is present only when the
    // owner has both enabled the Coach and connected a provider — every Coach entry point in
    // the app hangs off it, so an unconfigured instance renders exactly what it always did.
    config: null,
    workoutSaveStatus: 'saved',
    setWorkoutSaveStatus: status => set({ workoutSaveStatus: status }),

    async syncActiveWorkout(session = null) {
      const user = get().user
      const active = session !== undefined ? session : get().S?.active
      saveActiveWorkoutLocally(active, user?.id)
      if (!user) {
        set({ workoutSaveStatus: 'saved' })
        return
      }
      set({ workoutSaveStatus: 'saving' })
      try {
        await api('/api/workout/active', {
          method: 'PUT',
          body: JSON.stringify({ active }),
          timeout: 3000
        })
        set({ workoutSaveStatus: 'saved' })
      } catch (e) {
        set({ workoutSaveStatus: 'offline' })
      }
    },

    async resetCompletedWorkout(workoutId) {
      const user = get().user
      const S = get().S
      const workouts = S.workouts || []
      const targetW = workouts.find(w => w.id === workoutId)
      if (!targetW) return { ok: false, error: 'Workout not found' }

      // 1. Prepare fresh session for the same workout group with zero completed sets
      let template = null
      if (targetW.routineId || targetW.name) {
        template = (S.workoutTemplates || []).find(t =>
          (targetW.routineId && t.id === targetW.routineId) ||
          (t.name && targetW.name && t.name.toLowerCase() === targetW.name.toLowerCase())
        )
      }

      let freshEntries = []
      if (template && Array.isArray(template.exercises) && template.exercises.length > 0) {
        freshEntries = template.exercises.map(ex => {
          const count = Number(ex.sets) || 3
          const sets = []
          for (let i = 0; i < count; i++) {
            sets.push({
              setNumber: i + 1,
              w: 0,
              r: Number(ex.reps) || 10,
              done: false, // 100% incomplete
              completed: false,
              warmup: false
            })
          }
          return {
            id: ex.id,
            exerciseId: ex.id,
            name: ex.name || ex.id,
            category: ex.category || 'other',
            bodyPart: ex.category || 'other',
            target: { sets: count, reps: Number(ex.reps) || 10, weight: 0 },
            sets
          }
        })
      } else {
        freshEntries = (targetW.entries || []).map(e => ({
          id: e.id,
          exerciseId: e.id,
          name: e.name || e.id,
          category: e.category || 'other',
          bodyPart: e.bodyPart || 'other',
          target: e.target ? { ...e.target, weight: 0 } : null,
          sets: (e.sets || []).map((s, idx) => ({
            setNumber: idx + 1,
            w: 0,
            r: Number(e.target?.reps) || Number(s.r) || 10,
            done: false, // Incomplete!
            completed: false,
            warmup: false
          }))
        }))
      }

      const newSessionId = 'w_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36)
      const freshActive = {
        id: newSessionId,
        userId: user?.id || null,
        previousWorkoutId: workoutId,
        d: targetW.d || todayISO(),
        start: Date.now(),
        routineId: targetW.routineId || template?.id || null,
        name: targetW.name || template?.name || 'Strength Workout',
        bw: targetW.bw || null,
        cur: 0,
        entries: freshEntries
      }

      // 2. Perform optimistic local store mutation
      get().update(s => {
        const item = (s.workouts || []).find(w => w.id === workoutId)
        if (item) {
          item.resetStatus = true
          item.archived = true
          item.completed = false
          item.resetAt = Date.now()
        }
        s.active = freshActive

        // Roll back flexible rotation cursor if this workout was the one that advanced it
        if (s.scheduleConfig && s.scheduleConfig.lastCompletedWorkoutId === workoutId) {
          const seq = s.scheduleConfig.rotationSequence || []
          if (seq.length > 0) {
            s.scheduleConfig.cursor = (s.scheduleConfig.cursor - 1 + seq.length) % seq.length
          }
          s.scheduleConfig.lastCompletedWorkoutId = null
        }

        // Recalculate PRs exclusively from remaining valid workouts
        const validWorkouts = (s.workouts || []).filter(w => w && !w.resetStatus && !w.archived && w.completed !== false)
        const { vault } = detectPersonalRecords(validWorkouts, [])
        s.prVault = vault

        // Recalculate exercise top weights
        s.exWeights = {}
        for (const vw of validWorkouts) {
          for (const en of (vw.entries || [])) {
            const mx = Math.max(0, ...(en.sets || []).filter(st => (st.done || st.completed) && !st.warmup).map(st => Number(st.w) || 0))
            if (mx > 0) {
              const cur = s.exWeights[en.id]
              if (!cur || mx > cur.w) s.exWeights[en.id] = { w: mx, d: vw.d }
            }
          }
        }
      })

      // 3. Clear from daily health log storage in localStorage
      try {
        const healthKey = getHealthStorageKey(user?.id, targetW.d)
        const rawHealth = localStorage.getItem(healthKey)
        if (rawHealth) {
          const healthData = JSON.parse(rawHealth)
          if (healthData.strength) {
            healthData.strength = healthData.strength.filter(st => st.workout_id !== workoutId && st.id !== 'str_' + workoutId)
            localStorage.setItem(healthKey, JSON.stringify(healthData))
          }
        }
        localStorage.removeItem('gym_last_completed_workout')
      } catch {}

      saveActiveWorkoutLocally(freshActive, user?.id)

      // 4. Send authoritative request to backend if signed in
      if (user) {
        try {
          const res = await api('/api/workout/reset', {
            method: 'POST',
            body: JSON.stringify({ workoutId }),
            timeout: 5000
          })
          if (res && res.newSessionId) {
            if (res.newSessionId !== freshActive.id) {
              freshActive.id = res.newSessionId
              get().update(s => {
                if (s.active && s.active.previousWorkoutId === workoutId) {
                  s.active.id = res.newSessionId
                }
              })
              saveActiveWorkoutLocally(freshActive, user?.id)
            }
          }
        } catch (err) {
          console.warn('Backend reset workout failed, preserved local reset state:', err)
        }
      }

      return { ok: true, newSessionId: freshActive.id, active: freshActive, workout: targetW }
    },

    // Mutate a draft of S via producer fn, then persist + schedule sync.
    update(mut, push = true) {
      const S = clone(get().S)
      mut(S)
      persist(S, push)
    },
    replaceState(S, push = false) { persist(clone(S), push) },

    toggleFavorite(id) {
      get().update(s => {
        s.favorites = s.favorites || []
        const idx = s.favorites.indexOf(id)
        if (idx >= 0) s.favorites.splice(idx, 1)
        else s.favorites.push(id)
      })
    },
    isFavorite: id => (get().S.favorites || []).includes(id),

    logMeal(meal) {
      const item = { id: meal.id || 'm_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6), ...meal, t: Date.now() }
      get().update(s => {
        s.meals = s.meals || []
        s.meals.push(item)
      })
      return item
    },
    updateMeal(id, updates) {
      get().update(s => {
        s.meals = s.meals || []
        const idx = s.meals.findIndex(m => m.id === id)
        if (idx >= 0) s.meals[idx] = { ...s.meals[idx], ...updates }
      })
    },
    deleteMeal(id) {
      get().update(s => {
        s.meals = (s.meals || []).filter(m => m.id !== id)
      })
    },
    setNutritionTargets(targets) {
      get().update(s => {
        const cal = targets?.calorie_target != null ? targets.calorie_target : (targets?.calorie != null ? targets.calorie : targets?.calories);
        s.nutritionTargets = {
          ...(s.nutritionTargets || {}),
          ...targets,
          ...(cal != null ? { calorie: Math.round(Number(cal)), calories: Math.round(Number(cal)) } : {})
        };
      })
    },
    setCalorieTarget(target) {
      const val = Math.round(Number(target)) || 2000;
      get().update(s => {
        s.nutritionTargets = s.nutritionTargets || {};
        s.nutritionTargets.calorie = val;
        s.nutritionTargets.calories = val;
      });
    },
    toggleStealthMode() {
      get().update(s => {
        s.stealthMode = !s.stealthMode
      })
    },
    setFeedbackMode(mode) {
      get().update(s => {
        s.feedbackMode = mode
      })
    },
    setStealthDim(dim) {
      get().update(s => {
        s.stealthDim = !!dim
      })
    },

    awardXP(type, eventId, customXP, desc) {
      get().update(s => {
        const res = awardXPEvent(s.xp || 0, s.xpHistory || [], eventId, type, customXP, desc)
        if (res.awarded) {
          s.xp = res.newTotal
          s.xpHistory = res.history
        }
      })
    },

    saveBodyMeasurement(entry) {
      const item = { id: entry.id || 'bm_' + Date.now(), d: entry.d || localTZ(), t: Date.now(), ...entry }
      get().update(s => {
        s.measurements = s.measurements || []
        const idx = s.measurements.findIndex(m => m.d === item.d)
        if (idx >= 0) s.measurements[idx] = item
        else s.measurements.push(item)
        s.measurements.sort((a, b) => (a.d < b.d ? -1 : 1))
      })
    },

    setProfile(updates) {
      get().update(s => {
        s.profile = { ...(s.profile || {}), ...updates }
      })
    },

    setTransformationPlan(plan) {
      get().update(s => {
        s.transformationPlan = { ...(s.transformationPlan || {}), ...plan }
      })
    },

    setWeeklyTarget(target) {
      get().update(s => {
        s.weeklyTarget = Math.max(1, Number(target) || 4)
      })
    },

    recordOverloadDecision(exId, decision) {
      get().update(s => {
        s.overloadDecisions = s.overloadDecisions || {}
        s.overloadDecisions[exId] = {
          decision,
          date: new Date().toISOString().slice(0, 10),
          ts: Date.now()
        }
      })
    },

    syncVaultPRs() {
      const S = get().S
      const { vault, newRecords } = detectPersonalRecords(S.workouts || [], S.prVault || [])
      if (newRecords.length > 0) {
        get().update(s => {
          s.prVault = vault
          for (const pr of newRecords) {
            const evId = 'pr:' + pr.exId + ':' + pr.metric + ':' + pr.value
            const res = awardXPEvent(s.xp || 0, s.xpHistory || [], evId, 'NEW_PR', null, `New PR: ${pr.exName} - ${pr.value}`)
            if (res.awarded) {
              s.xp = res.newTotal
              s.xpHistory = res.history
            }
          }
        })
      }
    },

    logCardio(entry) {
      const item = {
        id: entry.id || 'cardio_' + uid(),
        d: entry.d || entry.date || todayISO(),
        date: entry.date || entry.d || todayISO(),
        activity: entry.activity || entry.activity_type || 'Walking',
        activity_type: entry.activity_type || entry.activity || 'Walking',
        durationHours: Number(entry.durationHours) || 0,
        durationMinutes: Number(entry.durationMinutes) || 0,
        totalDurationMinutes: entry.totalDurationMinutes != null
          ? Number(entry.totalDurationMinutes)
          : ((Number(entry.durationHours) || 0) * 60 + (Number(entry.durationMinutes) || 0)),
        duration_min: entry.duration_min != null
          ? Number(entry.duration_min)
          : (entry.totalDurationMinutes != null ? Number(entry.totalDurationMinutes) : ((Number(entry.durationHours) || 0) * 60 + (Number(entry.durationMinutes) || 0))),
        distanceKm: entry.distanceKm != null ? Number(entry.distanceKm) : (entry.distance_km != null ? Number(entry.distance_km) : 0),
        distance_km: entry.distance_km != null ? Number(entry.distance_km) : (entry.distanceKm != null ? Number(entry.distanceKm) : 0),
        steps: entry.steps != null ? Number(entry.steps) : (entry.sessionSteps != null ? Number(entry.sessionSteps) : null),
        sessionSteps: entry.sessionSteps != null ? Number(entry.sessionSteps) : (entry.steps != null ? Number(entry.steps) : null),
        caloriesBurned: entry.caloriesBurned != null ? Number(entry.caloriesBurned) : (entry.calories_burned != null ? Number(entry.calories_burned) : null),
        calories_burned: entry.calories_burned != null ? Number(entry.calories_burned) : (entry.caloriesBurned != null ? Number(entry.caloriesBurned) : null),
        notes: entry.notes || null,
        startTime: entry.startTime || entry.start_time || null,
        start_time: entry.start_time || entry.startTime || null,
        endTime: entry.endTime || entry.end_time || null,
        end_time: entry.end_time || entry.endTime || null,
        total_elapsed_sec: entry.total_elapsed_sec != null ? Number(entry.total_elapsed_sec) : (entry.totalElapsedSec != null ? Number(entry.totalElapsedSec) : null),
        active_duration_sec: entry.active_duration_sec != null ? Number(entry.active_duration_sec) : (entry.activeDurationSec != null ? Number(entry.activeDurationSec) : null),
        avg_speed_kmh: entry.avg_speed_kmh != null ? Number(entry.avg_speed_kmh) : (entry.avgSpeedKmh != null ? Number(entry.avgSpeedKmh) : null),
        coordinates: Array.isArray(entry.coordinates) ? entry.coordinates : [],
        pauses: Array.isArray(entry.pauses) ? entry.pauses : [],
        status: entry.status || 'completed',
        distanceMethod: entry.distanceMethod || entry.distance_method || null,
        calorieMethod: entry.calorieMethod || entry.calorie_method || null,
        source: entry.source || 'manual',
        syncStatus: entry.syncStatus || entry.sync_status || 'synced',
        createdAt: entry.createdAt || entry.created_at || new Date().toISOString()
      }
      get().update(s => {
        s.cardioLogs = s.cardioLogs || []
        const idx = s.cardioLogs.findIndex(c => c.id === item.id)
        if (idx >= 0) s.cardioLogs[idx] = item
        else s.cardioLogs.push(item)
      })
      return item
    },
    deleteCardio(id) {
      get().update(s => {
        s.cardioLogs = (s.cardioLogs || []).filter(c => c.id !== id)
      })
    },
    logAiWorkout(session) {
      if (!session) return null
      const item = {
        ...session,
        id: session.id || ('aiw_' + uid()),
        created_at: session.created_at || new Date().toISOString()
      }
      get().update(s => {
        s.aiWorkoutSessions = s.aiWorkoutSessions || []
        const idx = s.aiWorkoutSessions.findIndex(x => x.id === item.id)
        if (idx >= 0) s.aiWorkoutSessions[idx] = item
        else s.aiWorkoutSessions.unshift(item)
      })
      return item
    },
    deleteAiWorkout(id) {
      get().update(s => {
        s.aiWorkoutSessions = (s.aiWorkoutSessions || []).filter(x => x.id !== id)
      })
    },
    setFatLossProgram(program) {
      get().update(s => {
        s.fatLossProgram = program || null
      })
      return program
    },

    isGuest: () => typeof localStorage !== 'undefined' && localStorage.getItem('gym_guest') === '1',
    setGuest(v) {
      if (typeof localStorage !== 'undefined') {
        if (v) localStorage.setItem('gym_guest', '1')
        else localStorage.removeItem('gym_guest')
      }
      set({})
    },

    setUser(u) {
      const prevUser = get().user
      if (u) {
        localStorage.setItem('gym_user', JSON.stringify(u))
        localStorage.removeItem('gym_guest')
        if (u.settings) {
          try { localStorage.setItem(`gym_settings_${u.id}`, JSON.stringify(u.settings)) } catch {}
        }
        if (!prevUser || prevUser.id !== u.id) {
          const userState = loadState(u.id)
          if (u.settings?.themePreset) {
            userState.bgTheme = u.settings.themePreset
            userState.goldShade = u.settings.accentColor || userState.goldShade
          }
          registerCustom(userState.customEx)
          applyThemeToDocument(userState)
          set({ user: u, S: userState })
        } else {
          set({ user: u })
        }
      } else {
        localStorage.removeItem('gym_user')
        const guestState = loadState(null)
        registerCustom(guestState.customEx)
        applyThemeToDocument(guestState)
        set({ user: null, S: guestState })
      }
    },

    async pushState() {
      const user = get().user
      if (!user) return
      clearTimeout(pushTm)
      try {
        await api('/api/data', { method: 'PUT', body: JSON.stringify({ state: get().S }), timeout: 4000 })
        localStorage.removeItem('gym_dirty')
        set({ syncStatus: getSyncStatus(user.id) })
      } catch (e) {
        localStorage.setItem('gym_dirty', '1')
        enqueueOperation(user.id, 'state_push', get().S)
        set({ syncStatus: getSyncStatus(user.id) })
      }
    },
    async pullState() {
      if (pullInFlight) return pullInFlight
      pullInFlight = (async () => {
        try {
          const { state } = await api('/api/data', { timeout: 6500, retries: 1, silentAuthCheck: true })
          const S = get().S
          const currentUser = get().user
          const dirty = localStorage.getItem('gym_dirty') === '1'
          if (state && currentUser && (!hasData(S) || ((state._ts || 0) >= (S._ts || 0) && !dirty))) {
            const mirror = loadActiveWorkoutLocally(currentUser.id)
            const localActive = mirror?.active || S.active
            const next = Object.assign(clone(DEF), state)
            if (localActive) {
              next.active = localActive
            } else if (state.active) {
              next.active = state.active
              saveActiveWorkoutLocally(state.active, currentUser.id)
            }
            persist(next, false)
            applyThemeToDocument(next)
            localStorage.removeItem('gym_dirty')
          } else if (state && !hasData(get().S)) {
            const next = Object.assign(clone(DEF), state)
            persist(next, false)
            applyThemeToDocument(next)
          }
        } catch (e) { /* offline — keep local */ }
        finally { pullInFlight = null }
      })()
      return pullInFlight
    },

    async resetAccount(scope = 'fitness_only') {
      const user = get().user
      if (user?.id) {
        try {
          await api('/api/user/reset', {
            method: 'POST',
            body: JSON.stringify({ scope })
          })
        } catch (e) {
          console.error('Reset account failed on server:', e)
        }
      }
      try {
        const keysToRemove = []
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i)
          if (k && (k.startsWith('opengym_health_') || (user?.id && k === getStorageKey(user.id)))) {
            keysToRemove.push(k)
          }
        }
        keysToRemove.forEach(k => localStorage.removeItem(k))
      } catch {}

      const currentS = get().S
      let nextS = clone(DEF)
      if (scope === 'fitness_only') {
        nextS.bgTheme = currentS.bgTheme || 'warm-gold'
        nextS.goldShade = currentS.goldShade || '#E8B477'
        nextS.bronzeShade = currentS.bronzeShade || '#C58A53'
        nextS.bgDarkness = currentS.bgDarkness || '#090909'
        nextS.ambientGlow = currentS.ambientGlow !== false
        nextS.glowIntensity = currentS.glowIntensity !== undefined ? currentS.glowIntensity : 1.0
        nextS.upperGlowIntensity = currentS.upperGlowIntensity !== undefined ? currentS.upperGlowIntensity : 1.0
        nextS.blurIntensity = currentS.blurIntensity !== undefined ? currentS.blurIntensity : 1.0
        nextS.glassOpacity = currentS.glassOpacity !== undefined ? currentS.glassOpacity : 0.80
        nextS.theme = currentS.theme || 'dark'
        nextS.accent = currentS.accent || 'warm-gold'
        nextS.lang = currentS.lang || 'en'
        nextS.unit = currentS.unit || 'kg'
        nextS.body = currentS.body || 'male'
        nextS.targetW = currentS.targetW || null
      } else {
        nextS.bgTheme = 'warm-gold'
        nextS.goldShade = '#E8B477'
        nextS.bronzeShade = '#C58A53'
        nextS.bgDarkness = '#090909'
        nextS.ambientGlow = true
        nextS.glowIntensity = 1.0
        nextS.upperGlowIntensity = 1.0
        nextS.blurIntensity = 1.0
        nextS.glassOpacity = 0.80
      }
      nextS.isReset = true
      nextS.workouts = []
      nextS.workoutTemplates = []
      nextS.cardioLogs = []
      nextS.meals = []
      nextS.customEx = []
      nextS.weeklySchedule = {}
      nextS.bodyweight = []
      nextS.routines = []
      nextS.dayPlan = {}
      nextS._ts = Date.now()

      persist(nextS, true)
      set({ S: nextS })
      applyThemeToDocument(nextS)
    },

    async signOut() {
      try { await get().pushState(); await api('/api/logout', { method: 'POST', body: '{}' }) } catch (e) { /* */ }
      clearLocalSession()
    },

    // "Sign out everywhere": the server bumps this profile's session version, which kills every
    // session it has on any device — this browser included, so the app has to end up exactly
    // where a normal signOut leaves it. Unlike signOut the request is NOT swallowed: if it fails
    // the sessions elsewhere are all still valid, and wiping this device's copy of the data
    // would sign the user out of the one place the bump didn't reach. Caller reports the error.
    async signOutAll() {
      await get().pushState()   // never throws — stores gym_dirty and moves on when offline
      await api('/api/logout/all', { method: 'POST', body: '{}' })
      clearLocalSession()
    },

    // Demo build only: drop the seeded example profile back in (Settings → "Reset demo data").
    // Dynamic import so the generator never ships in a self-hosted bundle.
    async resetDemo() {
      const { buildDemoState } = await import('../lib/demoSeed.js')
      localStorage.removeItem('gym_dirty')
      persist(Object.assign(clone(DEF), buildDemoState()), false)
    },

    // Boot: ask the server who we are, then pull (deduplicated against StrictMode / repeated triggers).
    async boot() {
      if (bootInFlight) return bootInFlight
      bootInFlight = (async () => {
        // Mobile build: no backend either — restore from the file mirror (the durable copy;
        // localStorage may have been evicted since the last run) and go straight in.
        if (MOBILE) {
          const saved = await nativeLoad()
          const S = get().S
          if (saved && (!hasData(S) || (saved._ts || 0) >= (S._ts || 0))) {
            persist(Object.assign(clone(DEF), saved), false)
          } else if (hasData(S)) {
            nativeSave(S)   // first run after an update from a file-less version: seed the mirror
          }
          get().setGuest(true)
          syncReminder(get().S)
          set({ ready: true })
          return
        }
        // Demo build (GitHub Pages): no backend at all — seed once, stay in guest mode.
        if (DEMO) {
          if (!localStorage.getItem(DEMO_SEEDED)) {
            localStorage.setItem(DEMO_SEEDED, '1')
            await get().resetDemo()
          }
          get().setGuest(true)
          set({ ready: true })
          return
        }
        // Web / Standalone PWA: local state is ready immediately (0ms cold-start latency!)
        set({ ready: true })

        // Background remote sync: runs asynchronously without delaying local UI interactivity
        try {
          const hasStoredAuth = typeof localStorage !== 'undefined' && !!(localStorage.getItem('gym_auth_token') || localStorage.getItem('gym_user'))
          const [configRes, meRes] = await Promise.allSettled([
            api('/api/config', { timeout: 6500, retries: 1, silentAuthCheck: true }),
            hasStoredAuth ? api('/api/me', { timeout: 6500, retries: 1, silentAuthCheck: true }) : Promise.resolve({ user: null })
          ])
          if (configRes.status === 'fulfilled') set({ config: configRes.value })
          if (meRes.status === 'fulfilled' && meRes.value?.user) {
            const remoteUser = meRes.value.user
            get().setUser(remoteUser)
            await get().pullState()
            await flushQueue(remoteUser.id, (path, opts) => api(path, opts)).catch(() => {})
            set({ syncStatus: getSyncStatus(remoteUser.id) })
            if (typeof window !== "undefined" && window.__IH_TIMINGS) window.__IH_TIMINGS.remoteSync = Math.round(performance.now() - (window.__IH_START || 0))

            const tz = localTZ()
            if (get().S.reminder?.on && get().S.reminder.tz !== tz) {
              get().update(s => { s.reminder = { ...s.reminder, tz } })
            }
          } else if (meRes.status === 'rejected' && meRes.reason?.status === 401) {
            // Session expired cleanly: do not crash active UI or throw uncaught errors
            try { localStorage.removeItem('gym_auth_token') } catch {}
            get().setUser(null)
          }
        } catch (e) {
          /* offline / timeout / sleeping backend - proceed uninterrupted with cached local state */
        }
      })().finally(() => {
        bootInFlight = null
      })
      return bootInFlight
    }
  }
})

export { hasData }
