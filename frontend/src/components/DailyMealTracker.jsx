import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { useStore } from '../store/useStore.js'
import Icon from './Icon.jsx'
import { api } from '../lib/api.js'
import { t } from '../lib/i18n.js'
import { todayISO } from '../lib/format.js'

const MEAL_CONFIG = [
  { id: 'breakfast', label: 'Breakfast', icon: 'sun' },
  { id: 'lunch', label: 'Lunch', icon: 'sun' },
  { id: 'snacks', label: 'Snacks', icon: 'apple' },
  { id: 'dinner', label: 'Dinner', icon: 'moon' }
]

export default function DailyMealTracker({
  date = todayISO(),
  onOpenAddPdf,
  onOpenCheatMeal,
  onMealStatusChanged,
  toast
}) {
  const [dailyPlan, setDailyPlan] = useState(null)
  const [comparison, setComparison] = useState(null)
  const [actualConsumed, setActualConsumed] = useState([])
  const [activePlanName, setActivePlanName] = useState('')
  const [inFlightMeals, setInFlightMeals] = useState({})
  const inFlightRef = useRef(new Set())
  const mountedRef = useRef(true)

  const hookS = useStore(s => s.S)
  const S = (typeof window === 'undefined' && useStore.getState().S) ? useStore.getState().S : hookS
  const storeCalorieTarget = Number(S?.nutritionTargets?.calorie || S?.nutritionTargets?.calories) || 2000

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  // Load today's planned and actual meals silently without blocking UI
  const loadDailyData = useCallback(async ({ includePlanName = false } = {}) => {
    try {
      const reqs = [api(`/api/nutrition/daily-plan?date=${date}`)]
      if (includePlanName) {
        reqs.push(api('/api/nutrition/plans'))
      }
      const [res, plansRes] = await Promise.all(reqs)
      if (!mountedRef.current) return

      if (res?.ok) {
        setDailyPlan(res.dailyPlan)
        setComparison(res.comparison)
        setActualConsumed(res.actualConsumed || [])
        if (res.comparison?.goals?.calories) {
          useStore.getState().setCalorieTarget(res.comparison.goals.calories)
        }
      }

      if (plansRes?.ok && Array.isArray(plansRes.plans)) {
        const active = plansRes.plans.find(p => p.is_active)
        if (active) setActivePlanName(active.name)
      }
    } catch (err) {
      // Fail gracefully in offline / local test mode
    }
  }, [date])

  useEffect(() => {
    loadDailyData({ includePlanName: true })
  }, [loadDailyData])

  // Optimistic toggle with duplicate-request protection (Not Done <-> Completed)
  const handleToggleStatus = async (mealType, currentStatus) => {
    if (inFlightRef.current.has(mealType)) return
    const nextStatus = currentStatus === 'completed' ? 'not_done' : 'completed'

    // Snapshot previous state for atomic rollback on failure
    const prevPlan = dailyPlan
    const prevActual = actualConsumed
    const prevComp = comparison

    inFlightRef.current.add(mealType)
    setInFlightMeals(prev => ({ ...prev, [mealType]: true }))

    // Apply immediate optimistic update to status + consumed logs + totals
    const plannedForMeal = (dailyPlan?.meals?.[mealType] || []).filter(item => !item.removed)
    const nowIso = new Date().toISOString()

    setDailyPlan(prev => {
      const base = prev || { meals: {}, status: {} }
      return {
        ...base,
        status: {
          ...(base.status || {}),
          [mealType]: nextStatus
        }
      }
    })

    let nextActual = [...actualConsumed]
    if (nextStatus === 'completed') {
      const existingIds = new Set(nextActual.map(x => x.id))
      for (const item of plannedForMeal) {
        const cid = `cmeal_${item.id}_${date}`
        if (!existingIds.has(cid)) {
          nextActual.push({
            id: cid,
            meal_type: mealType,
            food_name: item.food_name,
            serving_quantity: item.serving_quantity,
            serving_unit: item.serving_unit,
            energy_kcal: Number(item.energy_kcal) || 0,
            protein_g: Number(item.protein_g) || 0,
            carb_g: Number(item.carb_g) || 0,
            fat_g: Number(item.fat_g) || 0,
            fibre_g: Number(item.fibre_g) || 0,
            created_at: nowIso
          })
        }
      }
    } else {
      const removeIds = new Set(plannedForMeal.map(item => `cmeal_${item.id}_${date}`))
      nextActual = nextActual.filter(x => !removeIds.has(x.id))
    }
    setActualConsumed(nextActual)

    // Optimistically recompute consumed totals
    const sumConsumed = nextActual.reduce((acc, c) => ({
      calories: acc.calories + (Number(c.energy_kcal || c.calories) || 0),
      protein: acc.protein + (Number(c.protein_g || c.protein) || 0),
      carbs: acc.carbs + (Number(c.carb_g || c.carb || c.carbs) || 0),
      fat: acc.fat + (Number(c.fat_g || c.fat) || 0),
      fiber: acc.fiber + (Number(c.fibre_g || c.fibre) || 0)
    }), { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 })

    setComparison(prev => {
      if (!prev) return prev
      const goals = prev.goals || { calories: storeCalorieTarget, protein: 140, carbs: 220, fat: 60, fiber: 28 }
      return {
        ...prev,
        consumed: {
          calories: Math.round(sumConsumed.calories),
          protein: Math.round(sumConsumed.protein * 10) / 10,
          carbs: Math.round(sumConsumed.carbs * 10) / 10,
          fat: Math.round(sumConsumed.fat * 10) / 10,
          fiber: Math.round(sumConsumed.fiber * 10) / 10
        },
        remaining: {
          calories: Math.max(0, Math.round((goals.calories || storeCalorieTarget) - sumConsumed.calories)),
          protein: Math.max(0, Math.round(((goals.protein || 140) - sumConsumed.protein) * 10) / 10),
          carbs: Math.max(0, Math.round(((goals.carbs || 220) - sumConsumed.carbs) * 10) / 10),
          fat: Math.max(0, Math.round(((goals.fat || 60) - sumConsumed.fat) * 10) / 10),
          fiber: Math.max(0, Math.round(((goals.fiber || 28) - sumConsumed.fiber) * 10) / 10)
        }
      }
    })

    try {
      const res = await api('/api/nutrition/daily-plan/toggle-status', {
        method: 'POST',
        body: { date, meal_type: mealType, status: nextStatus }
      })

      if (!res?.ok) {
        throw new Error(res?.error || 'Failed to update meal status')
      }

      if (toast) {
        toast(
          nextStatus === 'completed'
            ? t('{0} marked as Done', t(mealType.charAt(0).toUpperCase() + mealType.slice(1)))
            : t('{0} marked as Not Done', t(mealType.charAt(0).toUpperCase() + mealType.slice(1))),
          'success'
        )
      }

      // Sync exact authoritative backend state silently in background
      loadDailyData({ includePlanName: false })
      if (onMealStatusChanged) onMealStatusChanged()
    } catch (err) {
      // Roll back optimistic state on failure
      if (mountedRef.current) {
        setDailyPlan(prevPlan)
        setActualConsumed(prevActual)
        setComparison(prevComp)
      }
      if (toast) toast(t('Status update failed: {0}', err.message), 'error')
    } finally {
      inFlightRef.current.delete(mealType)
      if (mountedRef.current) {
        setInFlightMeals(prev => {
          const next = { ...prev }
          delete next[mealType]
          return next
        })
      }
    }
  }

  // Remove individual planned food item for today only (template untouched)
  const handleRemoveItemForToday = async (mealType, itemId, foodName) => {
    const key = `${mealType}:${itemId}`
    if (inFlightRef.current.has(key)) return
    inFlightRef.current.add(key)

    // Optimistically remove item
    const prevPlan = dailyPlan
    setDailyPlan(prev => {
      if (!prev?.meals?.[mealType]) return prev
      return {
        ...prev,
        meals: {
          ...prev.meals,
          [mealType]: prev.meals[mealType].map(i => (i.id === itemId ? { ...i, removed: true } : i))
        }
      }
    })

    try {
      const res = await api('/api/nutrition/daily-plan/update-item', {
        method: 'POST',
        body: {
          date,
          meal_type: mealType,
          item_id: itemId,
          updates: { remove: true }
        }
      })

      if (res?.ok) {
        if (toast) toast(t('Removed {0} for today only.', foodName || 'item'), 'info')
        loadDailyData({ includePlanName: false })
        if (onMealStatusChanged) onMealStatusChanged()
      } else {
        setDailyPlan(prevPlan)
      }
    } catch (err) {
      setDailyPlan(prevPlan)
      if (toast) toast(err.message, 'error')
    } finally {
      inFlightRef.current.delete(key)
    }
  }

  const meals = dailyPlan?.meals || {}
  const statusMap = dailyPlan?.status || {}

  // Calculate planned vs actual totals for each meal card
  const mealCardMetrics = useMemo(() => {
    const metrics = {}

    MEAL_CONFIG.forEach(mt => {
      const plannedItems = (meals[mt.id] || []).filter(item => !item.removed)
      let plannedCal = 0, plannedP = 0, plannedC = 0, plannedF = 0, plannedFib = 0

      plannedItems.forEach(item => {
        plannedCal += Number(item.energy_kcal) || 0
        plannedP += Number(item.protein_g) || 0
        plannedC += Number(item.carb_g) || 0
        plannedF += Number(item.fat_g) || 0
        plannedFib += Number(item.fibre_g) || 0
      })

      const consumedItems = actualConsumed.filter(c => String(c.meal_type || '').toLowerCase() === mt.id)
      let consumedCal = 0, consumedP = 0, consumedC = 0, consumedF = 0, consumedFib = 0

      consumedItems.forEach(c => {
        consumedCal += Number(c.energy_kcal || c.calories) || 0
        consumedP += Number(c.protein_g || c.protein) || 0
        consumedC += Number(c.carb_g || c.carb || c.carbs) || 0
        consumedF += Number(c.fat_g || c.fat) || 0
        consumedFib += Number(c.fibre_g || c.fibre) || 0
      })

      metrics[mt.id] = {
        plannedItems,
        planned: {
          calories: Math.round(plannedCal),
          protein: Math.round(plannedP * 10) / 10,
          carbs: Math.round(plannedC * 10) / 10,
          fat: Math.round(plannedF * 10) / 10,
          fiber: Math.round(plannedFib * 10) / 10
        },
        consumed: {
          calories: Math.round(consumedCal),
          protein: Math.round(consumedP * 10) / 10,
          carbs: Math.round(consumedC * 10) / 10,
          fat: Math.round(consumedF * 10) / 10,
          fiber: Math.round(consumedFib * 10) / 10
        },
        status: statusMap[mt.id] || 'not_done'
      }
    })

    return metrics
  }, [meals, statusMap, actualConsumed])

  const dayGoals = comparison?.goals || {
    calories: storeCalorieTarget,
    protein: Number(S?.nutritionTargets?.protein) || 140,
    carbs: Number(S?.nutritionTargets?.carb || S?.nutritionTargets?.carbs) || 220,
    fat: Number(S?.nutritionTargets?.fat) || 60,
    fiber: Number(S?.nutritionTargets?.fibre || S?.nutritionTargets?.fiber) || 28
  }
  const dayConsumed = comparison?.consumed || { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 }
  const dayRemaining = comparison?.remaining || {
    calories: Math.max(0, dayGoals.calories - dayConsumed.calories),
    protein: Math.max(0, dayGoals.protein - dayConsumed.protein),
    carbs: Math.max(0, dayGoals.carbs - dayConsumed.carbs),
    fat: Math.max(0, dayGoals.fat - dayConsumed.fat),
    fiber: Math.max(0, dayGoals.fiber - dayConsumed.fiber)
  }

  const completedMealsCount = Object.values(statusMap).filter(s => s === 'completed').length

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Tracker Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: '#F5F5F5', letterSpacing: '-0.02em' }}>
              {t("Today's Meal Tracker")}
            </h3>
            {activePlanName && (
              <span style={{
                background: '#242429',
                color: '#F5F5F5',
                border: '1px solid #303036',
                fontSize: 10,
                fontWeight: 700,
                padding: '2px 8px',
                borderRadius: 9999
              }}>
                {activePlanName}
              </span>
            )}
          </div>
          <div style={{ fontSize: 12, color: '#A1A1AA', marginTop: 2 }}>
            {completedMealsCount} / 4 {t('meals done')}
          </div>
        </div>

        {(onOpenAddPdf || onOpenCheatMeal) && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {onOpenAddPdf && (
              <button
                type="button"
                onClick={onOpenAddPdf}
                style={{
                  background: '#242429',
                  color: '#F5F5F5',
                  border: '1px solid #303036',
                  borderRadius: 9999,
                  padding: '6px 12px',
                  fontSize: 11,
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  minHeight: 34,
                  cursor: 'pointer'
                }}
              >
                <Icon name="upload" size={12} />
                {t('Import PDF')}
              </button>
            )}
            {onOpenCheatMeal && (
              <button
                type="button"
                onClick={onOpenCheatMeal}
                style={{
                  background: '#242429',
                  color: '#F5F5F5',
                  border: '1px solid #303036',
                  borderRadius: 9999,
                  padding: '6px 12px',
                  fontSize: 11,
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  minHeight: 34,
                  cursor: 'pointer'
                }}
              >
                + {t('Cheat Meal')}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Monochrome Adherence Progress Bar */}
      <div style={{
        background: '#242429',
        border: '1px solid #303036',
        borderRadius: 14,
        padding: '12px 14px'
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8, flexWrap: 'wrap', gap: 6 }}>
          <div>
            <span style={{ fontSize: 12, color: '#A1A1AA' }}>{t('Consumed')}: </span>
            <strong style={{ fontSize: 15, color: '#FFFFFF', fontVariantNumeric: 'tabular-nums' }}>{dayConsumed.calories} kcal</strong>
            <span style={{ fontSize: 12, color: '#9CA3AF' }}>{` / ${dayGoals.calories} kcal`}</span>
          </div>
          <div style={{ fontSize: 12 }}>
            <span style={{ color: '#A1A1AA' }}>{t('Remaining')}: </span>
            <strong style={{ color: '#F5F5F5', fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>
              {`${dayRemaining.calories} kcal`}
            </strong>
          </div>
        </div>

        <div style={{ height: 6, background: '#111114', borderRadius: 9999, overflow: 'hidden' }}>
          <div style={{
            height: '100%',
            width: `${Math.min(100, Math.round((dayConsumed.calories / (dayGoals.calories || 2000)) * 100))}%`,
            background: '#F5F5F5',
            borderRadius: 9999,
            transition: 'width 0.2s ease'
          }} />
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginTop: 10, fontSize: 11, color: '#A1A1AA' }}>
          <span>P: <strong style={{ color: '#F5F5F5' }}>{dayConsumed.protein}g</strong> / {dayGoals.protein}g</span>
          <span>C: <strong style={{ color: '#F5F5F5' }}>{dayConsumed.carbs}g</strong> / {dayGoals.carbs}g</span>
          <span>F: <strong style={{ color: '#F5F5F5' }}>{dayConsumed.fat}g</strong> / {dayGoals.fat}g</span>
          <span>Fib: <strong style={{ color: '#F5F5F5' }}>{dayConsumed.fiber}g</strong> / {dayGoals.fiber}g</span>
        </div>
      </div>

      {/* 4 MEAL CARDS GRID (Black / White / Charcoal / Graphite) */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: 12 }}>
        {MEAL_CONFIG.map(mt => {
          const m = mealCardMetrics[mt.id] || {
            plannedItems: [],
            planned: { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 },
            consumed: { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 },
            status: 'not_done'
          }

          const isCompleted = m.status === 'completed'
          const isToggling = !!inFlightMeals[mt.id]

          return (
            <div key={mt.id} style={{
              background: isCompleted ? '#242429' : '#1C1C20',
              border: isCompleted ? '1px solid #F5F5F5' : '1px solid #303036',
              borderRadius: 14,
              padding: '14px',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              transition: 'border-color 0.15s ease, background 0.15s ease'
            }}>
              <div>
                {/* Header */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{
                      width: 28,
                      height: 28,
                      borderRadius: 8,
                      background: isCompleted ? '#F5F5F5' : '#2E2E36',
                      color: isCompleted ? '#09090B' : '#F5F5F5',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}>
                      <Icon name={mt.icon} size={14} />
                    </span>
                    <strong style={{ fontSize: 15, color: '#F5F5F5' }}>
                      {t(mt.label)}
                    </strong>
                  </div>

                  {/* Clear Status Badge */}
                  <span style={{
                    fontSize: 10,
                    fontWeight: 700,
                    padding: '3px 9px',
                    borderRadius: 9999,
                    background: isCompleted ? '#F5F5F5' : '#2E2E36',
                    color: isCompleted ? '#09090B' : '#A1A1AA',
                    border: '1px solid #414149'
                  }}>
                    {isCompleted ? `✓ ${t('Done')}` : t('Not Done')}
                  </span>
                </div>

                {/* Planned Foods List */}
                <div style={{ marginBottom: 10 }}>
                  {m.plannedItems.length === 0 ? (
                    <div style={{ fontSize: 12, color: '#9CA3AF', fontStyle: 'italic', padding: '4px 0' }}>
                      {t('No planned items for this meal')}
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {m.plannedItems.map(item => (
                        <div key={item.id} style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          fontSize: 12,
                          background: '#111114',
                          border: '1px solid #242429',
                          padding: '6px 10px',
                          borderRadius: 8,
                          gap: 8
                        }}>
                          <span style={{ color: '#F5F5F5', flex: 1, minWidth: 0 }}>
                            {item.serving_quantity} {item.serving_unit} {item.food_name}
                          </span>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                            <span style={{ fontSize: 11, fontWeight: 600, color: '#A1A1AA' }}>
                              {item.energy_kcal || 0} kcal
                            </span>
                            {!isCompleted && (
                              <button
                                type="button"
                                title={t("Don't consume today")}
                                aria-label={t("Remove {0} for today", item.food_name)}
                                onClick={() => handleRemoveItemForToday(mt.id, item.id, item.food_name)}
                                style={{
                                  background: 'none',
                                  border: 'none',
                                  color: '#9CA3AF',
                                  cursor: 'pointer',
                                  padding: '2px 4px',
                                  fontSize: 12
                                }}
                              >
                                ✕
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Summary Row */}
                <div style={{
                  background: '#111114',
                  borderRadius: 8,
                  padding: '8px 10px',
                  marginBottom: 10,
                  fontSize: 11
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: '#A1A1AA', marginBottom: 2 }}>
                    <span>{t('Planned')}:</span>
                    <strong style={{ color: '#F5F5F5' }}>{m.planned.calories} kcal · {m.planned.protein}g P</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', color: isCompleted ? '#FFFFFF' : '#9CA3AF' }}>
                    <span>{t('Consumed')}:</span>
                    <strong>{m.consumed.calories} kcal · {m.consumed.protein}g P</strong>
                  </div>
                </div>
              </div>

              {/* Fast Optimistic Action Button */}
              <button
                type="button"
                disabled={isToggling}
                onClick={() => handleToggleStatus(mt.id, m.status)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  fontSize: 12,
                  fontWeight: 800,
                  width: '100%',
                  minHeight: 40,
                  borderRadius: 10,
                  padding: '8px 12px',
                  cursor: isToggling ? 'wait' : 'pointer',
                  background: isCompleted ? '#2E2E36' : '#F5F5F5',
                  color: isCompleted ? '#F5F5F5' : '#09090B',
                  border: '1px solid #414149',
                  transition: 'all 0.12s ease',
                  opacity: isToggling ? 0.75 : 1
                }}
              >
                <Icon name={isCompleted ? 'xmark' : 'check'} size={13} />
                {isCompleted ? t('Mark as Not Done') : t('Mark as Done')}
              </button>
            </div>
          )
        })}
      </div>
    </div>
  )
}
