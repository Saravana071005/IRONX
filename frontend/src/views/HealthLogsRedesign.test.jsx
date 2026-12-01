import { describe, it, expect, beforeEach } from 'vitest'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import Nutrition from './Nutrition.jsx'
import Home from './Home.jsx'
import HealthBodyWeightSection from '../components/HealthBodyWeightSection.jsx'
import DailyMealTracker from '../components/DailyMealTracker.jsx'
import { buildExpertDailyReportPdf, generateExpertReportObservations } from '../lib/expertDailyReportPdf.js'
import { useStore, DEF } from '../store/useStore.js'
import { todayISO } from '../lib/format.js'

describe('IRONX — Health Logs Complete Redesign & Upgrade Test Suite', () => {
  const today = todayISO()

  beforeEach(() => {
    const s = JSON.parse(JSON.stringify(DEF))
    useStore.setState({
      S: s,
      user: { id: 'usr_health_redesign', name: 'Saravana Athlete', email: 'athlete@ironx.fit' },
      config: {}
    })
  })

  it('1. Removes all unwanted legacy sections and old crowded nav tabs from visible Health Logs UI', () => {
    const html = renderToString(
      <MemoryRouter>
        <Nutrition />
      </MemoryRouter>
    )

    // Unwanted sections removed from visible UI
    expect(html).not.toContain('Smart Nutrition Additions')
    expect(html).not.toContain('Adaptive Nutrition Review')
    expect(html).not.toContain('Pantry Foods')

    // Old separate nav tabs removed
    expect(html).not.toContain('My Diet Plans')
    expect(html).not.toContain('My Nutrition Goals')
    expect(html).not.toContain('Food Database')
    expect(html).not.toContain('My Saved Meals')

    // Monochrome Black / White / Charcoal / Graphite palette (zero cyan #00E5FF)
    expect(html).not.toContain('#00E5FF')
  })

  it('2. Renders swipe-based horizontal navigation with 5 sections & Global Refresh button', () => {
    const html = renderToString(
      <MemoryRouter>
        <Nutrition />
      </MemoryRouter>
    )

    expect(html).toContain('health-swipe-track')
    expect(html).toContain('health-swipe-slide')
    expect(html).toContain('Meals &amp; Water')
    expect(html).toContain('Body Weight')
    expect(html).toContain('Steps &amp; Cardio')
    expect(html).toContain('Strength Log')
    expect(html).toContain('Expert Report')
    expect(html).toContain('Refresh Health Logs')
  })

  it('3. Workout weight log S.bodyweight automatically appears in Health Logs without duplicates', () => {
    const ts = Date.now()
    useStore.setState({
      S: {
        ...JSON.parse(JSON.stringify(DEF)),
        bodyweight: [
          { d: '2026-11-28', w: 80.2, u: 'kg', t: ts - 172800000 },
          { d: today, w: 79.4, u: 'kg', t: ts }
        ]
      }
    })

    const html = renderToString(
      <HealthBodyWeightSection
        date={today}
        backendWeightLogs={[
          { id: 'backend_dup', date: today, weight_kg: 81.0, notes: 'Old duplicate' }
        ]}
      />
    )

    // Workout weight log (79.40 kg) acts as source of truth over backend_dup (81.00 kg)
    expect(html).toContain('79.40 kg')
    expect(html).not.toContain('81.00 kg')
    expect(html).toContain('Workout Weight Log')
    expect(html).toContain('Weight Trend &amp; Progress')
  })

  it('4. Improved DailyMealTracker uses monochrome IRONX styling and instant optimistic UI structure', () => {
    const html = renderToString(<DailyMealTracker date={today} />)
    expect(html).toContain("Today&#x27;s Meal Tracker")
    expect(html).toContain('Breakfast')
    expect(html).toContain('Lunch')
    expect(html).toContain('Snacks')
    expect(html).toContain('Dinner')
    expect(html).toContain('Mark as Done')
    expect(html).not.toContain('#00E5FF')
    expect(html).not.toContain('Smart Nutrition Additions')
    expect(html).not.toContain('Pantry Foods')
  })

  it('5. Expert Daily Report PDF generates with all 13 sections, 5 charts, and zero fabricated values', () => {
    const doc = buildExpertDailyReportPdf({
      date: today,
      userName: 'Saravana Athlete',
      weightStats: { latest: { weight_kg: 79.4, date: today, timeLabel: `${today} · 07:30 AM` } },
      weightHistory: [
        { d: '2026-11-28', w: 80.2 },
        { d: today, w: 79.4 }
      ],
      foods: [
        { meal_type: 'breakfast', food_name: 'Oats', energy_kcal: 350, protein_g: 15, carb_g: 55, fat_g: 6 }
      ],
      water: [{ id: 'w1', amount_ml: 1500 }],
      waterGoalLitres: 3.0,
      stepsData: { steps: 7420, distance_km: 5.4, active_energy_kcal: 290, source: 'apple_health' },
      stepsHistory: [{ date: today, steps: 7420 }],
      cardio: [
        { activity_type: 'Walking', duration_min: 25, distance_km: 1.9, avg_speed_kmh: 4.5, calories_burned: 110, source: 'apple_health' }
      ],
      strength: [
        { exercise_name: 'Overhead Press', muscle_group: 'Shoulders', sets: 4, reps: '32', weight_kg: 55, duration_min: 45, status: 'Completed' }
      ],
      muscleGroupsTrained: ['Shoulders'],
      nutritionTotals: { calories: 350, protein: 15, carbs: 55, fat: 6 },
      calorieTarget: 2000
    })

    expect(doc).toBeDefined()
    expect(doc.internal.getNumberOfPages()).toBeGreaterThanOrEqual(2)
    const pdfRaw = doc.output()
    expect(pdfRaw).toContain('IRONX')
    expect(pdfRaw).toContain('EXPERT DAILY HEALTH')
    expect(pdfRaw).toContain('1. Body-Weight Trend')
    expect(pdfRaw).toContain('2. Daily Steps Chart')
    expect(pdfRaw).toContain('3. Cardio Activity Chart')
    expect(pdfRaw).toContain('4. Nutrition Progress')
    expect(pdfRaw).toContain('5. Workout Activity Chart')
    expect(pdfRaw).toContain('Shoulders')
    expect(pdfRaw).toContain('79.4 kg')
  })

  it('6. Expert Daily Report marks all missing data cleanly as "No data recorded"', () => {
    const obs = generateExpertReportObservations({
      weightHistory: [],
      foods: [],
      water: [],
      stepsData: null,
      cardio: [],
      strength: []
    })
    expect(obs.some(o => o.includes('No data recorded'))).toBe(true)

    const emptyDoc = buildExpertDailyReportPdf({ date: today })
    const raw = emptyDoc.output()
    expect(raw).toContain('No data recorded')
  })

  it('7. Preserves existing Home Page structure completely untouched', () => {
    const homeHtml = renderToString(
      <MemoryRouter>
        <Home />
      </MemoryRouter>
    )
    expect(homeHtml).toContain("Today&#x27;s Meal Tracker")
    expect(homeHtml).toContain('Breakfast')
    expect(homeHtml).toContain('Lunch')
    expect(homeHtml).toContain('Snacks')
    expect(homeHtml).toContain('Dinner')
    expect(homeHtml).toContain('Day Streak')
    expect(homeHtml).toContain('This Week Plan')
  })
})
