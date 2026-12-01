import { describe, it, expect, beforeEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import Cardio from '../views/Cardio.jsx'
import Home from '../views/Home.jsx'
import AiCameraWorkout from '../components/AiCameraWorkout.jsx'
import ExerciseDemoModal from '../components/ExerciseDemoModal.jsx'
import { useStore, DEF } from '../store/useStore.js'
import { getBeginnerExerciseDemo } from './exerciseDemos.js'
import {
  BODY_FAT_CHART_LEVELS,
  COACH_EXERCISE_DEFINITIONS,
  extractExistingUserContext,
  unifyWeightLogs,
  analyzeWeightLogs,
  calculate30DayTarget,
  generateDailyWorkout,
  buildProgramDashboard,
  generateDay30Report
} from './fatLossCoach.js'

describe('IRONX — Beginner-Friendly 30-Day Adaptive Fat-Loss Coach, Exercise Demos & Body Fat Reference', () => {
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

    expect(ctx.weightHistory.length).toBe(2)
    expect(ctx.latestWeight).toBe(82.4)
    expect(ctx.heightCm).toBe(174)
    expect(ctx.sex).toBe('male')
    expect(ctx.age).toBeGreaterThan(20)
    expect(ctx.workoutCount).toBe(1)
    expect(ctx.cardioCount).toBe(1)
    expect(ctx.missingWeight).toBe(false)
    expect(ctx.missingHeight).toBe(false)

    const missingCtx = extractExistingUserContext({
      user: { id: 'u2', profile: {} },
      S: { ...DEF, bodyweight: [] },
      backendWeightLogs: []
    })
    expect(missingCtx.missingWeight).toBe(true)
    expect(missingCtx.missingHeight).toBe(true)
  })

  it('2. Male Body-Fat Chart asset & 8 exact percentage levels (8% to 40%) and joint-friendly personalization', () => {
    expect(BODY_FAT_CHART_LEVELS.map(x => x.label)).toEqual(['8%', '10%', '15%', '20%', '25%', '30%', '35%', '40%'])

    const publicAssetsDir = path.resolve(process.cwd(), 'public/assets')
    expect(fs.existsSync(path.join(publicAssetsDir, 'male-bodyfat-chart.avif'))).toBe(true)
    expect(fs.existsSync(path.join(publicAssetsDir, 'male-bodyfat-chart.png'))).toBe(true)
    expect(fs.existsSync(path.join(publicAssetsDir, 'male-bodyfat-chart.webp'))).toBe(true)

    // Higher estimated body-fat % prioritizes joint-friendly low-impact pacing (NEVER harder workouts!)
    const strongRecent = Array.from({ length: 6 }, () => ({
      target_sets: 3, target_reps_per_set: 10, total_completed_reps: 30, status: 'completed'
    }))
    const planHighBf = generateDailyWorkout({
      programDay: 18,
      date: '2026-12-18',
      onboarding: { goal: 'fat_loss', level: 'beginner', daysPerWeek: 4, minutesPerDay: 25 },
      recoveryCheck: { status: 'feeling_good', soreness: 'none', previousWorkout: 'yes' },
      completedDaysCount: 12,
      recentSessions: strongRecent,
      bodyFatEstimate: { rangeLabel: '35%', percentageValue: 35, estimatedAt: '2026-12-01' }
    })
    expect(planHighBf.exercises.some(e => e.exerciseId === 'jump_squats')).toBe(false)
    expect(planHighBf.restSec).toBeGreaterThanOrEqual(75)
  })

  it('3. All 16 beginner exercise demonstration guides provide instructions, breathing, mistakes & alternatives', () => {
    const all16Ids = [
      'squats', 'jump_squats', 'lunges', 'reverse_lunges', 'calf_raises',
      'high_knees', 'jumping_jacks', 'mountain_climbers',
      'crunches', 'reverse_crunches', 'sit_ups', 'bicycle_crunches', 'leg_raises', 'flutter_kicks', 'russian_twists', 'plank'
    ]
    const defIds = COACH_EXERCISE_DEFINITIONS.map(d => d.id)
    for (const id of all16Ids) {
      expect(defIds).toContain(id)
      const demo = getBeginnerExerciseDemo(id)
      expect(demo.simpleExplanation.length).toBeGreaterThan(10)
      expect(demo.startingPosition.length).toBeGreaterThan(10)
      expect(demo.steps.length).toBeGreaterThanOrEqual(3)
      expect(demo.breathing.length).toBeGreaterThan(10)
      expect(demo.commonMistakes.length).toBeGreaterThanOrEqual(2)
      expect(demo.beginnerAlternative.length).toBeGreaterThan(10)
    }

    // Verified Exercise Library GIF reuse for matched exercises
    expect(getBeginnerExerciseDemo('squats').hasLibraryMedia).toBe(true)
    expect(getBeginnerExerciseDemo('reverse_crunches').hasLibraryMedia).toBe(true)
    // Illustrated guide fallback for missing/mismatched bodyweight exercises
    expect(getBeginnerExerciseDemo('reverse_lunges').illustrationType).toBe('reverse_lunge')
    expect(getBeginnerExerciseDemo('flutter_kicks').illustrationType).toBe('flutter_kicks')
  })

  it('4. Weight trend compares weekly averages safely & Conservative 30-Day Target returns realistic estimate', () => {
    const logs = unifyWeightLogs([
      { date: '2026-11-10', weight_kg: 84.0 },
      { date: '2026-11-12', weight_kg: 83.8 },
      { date: '2026-11-14', weight_kg: 83.7 },
      { date: '2026-11-17', weight_kg: 83.3 },
      { date: '2026-11-19', weight_kg: 83.0 },
      { date: '2026-11-21', weight_kg: 83.6 } // +0.6kg single-day water/glycogen swing
    ], [])

    const analysis = analyzeWeightLogs(logs)
    expect(analysis.trend).toBe('losing')
    expect(analysis.singleDayFluctuationNote).toContain('normal swings')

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
    expect(target.isEstimate).toBe(true)
    expect(target.targetMinKg).toBeLessThan(82.0)
    expect(82.0 - target.targetMinKg).toBeLessThanOrEqual(3.8)
  })

  it('5. Simplified Daily Recovery Check gates pain cleanly, scales fatigue & handles Day 1 beginners safely', () => {
    const day1 = generateDailyWorkout({
      programDay: 1,
      date: '2026-12-01',
      onboarding: { goal: 'fat_loss', level: 'beginner', daysPerWeek: 4, minutesPerDay: 20 },
      recoveryCheck: { status: 'feeling_good', soreness: 'none', previousWorkout: 'first' },
      completedDaysCount: 0,
      recentSessions: []
    })
    expect(day1.header).toBe('DAY 01 – BEGINNER FOUNDATION')
    expect(day1.exercises.length).toBeGreaterThanOrEqual(2)
    expect(day1.exercises.length).toBeLessThanOrEqual(4)
    expect(day1.exercises.some(e => e.exerciseId === 'jump_squats')).toBe(false)

    // Pain reported in soreness ('pain') stops training cleanly
    const painPlan = generateDailyWorkout({
      programDay: 4,
      date: '2026-12-04',
      onboarding: { level: 'beginner', daysPerWeek: 4 },
      recoveryCheck: { status: 'slightly_tired', soreness: 'pain', previousWorkout: 'yes' }
    })
    expect(painPlan.isRestDay).toBe(true)
    expect(painPlan.exercises.length).toBe(0)
    expect(painPlan.medicalNotice).toMatch(/pain/i)
  })

  it('6. Dashboard, Demo Modal, Coach Camera Queue (incl. Reverse Crunches) & Preserved Views', () => {
    // A. Onboarding first-time render
    const cardioOnboardingHtml = renderToString(
      <MemoryRouter>
        <Cardio />
      </MemoryRouter>
    )
    expect(cardioOnboardingHtml).toContain('Let&#x27;s Build Your 30-Day Fat-Loss Plan')
    expect(cardioOnboardingHtml).toContain('Step 1 of 4')
    expect(cardioOnboardingHtml).toContain('GPS Activities')
    expect(cardioOnboardingHtml).toContain('Open GPS Tracker')

    // B. Active Dashboard render with real store state
    useStore.setState({
      S: {
        ...DEF,
        bodyweight: [{ d: '2026-12-01', w: 80.5, t: 1 }],
        fatLossProgram: {
          programStartDate: '2026-12-01',
          startingWeightKg: 81.5,
          onboarding: { goal: 'fat_loss', level: 'beginner', daysPerWeek: 4, minutesPerDay: 20 },
          bodyFatEstimate: { rangeLabel: '25%', percentageValue: 25, estimatedAt: '2026-12-01' },
          dailyCheckins: { '2026-12-01': { date: '2026-12-01', status: 'feeling_good', soreness: 'none', previousWorkout: 'first' } },
          dailyPlans: {
            '2026-12-01': {
              dayNumber: 1,
              header: 'DAY 01 – BEGINNER FOUNDATION',
              isRestDay: false,
              estimatedMinutes: 14,
              restSec: 75,
              exercises: [
                { exerciseId: 'squats', name: 'Bodyweight Squats', mode: 'reps', targetSets: 2, targetReps: 8, restSec: 75, cameraReady: true }
              ]
            }
          }
        }
      }
    })
    const activeCardioHtml = renderToString(
      <MemoryRouter>
        <Cardio />
      </MemoryRouter>
    )
    expect(activeCardioHtml).toContain('YOUR 30-DAY FAT-LOSS JOURNEY')
    expect(activeCardioHtml).toContain('STARTING WEIGHT')
    expect(activeCardioHtml).toContain('81.5 kg')
    expect(activeCardioHtml).toContain('TODAY&#x27;S WORKOUT')
    expect(activeCardioHtml).toContain('Watch Demo')
    expect(activeCardioHtml).toContain('Start Exercise')
    expect(activeCardioHtml).toContain('START TODAY&#x27;S WORKOUT')

    // C. Exercise Demo Modal render
    const demoHtml = renderToString(
      <ExerciseDemoModal
        exercise={{ exerciseId: 'reverse_crunches', name: 'Reverse Crunches', targetSets: 2, targetReps: 8, restSec: 75 }}
        onClose={() => {}}
        onStartExercise={() => {}}
      />
    )
    expect(demoHtml).toContain('EXERCISE DEMONSTRATION')
    expect(demoHtml).toContain('Starting Position')
    expect(demoHtml).toContain('Step-by-Step')
    expect(demoHtml).toContain('Breathing')
    expect(demoHtml).toContain('Common Mistakes to Avoid')
    expect(demoHtml).toContain('Beginner Alternative')

    // D. Coach Manual Exercise (Reverse Crunches) inside AiCameraWorkout queue works cleanly
    const revCrunchCamHtml = renderToString(
      <AiCameraWorkout
        exerciseId="reverse_crunches"
        coachPlan={{
          dayNumber: 10,
          dayHeader: 'DAY 10 – BUILD CONSISTENCY',
          startIndex: 0,
          exercises: [
            {
              exerciseId: 'reverse_crunches',
              name: 'Reverse Crunches',
              isCoachManualExercise: true,
              manualOnlyMeta: {
                id: 'reverse_crunches',
                name: 'Reverse Crunches',
                category: 'Core',
                cameraReady: false,
                mode: 'reps',
                unsupportedReason: 'Use Manual Log inside this tracker.',
                defaultSets: 2,
                defaultReps: 8
              },
              targetSets: 2,
              targetReps: 8
            },
            { exerciseId: 'squats', name: 'Squats', targetSets: 2, targetReps: 10, restSec: 60 }
          ]
        }}
      />
    )
    expect(revCrunchCamHtml).toContain('AI Camera Counting Unavailable')
    expect(revCrunchCamHtml).toContain('Save &amp; Next: Squats')

    // E. Report Generation
    const emptyReport = generateDay30Report({ program: { programStartDate: '2026-11-01', onboarding: { daysPerWeek: 4 } }, unifiedWeightLogs: [], todayDate: '2026-11-30' })
    expect(emptyReport.measured.startingWeightKg).toBe('Not enough data')
    const dash = buildProgramDashboard({ program: useStore.getState().S.fatLossProgram, unifiedWeightLogs: [], todayDate: '2026-12-01' })
    expect(dash.days.length).toBe(30)

    // F. Untouched Home page
    const homeHtml = renderToString(
      <MemoryRouter>
        <Home />
      </MemoryRouter>
    )
    expect(homeHtml).toContain("Today&#x27;s Meal Tracker")
  })
})
