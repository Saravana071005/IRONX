import { describe, it, expect } from 'vitest'
import {
  MUSCLE_GROUPS_AND_REGIONS,
  ALL_MUSCLE_REGIONS,
  getStructuredExerciseMeta,
  findReplacementExercises,
  applySessionExerciseReplacement,
  restoreOriginalExerciseInSession
} from './exerciseReplacement.js'
import { EXIDX } from './exercises.js'
import { createSessionFromTemplate, DEFAULT_WORKOUT_TEMPLATES } from './customPlanner.js'

describe('Smart Muscle-Based Exercise Replacement Engine', () => {
  it('defines all 24 muscle sub-regions across all 7 required muscle groups', () => {
    expect(Object.keys(MUSCLE_GROUPS_AND_REGIONS)).toEqual([
      'Chest', 'Back', 'Shoulders', 'Arms', 'Legs', 'Calves', 'Core'
    ])
    expect(ALL_MUSCLE_REGIONS).toEqual([
      'Upper Chest', 'Middle Chest', 'Lower Chest',
      'Lats', 'Upper Back', 'Middle Back', 'Lower Back',
      'Anterior Deltoid', 'Lateral Deltoid', 'Posterior Deltoid',
      'Biceps', 'Triceps', 'Forearms',
      'Quadriceps', 'Hamstrings', 'Glutes', 'Adductors', 'Abductors',
      'Gastrocnemius', 'Soleus',
      'Upper Abs', 'Lower Abs', 'Obliques', 'Core Stabilizers'
    ])
  })

  it('replaces Dumbbell Front Raise (0310) with Anterior Deltoid Front Raise alternatives first', () => {
    const res = findReplacementExercises('0310')
    expect(res.originalMeta.muscleRegion).toBe('Anterior Deltoid')
    expect(res.originalMeta.movementPattern).toBe('front_raise')

    const topNames = res.replacements.slice(0, 8).map(r => r.meta.name.toLowerCase())
    expect(topNames).toContain('barbell front raise')
    expect(topNames).toContain('cable front raise')
    expect(topNames).toContain('band front raise')
    expect(topNames).toContain('plate front raise')

    // Never recommends unrelated lateral raise or rear delt fly as Priority 1 or 2
    const top10Regions = res.replacements.slice(0, 10).map(r => r.meta.muscleRegion)
    expect(top10Regions.every(reg => reg === 'Anterior Deltoid')).toBe(true)
    expect(topNames.some(n => n.includes('rear delt') || n.includes('lateral raise'))).toBe(false)
  })

  it('separates Shoulders into Anterior, Lateral, and Posterior Deltoid without cross-polluting', () => {
    const latRes = findReplacementExercises('lib_sh_lat_raise')
    expect(latRes.originalMeta.muscleRegion).toBe('Lateral Deltoid')
    const topLat = latRes.replacements.slice(0, 6)
    expect(topLat.every(r => r.tier <= 2 && r.meta.muscleRegion === 'Lateral Deltoid')).toBe(true)
    expect(topLat.some(r => r.meta.name.toLowerCase().includes('rear'))).toBe(false)

    const rearRes = findReplacementExercises('lib_sh_rear_fly')
    expect(rearRes.originalMeta.muscleRegion).toBe('Posterior Deltoid')
    const topRear = rearRes.replacements.slice(0, 6)
    expect(topRear.every(r => r.tier <= 2 && r.meta.muscleRegion === 'Posterior Deltoid')).toBe(true)
  })

  it('prioritizes Upper Chest alternatives for Incline Dumbbell Press and separates Middle/Lower Chest', () => {
    const upperRes = findReplacementExercises('0314') // dumbbell incline bench press
    expect(upperRes.originalMeta.muscleRegion).toBe('Upper Chest')
    expect(upperRes.replacements.slice(0, 6).every(r => r.meta.muscleRegion === 'Upper Chest')).toBe(true)
    expect(upperRes.replacements.slice(0, 5).some(r => /incline/i.test(r.meta.name))).toBe(true)

    const midRes = findReplacementExercises('0025') // barbell bench press
    expect(midRes.originalMeta.muscleRegion).toBe('Middle Chest')
    expect(midRes.replacements.slice(0, 6).every(r => r.meta.muscleRegion === 'Middle Chest')).toBe(true)
  })

  it('covers Back (Lats, Middle Back, Upper Back, Lower Back), Biceps, Triceps, Legs, Glutes, Calves, Abs', () => {
    // Back - Lats
    const latPull = findReplacementExercises('lib_bk_lat_pulldown')
    expect(latPull.originalMeta.muscleRegion).toBe('Lats')
    expect(latPull.replacements[0].meta.muscleRegion).toBe('Lats')

    // Back - Middle Back row
    const rowRes = findReplacementExercises('lib_bk_seated_row')
    expect(rowRes.originalMeta.muscleRegion).toBe('Middle Back')
    expect(rowRes.replacements.slice(0, 5).every(r => r.meta.muscleRegion === 'Middle Back')).toBe(true)

    // Biceps
    const biRes = findReplacementExercises('lib_bi_db_curl')
    expect(biRes.originalMeta.muscleRegion).toBe('Biceps')
    expect(biRes.replacements.slice(0, 5).every(r => r.meta.muscleRegion === 'Biceps')).toBe(true)

    // Triceps
    const triRes = findReplacementExercises('lib_tri_pushdown')
    expect(triRes.originalMeta.muscleRegion).toBe('Triceps')
    expect(triRes.replacements.slice(0, 5).every(r => r.meta.muscleRegion === 'Triceps')).toBe(true)

    // Quadriceps
    const quadRes = findReplacementExercises('0043') // barbell full squat
    expect(quadRes.originalMeta.muscleRegion).toBe('Quadriceps')
    expect(quadRes.replacements.slice(0, 5).every(r => r.meta.muscleRegion === 'Quadriceps')).toBe(true)

    // Hamstrings
    const hamRes = findReplacementExercises('0085') // barbell romanian deadlift
    expect(hamRes.originalMeta.muscleRegion).toBe('Hamstrings')
    expect(hamRes.replacements.slice(0, 5).every(r => r.meta.muscleRegion === 'Hamstrings')).toBe(true)

    // Glutes
    const gluteEx = Object.values(EXIDX).find(e => /hip thrust|glute bridge/i.test(e.n))
    expect(gluteEx).toBeTruthy()
    const gluteRes = findReplacementExercises(gluteEx.id)
    expect(gluteRes.originalMeta.muscleRegion).toBe('Glutes')
    expect(gluteRes.replacements.slice(0, 5).every(r => r.meta.muscleRegion === 'Glutes')).toBe(true)

    // Calves: Standing Calf Raise -> Gastrocnemius; Seated Calf Raise -> Soleus
    const gastroRes = findReplacementExercises('0417') // dumbbell standing calf raise
    expect(gastroRes.originalMeta.muscleRegion).toBe('Gastrocnemius')
    expect(gastroRes.replacements.slice(0, 5).every(r => r.meta.muscleRegion === 'Gastrocnemius')).toBe(true)

    const soleusEx = Object.values(EXIDX).find(e => /dumbbell seated calf raise/i.test(e.n))
    const soleusRes = findReplacementExercises(soleusEx.id)
    expect(soleusRes.originalMeta.muscleRegion).toBe('Soleus')
    expect(soleusRes.replacements.slice(0, 4).every(r => r.meta.muscleRegion === 'Soleus')).toBe(true)

    // Abs / Core
    const absEx = Object.values(EXIDX).find(e => /cable kneeling crunch/i.test(e.n))
    const absRes = findReplacementExercises(absEx.id)
    expect(absRes.originalMeta.muscleRegion).toBe('Upper Abs')
    expect(absRes.replacements.slice(0, 5).every(r => r.meta.muscleRegion === 'Upper Abs')).toBe(true)

    const lowerAbsEx = Object.values(EXIDX).find(e => /hanging leg raise/i.test(e.n))
    const lowerAbsRes = findReplacementExercises(lowerAbsEx.id)
    expect(lowerAbsRes.originalMeta.muscleRegion).toBe('Lower Abs')
    expect(lowerAbsRes.replacements.slice(0, 4).every(r => r.meta.muscleRegion === 'Lower Abs')).toBe(true)

    const obliqueEx = Object.values(EXIDX).find(e => /russian twist/i.test(e.n))
    const obliqueRes = findReplacementExercises(obliqueEx.id)
    expect(obliqueRes.originalMeta.muscleRegion).toBe('Obliques')
    expect(obliqueRes.replacements.slice(0, 4).every(r => r.meta.muscleRegion === 'Obliques')).toBe(true)

    const coreStabRes = findReplacementExercises('lib_core_plank')
    expect(coreStabRes.originalMeta.muscleRegion).toBe('Core Stabilizers')
    expect(coreStabRes.replacements.slice(0, 4).every(r => r.meta.muscleRegion === 'Core Stabilizers')).toBe(true)

    // Lower Chest, Upper Back, Lower Back, Forearms, Adductors, Abductors
    const lowerChestRes = findReplacementExercises('0033') // barbell decline bench press
    expect(lowerChestRes.originalMeta.muscleRegion).toBe('Lower Chest')
    expect(lowerChestRes.replacements.slice(0, 4).every(r => r.meta.muscleRegion === 'Lower Chest')).toBe(true)

    const upperBackRes = findReplacementExercises('lib_sh_shrugs')
    expect(upperBackRes.originalMeta.muscleRegion).toBe('Upper Back')
    expect(upperBackRes.replacements.slice(0, 4).every(r => r.meta.muscleRegion === 'Upper Back')).toBe(true)

    const lowerBackEx = Object.values(EXIDX).find(e => /hyperextension|back extension/i.test(e.n))
    const lowerBackRes = findReplacementExercises(lowerBackEx.id)
    expect(lowerBackRes.originalMeta.muscleRegion).toBe('Lower Back')
    expect(lowerBackRes.replacements.slice(0, 4).every(r => r.meta.muscleRegion === 'Lower Back')).toBe(true)

    const forearmEx = Object.values(EXIDX).find(e => e.bp === 'lower arms' && /wrist curl/i.test(e.n))
    const forearmRes = findReplacementExercises(forearmEx.id)
    expect(forearmRes.originalMeta.muscleRegion).toBe('Forearms')
    expect(forearmRes.replacements.slice(0, 4).every(r => r.meta.muscleRegion === 'Forearms')).toBe(true)

    const addEx = Object.values(EXIDX).find(e => e.tg === 'adductors' && !/stretch/i.test(e.n))
    const addRes = findReplacementExercises(addEx.id)
    expect(addRes.originalMeta.muscleRegion).toBe('Adductors')
    expect(addRes.replacements.slice(0, 3).every(r => r.meta.muscleRegion === 'Adductors')).toBe(true)

    const abdEx = Object.values(EXIDX).find(e => e.tg === 'abductors')
    const abdRes = findReplacementExercises(abdEx.id)
    expect(abdRes.originalMeta.muscleRegion).toBe('Abductors')
    expect(abdRes.replacements.slice(0, 3).every(r => r.meta.muscleRegion === 'Abductors')).toBe(true)
  })

  it('filters strictly by available equipment and hides exercises using unavailable equipment', () => {
    const cableOnly = findReplacementExercises('0310', {
      availableEquipment: ['Cable Machines']
    })
    expect(cableOnly.replacements.length).toBeGreaterThan(0)
    expect(cableOnly.replacements.every(r => r.meta.equipmentTags.includes('Cable Machines'))).toBe(true)
    expect(cableOnly.replacements[0].meta.name.toLowerCase()).toContain('cable front raise')

    const noDumbbells = findReplacementExercises('0310', {
      unavailableEquipment: ['Dumbbells']
    })
    expect(noDumbbells.replacements.every(r => !r.meta.equipmentTags.includes('Dumbbells'))).toBe(true)

    // Marking Benches unavailable excludes bench-dependent chest alternatives while keeping standing cable/band options
    const noBenchChest = findReplacementExercises('0314', {
      unavailableEquipment: ['Benches']
    })
    expect(noBenchChest.replacements.length).toBeGreaterThan(0)
    expect(noBenchChest.replacements.every(r => !r.meta.equipmentTags.includes('Benches'))).toBe(true)
    expect(noBenchChest.replacements.some(r => /resistance band incline|decline push-up/i.test(r.meta.name))).toBe(true)

    // Supplementary variations never invent external media URLs
    const plateFrontMeta = getStructuredExerciseMeta('rep_plate_front_raise')
    expect(plateFrontMeta.media.type).toBe('none')

    // Marking all relevant equipment unavailable triggers clean empty state
    const noneLeft = findReplacementExercises('0310', {
      unavailableEquipment: noDumbbells.availableEquipmentOptions
    })
    expect(noneLeft.replacements).toEqual([])
    expect(noneLeft.emptyReason).toBe('all_equipment_unavailable')
  })

  it('never duplicates candidate names across dataset + predefined IDs', () => {
    const calfRes = findReplacementExercises('0417')
    const names = calfRes.replacements.map(r => `${r.meta.name.toLowerCase()}::${r.meta.equipment}`)
    expect(new Set(names).size).toBe(names.length)
  })

  it('applies replacement strictly to S.active without mutating templates or schedules and preserves completed sets', () => {
    const state = {
      unit: 'kg',
      exWeights: {},
      workouts: [],
      routines: [],
      workoutTemplates: [JSON.parse(JSON.stringify(DEFAULT_WORKOUT_TEMPLATES.shoulder))],
      weeklySchedule: { 1: 'shoulder' }
    }
    state.workoutTemplates[0].exercises.push({
      id: '0310',
      name: 'dumbbell front raise',
      sets: 3,
      reps: 12,
      weight: 10,
      rest: 60
    })

    const active = createSessionFromTemplate(state, 'shoulder', '2026-12-12')
    const frontRaiseIdx = active.entries.findIndex(e => e.id === '0310')
    expect(frontRaiseIdx).toBeGreaterThanOrEqual(0)

    // Case 1: In-place swap before any sets are marked done
    const swap1 = applySessionExerciseReplacement(active, frontRaiseIdx, EXIDX['0041'], state, {
      reason: 'Targets the same Anterior Deltoid muscle.'
    })
    expect(swap1.mode).toBe('replaced_in_place')
    const swappedEntry = swap1.nextActive.entries[frontRaiseIdx]
    expect(swappedEntry.id).toBe('0041')
    expect(swappedEntry.name).toBe('barbell front raise')
    expect(swappedEntry.plannedExerciseId).toBe('0310')
    expect(swappedEntry.plannedExerciseName).toBe('dumbbell front raise')

    // Case 2: Swap a second time (Barbell -> Cable) preserves TRUE original plannedExerciseId
    const swap2 = applySessionExerciseReplacement(swap1.nextActive, frontRaiseIdx, EXIDX['0162'], state)
    expect(swap2.nextActive.entries[frontRaiseIdx].id).toBe('0162')
    expect(swap2.nextActive.entries[frontRaiseIdx].plannedExerciseId).toBe('0310')
    expect(swap2.nextActive.entries[frontRaiseIdx].replacementHistory.length).toBe(2)

    // Restore original exercise restores Dumbbell Front Raise seamlessly
    const restored = restoreOriginalExerciseInSession(swap2.nextActive, frontRaiseIdx, state)
    expect(restored.nextActive.entries[frontRaiseIdx].id).toBe('0310')

    // Case 3: Partial sets already completed on original -> preserves Set 1 on 0310 and splits Set 2-3 to Cable 0162
    const withSetDone = JSON.parse(JSON.stringify(active))
    withSetDone.entries[frontRaiseIdx].sets[0].done = true
    withSetDone.entries[frontRaiseIdx].sets[0].w = 12
    const splitRes = applySessionExerciseReplacement(withSetDone, frontRaiseIdx, EXIDX['0162'], state)
    expect(splitRes.mode).toBe('split_after_completed_sets')
    expect(splitRes.preservedCompletedSets).toBe(1)
    expect(splitRes.nextActive.entries[frontRaiseIdx].id).toBe('0310')
    expect(splitRes.nextActive.entries[frontRaiseIdx].sets).toHaveLength(1)
    expect(splitRes.nextActive.entries[frontRaiseIdx + 1].id).toBe('0162')
    expect(splitRes.nextActive.entries[frontRaiseIdx + 1].sets).toHaveLength(2)
    expect(splitRes.nextActive.entries[frontRaiseIdx + 1].plannedExerciseId).toBe('0310')

    // Template & future schedule MUST remain 100% untouched
    expect(state.workoutTemplates[0].exercises.some(e => e.id === '0310')).toBe(true)
    expect(state.workoutTemplates[0].exercises.some(e => e.id === '0162')).toBe(false)
    expect(state.weeklySchedule[1]).toBe('shoulder')

    // Meta sanity on a custom exercise without preset region
    const customMeta = getStructuredExerciseMeta({ id: 'cust_1', n: 'Cable Overhead Rope Extension', bp: 'upper arms', eq: 'cable', tg: 'triceps' })
    expect(customMeta.muscleRegion).toBe('Triceps')
    expect(customMeta.movementPattern).toBe('overhead_triceps_extension')
  })
})
