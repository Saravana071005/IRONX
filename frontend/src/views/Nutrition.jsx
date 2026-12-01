import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { useStore, getHealthStorageKey, getHealthSettingsKey } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { api } from '../lib/api.js'
import { todayISO } from '../lib/format.js'
import { t } from '../lib/i18n.js'
import Icon from '../components/Icon.jsx'
import { Button } from '../components/ui.jsx'
import {
  cardioSheet,
  confirmSheet,
  FinishSummary,
  gpsCardioTrackerSheet,
  cardioRouteDetailSheet
} from '../sheets.jsx'
import { CardioRouteSvg } from '../components/CardioRouteModal.jsx'
import { ACTIVE_CARDIO_STORAGE_KEY } from '../components/CardioTracker.jsx'
import DailyMealTracker from '../components/DailyMealTracker.jsx'
import HealthBodyWeightSection from '../components/HealthBodyWeightSection.jsx'
import ExpertDailyReportSection from '../components/ExpertDailyReportSection.jsx'
import {
  MEAL_TYPES,
  SimplifiedFoodFormModal,
  StrengthFormModal
} from '../components/HealthLogModals.jsx'
import { nav } from '../lib/nav.js'
import { EXIDX } from '../lib/exercises.js'
import {
  AddDietPlanPdfModal,
  CheatMealModal
} from './DietPlanModals.jsx'
import {
  RepeatPreviousMealModal,
  SaveAsMyMealModal,
  RawRecipeBuilderModal
} from './NutritionModals.jsx'

const SWIPE_SECTIONS = [
  { id: 'meals', label: 'Meals & Water', icon: 'apple' },
  { id: 'weight', label: 'Body Weight', icon: 'scale' },
  { id: 'cardio', label: 'GPS Cardio', icon: 'figureRun' },
  { id: 'strength', label: 'Strength Log', icon: 'dumbbell' },
  { id: 'report', label: 'Expert Report', icon: 'file' }
]

function mapInitialTabToIndex(tab) {
  if (!tab) return 0
  if (tab === 'weight' || tab === 'bodyweight') return 1
  if (tab === 'cardio' || tab === 'steps') return 2
  if (tab === 'strength' || tab === 'workouts') return 3
  if (tab === 'report' || tab === 'pdf') return 4
  return 0
}

function formatCardioPace(durationMin, distanceKm) {
  if (!durationMin || durationMin <= 0 || !distanceKm || distanceKm <= 0) return '—'
  const paceMinPerKm = durationMin / distanceKm
  if (!isFinite(paceMinPerKm) || paceMinPerKm > 60) return '—'
  const mins = Math.floor(paceMinPerKm)
  const secs = Math.round((paceMinPerKm - mins) * 60)
  return `${mins}'${secs.toString().padStart(2, '0')}" /km`
}

function formatCardioAvgSpeed(durationMin, distanceKm, explicitAvg) {
  if (explicitAvg != null && Number(explicitAvg) > 0) {
    return `${Math.round(Number(explicitAvg) * 10) / 10} km/h`
  }
  if (!durationMin || durationMin <= 0 || !distanceKm || distanceKm <= 0) return '—'
  const hrs = durationMin / 60
  return `${Math.round((distanceKm / hrs) * 10) / 10} km/h`
}

function formatCardioSource(c) {
  const src = String(c?.source || '').toLowerCase()
  if (src === 'gps') return 'GPS'
  if (src === 'timer_only') return 'Timer'
  if (c?.steps > 0 && !src) return 'Session Steps'
  return 'Manual Entry'
}

export default function Nutrition({ initialTab = 'meals' } = {}) {
  const hookS = useStore(s => s.S)
  const hookUser = useStore(s => s.user)
  const S = (typeof window === 'undefined' && useStore.getState().S) ? useStore.getState().S : hookS
  const user = (typeof window === 'undefined' && useStore.getState().user) ? useStore.getState().user : hookUser
  const { openSheet, toast } = useUI()

  const [date, setDate] = useState(todayISO())
  const [activeSlide, setActiveSlide] = useState(() => mapInitialTabToIndex(initialTab))
  const swipeTrackRef = useRef(null)
  const scrollTimerRef = useRef(null)

  // Global refresh controls (deduplication + subtle error display)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState(null)
  const [lastRefreshedAt, setLastRefreshedAt] = useState(null)
  const [childRefreshKey, setChildRefreshKey] = useState(0)
  const refreshingRef = useRef(false)

  // Calorie Target & Macros
  const canonicalTarget = Number(S?.nutritionTargets?.calorie || S?.nutritionTargets?.calories || user?.calorie_target || user?.nutritionTargets?.calorie) || 2000
  const [userCalorieTarget, setUserCalorieTarget] = useState(canonicalTarget)
  const [isEditingGoal, setIsEditingGoal] = useState(false)
  const [editingCalorieGoal, setEditingCalorieGoal] = useState(canonicalTarget)
  const [savingGoal, setSavingGoal] = useState(false)
  const [canonicalGoals, setCanonicalGoals] = useState(null)

  // Weight logs from backend
  const [weightLogs, setWeightLogs] = useState([])
  const [weightStats, setWeightStats] = useState(null)

  // Steps, cardio history & water history for Expert Report and summary
  const [dailyStepsData, setDailyStepsData] = useState(null)
  const [stepsHistory, setStepsHistory] = useState([])
  const [waterHistory, setWaterHistory] = useState([])
  const [cardioHistory, setCardioHistory] = useState([])

  // Daily health log states
  const [foods, setFoods] = useState(() => {
    try {
      const d = todayISO()
      return (S?.meals || []).filter(m => m && (m.date === d || m.d === d)).map(m => ({
        id: m.id,
        user_id: m.user_id,
        meal_type: m.meal_type || m.type || 'breakfast',
        food_name: m.food_name || m.name || 'Food entry',
        serving_quantity: Number(m.serving_quantity || m.qty) || 100,
        serving_unit: m.serving_unit || m.unit || 'g',
        energy_kcal: Number(m.energy_kcal || m.calories || m.calorie) || 0,
        calories: Number(m.energy_kcal || m.calories || m.calorie) || 0,
        protein_g: Number(m.protein_g || m.protein) || 0,
        protein: Number(m.protein_g || m.protein) || 0,
        carb_g: Number(m.carb_g || m.carbs || m.carb) || 0,
        carbs: Number(m.carb_g || m.carbs || m.carb) || 0,
        fat_g: Number(m.fat_g || m.fat) || 0,
        fat: Number(m.fat_g || m.fat) || 0,
        notes: m.notes || null,
        date: m.date || m.d || d,
        created_at: m.created_at || m.createdAt || null
      }))
    } catch {
      return []
    }
  })
  const [water, setWater] = useState([])
  const [cardio, setCardio] = useState([])
  const [strength, setStrength] = useState([])

  // Water goal & quick input
  const [waterGoalL, setWaterGoalL] = useState(2.5)
  const [editingWaterGoal, setEditingWaterGoal] = useState(false)
  const [waterGoalDraft, setWaterGoalDraft] = useState('2.5')
  const [customWaterAmount, setCustomWaterAmount] = useState('')
  const [customWaterUnit, setCustomWaterUnit] = useState('ml')
  const [customWaterNote, setCustomWaterNote] = useState('')
  const waterAddLockRef = useRef(false)

  // Strength reset state
  const [resettingWorkoutId, setResettingWorkoutId] = useState(null)

  useEffect(() => {
    setUserCalorieTarget(canonicalTarget)
    if (!isEditingGoal) setEditingCalorieGoal(canonicalTarget)
  }, [canonicalTarget, isEditingGoal])

  // Swipe scroll navigation helper
  const scrollToSlide = (idx) => {
    const safeIdx = Math.max(0, Math.min(SWIPE_SECTIONS.length - 1, idx))
    setActiveSlide(safeIdx)
    const el = swipeTrackRef.current
    if (el && typeof el.scrollTo === 'function') {
      const targetLeft = safeIdx * (el.clientWidth || 0)
      el.scrollTo({ left: targetLeft, behavior: 'smooth' })
    }
  }

  const handleTrackScroll = () => {
    if (scrollTimerRef.current) clearTimeout(scrollTimerRef.current)
    scrollTimerRef.current = setTimeout(() => {
      const el = swipeTrackRef.current
      if (!el || !el.clientWidth) return
      const idx = Math.round(el.scrollLeft / el.clientWidth)
      if (idx >= 0 && idx < SWIPE_SECTIONS.length && idx !== activeSlide) {
        setActiveSlide(idx)
      }
    }, 60)
  }

  const saveToLocalStorage = useCallback((d, newFoods, newWater, newCardio, newStrength) => {
    try {
      localStorage.setItem(getHealthStorageKey(user?.id, d), JSON.stringify({
        foods: newFoods,
        water: newWater,
        cardio: newCardio,
        strength: newStrength
      }))
    } catch (e) {}
  }, [user?.id])

  const loadFromLocalStorage = useCallback((d) => {
    try {
      const stored = localStorage.getItem(getHealthStorageKey(user?.id, d))
      if (stored) {
        const parsed = JSON.parse(stored)
        setFoods(parsed.foods || [])
        setWater(parsed.water || [])
        setCardio(parsed.cardio || [])
        setStrength(parsed.strength || [])
      } else {
        const dayMeals = (S.meals || []).filter(m => m.date === d || m.d === d).map(m => ({
          id: m.id,
          meal_type: m.type || m.meal_type || 'lunch',
          food_name: m.name || m.food_name || 'Food entry',
          serving_quantity: m.qty || m.serving_quantity || 1,
          serving_unit: m.unit || m.serving_unit || 'g',
          energy_kcal: Number(m.energy_kcal || m.calories || m.calorie) || 0,
          calories: Number(m.energy_kcal || m.calories || m.calorie) || 0,
          protein_g: Number(m.protein_g || m.protein) || 0,
          protein: Number(m.protein_g || m.protein) || 0,
          carb_g: Number(m.carb_g || m.carbs || m.carb) || 0,
          carbs: Number(m.carb_g || m.carbs || m.carb) || 0,
          fat_g: Number(m.fat_g || m.fat) || 0,
          fat: Number(m.fat_g || m.fat) || 0,
          notes: m.notes || null
        }))
        setFoods(dayMeals)
        setWater([])
        setCardio([])
        setStrength([])
      }

      const savedSettings = localStorage.getItem(getHealthSettingsKey(user?.id))
      if (savedSettings) {
        const parsedSet = JSON.parse(savedSettings)
        if (parsedSet.water_goal_litres != null) {
          setWaterGoalL(parsedSet.water_goal_litres)
          setWaterGoalDraft(String(parsedSet.water_goal_litres))
        }
      }
    } catch {
      setFoods([])
      setWater([])
      setCardio([])
      setStrength([])
    }
  }, [S.meals, user?.id])

  const loadAdaptiveAndMeta = useCallback(async () => {
    const [goalsRes, weightsRes, waterHistRes, cardioHistRes] = await Promise.allSettled([
      api('/api/nutrition/canonical-goal'),
      api('/api/nutrition/weight-logs?limit=30'),
      api('/api/nutrition/water/history?limit=7'),
      api('/api/nutrition/cardio/history?limit=25')
    ])

    if (goalsRes.status === 'fulfilled' && goalsRes.value?.ok) {
      const c = goalsRes.value.targets || goalsRes.value.canonical_goals
      if (c) {
        setCanonicalGoals(c)
        if (c.calorie_target) setUserCalorieTarget(c.calorie_target)
      }
    }
    if (weightsRes.status === 'fulfilled' && weightsRes.value?.ok) {
      setWeightLogs(weightsRes.value.logs || [])
      setWeightStats(weightsRes.value.stats || null)
    }
    if (waterHistRes.status === 'fulfilled' && waterHistRes.value?.ok) {
      setWaterHistory(waterHistRes.value.history || [])
    }
    if (cardioHistRes.status === 'fulfilled' && cardioHistRes.value?.ok) {
      setCardioHistory(cardioHistRes.value.logs || [])
    }
  }, [])

  const loadDayData = useCallback(async (d) => {
    const storeDayMeals = (S.meals || []).filter(m => m && (m.date === d || m.d === d)).map(m => ({
      id: m.id,
      user_id: m.user_id,
      meal_type: m.meal_type || m.type || 'breakfast',
      food_name: m.food_name || m.name || 'Food entry',
      serving_quantity: Number(m.serving_quantity || m.qty) || 100,
      serving_unit: m.serving_unit || m.unit || 'g',
      energy_kcal: Number(m.energy_kcal || m.calories || m.calorie) || 0,
      calories: Number(m.energy_kcal || m.calories || m.calorie) || 0,
      protein_g: Number(m.protein_g || m.protein) || 0,
      protein: Number(m.protein_g || m.protein) || 0,
      carb_g: Number(m.carb_g || m.carbs || m.carb) || 0,
      carbs: Number(m.carb_g || m.carbs || m.carb) || 0,
      fat_g: Number(m.fat_g || m.fat) || 0,
      fat: Number(m.fat_g || m.fat) || 0,
      notes: m.notes || null,
      date: m.date || m.d || d,
      created_at: m.created_at || m.createdAt || null
    }))
    if (storeDayMeals.length > 0) setFoods(storeDayMeals)

    if (user) {
      const res = await api(`/api/nutrition/health-log?date=${d}`)
      if (res?.ok) {
        const fetchedFoods = (res.foods || []).map(f => ({
          id: f.id,
          user_id: f.user_id,
          meal_type: f.meal_type || f.type || 'breakfast',
          food_name: f.food_name || f.name || 'Food entry',
          serving_quantity: Number(f.serving_quantity || f.qty) || 100,
          serving_unit: f.serving_unit || f.unit || 'g',
          energy_kcal: Number(f.energy_kcal != null ? f.energy_kcal : (f.calories != null ? f.calories : 0)),
          calories: Number(f.energy_kcal != null ? f.energy_kcal : (f.calories != null ? f.calories : 0)),
          protein_g: Number(f.protein_g != null ? f.protein_g : (f.protein != null ? f.protein : 0)),
          protein: Number(f.protein_g != null ? f.protein_g : (f.protein != null ? f.protein : 0)),
          carb_g: Number(f.carb_g != null ? f.carb_g : (f.carbs != null ? f.carbs : 0)),
          carbs: Number(f.carb_g != null ? f.carb_g : (f.carbs != null ? f.carbs : 0)),
          fat_g: Number(f.fat_g != null ? f.fat_g : (f.fat != null ? f.fat : 0)),
          fat: Number(f.fat_g != null ? f.fat_g : (f.fat != null ? f.fat : 0)),
          notes: f.notes || null,
          date: f.date || f.d || d,
          created_at: f.created_at || f.createdAt || null
        }))

        setFoods(fetchedFoods)
        setWater(res.water || [])
        setCardio(res.cardio || [])
        setStrength(res.strength || [])
        if (res.daily_steps) setDailyStepsData(res.daily_steps)

        if (res.settings?.calorie_target != null) {
          const calT = Math.round(Number(res.settings.calorie_target))
          setUserCalorieTarget(calT)
          useStore.getState().setCalorieTarget(calT)
        }
        if (res.settings?.water_goal_litres != null) {
          setWaterGoalL(res.settings.water_goal_litres)
          setWaterGoalDraft(String(res.settings.water_goal_litres))
        }
        saveToLocalStorage(d, fetchedFoods, res.water || [], res.cardio || [], res.strength || [])

        useStore.getState().update(s => {
          const otherDayMeals = (s.meals || []).filter(m => m && m.date !== d && m.d !== d)
          s.meals = [...otherDayMeals, ...fetchedFoods]
        }, false)
        return true
      }
    }
    loadFromLocalStorage(d)
    return true
  }, [S.meals, user, loadFromLocalStorage, saveToLocalStorage])

  useEffect(() => {
    loadDayData(date).catch(() => loadFromLocalStorage(date))
    loadAdaptiveAndMeta(date).catch(() => {})
  }, [date, user?.id])

  // Global Health Logs Refresh Button (no full page reload, prevents duplicate requests)
  const handleGlobalRefresh = async () => {
    if (refreshingRef.current) return
    refreshingRef.current = true
    setRefreshing(true)
    setRefreshError(null)
    try {
      await Promise.all([
        loadDayData(date),
        loadAdaptiveAndMeta(date)
      ])
      setChildRefreshKey(k => k + 1)
      setLastRefreshedAt(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))
      toast(t('Health Logs synchronized'))
    } catch (err) {
      setRefreshError(err?.message || t('Failed to refresh Health Logs. Check your connection and try again.'))
      toast(t('Refresh failed: {0}', err?.message || 'Network error'))
    } finally {
      refreshingRef.current = false
      setRefreshing(false)
    }
  }

  // Unified cardio sessions for selected date
  const allCardioForDay = useMemo(() => {
    const storeCardio = (S.cardioLogs || []).filter(c => {
      if (!c) return false
      if (c.d === date || c.date === date) return true
      if (c.createdAt) {
        if (typeof c.createdAt === 'string') return c.createdAt.slice(0, 10) === date
        if (typeof c.createdAt === 'number') {
          try { return new Date(c.createdAt).toISOString().slice(0, 10) === date } catch { return false }
        }
      }
      return false
    })
    const map = new Map()
    storeCardio.forEach(c => {
      map.set(c.id, {
        id: c.id,
        date: c.date || c.d || date,
        activity_type: c.activity || c.activity_type || 'Walking',
        duration_min: c.totalDurationMinutes || c.duration_min || (Number(c.durationHours || 0) * 60 + Number(c.durationMinutes || 0)),
        active_duration_sec: c.active_duration_sec ?? null,
        total_elapsed_sec: c.total_elapsed_sec ?? null,
        distance_km: c.distanceKm != null ? c.distanceKm : c.distance_km,
        steps: c.steps || null,
        avg_speed_kmh: c.avg_speed_kmh || null,
        calories_burned: c.calories_burned != null ? c.calories_burned : null,
        coordinates: Array.isArray(c.coordinates) ? c.coordinates : [],
        pauses: Array.isArray(c.pauses) ? c.pauses : [],
        start_time: c.start_time || c.startTime || null,
        end_time: c.end_time || c.endTime || null,
        status: c.status || 'completed',
        source: c.source || 'manual',
        created_at: c.createdAt || c.created_at || null,
        notes: c.notes || ''
      })
    })
    cardio.forEach(c => {
      if (!map.has(c.id)) map.set(c.id, c)
    })
    return Array.from(map.values())
  }, [S.cardioLogs, cardio, date])

  // Full cardio session history across all dates (backend + local store)
  const allCardioHistory = useMemo(() => {
    const map = new Map()
    for (const c of (S.cardioLogs || [])) {
      if (!c || !c.id) continue
      const dStr = c.date || c.d || (typeof c.createdAt === 'string' ? c.createdAt.slice(0, 10) : date)
      map.set(c.id, {
        id: c.id,
        date: dStr,
        activity_type: c.activity_type || c.activity || 'Walking',
        duration_min: c.duration_min || c.totalDurationMinutes || 0,
        active_duration_sec: c.active_duration_sec ?? null,
        total_elapsed_sec: c.total_elapsed_sec ?? null,
        distance_km: c.distance_km != null ? c.distance_km : c.distanceKm,
        avg_speed_kmh: c.avg_speed_kmh ?? null,
        calories_burned: c.calories_burned ?? null,
        coordinates: Array.isArray(c.coordinates) ? c.coordinates : [],
        pauses: Array.isArray(c.pauses) ? c.pauses : [],
        start_time: c.start_time || c.startTime || null,
        end_time: c.end_time || c.endTime || null,
        status: c.status || 'completed',
        source: c.source || 'manual',
        created_at: c.created_at || c.createdAt || null,
        notes: c.notes || ''
      })
    }
    for (const c of cardioHistory) {
      if (!c || !c.id) continue
      map.set(c.id, c)
    }
    return Array.from(map.values())
      .sort((a, b) => String(b.created_at || b.date || '').localeCompare(String(a.created_at || a.date || '')))
      .slice(0, 20)
  }, [S.cardioLogs, cardioHistory, date])

  // Active/paused GPS draft detection for route & reload recovery
  const pendingGpsSession = useMemo(() => {
    try {
      if (typeof localStorage === 'undefined') return null
      const raw = localStorage.getItem(ACTIVE_CARDIO_STORAGE_KEY)
      if (!raw) return null
      const parsed = JSON.parse(raw)
      if (parsed && (parsed.status === 'active' || parsed.status === 'running' || parsed.status === 'paused' || parsed.status === 'stopped')) {
        return parsed
      }
      return null
    } catch {
      return null
    }
  }, [childRefreshKey, activeSlide, cardio.length, S.cardioLogs?.length])

  // Completed strength workouts for selected date from S.workouts (source of truth!)
  const completedWorkoutsForDay = useMemo(() => {
    return (S.workouts || []).filter(w => w && !w.resetStatus && !w.archived && w.completed !== false && (w.d === date || w.date === date))
  }, [S.workouts, date])

  // Recent historical workouts from S.workouts (for full history visibility)
  const recentWorkoutHistory = useMemo(() => {
    return (S.workouts || [])
      .filter(w => w && !w.resetStatus && !w.archived && w.completed !== false)
      .slice()
      .sort((a, b) => ((b.end || b.start || 0) - (a.end || a.start || 0)))
      .slice(0, 6)
  }, [S.workouts])

  // Unified body-weight records (workout bodyweight as source of truth)
  const unifiedWeightHistory = useMemo(() => {
    const byDate = new Map()
    for (const b of (weightLogs || [])) {
      if (!b || !b.date || b.weight_kg == null) continue
      const d = String(b.date).slice(0, 10)
      byDate.set(d, {
        d,
        w: Number(b.weight_kg),
        timeLabel: b.created_at ? `${d} · ${new Date(b.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : d
      })
    }
    for (const w of (S?.bodyweight || [])) {
      if (!w || !w.d || w.w == null) continue
      const d = String(w.d).slice(0, 10)
      const existing = byDate.get(d)
      byDate.set(d, {
        d,
        w: Number(w.w),
        timeLabel: w.t ? `${d} · ${new Date(w.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : (existing?.timeLabel || d)
      })
    }
    return Array.from(byDate.values()).sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0))
  }, [S?.bodyweight, weightLogs])

  // Totals
  const totals = useMemo(() => {
    const realFoods = foods.filter(f => !f.is_example)
    const foodCalories = realFoods.reduce((acc, f) => acc + (Number(f.energy_kcal) || Number(f.calories) || 0), 0)
    const foodProtein = realFoods.reduce((acc, f) => acc + (Number(f.protein_g) || Number(f.protein) || 0), 0)
    const foodCarbs = realFoods.reduce((acc, f) => acc + (Number(f.carb_g) || Number(f.carbs) || Number(f.carb) || 0), 0)
    const foodFat = realFoods.reduce((acc, f) => acc + (Number(f.fat_g) || Number(f.fat) || 0), 0)
    const foodFibre = realFoods.reduce((acc, f) => acc + (Number(f.fibre_g) || Number(f.fiber_g) || Number(f.fibre) || Number(f.fiber) || 0), 0)

    const waterTotalMl = water.reduce((acc, w) => acc + (Number(w.amount_ml) || 0), 0)
    const waterLitres = Math.round((waterTotalMl / 1000) * 100) / 100

    let cardioDurationMin = 0, cardioDistanceKm = 0, cardioCaloriesBurned = 0
    for (const c of allCardioForDay) {
      cardioDurationMin += Number(c.duration_min) || 0
      cardioDistanceKm += Number(c.distance_km) || 0
      cardioCaloriesBurned += Number(c.calories_burned) || 0
    }

    let strengthDurationMin = 0
    for (const w of completedWorkoutsForDay) {
      strengthDurationMin += Math.max(1, Math.round((w.dur || (w.end - w.start) || 0) / 60000))
    }
    for (const s of strength) {
      strengthDurationMin += Number(s.duration_min) || 0
    }

    return {
      food_count: realFoods.length,
      food_calories: Math.round(foodCalories),
      food_protein: Math.round(foodProtein * 10) / 10,
      food_carbs: Math.round(foodCarbs * 10) / 10,
      food_fat: Math.round(foodFat * 10) / 10,
      food_fibre: Math.round(foodFibre * 10) / 10,
      calorie_target: userCalorieTarget,
      water_ml: waterTotalMl,
      water_litres: waterLitres,
      water_goal_litres: waterGoalL,
      cardio_duration_min: cardioDurationMin,
      cardio_distance_km: Math.round(cardioDistanceKm * 10) / 10,
      cardio_calories_burned: cardioCaloriesBurned,
      strength_duration_min: strengthDurationMin,
      total_workout_duration_min: cardioDurationMin + strengthDurationMin
    }
  }, [foods, water, allCardioForDay, completedWorkoutsForDay, strength, waterGoalL, userCalorieTarget])

  // Report payload for Expert Daily Report PDF section
  const expertReportData = useMemo(() => {
    const mgSet = new Set()
    const strengthRows = [
      ...completedWorkoutsForDay.flatMap(w => (w.entries || []).map(e => {
        const exInfo = EXIDX[e.id] || {}
        const mg = exInfo.tg || exInfo.bp || 'Strength'
        mgSet.add(mg.charAt(0).toUpperCase() + mg.slice(1))
        const doneSets = (e.sets || []).filter(s => s.done)
        const topWeight = Math.max(0, ...doneSets.map(s => Number(s.w) || 0))
        const totalReps = doneSets.reduce((sum, s) => sum + (Number(s.r) || 0), 0)
        const durMin = Math.max(1, Math.round((w.dur || (w.end - w.start) || 0) / 60000))
        return {
          workout_name: w.name || 'Strength Workout',
          exercise_name: exInfo.n || e.name || e.id,
          muscle_group: mg,
          muscleGroups: [mg],
          sets: doneSets.length,
          reps: doneSets.length ? `${totalReps}` : '0',
          weight_kg: topWeight,
          duration_min: durMin,
          status: 'Completed'
        }
      })),
      ...strength.map(s => {
        if (s.muscle_group) mgSet.add(s.muscle_group)
        return { ...s, muscleGroups: s.muscle_group ? [s.muscle_group] : ['Strength'], status: 'Logged' }
      })
    ]

    const latestBwRec = unifiedWeightHistory.length > 0 ? unifiedWeightHistory[unifiedWeightHistory.length - 1] : null

    return {
      date,
      userName: user?.name || S?.profile?.name || 'Athlete',
      weightStats: {
        ...weightStats,
        latest: latestBwRec ? { weight_kg: latestBwRec.w, date: latestBwRec.d, timeLabel: latestBwRec.timeLabel } : null
      },
      weightHistory: unifiedWeightHistory,
      foods: foods.filter(f => !f.is_example),
      water,
      waterGoalLitres: waterGoalL,
      stepsData: dailyStepsData,
      stepsHistory,
      stepGoal: 10000,
      cardio: allCardioForDay,
      strength: strengthRows,
      muscleGroupsTrained: Array.from(mgSet),
      nutritionTotals: {
        calories: totals.food_calories,
        protein: totals.food_protein,
        carbs: totals.food_carbs,
        fat: totals.food_fat
      },
      calorieTarget: userCalorieTarget,
      macroTargets: {
        protein: canonicalGoals?.protein_target_g || 140,
        carbs: canonicalGoals?.carb_target_g || 220,
        fat: canonicalGoals?.fat_target_g || 65
      }
    }
  }, [
    date, user?.name, S?.profile?.name, weightStats, unifiedWeightHistory, foods, water, waterGoalL,
    dailyStepsData, stepsHistory, allCardioForDay, completedWorkoutsForDay, strength, totals,
    userCalorieTarget, canonicalGoals
  ])

  const changeDate = (days) => {
    const cur = new Date(date + 'T00:00:00')
    cur.setDate(cur.getDate() + days)
    setDate(cur.toISOString().slice(0, 10))
  }

  // Handlers
  const handleSaveDailyCalorieGoal = async () => {
    const val = Math.round(Number(editingCalorieGoal))
    if (!val || isNaN(val) || val < 500 || val > 10000) {
      toast(t('Please enter a valid daily calorie goal between 500 and 10,000 kcal.'))
      return
    }
    try {
      setSavingGoal(true)
      const res = await api('/api/nutrition/daily-goal', {
        method: 'POST',
        body: JSON.stringify({ calorie_target: val })
      })
      if (res?.ok) {
        useStore.getState().setCalorieTarget(val)
        setUserCalorieTarget(val)
        setIsEditingGoal(false)
        toast(t('Daily Calorie Goal updated to {0} kcal', val.toLocaleString()))
        loadDayData(date)
      } else {
        toast(res?.error || t('Failed to update calorie goal'))
      }
    } catch (err) {
      toast(t('Error updating calorie goal: {0}', err.message))
    } finally {
      setSavingGoal(false)
    }
  }

  const handleSaveWaterGoal = async (val) => {
    const num = Math.max(0.5, Math.min(10, parseFloat(val) || 2.5))
    setWaterGoalL(num)
    setWaterGoalDraft(String(num))
    setEditingWaterGoal(false)
    try {
      localStorage.setItem(getHealthSettingsKey(user?.id), JSON.stringify({ water_goal_litres: num, calorie_target: userCalorieTarget }))
    } catch {}
    if (user) {
      await api('/api/nutrition/health-settings', {
        method: 'POST',
        body: JSON.stringify({ water_goal_litres: num, calorie_target: userCalorieTarget })
      }).catch(() => {})
    }
    toast(t('Water goal updated to {0} L', num))
  }

  const handleAddWater = async (amountMl, note = '') => {
    if (!amountMl || amountMl <= 0 || waterAddLockRef.current) return
    waterAddLockRef.current = true
    const id = 'w_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6)
    const newEntry = {
      id,
      date,
      amount_ml: Math.round(amountMl),
      unit: 'ml',
      notes: note || null,
      created_at: new Date().toISOString()
    }
    const updatedWater = [...water, newEntry]
    setWater(updatedWater)
    saveToLocalStorage(date, foods, updatedWater, cardio, strength)
    setCustomWaterAmount('')
    setCustomWaterNote('')

    try {
      if (user) {
        await api('/api/nutrition/water/save', {
          method: 'POST',
          body: JSON.stringify(newEntry)
        })
        api('/api/nutrition/water/history?limit=7').then(res => {
          if (res?.ok) setWaterHistory(res.history || [])
        }).catch(() => {})
      }
      toast(t('Added {0} ml water', Math.round(amountMl)))
    } catch (err) {
      toast(t('Saved water locally; sync failed: {0}', err.message))
    } finally {
      waterAddLockRef.current = false
    }
  }

  const handleDeleteWater = (id) => {
    confirmSheet({
      title: t('Delete Water Entry?'),
      message: t('Delete this water log entry?'),
      confirmText: t('Delete'),
      danger: true,
      onConfirm: async () => {
        const updatedWater = water.filter(w => w.id !== id)
        setWater(updatedWater)
        saveToLocalStorage(date, foods, updatedWater, cardio, strength)
        if (user) {
          await api('/api/nutrition/water/delete', {
            method: 'POST',
            body: JSON.stringify({ id })
          }).catch(() => {})
          api('/api/nutrition/water/history?limit=7').then(res => {
            if (res?.ok) setWaterHistory(res.history || [])
          }).catch(() => {})
        }
        toast(t('Water entry removed'))
      }
    })
  }

  // Food modals
  const handleOpenFoodModal = (existing = null, defaultMeal = 'breakfast') => {
    openSheet(close => (
      <SimplifiedFoodFormModal
        date={date}
        existing={existing}
        defaultMeal={defaultMeal}
        onSave={async (savedEntry) => {
          close()
          const unified = {
            ...savedEntry,
            user_id: user?.id || null,
            date,
            d: date
          }
          if (existing) useStore.getState().updateMeal(unified.id, unified)
          else useStore.getState().logMeal(unified)

          const updatedFoods = existing
            ? foods.map(f => f.id === unified.id ? unified : f)
            : [...foods.filter(f => f.id !== unified.id), unified]
          setFoods(updatedFoods)
          saveToLocalStorage(date, updatedFoods, water, cardio, strength)

          if (user) {
            await api('/api/nutrition/food/save', { method: 'POST', body: JSON.stringify(unified) }).catch(() => {})
          }
          toast(existing ? t('Food entry updated') : t('Food entry saved'))
        }}
        onSaveBatch={async (batchEntries) => {
          close()
          if (!Array.isArray(batchEntries) || batchEntries.length === 0) return
          const unifiedList = batchEntries.map(savedEntry => ({
            ...savedEntry,
            id: savedEntry.id || 'food_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
            user_id: user?.id || null,
            type: savedEntry.meal_type || defaultMeal,
            name: savedEntry.food_name || savedEntry.name,
            calories: Number(savedEntry.energy_kcal || savedEntry.calories) || 0,
            protein: Number(savedEntry.protein_g || savedEntry.protein) || 0,
            carbs: Number(savedEntry.carb_g || savedEntry.carbs) || 0,
            fat: Number(savedEntry.fat_g || savedEntry.fat) || 0,
            date,
            d: date,
            created_at: savedEntry.created_at || new Date().toISOString()
          }))
          unifiedList.forEach(u => useStore.getState().logMeal(u))
          const updatedFoods = [...foods, ...unifiedList]
          setFoods(updatedFoods)
          saveToLocalStorage(date, updatedFoods, water, cardio, strength)
          if (user) {
            await api('/api/nutrition/food/save-batch', { method: 'POST', body: JSON.stringify({ entries: unifiedList, date }) }).catch(() => {})
          }
          toast(t('{0} food items saved to meal', unifiedList.length))
        }}
      />
    ))
  }

  const handleDeleteFood = (food) => {
    confirmSheet({
      title: t('Delete Food Entry?'),
      message: t('Delete "{0}" from {1}?', food.food_name || food.name, food.meal_type || 'meal'),
      confirmText: t('Delete'),
      danger: true,
      onConfirm: async () => {
        const prevFoods = [...foods]
        useStore.getState().deleteMeal(food.id)
        const updatedFoods = foods.filter(f => f.id !== food.id)
        setFoods(updatedFoods)
        saveToLocalStorage(date, updatedFoods, water, cardio, strength)
        if (user) {
          try {
            const res = await api('/api/nutrition/food/delete', { method: 'POST', body: JSON.stringify({ id: food.id }) })
            if (res && res.ok === false) {
              setFoods(prevFoods)
              saveToLocalStorage(date, prevFoods, water, cardio, strength)
              toast(t('Failed to delete on server.'))
              return
            }
          } catch (e) {
            setFoods(prevFoods)
            toast(t('Failed to delete: {0}', e.message))
            return
          }
        }
        toast(t('Food entry deleted'))
      }
    })
  }

  const handleOpenRepeatMealModal = (defaultMealType = 'breakfast') => {
    openSheet(close => (
      <RepeatPreviousMealModal
        defaultMealType={defaultMealType}
        onSaveBatch={async (newEntries) => {
          const unifiedList = newEntries.map(e => ({
            id: 'food_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
            user_id: user?.id || null,
            meal_type: e.meal_type || defaultMealType,
            type: e.meal_type || defaultMealType,
            food_name: e.food_name || e.name,
            name: e.food_name || e.name,
            serving_quantity: Number(e.serving_quantity || e.qty) || 1,
            serving_unit: e.serving_unit || e.unit || 'g',
            energy_kcal: Number(e.energy_kcal || e.calories) || 0,
            calories: Number(e.energy_kcal || e.calories) || 0,
            protein_g: Number(e.protein_g || e.protein) || 0,
            carb_g: Number(e.carb_g || e.carbs) || 0,
            fat_g: Number(e.fat_g || e.fat) || 0,
            notes: e.notes || null,
            date,
            d: date,
            created_at: new Date().toISOString()
          }))
          unifiedList.forEach(u => useStore.getState().logMeal(u))
          const updatedFoods = [...foods, ...unifiedList]
          setFoods(updatedFoods)
          saveToLocalStorage(date, updatedFoods, water, cardio, strength)
          if (user) {
            await api('/api/nutrition/food/save-batch', { method: 'POST', body: JSON.stringify({ entries: unifiedList, date }) }).catch(() => {})
          }
          toast(t('Added {0} items from previous meal', unifiedList.length))
        }}
        close={close}
        toast={toast}
      />
    ))
  }

  const handleOpenSaveAsMyMeal = (defaultMealType = 'breakfast') => {
    const mealFoods = foods.filter(f => !f.is_example && (f.meal_type === defaultMealType || f.type === defaultMealType))
    openSheet(close => (
      <SaveAsMyMealModal
        defaultMealType={defaultMealType}
        currentFoods={mealFoods.length > 0 ? mealFoods : foods.filter(f => !f.is_example)}
        onSaved={() => toast(t('Meal template saved'))}
        close={close}
        toast={toast}
      />
    ))
  }

  const handleOpenRecipeBuilder = () => {
    openSheet(close => (
      <RawRecipeBuilderModal
        onLogRecipePortion={async (portionEntry) => {
          const unified = {
            id: 'food_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
            user_id: user?.id || null,
            meal_type: portionEntry.meal_type || 'lunch',
            type: portionEntry.meal_type || 'lunch',
            food_name: portionEntry.food_name,
            name: portionEntry.food_name,
            serving_quantity: portionEntry.serving_quantity || 1,
            serving_unit: portionEntry.serving_unit || 'serving',
            energy_kcal: Number(portionEntry.energy_kcal) || 0,
            calories: Number(portionEntry.energy_kcal) || 0,
            protein_g: Number(portionEntry.protein_g) || 0,
            carb_g: Number(portionEntry.carb_g) || 0,
            fat_g: Number(portionEntry.fat_g) || 0,
            notes: portionEntry.notes || null,
            date,
            d: date,
            created_at: new Date().toISOString()
          }
          useStore.getState().logMeal(unified)
          const updatedFoods = [...foods, unified]
          setFoods(updatedFoods)
          saveToLocalStorage(date, updatedFoods, water, cardio, strength)
          if (user) {
            await api('/api/nutrition/food/save', { method: 'POST', body: JSON.stringify(unified) }).catch(() => {})
          }
        }}
        close={close}
        toast={toast}
      />
    ))
  }

  const handleOpenAddDietPdf = () => {
    openSheet(close => (
      <AddDietPlanPdfModal
        onPlanSaved={() => {
          loadDayData(date)
          setChildRefreshKey(k => k + 1)
        }}
        close={close}
        toast={toast}
      />
    ))
  }

  const handleOpenCheatMeal = () => {
    openSheet(close => (
      <CheatMealModal
        onLogged={() => loadDayData(date)}
        close={close}
        toast={toast}
      />
    ))
  }

  // Cardio Handlers
  const handleDeleteCardio = (session) => {
    confirmSheet({
      title: t('Delete Cardio Session?'),
      message: t('Delete {0} session from your activity history?', session.activity_type || session.activity || 'cardio'),
      confirmText: t('Delete'),
      danger: true,
      onConfirm: async () => {
        useStore.getState().deleteCardio(session.id)
        setCardio(prev => prev.filter(c => c.id !== session.id))
        const updated = allCardioForDay.filter(c => c.id !== session.id)
        saveToLocalStorage(date, foods, water, updated, strength)
        if (user) {
          await api('/api/nutrition/cardio/delete', { method: 'POST', body: JSON.stringify({ id: session.id }) }).catch(() => {})
        }
        toast(t('Cardio session deleted'))
      }
    })
  }

  // Strength Handlers
  const handleViewWorkoutSummary = (w) => {
    useUI.getState().openSheet(c => (
      <FinishSummary w={w} prs={w.prs || []} close={c} />
    ), { kind: 'center', locked: true, className: 'finish-summary-modal' })
  }

  const handlePromptResetWorkout = (w) => {
    const groupName = w.name || t('Strength Workout')
    confirmSheet({
      title: t('Reset Completed Workout?'),
      message: t('You are about to reset today’s completed {0} workout. Its current completed status and exercise entries will be cleared so you can start fresh.', groupName),
      confirmText: t('Reset & Start Fresh'),
      cancelText: t('Cancel'),
      danger: true,
      onConfirm: async () => {
        setResettingWorkoutId(w.id)
        try {
          const res = await useStore.getState().resetCompletedWorkout(w.id)
          if (res.ok) {
            useUI.getState().toast(t('Fresh workout started: {0}', groupName))
            loadDayData(date)
            nav('/workout')
          } else {
            useUI.getState().toast(res.error || t('Failed to reset workout'))
          }
        } catch (err) {
          useUI.getState().toast(err.message || t('Error resetting workout'))
        } finally {
          setResettingWorkoutId(null)
        }
      }
    })
  }

  const handleOpenStrengthModal = (existing = null) => {
    openSheet(close => (
      <StrengthFormModal
        date={date}
        existing={existing}
        onSave={async (savedEntry) => {
          close()
          const updatedStrength = existing
            ? strength.map(s => s.id === savedEntry.id ? savedEntry : s)
            : [...strength, savedEntry]
          setStrength(updatedStrength)
          saveToLocalStorage(date, foods, water, cardio, updatedStrength)
          if (user) {
            await api('/api/nutrition/strength/save', { method: 'POST', body: JSON.stringify({ ...savedEntry, date }) }).catch(() => {})
          }
          toast(existing ? t('Exercise updated') : t('Exercise recorded'))
        }}
      />
    ))
  }

  const handleDeleteStrength = (exercise) => {
    confirmSheet({
      title: t('Delete Strength Entry?'),
      message: t('Delete {0} exercise entry?', exercise.exercise_name),
      confirmText: t('Delete'),
      danger: true,
      onConfirm: async () => {
        const updatedStrength = strength.filter(s => s.id !== exercise.id)
        setStrength(updatedStrength)
        saveToLocalStorage(date, foods, water, cardio, updatedStrength)
        if (user) {
          await api('/api/nutrition/strength/delete', { method: 'POST', body: JSON.stringify({ id: exercise.id }) }).catch(() => {})
        }
        toast(t('Strength exercise deleted'))
      }
    })
  }

  return (
    <div
      className="narrow"
      style={{
        maxWidth: 920,
        margin: '0 auto',
        padding: '12px 12px calc(env(safe-area-inset-bottom, 16px) + 84px)',
        color: '#F5F5F5'
      }}
    >
      {/* Top Monochrome IRONX Health Logs Header with Global Refresh Icon */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14 }}>
        <div>
          <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: '0.12em', color: '#A1A1AA', textTransform: 'uppercase' }}>
            IRONX
          </div>
          <h1 style={{ fontSize: 24, fontWeight: 800, margin: '2px 0 0', letterSpacing: '-0.025em', color: '#FFFFFF' }}>
            {t('Daily Health Log')}
          </h1>
          <div style={{ fontSize: 12, color: '#A1A1AA', marginTop: 2 }}>
            {lastRefreshedAt ? `${t('Synced at')} ${lastRefreshedAt} · ` : ''}
            {userCalorieTarget.toLocaleString()} kcal {t('target')}
          </div>
        </div>

        {/* Global Refresh Icon + Expert Report Shortcut + Settings */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            onClick={handleGlobalRefresh}
            disabled={refreshing}
            aria-label={t('Refresh Health Logs')}
            title={t('Refresh Health Logs')}
            style={{
              width: 40,
              height: 40,
              borderRadius: '50%',
              background: '#1C1C20',
              border: '1px solid #303036',
              color: '#F5F5F5',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: refreshing ? 'wait' : 'pointer'
            }}
          >
            <span className={refreshing ? 'ironx-spin' : ''} style={{ display: 'inline-flex' }}>
              <Icon name="refresh" size={16} />
            </span>
          </button>

          <button
            type="button"
            onClick={() => nav('/settings')}
            aria-label={t('Settings')}
            title={t('Settings')}
            style={{
              width: 40,
              height: 40,
              borderRadius: '50%',
              background: '#1C1C20',
              border: '1px solid #303036',
              color: '#F5F5F5',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer'
            }}
          >
            <Icon name="gear" size={16} />
          </button>
        </div>
      </div>

      {refreshError && (
        <div style={{
          background: 'rgba(239, 68, 68, 0.1)',
          border: '1px solid rgba(239, 68, 68, 0.28)',
          color: '#EF4444',
          borderRadius: 12,
          padding: '10px 14px',
          fontSize: 12,
          marginBottom: 12,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 10
        }}>
          <span>{refreshError}</span>
          <button type="button" onClick={handleGlobalRefresh} style={{ fontWeight: 700, textDecoration: 'underline', color: '#FFFFFF' }}>
            {t('Retry')}
          </button>
        </div>
      )}

      {/* Compact Date Strip */}
      <div className="card" style={{ background: '#1C1C20', border: '1px solid #303036', borderRadius: 14, padding: '10px 12px', marginBottom: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              onClick={() => changeDate(-1)}
              aria-label={t('Previous day')}
              style={{ width: 34, height: 34, borderRadius: 10, background: '#242429', border: '1px solid #303036', color: '#F5F5F5', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <Icon name="chevronLeft" size={14} />
            </button>
            <input
              type="date"
              value={date}
              onChange={e => e.target.value && setDate(e.target.value)}
              style={{
                background: '#242429',
                border: '1px solid #303036',
                borderRadius: 10,
                padding: '6px 10px',
                fontSize: 13,
                fontWeight: 700,
                color: '#FFFFFF'
              }}
            />
            <button
              type="button"
              onClick={() => changeDate(1)}
              aria-label={t('Next day')}
              style={{ width: 34, height: 34, borderRadius: 10, background: '#242429', border: '1px solid #303036', color: '#F5F5F5', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <Icon name="chevronRight" size={14} />
            </button>
          </div>

          {date !== todayISO() ? (
            <button
              type="button"
              onClick={() => setDate(todayISO())}
              style={{ background: '#F5F5F5', color: '#09090B', borderRadius: 9999, padding: '6px 12px', fontSize: 12, fontWeight: 800 }}
            >
              {t('Today')}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => scrollToSlide(4)}
              style={{ background: '#242429', color: '#F5F5F5', border: '1px solid #303036', borderRadius: 9999, padding: '6px 12px', fontSize: 11, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 5 }}
            >
              <Icon name="download" size={12} />
              <span>{t('Expert Report')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Swipe Section Indicator Pills */}
      <div
        role="tablist"
        aria-label={t('Health Logs sections')}
        onTouchStart={e => e.stopPropagation()}
        style={{
          display: 'flex',
          gap: 6,
          overflowX: 'auto',
          paddingBottom: 6,
          marginBottom: 8,
          scrollbarWidth: 'none'
        }}
      >
        {SWIPE_SECTIONS.map((sec, idx) => {
          const isActive = activeSlide === idx
          return (
            <button
              key={sec.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => scrollToSlide(idx)}
              style={{
                flex: '0 0 auto',
                minHeight: 36,
                padding: '6px 13px',
                borderRadius: 9999,
                fontSize: 12,
                fontWeight: 700,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                background: isActive ? '#F5F5F5' : '#1C1C20',
                color: isActive ? '#09090B' : '#A1A1AA',
                border: isActive ? '1px solid #F5F5F5' : '1px solid #303036',
                cursor: 'pointer',
                transition: 'all 0.15s ease'
              }}
            >
              <Icon name={sec.icon} size={13} />
              <span>{t(sec.label)}</span>
            </button>
          )
        })}
      </div>

      {/* Swipe Progress Dots */}
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 6, marginBottom: 12 }}>
        {SWIPE_SECTIONS.map((sec, idx) => (
          <button
            key={sec.id}
            type="button"
            aria-label={t('Go to {0}', t(sec.label))}
            onClick={() => scrollToSlide(idx)}
            style={{
              width: activeSlide === idx ? 18 : 6,
              height: 6,
              borderRadius: 9999,
              background: activeSlide === idx ? '#F5F5F5' : '#303036',
              border: 'none',
              padding: 0,
              transition: 'all 0.2s ease'
            }}
          />
        ))}
        <span style={{ fontSize: 10, color: '#9CA3AF', marginLeft: 6 }}>
          {t('Swipe left / right')}
        </span>
      </div>

      {/* Horizontal Swipeable Sections Container */}
      <div
        ref={swipeTrackRef}
        onScroll={handleTrackScroll}
        className="health-swipe-track"
        style={{ gap: 0 }}
      >
        {/* SLIDE 0: MEALS & WATER */}
        <section className="health-swipe-slide" aria-label={t('Meals & Water')} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Daily Calorie Goal Card (Monochrome IRONX Home matching) */}
          <div className="card" style={{ background: '#1C1C20', border: '1px solid #303036', borderRadius: 16, padding: '16px 18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: '#A1A1AA', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    {t('Daily Calorie Goal')}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingCalorieGoal(userCalorieTarget)
                      setIsEditingGoal(v => !v)
                    }}
                    style={{
                      background: '#242429',
                      border: '1px solid #303036',
                      borderRadius: 6,
                      padding: '2px 8px',
                      fontSize: 11,
                      fontWeight: 600,
                      color: '#F5F5F5',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4
                    }}
                    aria-label={t('Edit Daily Calorie Goal')}
                  >
                    <Icon name="pencil" size={11} />
                    <span>{isEditingGoal ? t('Cancel') : t('Edit')}</span>
                  </button>
                </div>

                <div style={{ fontSize: 26, fontWeight: 800, marginTop: 6, color: '#FFFFFF', fontVariantNumeric: 'tabular-nums' }}>
                  {totals.food_calories > 0 ? (
                    <>
                      {`${totals.food_calories.toLocaleString()} `}<span style={{ fontSize: 14, fontWeight: 500, color: '#A1A1AA' }}>{`/ ${userCalorieTarget.toLocaleString()} kcal`}</span>
                    </>
                  ) : (
                    <>
                      {userCalorieTarget.toLocaleString()} <span style={{ fontSize: 14, fontWeight: 500, color: '#A1A1AA' }}>kcal</span>
                    </>
                  )}
                </div>
              </div>

              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 14, fontWeight: 800, color: '#FFFFFF', fontVariantNumeric: 'tabular-nums' }}>
                  {`${Math.max(0, userCalorieTarget - totals.food_calories).toLocaleString()} kcal`}
                </div>
                <div style={{ fontSize: 11, color: '#A1A1AA' }}>
                  {t('Remaining')}
                </div>
              </div>
            </div>

            {isEditingGoal && (
              <div style={{ background: '#111114', border: '1px solid #303036', borderRadius: 12, padding: '12px', marginTop: 8, marginBottom: 10 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' }}>
                  <input
                    type="number"
                    min="500"
                    max="10000"
                    step="10"
                    value={editingCalorieGoal}
                    onChange={e => setEditingCalorieGoal(e.target.value)}
                    style={{ flex: 1, minWidth: 110, background: '#242429', color: '#FFFFFF', border: '1px solid #414149', borderRadius: 8, padding: '8px 10px', fontSize: 15, fontWeight: 700 }}
                  />
                  <button
                    type="button"
                    disabled={savingGoal}
                    onClick={handleSaveDailyCalorieGoal}
                    style={{ background: '#F5F5F5', color: '#09090B', borderRadius: 8, padding: '8px 14px', fontSize: 12, fontWeight: 800 }}
                  >
                    {savingGoal ? t('Saving...') : t('Save')}
                  </button>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {[1800, 1900, 2000, 2200, 2500].map(pVal => (
                    <button
                      key={pVal}
                      type="button"
                      onClick={() => setEditingCalorieGoal(pVal)}
                      style={{
                        background: Number(editingCalorieGoal) === pVal ? '#F5F5F5' : '#242429',
                        color: Number(editingCalorieGoal) === pVal ? '#09090B' : '#F5F5F5',
                        border: '1px solid #303036',
                        borderRadius: 9999,
                        padding: '3px 9px',
                        fontSize: 11,
                        fontWeight: 700
                      }}
                    >
                      {pVal.toLocaleString()} kcal
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Monochrome Bar */}
            <div style={{ height: 6, background: '#2E2E36', borderRadius: 9999, overflow: 'hidden', margin: '10px 0 12px' }}>
              <div style={{
                height: '100%',
                width: `${Math.min(100, Math.round((totals.food_calories / (userCalorieTarget || 2000)) * 100))}%`,
                background: '#F5F5F5',
                borderRadius: 9999,
                transition: 'width 0.25s ease'
              }} />
            </div>

            {/* 4-column Macros */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6, paddingTop: 10, borderTop: '1px solid #303036', textAlign: 'center' }}>
              <div>
                <div style={{ fontSize: 10, fontWeight: 700, color: '#9CA3AF', textTransform: 'uppercase' }}>{t('Protein')}</div>
                <div style={{ fontSize: 13, fontWeight: 800, color: '#FFFFFF', marginTop: 2 }}>{totals.food_protein}g</div>
                <div style={{ fontSize: 10, color: '#9CA3AF' }}>/ {canonicalGoals?.protein_target_g || 140}g</div>
              </div>
              <div>
                <div style={{ fontSize: 10, fontWeight: 700, color: '#9CA3AF', textTransform: 'uppercase' }}>{t('Carbs')}</div>
                <div style={{ fontSize: 13, fontWeight: 800, color: '#FFFFFF', marginTop: 2 }}>{totals.food_carbs}g</div>
                <div style={{ fontSize: 10, color: '#9CA3AF' }}>/ {canonicalGoals?.carb_target_g || 220}g</div>
              </div>
              <div>
                <div style={{ fontSize: 10, fontWeight: 700, color: '#9CA3AF', textTransform: 'uppercase' }}>{t('Fat')}</div>
                <div style={{ fontSize: 13, fontWeight: 800, color: '#FFFFFF', marginTop: 2 }}>{totals.food_fat}g</div>
                <div style={{ fontSize: 10, color: '#9CA3AF' }}>/ {canonicalGoals?.fat_target_g || 65}g</div>
              </div>
              <div>
                <div style={{ fontSize: 10, fontWeight: 700, color: '#9CA3AF', textTransform: 'uppercase' }}>{t('Fiber')}</div>
                <div style={{ fontSize: 13, fontWeight: 800, color: '#FFFFFF', marginTop: 2 }}>{totals.food_fibre || 0}g</div>
                <div style={{ fontSize: 10, color: '#9CA3AF' }}>/ {canonicalGoals?.fibre_target_g || 28}g</div>
              </div>
            </div>
          </div>

          {/* Improved Today's Meal Tracker (Fast Optimistic Done / Not Done) */}
          <div className="card" style={{ background: '#1C1C20', border: '1px solid #303036', borderRadius: 16, padding: '16px' }}>
            <DailyMealTracker
              key={`dmt_${date}_${childRefreshKey}`}
              date={date}
              onOpenAddPdf={handleOpenAddDietPdf}
              onOpenCheatMeal={handleOpenCheatMeal}
              onMealStatusChanged={() => loadDayData(date)}
              toast={toast}
            />
          </div>

          {/* Recorded Meal Food Items */}
          <div className="card" style={{ background: '#1C1C20', border: '1px solid #303036', borderRadius: 16, padding: '16px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
              <h2 style={{ fontSize: 16, fontWeight: 800, margin: 0, color: '#F5F5F5' }}>
                {t('Logged Food Entries')} ({foods.filter(f => !f.is_example).length})
              </h2>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => handleOpenFoodModal()}
                  style={{ background: '#F5F5F5', color: '#09090B', borderRadius: 9999, padding: '6px 12px', fontSize: 12, fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                >
                  <Icon name="plus" size={12} /> {t('Add Food')}
                </button>
                <button
                  type="button"
                  onClick={() => handleOpenRepeatMealModal()}
                  style={{ background: '#242429', color: '#F5F5F5', border: '1px solid #303036', borderRadius: 9999, padding: '6px 10px', fontSize: 11, fontWeight: 700 }}
                >
                  {t('Repeat Meal')}
                </button>
                <button
                  type="button"
                  onClick={handleOpenRecipeBuilder}
                  style={{ background: '#242429', color: '#F5F5F5', border: '1px solid #303036', borderRadius: 9999, padding: '6px 10px', fontSize: 11, fontWeight: 700 }}
                >
                  {t('Recipe')}
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {MEAL_TYPES.map(meal => {
                const mealFoods = foods.filter(f => !f.is_example && (f.meal_type === meal.id || f.type === meal.id))
                const mealCals = Math.round(mealFoods.reduce((acc, f) => acc + (Number(f.energy_kcal) || Number(f.calories) || 0), 0))
                return (
                  <div key={meal.id} style={{ background: '#242429', border: '1px solid #303036', borderRadius: 12, padding: '12px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: mealFoods.length ? 8 : 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Icon name={meal.icon} size={15} />
                        <strong style={{ fontSize: 14, color: '#F5F5F5' }}>{t(meal.label)}</strong>
                        {mealCals > 0 && <span style={{ fontSize: 12, color: '#A1A1AA' }}>· {mealCals} kcal</span>}
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          type="button"
                          onClick={() => handleOpenSaveAsMyMeal(meal.id)}
                          aria-label={t('Save {0}', meal.label)}
                          style={{ width: 28, height: 28, borderRadius: 8, background: '#1C1C20', border: '1px solid #303036', color: '#A1A1AA', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                        >
                          <Icon name="bookmark" size={12} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenFoodModal(null, meal.id)}
                          aria-label={t('Add food to {0}', meal.label)}
                          style={{ width: 28, height: 28, borderRadius: 8, background: '#F5F5F5', color: '#09090B', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                        >
                          <Icon name="plus" size={12} />
                        </button>
                      </div>
                    </div>

                    {mealFoods.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {mealFoods.map(f => (
                          <div key={f.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, background: '#111114', padding: '8px 10px', borderRadius: 8 }}>
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div style={{ fontSize: 13, fontWeight: 700, color: '#F5F5F5' }}>{f.food_name || f.name}</div>
                              <div style={{ fontSize: 11, color: '#A1A1AA' }}>
                                {f.serving_quantity || f.qty} {f.serving_unit || f.unit || 'g'}
                                {Number(f.energy_kcal || f.calories) > 0 ? ` · ${Math.round(f.energy_kcal || f.calories)} kcal` : ''}
                              </div>
                            </div>
                            <div style={{ display: 'flex', gap: 4 }}>
                              <button type="button" onClick={() => handleOpenFoodModal(f, meal.id)} aria-label={t('Edit food')} style={{ width: 28, height: 28, borderRadius: 6, background: '#242429', color: '#F5F5F5', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                                <Icon name="pencil" size={12} />
                              </button>
                              <button type="button" onClick={() => handleDeleteFood(f)} aria-label={t('Delete food')} style={{ width: 28, height: 28, borderRadius: 6, background: 'rgba(239,68,68,0.1)', color: '#EF4444', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                                <Icon name="trash" size={12} />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>

          {/* Water Intake Card (Monochrome + Historical Intake) */}
          <div className="card" style={{ background: '#1C1C20', border: '1px solid #303036', borderRadius: 16, padding: '16px 18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <div style={{ width: 32, height: 32, borderRadius: 8, background: '#242429', border: '1px solid #303036', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#F5F5F5' }}>
                  <Icon name="cup" size={16} />
                </div>
                <h2 style={{ fontSize: 16, fontWeight: 800, margin: 0, color: '#F5F5F5' }}>{t('Water Intake')}</h2>
              </div>

              {editingWaterGoal ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <input
                    type="number"
                    step="0.1"
                    min="0.5"
                    max="10"
                    value={waterGoalDraft}
                    onChange={e => setWaterGoalDraft(e.target.value)}
                    style={{ width: 64, padding: '4px 6px', borderRadius: 6, fontSize: 13 }}
                  />
                  <span style={{ fontSize: 12, color: '#A1A1AA' }}>L</span>
                  <button type="button" onClick={() => handleSaveWaterGoal(waterGoalDraft)} style={{ background: '#F5F5F5', color: '#09090B', padding: '4px 8px', borderRadius: 6, fontSize: 11, fontWeight: 800 }}>
                    <Icon name="check" size={12} />
                  </button>
                  <button type="button" onClick={() => setEditingWaterGoal(false)} style={{ background: '#242429', color: '#A1A1AA', padding: '4px 8px', borderRadius: 6, fontSize: 11 }}>
                    <Icon name="xmark" size={12} />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setEditingWaterGoal(true)}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#A1A1AA', background: '#242429', border: '1px solid #303036', padding: '4px 10px', borderRadius: 9999 }}
                >
                  <span>{t('Goal')}: <strong style={{ color: '#F5F5F5' }}>{waterGoalL} L</strong></span>
                  <Icon name="pencil" size={11} />
                </button>
              )}
            </div>

            <div style={{ background: '#242429', border: '1px solid #303036', borderRadius: 12, padding: '12px', marginBottom: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
                <div>
                  <span style={{ fontSize: 22, fontWeight: 800, color: '#FFFFFF', fontVariantNumeric: 'tabular-nums' }}>{totals.water_litres} L</span>
                  <span style={{ fontSize: 12, color: '#A1A1AA', marginLeft: 6 }}>({totals.water_ml} ml)</span>
                </div>
                <span style={{ fontSize: 12, fontWeight: 700, color: '#F5F5F5' }}>
                  {totals.water_litres >= waterGoalL ? `✓ ${t('Goal Reached')}` : `${Math.round((waterGoalL - totals.water_litres) * 100) / 100} L ${t('left')}`}
                </span>
              </div>
              <div style={{ height: 6, borderRadius: 9999, background: '#111114', overflow: 'hidden' }}>
                <div style={{
                  height: '100%',
                  width: `${Math.min(100, Math.round((totals.water_litres / (waterGoalL || 2.5)) * 100))}%`,
                  background: '#F5F5F5',
                  borderRadius: 9999,
                  transition: 'width 0.25s ease'
                }} />
              </div>
            </div>

            {/* Quick Buttons */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
              {[
                { ml: 250, lbl: '+ 250 ml', note: 'Glass' },
                { ml: 500, lbl: '+ 500 ml', note: 'Bottle' },
                { ml: 750, lbl: '+ 750 ml', note: 'Large Bottle' },
                { ml: 1000, lbl: '+ 1,000 ml (1 L)', note: '1L Jug' }
              ].map(b => (
                <button
                  key={b.ml}
                  type="button"
                  onClick={() => handleAddWater(b.ml, b.note)}
                  style={{
                    background: '#242429',
                    border: '1px solid #303036',
                    color: '#F5F5F5',
                    borderRadius: 9999,
                    padding: '6px 12px',
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  {b.lbl}
                </button>
              ))}
            </div>

            {/* Custom Water Input */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginBottom: 12 }}>
              <input
                type="number"
                min="1"
                placeholder={t('Amount')}
                value={customWaterAmount}
                onChange={e => setCustomWaterAmount(e.target.value)}
                style={{ width: 90, padding: '7px 10px', borderRadius: 8, fontSize: 13 }}
              />
              <select
                value={customWaterUnit}
                onChange={e => setCustomWaterUnit(e.target.value)}
                style={{ padding: '7px 10px', borderRadius: 8, fontSize: 13 }}
              >
                <option value="ml">ml</option>
                <option value="L">L</option>
              </select>
              <input
                type="text"
                placeholder={t('Note (optional)')}
                value={customWaterNote}
                onChange={e => setCustomWaterNote(e.target.value)}
                style={{ flex: 1, minWidth: 120, padding: '7px 10px', borderRadius: 8, fontSize: 13 }}
              />
              <button
                type="button"
                onClick={() => {
                  const amt = customWaterUnit === 'L' ? parseFloat(customWaterAmount) * 1000 : parseFloat(customWaterAmount)
                  handleAddWater(amt, customWaterNote)
                }}
                style={{ background: '#F5F5F5', color: '#09090B', borderRadius: 8, padding: '8px 14px', fontSize: 12, fontWeight: 800 }}
              >
                {t('Add Water')}
              </button>
            </div>

            {water.length > 0 && (
              <div style={{ borderTop: '1px solid #303036', paddingTop: 10, marginBottom: 10 }}>
                <div style={{ fontSize: 11, color: '#9CA3AF', fontWeight: 700, textTransform: 'uppercase', marginBottom: 6 }}>
                  {t("Today's Water Entries")} ({water.length})
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {water.map((w, idx) => (
                    <div key={w.id || idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '7px 10px', borderRadius: 8, background: '#242429', border: '1px solid #303036', fontSize: 12 }}>
                      <div>
                        <strong style={{ color: '#FFFFFF' }}>{w.amount_ml} ml</strong> <span style={{ color: '#A1A1AA' }}>({(w.amount_ml / 1000).toFixed(2)} L)</span>
                        {w.notes && <span style={{ marginLeft: 8, color: '#9CA3AF' }}>— {w.notes}</span>}
                      </div>
                      <button type="button" onClick={() => handleDeleteWater(w.id)} aria-label={t('Delete water entry')} style={{ color: '#EF4444', padding: 4 }}>
                        <Icon name="trash" size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Historical Water Intake Strip */}
            {waterHistory.length > 0 && (
              <div style={{ borderTop: '1px solid #303036', paddingTop: 10 }}>
                <div style={{ fontSize: 11, color: '#9CA3AF', fontWeight: 700, textTransform: 'uppercase', marginBottom: 6 }}>
                  {t('Recent Hydration History')}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(95px, 1fr))', gap: 6 }}>
                  {waterHistory.slice(0, 7).map(h => (
                    <div key={h.date} style={{ background: '#111114', border: '1px solid #242429', borderRadius: 8, padding: '6px 8px', textAlign: 'center' }}>
                      <div style={{ fontSize: 10, color: '#9CA3AF' }}>{h.date.slice(5)}</div>
                      <div style={{ fontSize: 13, fontWeight: 700, color: '#F5F5F5' }}>{(Math.round((h.total_ml / 1000) * 100) / 100).toFixed(2)} L</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* SLIDE 1: BODY WEIGHT */}
        <section className="health-swipe-slide" aria-label={t('Body Weight')}>
          <HealthBodyWeightSection
            date={date}
            backendWeightLogs={weightLogs}
            onWeightChanged={() => loadAdaptiveAndMeta(date)}
            toast={toast}
          />
        </section>

        {/* SLIDE 2: GPS CARDIO */}
        <section className="health-swipe-slide" aria-label={t('GPS Cardio')} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Active GPS Session Recovery Banner */}
          {pendingGpsSession && (
            <div style={{ background: '#242429', border: '1px solid #FFFFFF', borderRadius: 14, padding: '12px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 800, color: '#FFFFFF' }}>
                  {t('GPS Session In Progress ({0})', pendingGpsSession.activity || 'Cardio')}
                </div>
                <div style={{ fontSize: 11, color: '#A1A1AA', marginTop: 2 }}>
                  {t('Status: {0} · {1} points recorded', pendingGpsSession.status, (pendingGpsSession.coordinates || []).length)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => gpsCardioTrackerSheet(() => { loadDayData(date); loadAdaptiveAndMeta(); setChildRefreshKey(k => k + 1); })}
                style={{ background: '#FFFFFF', color: '#09090B', borderRadius: 9999, padding: '7px 14px', fontSize: 12, fontWeight: 800, whiteSpace: 'nowrap' }}
              >
                {t('Resume Tracker')}
              </button>
            </div>
          )}

          {/* Cardio Activity Log */}
          <div className="card" style={{ background: '#1C1C20', border: '1px solid #303036', borderRadius: 16, padding: '16px 18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <div style={{ width: 32, height: 32, borderRadius: 8, background: '#242429', border: '1px solid #303036', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#F5F5F5' }}>
                  <Icon name="figureRun" size={16} />
                </div>
                <div>
                  <h2 style={{ fontSize: 16, fontWeight: 800, margin: 0, color: '#F5F5F5' }}>{t('GPS Cardio & Activity Log')}</h2>
                  <div style={{ fontSize: 11, color: '#A1A1AA' }}>{t('Walking, jogging, running & cycling tracked via live browser GPS')}</div>
                </div>
              </div>

              {/* Start Outdoor GPS Session & Manual Entry Controls */}
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => gpsCardioTrackerSheet(() => { loadDayData(date); loadAdaptiveAndMeta(); setChildRefreshKey(k => k + 1); })}
                  style={{ background: '#F5F5F5', color: '#09090B', borderRadius: 9999, padding: '6px 12px', fontSize: 12, fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 5 }}
                >
                  <Icon name="navigation" size={11} /> {t('Start GPS Cardio')}
                </button>
                <button
                  type="button"
                  onClick={() => cardioSheet(null, date, () => { loadDayData(date); loadAdaptiveAndMeta(); })}
                  style={{ background: '#242429', color: '#F5F5F5', border: '1px solid #303036', borderRadius: 9999, padding: '6px 12px', fontSize: 12, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 5 }}
                >
                  <Icon name="plus" size={11} /> {t('Manual Log')}
                </button>
              </div>
            </div>

            {allCardioForDay.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '24px 16px', color: '#9CA3AF', background: '#242429', border: '1px solid #303036', borderRadius: 12 }}>
                <div style={{ fontWeight: 700, color: '#F5F5F5' }}>{t('No cardio sessions recorded today')}</div>
                <div style={{ fontSize: 12, marginTop: 4 }}>{t('Start an outdoor GPS session or add a manual session.')}</div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {allCardioForDay.map(c => {
                  const timeStr = c.created_at ? new Date(c.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''
                  const hasCoords = Array.isArray(c.coordinates) && c.coordinates.length > 0
                  return (
                    <div key={c.id} style={{ background: '#242429', border: '1px solid #303036', borderRadius: 12, padding: '12px 14px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: 15, color: '#FFFFFF', textTransform: 'capitalize' }}>
                            {c.activity_type || c.activity || 'Cardio'}
                          </strong>
                          <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 7px', borderRadius: 6, background: '#111114', border: '1px solid #303036', color: '#A1A1AA' }}>
                            {formatCardioSource(c)}
                          </span>
                          {timeStr && <span style={{ fontSize: 11, color: '#9CA3AF' }}>{date} · {timeStr}</span>}
                        </div>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            type="button"
                            onClick={() => cardioRouteDetailSheet(c)}
                            aria-label={t('View route details')}
                            style={{ height: 28, padding: '0 9px', borderRadius: 6, background: '#1C1C20', border: '1px solid #303036', color: '#F5F5F5', fontSize: 11, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                          >
                            <Icon name="navigation" size={11} /> {t('Details')}
                          </button>
                          <button type="button" onClick={() => cardioSheet(c, date, () => loadDayData(date))} aria-label={t('Edit cardio')} style={{ width: 28, height: 28, borderRadius: 6, background: '#1C1C20', border: '1px solid #303036', color: '#F5F5F5', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                            <Icon name="pencil" size={12} />
                          </button>
                          <button type="button" onClick={() => handleDeleteCardio(c)} aria-label={t('Delete cardio')} style={{ width: 28, height: 28, borderRadius: 6, background: 'rgba(239,68,68,0.1)', color: '#EF4444', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                            <Icon name="trash" size={12} />
                          </button>
                        </div>
                      </div>

                      {hasCoords && (
                        <div style={{ marginBottom: 10, cursor: 'pointer' }} onClick={() => cardioRouteDetailSheet(c)}>
                          <CardioRouteSvg coordinates={c.coordinates} height={96} showGrid={false} />
                        </div>
                      )}

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(75px, 1fr))', gap: 8, fontSize: 12 }}>
                        <div>
                          <div style={{ fontSize: 10, color: '#9CA3AF' }}>{t('Duration')}</div>
                          <strong style={{ color: '#F5F5F5' }}>{c.duration_min} min</strong>
                        </div>
                        <div>
                          <div style={{ fontSize: 10, color: '#9CA3AF' }}>{t('Distance')}</div>
                          <strong style={{ color: '#F5F5F5' }}>{c.distance_km != null ? `${c.distance_km} km` : '—'}</strong>
                        </div>
                        <div>
                          <div style={{ fontSize: 10, color: '#9CA3AF' }}>{t('Avg Speed')}</div>
                          <strong style={{ color: '#F5F5F5' }}>{formatCardioAvgSpeed(c.duration_min, c.distance_km, c.avg_speed_kmh)}</strong>
                        </div>
                        <div>
                          <div style={{ fontSize: 10, color: '#9CA3AF' }}>{t('Pace')}</div>
                          <strong style={{ color: '#F5F5F5' }}>{formatCardioPace(c.duration_min, c.distance_km)}</strong>
                        </div>
                        <div>
                          <div style={{ fontSize: 10, color: '#9CA3AF' }}>{t('Energy (Est.)')}</div>
                          <strong style={{ color: '#F5F5F5' }}>{c.calories_burned != null ? `${c.calories_burned} kcal` : '—'}</strong>
                        </div>
                      </div>
                      {c.notes && <div style={{ fontSize: 11, color: '#9CA3AF', marginTop: 6 }}>{c.notes}</div>}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* Cardio Log History */}
          {allCardioHistory.length > 0 && (
            <div className="card" style={{ background: '#1C1C20', border: '1px solid #303036', borderRadius: 16, padding: '16px 18px' }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#A1A1AA', textTransform: 'uppercase', marginBottom: 10 }}>
                {t('Cardio Log History')}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {allCardioHistory.map(h => (
                  <div key={h.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, background: '#242429', border: '1px solid #303036', borderRadius: 10, padding: '10px 12px' }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <strong style={{ fontSize: 13, color: '#FFFFFF', textTransform: 'capitalize' }}>
                          {h.activity_type || 'Cardio'}
                        </strong>
                        <span style={{ fontSize: 10, padding: '1px 6px', borderRadius: 5, background: '#111114', border: '1px solid #303036', color: '#A1A1AA' }}>
                          {formatCardioSource(h)}
                        </span>
                      </div>
                      <div style={{ fontSize: 11, color: '#A1A1AA', marginTop: 2 }}>
                        {h.date} · {h.duration_min} min · {h.distance_km != null ? `${h.distance_km} km` : 'Distance N/A'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => cardioRouteDetailSheet(h)}
                      style={{ background: '#1C1C20', border: '1px solid #303036', color: '#F5F5F5', padding: '5px 10px', borderRadius: 8, fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap' }}
                    >
                      {Array.isArray(h.coordinates) && h.coordinates.length > 0 ? t('View Route') : t('View')}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* SLIDE 3: STRENGTH WORKOUT LOG */}
        <section className="health-swipe-slide" aria-label={t('Strength Log')} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="card" style={{ background: '#1C1C20', border: '1px solid #303036', borderRadius: 16, padding: '16px 18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <div style={{ width: 32, height: 32, borderRadius: 8, background: '#242429', border: '1px solid #303036', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#F5F5F5' }}>
                  <Icon name="dumbbell" size={16} />
                </div>
                <h2 style={{ fontSize: 16, fontWeight: 800, margin: 0, color: '#F5F5F5' }}>{t('Strength Workout Log')}</h2>
              </div>
              <Button variant="ghost" icon="plus" size="small" onClick={() => handleOpenStrengthModal()} style={{ fontWeight: 700 }}>
                {t('Manual Exercise')}
              </Button>
            </div>

            {S.active && (S.active.d === date || S.active.d === todayISO()) && (
              <div style={{ background: '#242429', borderRadius: 12, padding: '14px 16px', border: '1px solid #303036', marginBottom: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#FFFFFF' }}>{S.active.name || t('Strength Workout')}</h3>
                      <span style={{ background: '#F5F5F5', color: '#09090B', padding: '2px 8px', borderRadius: 9999, fontSize: 11, fontWeight: 700 }}>
                        {t('Fresh Session Ready')}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: '#A1A1AA', marginTop: 4 }}>
                      {S.active.entries?.length || 0} {t('exercises pending')}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => nav('/workout')}
                    style={{ background: '#F5F5F5', color: '#09090B', borderRadius: 9999, padding: '8px 16px', fontWeight: 800, fontSize: 12 }}
                  >
                    {t('Continue Workout')}
                  </button>
                </div>
              </div>
            )}

            {completedWorkoutsForDay.length === 0 && strength.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '24px 16px', color: '#9CA3AF', background: '#242429', borderRadius: 12 }}>
                <div style={{ fontWeight: 700, color: '#F5F5F5' }}>{t('No strength workouts completed today')}</div>
                <div style={{ fontSize: 12, marginTop: 4 }}>{t('Completed workouts sync automatically from Workout tracking.')}</div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {completedWorkoutsForDay.map((w, wIdx) => {
                  const durMin = Math.max(1, Math.round((w.dur || (w.end - w.start) || 0) / 60000))
                  const totalSets = (w.entries || []).reduce((acc, e) => acc + (e.sets ? e.sets.filter(s => s.done).length : 0), 0)
                  const muscleGroups = Array.from(new Set((w.entries || []).map(e => (EXIDX[e.id]?.tg || EXIDX[e.id]?.bp)).filter(Boolean)))
                  return (
                    <div key={w.id || wIdx} style={{ background: '#242429', borderRadius: 12, padding: '14px 16px', border: '1px solid #303036' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#FFFFFF' }}>{w.name || t('Strength Workout')}</h3>
                            <span style={{ background: '#F5F5F5', color: '#09090B', padding: '2px 8px', borderRadius: 9999, fontSize: 11, fontWeight: 700 }}>
                              {t('Completed ✓')}
                            </span>
                            {(w.prs?.length > 0) && (
                              <span style={{ background: '#111114', border: '1px solid #414149', color: '#FFFFFF', padding: '2px 8px', borderRadius: 9999, fontSize: 10, fontWeight: 700 }}>
                                PR × {w.prs.length}
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: 12, color: '#A1A1AA', marginTop: 2 }}>
                            {w.d || date} · {durMin} {t('min')} · {w.entries?.length || 0} {t('exercises')} · {totalSets} {t('sets')}
                            {muscleGroups.length > 0 ? ` · ${muscleGroups.join(', ')}` : ''}
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            onClick={() => handleViewWorkoutSummary(w)}
                            style={{
                              background: '#1C1C20',
                              border: '1px solid #303036',
                              borderRadius: 8,
                              color: '#F5F5F5',
                              padding: '6px 12px',
                              fontSize: 12,
                              fontWeight: 700,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 6
                            }}
                          >
                            <Icon name="chartLine" size={13} />
                            <span>{t('View in Health')}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handlePromptResetWorkout(w)}
                            disabled={resettingWorkoutId === w.id}
                            style={{
                              background: 'rgba(239, 68, 68, 0.10)',
                              border: '1px solid rgba(239, 68, 68, 0.28)',
                              borderRadius: 8,
                              color: '#EF4444',
                              padding: '6px 12px',
                              fontSize: 12,
                              fontWeight: 700,
                              cursor: resettingWorkoutId === w.id ? 'not-allowed' : 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 6
                            }}
                          >
                            <Icon name="reset" size={13} />
                            <span>{resettingWorkoutId === w.id ? t('Resetting...') : t('Reset Completed Workout')}</span>
                          </button>
                        </div>
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {(w.entries || []).map((e, eIdx) => {
                          const exInfo = EXIDX[e.id] || {}
                          const exName = exInfo.n || e.name || e.id
                          const doneSets = (e.sets || []).filter(s => s.done)
                          const maxWeight = Math.max(0, ...doneSets.map(s => Number(s.w) || 0))
                          return (
                            <div key={e.id || eIdx} style={{ background: '#111114', padding: '10px 12px', borderRadius: 8, border: '1px solid #242429' }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                                <div style={{ fontWeight: 700, fontSize: 13, color: '#F5F5F5' }}>{exName}</div>
                                <div style={{ fontSize: 12, fontWeight: 700, color: '#A1A1AA' }}>
                                  {doneSets.length} {t('sets')} {maxWeight > 0 ? `· ${t('Top')} ${maxWeight} kg` : ''}
                                </div>
                              </div>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                {doneSets.map((s, sIdx) => (
                                  <span key={sIdx} style={{ background: '#242429', padding: '2px 8px', borderRadius: 6, fontSize: 11, color: '#A1A1AA' }}>
                                    {t('Set')} {sIdx + 1}: {s.w || 0} kg × {s.r || 0}
                                  </span>
                                ))}
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )
                })}

                {strength.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {strength.map(s => (
                      <div key={s.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#242429', border: '1px solid #303036', borderRadius: 10, padding: '10px 12px', fontSize: 13 }}>
                        <div>
                          <strong style={{ color: '#F5F5F5' }}>{s.exercise_name}</strong>
                          <span style={{ fontSize: 11, color: '#A1A1AA', marginLeft: 8 }}>
                            {s.muscle_group || 'Strength'} · {s.sets || '-'} sets × {s.reps || '-'} {s.weight_kg != null ? `@ ${s.weight_kg} kg` : ''}
                          </span>
                        </div>
                        <button type="button" onClick={() => handleDeleteStrength(s)} aria-label={t('Delete strength exercise')} style={{ color: '#EF4444' }}>
                          <Icon name="trash" size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Recent Workout History Card */}
          {recentWorkoutHistory.length > 0 && (
            <div className="card" style={{ background: '#1C1C20', border: '1px solid #303036', borderRadius: 16, padding: '16px 18px' }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#A1A1AA', textTransform: 'uppercase', marginBottom: 10 }}>
                {t('Recent Strength Sessions History')}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {recentWorkoutHistory.map((hw, i) => {
                  const durMin = Math.max(1, Math.round((hw.dur || (hw.end - hw.start) || 0) / 60000))
                  return (
                    <div key={hw.id || i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#242429', border: '1px solid #303036', borderRadius: 10, padding: '10px 12px' }}>
                      <div>
                        <strong style={{ fontSize: 13, color: '#FFFFFF' }}>{hw.name || t('Strength Session')}</strong>
                        <div style={{ fontSize: 11, color: '#A1A1AA' }}>
                          {hw.d || hw.date} · {durMin} min · {(hw.entries || []).length} {t('exercises')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleViewWorkoutSummary(hw)}
                        style={{ background: '#1C1C20', border: '1px solid #303036', color: '#F5F5F5', padding: '5px 10px', borderRadius: 8, fontSize: 11, fontWeight: 700 }}
                      >
                        {t('View')}
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </section>

        {/* SLIDE 4: EXPERT DAILY REPORT PDF */}
        <section className="health-swipe-slide" aria-label={t('Expert Daily Report')}>
          <ExpertDailyReportSection
            reportData={expertReportData}
            openSheet={openSheet}
            toast={toast}
          />
        </section>
      </div>
    </div>
  )
}
