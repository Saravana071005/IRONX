import { describe, it, expect, beforeEach } from 'vitest'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import Cardio from '../views/Cardio.jsx'
import Home from '../views/Home.jsx'
import AiCameraWorkout from '../components/AiCameraWorkout.jsx'
import { useStore, DEF } from '../store/useStore.js'
import {
  COACH_EXERCISE_DEFINITIONS,
  extractExistingUserContext,
  unifyWeightLogs,
  analyzeWeightLogs,
  calculate30DayTarget,
  generateDailyWorkout,
  buildProgramDashboard,
  generateDay30Report
} from './fatLossCoach.js'

describe('IRONX — 30-Day Adaptive Fat-Loss Coach System', () => {
  beforeEach(() => {
    const fresh = JSON.parse(JSON.stringify(DEF))
    useStore.setState({
      S: fresh,
      user: {
        id: 'usr_coach_test',
        name: 'Test Beginner',
        profile: {
          heightCm: 174,
          dateOfBirth: '1997-04-10',
          sex: 'male',
          fitnessGoal: 'fat_loss',
          fitnessExperience: 'beginner',
          currentWeightKg: 82.5,
          completed: true
        }
      }
    })
  })

  it('1. First-time onboarding reads existing Weight Logs & Profile height/age/sex, & handles missing fields cleanly', () => {
    const stateWithLogs = {
      ...DEF,
      bodyweight: [
        { d: '2026-11-20', w: 83.2, t: 1 },
        { d: '2026-11-27', w: 82.4, t: 2 }
      ],
      workouts: [{ id: 'w1', d: '2026-11-28' }],
      cardioLogs: [{ id: 'c1', d: '2026-11-29', activity: 'Walking' }]
    }

    const ctx = extractExistingUserContext({
      user: useStore.getState().user,
      S: stateWithLogs,
      backendWeightLogs: [{ date: '2026-11-27', weight_kg: 82.4, created_at: '2026-11-27T08:00:00Z' }]
    })

    // No duplicate records across matching dates
    expect(ctx.weightHistory.length).toBe(2)
    expect(ctx.latestWeight).toBe(82.4)
    expect(ctx.heightCm).toBe(174)
    expect(ctx.sex).toBe('male')
    expect(ctx.age).toBeGreaterThan(20)
    expect(ctx.workoutCount).toBe(1)
    expect(ctx.cardioCount).toBe(1)
    expect(ctx.missingWeight).toBe(false)
    expect(ctx.missingHeight).toBe(false)

    // Missing profile data should explicitly trigger missingWeight / missingHeight only when absent
    const missingCtx = extractExistingUserContext({
      user: { id: 'u2', profile: {} },
      S: { ...DEF, bodyweight: [] },
      backendWeightLogs: []
    })
    expect(missingCtx.missingWeight).toBe(true)
    expect(missingCtx.missingHeight).toBe(true)
  })

  it('2. Weight log analysis compares 7-day weekly averages and does not overreact to a single-day spike', () => {
    const logs = unifyWeightLogs([
      { date: '2026-11-10', weight_kg: 84.0 },
      { date: '2026-11-12', weight_kg: 83.8 },
      { date: '2026-11-14', weight_kg: 83.7 },
      { date: '2026-11-17', weight_kg: 83.3 },
      { date: '2026-11-19', weight_kg: 83.0 },
      { date: '2026-11-21', weight_kg: 83.6 } // +0.6kg single-day spike!
    ], [])

    const analysis = analyzeWeightLogs(logs)
    expect(analysis.entriesCount).toBe(6)
    expect(analysis.currentWeekAvgKg).toBeLessThan(analysis.prevWeekAvgKg)
    expect(analysis.trend).toBe('losing') // Overall weekly average dropped despite +0.6kg spike!
    expect(analysis.singleDayFluctuationNote).toContain('normal swings')
  })

  it('3. Conservative 30-day target creates realistic estimate ranges without guarantees', () => {
    const target = calculate30DayTarget({
      startingWeightKg: 82.0,
      currentWeightKg: 81.4,
      heightCm: 174,
      age: 29,
      sex: 'male',
      goal: 'fat_loss',
      level: 'beginner',
      daysPerWeek: 4,
      daysCompleted: 6
    })

    expect(target.hasBaseline).toBe(true)
    expect(target.isEstimate).toBe(true)
    expect(target.targetMinKg).toBeLessThan(82.0)
    expect(target.targetMaxKg).toBeGreaterThan(target.targetMinKg)
    // Conservative: 30-day loss shouldn't predict > 3.6 kg extreme drop
    expect(82.0 - target.targetMinKg).toBeLessThanOrEqual(3.8)
    expect(target.daysCompleted).toBe(6)
    expect(target.daysRemaining).toBe(24)
    expect(target.disclaimer).toMatch(/never guaranteed/i)
  })

  it('4. Adaptive beginner engine verifies full exercise library, conservative Day 1, performance gating & recovery scaling', () => {
    // Check all 15 requested exercises are covered
    const requiredIds = [
      'squats', 'jump_squats', 'lunges', 'reverse_lunges', 'calf_raises',
      'high_knees', 'jumping_jacks', 'mountain_climbers',
      'crunches', 'sit_ups', 'bicycle_crunches', 'leg_raises', 'flutter_kicks', 'russian_twists', 'plank'
    ]
    const defIds = COACH_EXERCISE_DEFINITIONS.map(d => d.id)
    for (const id of requiredIds) {
      expect(defIds).toContain(id)
    }

    // Day 1: Beginner Foundation — manageable starter exercises (not all 15!)
    const day1 = generateDailyWorkout({
      programDay: 1,
      date: '2026-12-01',
      onboarding: { goal: 'fat_loss', level: 'beginner', daysPerWeek: 4, minutesPerDay: 20, limitations: '', equipment: 'none' },
      recoveryCheck: { status: 'feeling_good', completedYesterday: true },
      completedDaysCount: 0,
      recentSessions: []
    })
    expect(day1.header).toBe('DAY 01 – BEGINNER FOUNDATION')
    expect(day1.isRestDay).toBe(false)
    expect(day1.exercises.length).toBeGreaterThanOrEqual(2)
    expect(day1.exercises.length).toBeLessThanOrEqual(4)
    expect(day1.exercises.some(e => e.exerciseId === 'jump_squats')).toBe(false)

    // Day 15 WITHOUT prior completion must NOT auto-jump to harder progression or Jump Squats!
    const day15Unproven = generateDailyWorkout({
      programDay: 15,
      date: '2026-12-15',
      onboarding: { goal: 'fat_loss', level: 'beginner', daysPerWeek: 4, minutesPerDay: 20, limitations: '' },
      recoveryCheck: { status: 'feeling_good' },
      completedDaysCount: 0,
      recentSessions: []
    })
    expect(day15Unproven.exercises.some(e => e.exerciseId === 'jump_squats')).toBe(false)

    // Recovery gate: Pain or Discomfort stops training & gives medical notice
    const painPlan = generateDailyWorkout({
      programDay: 4,
      date: '2026-12-04',
      onboarding: { level: 'beginner', daysPerWeek: 4 },
      recoveryCheck: { status: 'pain_discomfort' }
    })
    expect(painPlan.isRestDay).toBe(true)
    expect(painPlan.exercises.length).toBe(0)
    expect(painPlan.medicalNotice).toMatch(/pain/i)

    // Limitation filtering: knee pain avoids jump_squats/lunges even at Phase 4 with strong history
    const kneeSafePlan = generateDailyWorkout({
      programDay: 22,
      date: '2026-12-22',
      onboarding: { level: 'intermediate', daysPerWeek: 5, minutesPerDay: 25, limitations: 'knee sensitivity no jumping' },
      recoveryCheck: { status: 'feeling_good' },
      completedDaysCount: 15,
      recentSessions: Array.from({ length: 6 }, () => ({ target_sets: 3, target_reps_per_set: 10, total_completed_reps: 30, status: 'completed' }))
    })
    expect(kneeSafePlan.exercises.some(e => e.exerciseId === 'jump_squats')).toBe(false)
  })

  it('5. 30-Day Progress Dashboard & Day 30 Final Report handle sparse & complete data honestly', () => {
    const emptyReport = generateDay30Report({
      program: { programStartDate: '2026-11-01', onboarding: { daysPerWeek: 4 } },
      unifiedWeightLogs: [],
      todayDate: '2026-11-30'
    })
    expect(emptyReport.measured.startingWeightKg).toBe('Not enough data')
    expect(emptyReport.measured.weeklyAverageWeightChangeKg).toBe('Not enough data')
    expect(emptyReport.estimates.startingBodyFatEstimate).toBe('Not enough data')

    const richProgram = {
      programStartDate: '2026-11-01',
      startingWeightKg: 84.0,
      onboarding: { goal: 'fat_loss', level: 'beginner', daysPerWeek: 4, minutesPerDay: 20 },
      bodyFatEstimate: { rangeLabel: '20–24%', estimatedAt: '2026-11-30', isApproximate: true },
      bodyFatHistory: [
        { rangeLabel: '25–29%', estimatedAt: '2026-11-01', isApproximate: true },
        { rangeLabel: '20–24%', estimatedAt: '2026-11-30', isApproximate: true }
      ],
      dailyCheckins: {
        '2026-11-01': { status: 'feeling_good' },
        '2026-11-02': { status: 'feeling_good' }
      },
      completedDays: {
        '2026-11-01': { date: '2026-11-01', exercises: ['Squats', 'Calf Raises'], totalSets: 4, totalReps: 36, durationSec: 720 },
        '2026-11-29': { date: '2026-11-29', exercises: ['Squats', 'High Knees', 'Plank'], totalSets: 6, totalReps: 58, durationSec: 1080 }
      }
    }
    const weights = unifyWeightLogs([
      { date: '2026-11-01', weight_kg: 84.0 },
      { date: '2026-11-05', weight_kg: 83.6 },
      { date: '2026-11-24', weight_kg: 82.8 },
      { date: '2026-11-30', weight_kg: 82.4 }
    ], [])

    const dash = buildProgramDashboard({ program: richProgram, unifiedWeightLogs: weights, todayDate: '2026-11-30' })
    expect(dash.days.length).toBe(30)
    expect(dash.totals.completedWorkoutsCount).toBe(2)
    expect(Object.keys(dash.indicators)).toEqual(['weightTrend', 'consistency', 'performance', 'bodyFatRange'])

    const fullReport = generateDay30Report({ program: richProgram, unifiedWeightLogs: weights, todayDate: '2026-11-30' })
    expect(fullReport.measured.startingWeightKg).toBe(84)
    expect(fullReport.measured.latestWeightKg).toBe(82.4)
    expect(fullReport.estimates.startingBodyFatEstimate).toBe('25–29%')
    expect(fullReport.estimates.latestBodyFatEstimate).toBe('20–24%')
  })

  it('6. Cardio Onboarding UI, AI Camera Coach Queue Integration & Existing Feature Preservation', () => {
    // First-time Cardio render displays Onboarding Hero + GPS preserved + Home untouched
    const cardioOnboardingHtml = renderToString(
      <MemoryRouter>
        <Cardio />
      </MemoryRouter>
    )
    expect(cardioOnboardingHtml).toContain('Let&#x27;s Build Your 30-Day Fat-Loss Plan')
    expect(cardioOnboardingHtml).toContain('174 cm')
    expect(cardioOnboardingHtml).toContain('GPS Activities')
    expect(cardioOnboardingHtml).toContain('Open GPS Tracker')

    // AI Camera Workout accepts coachPlan preset cleanly
    const coachedCamHtml = renderToString(
      <AiCameraWorkout
        exerciseId="squats"
        coachPlan={{
          dayNumber: 1,
          dayHeader: 'DAY 01 – BEGINNER FOUNDATION',
          startIndex: 0,
          exercises: [
            { exerciseId: 'squats', name: 'Squats', targetSets: 2, targetReps: 8, restSec: 75 },
            { exerciseId: 'reverse_lunges', name: 'Reverse Lunges', targetSets: 1, targetReps: 6, restSec: 75 }
          ]
        }}
      />
    )
    expect(coachedCamHtml).toContain('DAY 01 – BEGINNER FOUNDATION')
    expect(coachedCamHtml).toContain('Exercise 1 of 2')
    expect(coachedCamHtml).toContain('Start Camera')

    // Home Page remains completely preserved
    const homeHtml = renderToString(
      <MemoryRouter>
        <Home />
      </MemoryRouter>
    )
    expect(homeHtml).toContain("Today&#x27;s Meal Tracker")
  })
})
