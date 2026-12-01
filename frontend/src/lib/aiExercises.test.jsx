import { describe, it, expect, beforeEach } from 'vitest'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import TabBar from '../components/TabBar.jsx'
import Sidebar from '../components/Sidebar.jsx'
import Cardio from '../views/Cardio.jsx'
import AiCameraWorkout from '../components/AiCameraWorkout.jsx'
import Home from '../views/Home.jsx'
import { useStore, DEF } from '../store/useStore.js'
import {
  LANDMARK,
  calculateAngleDeg,
  calculateHorizontalAngleDeg,
  LandmarkSmoother,
  selectPrimaryPose,
  evaluatePoseReadiness
} from './poseEngine.js'
import { AI_EXERCISES, getExerciseById } from './aiExercises.js'
import {
  createAiWorkoutController,
  applyDetectorOutput,
  applyManualRepAdjustment,
  tickRestTimer,
  summarizeAiWorkoutSession
} from './aiSetManager.js'
import {
  classifyCameraDevices,
  inspectTrackLensCapabilities,
  buildCameraConstraintChain,
  selectSupportedRecorderMimeType,
  buildWorkoutVideoFilename
} from './cameraMedia.js'

// Helper: creates a clean 33-point default landmark skeleton with high visibility
function blankPose(vis = 0.95) {
  return Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: vis }))
}

// Helper: builds standing / squatting leg pose at given knee flexion angle
function makeSquatPose(kneeDeg, ankleY = 0.85, hipYOffset = 0) {
  const lms = blankPose(0.95)
  const rad = (kneeDeg * Math.PI) / 180
  // Ankle fixed at (0.5, ankleY), shin vertical upward 0.22 to knee
  const kx = 0.5, ky = ankleY - 0.22
  // Thigh length 0.22 tilted relative to shin by interior angle `kneeDeg`
  // When kneeDeg = 180, hip is straight up (ky - 0.22); when kneeDeg = 90, hip is left (kx - 0.22, ky)
  const ux = -Math.sin(Math.PI - rad)
  const uy = -Math.cos(Math.PI - rad)
  const hx = kx + ux * 0.22
  const hy = ky + uy * 0.22 + hipYOffset

  for (const s of ['LEFT', 'RIGHT']) {
    const dx = s === 'LEFT' ? -0.05 : 0.05
    lms[LANDMARK[`${s}_ANKLE`]] = { x: 0.5 + dx, y: ankleY, z: 0, visibility: 0.95 }
    lms[LANDMARK[`${s}_KNEE`]] = { x: kx + dx, y: ky, z: 0, visibility: 0.95 }
    lms[LANDMARK[`${s}_HIP`]] = { x: hx + dx, y: hy, z: 0, visibility: 0.95 }
    lms[LANDMARK[`${s}_SHOULDER`]] = { x: hx + dx, y: hy - 0.24, z: 0, visibility: 0.95 }
    lms[LANDMARK[`${s}_ELBOW`]] = { x: hx + dx, y: hy - 0.14, z: 0, visibility: 0.95 }
    lms[LANDMARK[`${s}_WRIST`]] = { x: hx + dx, y: hy - 0.04, z: 0, visibility: 0.95 }
  }
  lms[LANDMARK.NOSE] = { x: hx, y: hy - 0.34, z: 0, visibility: 0.95 }
  return lms
}

// Helper: floor horizontal pushup/plank/dip/climber/abs builder
function makePushupPose(elbowDeg, bodyLineStraight = true) {
  const lms = blankPose(0.95)
  const sh = { x: 0.35, y: 0.52, z: 0, visibility: 0.95 }
  const hip = { x: 0.55, y: bodyLineStraight ? 0.55 : 0.72, z: 0, visibility: 0.95 }
  const ankle = { x: 0.78, y: 0.58, z: 0, visibility: 0.95 }
  // Upper arm tilts downward-right 45deg, forearm angles down by interior elbowDeg
  const elb = { x: 0.32, y: 0.62, z: 0, visibility: 0.95 }
  // Place wrist around elbow using elbowDeg relative to elbow->shoulder vector
  const vx = sh.x - elb.x, vy = sh.y - elb.y
  const baseAng = Math.atan2(vy, vx)
  const wristAng = baseAng + (elbowDeg * Math.PI) / 180
  const wrist = { x: elb.x + Math.cos(wristAng) * 0.1, y: elb.y + Math.sin(wristAng) * 0.1, z: 0, visibility: 0.95 }

  for (const s of ['LEFT', 'RIGHT']) {
    lms[LANDMARK[`${s}_SHOULDER`]] = { ...sh }
    lms[LANDMARK[`${s}_ELBOW`]] = { ...elb }
    lms[LANDMARK[`${s}_WRIST`]] = { ...wrist }
    lms[LANDMARK[`${s}_HIP`]] = { ...hip }
    lms[LANDMARK[`${s}_KNEE`]] = { x: 0.66, y: bodyLineStraight ? 0.57 : 0.65, z: 0, visibility: 0.95 }
    lms[LANDMARK[`${s}_ANKLE`]] = { ...ankle }
  }
  lms[LANDMARK.NOSE] = { x: 0.28, y: 0.48, z: 0, visibility: 0.95 }
  return lms
}

// Helper: generic upper-arm elbow curl / press / pullup / dip pose generator
function makeElbowCyclePose(elbowDeg, opts = {}) {
  const lms = blankPose(0.95)
  const { handsOverhead = false, isDip = false, rackAboveShoulder = false } = opts
  for (const s of ['LEFT', 'RIGHT']) {
    const dx = s === 'LEFT' ? -0.1 : 0.1
    const sh = { x: 0.5 + dx, y: 0.35, z: 0, visibility: 0.95 }
    const hip = { x: 0.5 + dx, y: isDip ? 0.45 : 0.62, z: 0, visibility: 0.95 }
    const elb = handsOverhead || rackAboveShoulder
      ? { x: 0.5 + dx * 1.4, y: 0.28, z: 0, visibility: 0.95 }
      : { x: 0.5 + dx, y: 0.48, z: 0, visibility: 0.95 }
    const vx = sh.x - elb.x, vy = sh.y - elb.y
    const baseAng = Math.atan2(vy, vx)
    const dir = handsOverhead || rackAboveShoulder ? -1 : 1
    const wristAng = baseAng + dir * (elbowDeg * Math.PI) / 180
    const wrist = { x: elb.x + Math.cos(wristAng) * 0.14, y: elb.y + Math.sin(wristAng) * 0.14, z: 0, visibility: 0.95 }
    if (handsOverhead && wrist.y >= sh.y) wrist.y = sh.y - 0.16
    if (isDip && wrist.y < sh.y) wrist.y = sh.y + 0.08
    lms[LANDMARK[`${s}_SHOULDER`]] = sh
    lms[LANDMARK[`${s}_ELBOW`]] = elb
    lms[LANDMARK[`${s}_WRIST`]] = wrist
    lms[LANDMARK[`${s}_HIP`]] = hip
    lms[LANDMARK[`${s}_KNEE`]] = { x: 0.5 + dx, y: 0.78, z: 0, visibility: 0.95 }
    lms[LANDMARK[`${s}_ANKLE`]] = { x: 0.5 + dx, y: 0.92, z: 0, visibility: 0.95 }
  }
  lms[LANDMARK.NOSE] = { x: 0.5, y: 0.22, z: 0, visibility: 0.95 }
  return lms
}

function runSequence(exercise, frames, dtMs = 150) {
  const st = {}
  let total = 0
  let holdMs = 0
  let ts = 10_000
  for (const frame of frames) {
    const step = typeof frame.dt === 'number' ? frame.dt : dtMs
    ts += step
    const lms = frame.lms || frame
    if (evaluatePoseReadiness(lms, exercise.requiredLandmarks, 0.5).ready) {
      const res = exercise.detect(st, lms, ts)
      total += res.repIncrement || 0
      holdMs += res.holdDeltaMs || 0
    }
  }
  return { total, holdMs, st }
}

describe('IRONX — AI Camera Pose Engine, Exercise State Machines & Integration Suite', () => {
  beforeEach(() => {
    useStore.setState({
      S: JSON.parse(JSON.stringify(DEF)),
      user: { id: 'usr_ai_qa', name: 'QA Athlete', email: 'qa@ironx.fit' },
      config: {}
    })
  })

  it('1. Exercise Registry registers all 22 requested exercises cleanly with honest compatibility gate', () => {
    expect(AI_EXERCISES.length).toBe(22)
    const names = AI_EXERCISES.map(e => e.name)
    for (const req of [
      'Squats', 'Jump Squats', 'Lunges', 'Reverse Lunges', 'Calf Raises',
      'High Knees', 'Mountain Climbers', 'Jumping Jacks', 'Push-ups', 'Knee Push-ups',
      'Pull-ups', 'Bicep Curls', 'Shoulder Press', 'Lateral Raises', 'Tricep Dips',
      'Sit-ups', 'Crunches', 'Bicycle Crunches', 'Leg Raises', 'Flutter Kicks', 'Russian Twists', 'Plank'
    ]) {
      expect(names).toContain(req)
    }

    const unsupported = AI_EXERCISES.filter(e => !e.cameraReady).map(e => e.id)
    expect(unsupported).toEqual(['calf_raises', 'bicycle_crunches', 'flutter_kicks', 'russian_twists'])
    AI_EXERCISES.filter(e => !e.cameraReady).forEach(ex => {
      expect(ex.unsupportedReason.length).toBeGreaterThan(20)
    })
  })

  it('2. Pose Engine Geometry: angle math, smoother jitter attenuation, readiness checks & multi-person lock', () => {
    expect(Math.round(calculateAngleDeg({ x: 0, y: 1 }, { x: 0, y: 0 }, { x: 1, y: 0 }))).toBe(90)
    expect(Math.round(calculateAngleDeg({ x: 0, y: -1 }, { x: 0, y: 0 }, { x: 0, y: 1 }))).toBe(180)
    expect(Math.round(calculateHorizontalAngleDeg({ x: 0, y: 0.5 }, { x: 1, y: 0.5 }))).toBe(0)

    const smoother = new LandmarkSmoother(0.4)
    smoother.update(makeSquatPose(170))
    const pSpike = makeSquatPose(170)
    pSpike[LANDMARK.LEFT_KNEE].x += 0.2
    const smoothed = smoother.update(pSpike)
    // EMA 0.4 attenuates sudden spike cleanly
    expect(smoothed[LANDMARK.LEFT_KNEE].x).toBeLessThan(pSpike[LANDMARK.LEFT_KNEE].x)

    // Multi-person lock prefers person matching prior centroid
    const personA = makeSquatPose(170)
    const personB = makeSquatPose(170).map(p => ({ ...p, x: p.x + 0.35 }))
    const locked = selectPrimaryPose([personB, personA], { x: 0.5, y: 0.55 })
    expect(locked.multiPersonDetected).toBe(true)
    expect(locked.centroid.x).toBeLessThan(0.6)

    // Occluded landmark fails readiness cleanly
    const occ = makeSquatPose(170)
    occ[LANDMARK.LEFT_ANKLE].visibility = 0.2
    occ[LANDMARK.RIGHT_ANKLE].visibility = 0.2
    expect(evaluatePoseReadiness(occ, getExerciseById('squats').requiredLandmarks, 0.5).ready).toBe(false)
  })

  it('3. Squats Validation: 5 / 10 / 20 exact reps, slow & fast tempos, top/bottom pauses, partial rep & occlusion rejection', () => {
    const squat = getExerciseById('squats')
    const oneCycle = [
      makeSquatPose(172), makeSquatPose(172),
      makeSquatPose(135), makeSquatPose(94),
      makeSquatPose(94), makeSquatPose(138),
      makeSquatPose(172)
    ]

    // 5 reps, 10 reps, 20 reps
    expect(runSequence(squat, Array(5).fill(oneCycle).flat(), 180).total).toBe(5)
    expect(runSequence(squat, Array(10).fill(oneCycle).flat(), 180).total).toBe(10)
    expect(runSequence(squat, Array(20).fill(oneCycle).flat(), 180).total).toBe(20)

    // Slow rep (~5s cycle) counts 1
    expect(runSequence(squat, oneCycle, 750).total).toBe(1)

    // Bottom pause & top pause (15 idle frames) still count exactly 1
    const pauseCycle = [
      ...Array(10).fill(makeSquatPose(170)),
      makeSquatPose(130),
      ...Array(12).fill(makeSquatPose(92)),
      makeSquatPose(135),
      ...Array(8).fill(makeSquatPose(170))
    ]
    expect(runSequence(squat, pauseCycle, 150).total).toBe(1)

    // Shallow partial squats (lowest = 128° > 102°) MUST count 0!
    const partials = Array(5).fill([makeSquatPose(170), makeSquatPose(145), makeSquatPose(128), makeSquatPose(145), makeSquatPose(170)]).flat()
    expect(runSequence(squat, partials, 200).total).toBe(0)

    // Too-fast glitch (<600ms total cycle) rejected
    expect(runSequence(squat, oneCycle, 50).total).toBe(0)

    // Occluded leg does not fire phantom count
    const occluded = makeSquatPose(90)
    occluded[LANDMARK.LEFT_KNEE].visibility = 0.1
    occluded[LANDMARK.RIGHT_KNEE].visibility = 0.1
    expect(runSequence(squat, [makeSquatPose(170), occluded, makeSquatPose(170)], 300).total).toBe(0)
  })

  it('4. Push-ups & Knee Push-ups Validation: strict plank alignment & elbow ROM cycles', () => {
    const pushup = getExerciseById('push_ups')
    const cycle = [
      makePushupPose(168, true), makePushupPose(168, true),
      makePushupPose(125, true), makePushupPose(86, true),
      makePushupPose(86, true), makePushupPose(130, true),
      makePushupPose(168, true)
    ]
    expect(runSequence(pushup, Array(5).fill(cycle).flat(), 180).total).toBe(5)

    // Sagging hips invalidate plank posture -> 0 reps
    const badPlank = [
      makePushupPose(168, false), makePushupPose(168, false),
      makePushupPose(85, false), makePushupPose(85, false),
      makePushupPose(168, false)
    ]
    expect(runSequence(pushup, badPlank, 200).total).toBe(0)

    const kneePushup = getExerciseById('knee_push_ups')
    expect(runSequence(kneePushup, Array(5).fill(cycle).flat(), 180).total).toBe(5)
  })

  it('5. Jumping Jacks, Bicep Curls, Shoulder Press, Lateral Raises, Pull-ups & Tricep Dips Validation', () => {
    // Jumping Jacks: closed vs wide open overhead
    const jj = getExerciseById('jumping_jacks')
    const makeJJ = (armsUp, legsWide) => {
      const p = blankPose(0.95)
      for (const s of ['LEFT', 'RIGHT']) {
        const sign = s === 'LEFT' ? -1 : 1
        p[LANDMARK[`${s}_SHOULDER`]] = { x: 0.5 + sign * 0.08, y: 0.30, z: 0, visibility: 0.95 }
        p[LANDMARK[`${s}_ELBOW`]] = { x: 0.5 + sign * (armsUp ? 0.12 : 0.09), y: armsUp ? 0.20 : 0.44, z: 0, visibility: 0.95 }
        p[LANDMARK[`${s}_WRIST`]] = { x: 0.5 + sign * (armsUp ? 0.14 : 0.10), y: armsUp ? 0.09 : 0.58, z: 0, visibility: 0.95 }
        p[LANDMARK[`${s}_HIP`]] = { x: 0.5 + sign * 0.05, y: 0.54, z: 0, visibility: 0.95 }
        p[LANDMARK[`${s}_KNEE`]] = { x: 0.5 + sign * (legsWide ? 0.10 : 0.05), y: 0.72, z: 0, visibility: 0.95 }
        p[LANDMARK[`${s}_ANKLE`]] = { x: 0.5 + sign * (legsWide ? 0.15 : 0.05), y: 0.88, z: 0, visibility: 0.95 }
      }
      p[LANDMARK.NOSE] = { x: 0.5, y: 0.18, z: 0, visibility: 0.95 }
      return p
    }
    const jjCycle = [makeJJ(false, false), makeJJ(false, false), makeJJ(true, true), makeJJ(true, true), makeJJ(false, false)]
    expect(runSequence(jj, Array(5).fill(jjCycle).flat(), 180).total).toBe(5)
    // Arms only without jumping legs wide must NOT count!
    const armsOnly = Array(4).fill([makeJJ(false, false), makeJJ(true, false), makeJJ(false, false)]).flat()
    expect(runSequence(jj, armsOnly, 200).total).toBe(0)

    // Bicep Curls
    const curls = getExerciseById('bicep_curls')
    const curlCycle = [
      makeElbowCyclePose(162), makeElbowCyclePose(162),
      makeElbowCyclePose(100), makeElbowCyclePose(45),
      makeElbowCyclePose(45), makeElbowCyclePose(162)
    ]
    expect(runSequence(curls, Array(5).fill(curlCycle).flat(), 180).total).toBe(5)

    // Shoulder Press (rack bent -> overhead extended -> rack)
    const press = getExerciseById('shoulder_press')
    const makePress = (wristLift) => {
      // Upper arm extended slightly outward & forearm angled up so elbow bends cleanly from ~90° rack to ~172° overhead
      const p = blankPose(0.95)
      for (const s of ['LEFT', 'RIGHT']) {
        const sign = s === 'LEFT' ? -1 : 1
        const sh = { x: 0.5 + sign * 0.09, y: 0.36, z: 0, visibility: 0.95 }
        const elb = wristLift
          ? { x: 0.5 + sign * 0.11, y: 0.22, z: 0, visibility: 0.95 }
          : { x: 0.5 + sign * 0.21, y: 0.36, z: 0, visibility: 0.95 }
        const wrist = wristLift
          ? { x: 0.5 + sign * 0.11, y: 0.08, z: 0, visibility: 0.95 }
          : { x: 0.5 + sign * 0.21, y: 0.24, z: 0, visibility: 0.95 }
        p[LANDMARK[`${s}_SHOULDER`]] = sh
        p[LANDMARK[`${s}_ELBOW`]] = elb
        p[LANDMARK[`${s}_WRIST`]] = wrist
        p[LANDMARK[`${s}_HIP`]] = { x: 0.5 + sign * 0.07, y: 0.65, z: 0, visibility: 0.95 }
      }
      p[LANDMARK.NOSE] = { x: 0.5, y: 0.22, z: 0, visibility: 0.95 }
      return p
    }
    const pressCycle = [makePress(false), makePress(false), makePress(true), makePress(true), makePress(false)]
    expect(runSequence(press, Array(5).fill(pressCycle).flat(), 200).total).toBe(5)

    // Lateral Raises
    const lat = getExerciseById('lateral_raises')
    const makeLat = (abdDeg) => {
      const p = blankPose(0.95)
      const rad = (abdDeg * Math.PI) / 180
      for (const s of ['LEFT', 'RIGHT']) {
        const sign = s === 'LEFT' ? -1 : 1
        const sh = { x: 0.5 + sign * 0.08, y: 0.35, z: 0, visibility: 0.95 }
        p[LANDMARK[`${s}_SHOULDER`]] = sh
        p[LANDMARK[`${s}_HIP`]] = { x: 0.5 + sign * 0.07, y: 0.62, z: 0, visibility: 0.95 }
        p[LANDMARK[`${s}_ELBOW`]] = { x: sh.x + sign * Math.sin(rad) * 0.12, y: sh.y + Math.cos(rad) * 0.12, z: 0, visibility: 0.95 }
        p[LANDMARK[`${s}_WRIST`]] = { x: sh.x + sign * Math.sin(rad) * 0.24, y: sh.y + Math.cos(rad) * 0.24, z: 0, visibility: 0.95 }
      }
      return p
    }
    const latCycle = [makeLat(20), makeLat(20), makeLat(86), makeLat(86), makeLat(20)]
    expect(runSequence(lat, Array(5).fill(latCycle).flat(), 200).total).toBe(5)

    // Pull-ups (hands gripped high above shoulders, elbows bend ~168° dead hang -> ~65° pull)
    const pull = getExerciseById('pull_ups')
    const makePull = (topPulled) => {
      const p = blankPose(0.95)
      for (const s of ['LEFT', 'RIGHT']) {
        const sign = s === 'LEFT' ? -1 : 1
        p[LANDMARK[`${s}_WRIST`]] = { x: 0.5 + sign * 0.12, y: 0.14, z: 0, visibility: 0.95 }
        p[LANDMARK[`${s}_ELBOW`]] = topPulled
          ? { x: 0.5 + sign * 0.18, y: 0.27, z: 0, visibility: 0.95 }
          : { x: 0.5 + sign * 0.11, y: 0.26, z: 0, visibility: 0.95 }
        p[LANDMARK[`${s}_SHOULDER`]] = topPulled
          ? { x: 0.5 + sign * 0.10, y: 0.18, z: 0, visibility: 0.95 }
          : { x: 0.5 + sign * 0.09, y: 0.38, z: 0, visibility: 0.95 }
        p[LANDMARK[`${s}_HIP`]] = { x: 0.5 + sign * 0.07, y: topPulled ? 0.45 : 0.64, z: 0, visibility: 0.95 }
      }
      p[LANDMARK.NOSE] = { x: 0.5, y: topPulled ? 0.11 : 0.30, z: 0, visibility: 0.95 }
      return p
    }
    const pullCycle = [makePull(false), makePull(false), makePull(true), makePull(true), makePull(false)]
    expect(runSequence(pull, Array(5).fill(pullCycle).flat(), 250).total).toBe(5)

    // Tricep Dips
    const dips = getExerciseById('tricep_dips')
    const dipCycle = [
      makeElbowCyclePose(164, { isDip: true }),
      makeElbowCyclePose(164, { isDip: true }),
      makeElbowCyclePose(88, { isDip: true }),
      makeElbowCyclePose(88, { isDip: true }),
      makeElbowCyclePose(164, { isDip: true })
    ]
    expect(runSequence(dips, Array(5).fill(dipCycle).flat(), 200).total).toBe(5)
  })

  it('6. Core & Conditioning Validation: Sit-ups, Crunches, Leg Raises, Lunges, Jump Squats, High Knees, Mountain Climbers & Plank hold', () => {
    // Sit-ups & Crunches (side profile)
    const makeAbs = (hipDeg) => {
      const lms = blankPose(0.95)
      const hip = { x: 0.5, y: 0.78, z: 0, visibility: 0.95 }
      const knee = { x: 0.68, y: 0.62, z: 0, visibility: 0.95 }
      const ankle = { x: 0.82, y: 0.78, z: 0, visibility: 0.95 }
      // Shoulder angled relative to hip->knee vector by hipDeg
      const base = Math.atan2(knee.y - hip.y, knee.x - hip.x)
      const shAng = base - (hipDeg * Math.PI) / 180
      const sh = { x: hip.x + Math.cos(shAng) * 0.26, y: hip.y + Math.sin(shAng) * 0.26, z: 0, visibility: 0.95 }
      for (const s of ['LEFT', 'RIGHT']) {
        lms[LANDMARK[`${s}_SHOULDER`]] = sh
        lms[LANDMARK[`${s}_HIP`]] = hip
        lms[LANDMARK[`${s}_KNEE`]] = knee
        lms[LANDMARK[`${s}_ANKLE`]] = ankle
      }
      return lms
    }
    const situps = getExerciseById('sit_ups')
    const sitCycle = [makeAbs(135), makeAbs(135), makeAbs(98), makeAbs(62), makeAbs(62), makeAbs(98), makeAbs(135)]
    expect(runSequence(situps, Array(5).fill(sitCycle).flat(), 200).total).toBe(5)

    const crunches = getExerciseById('crunches')
    const crunchCycle = [makeAbs(135), makeAbs(135), makeAbs(95), makeAbs(95), makeAbs(135)]
    expect(runSequence(crunches, Array(5).fill(crunchCycle).flat(), 180).total).toBe(5)

    // Leg Raises (flat supine torso, ankles lift toward vertical 90°)
    const legRaises = getExerciseById('leg_raises')
    const makeLegRaise = (hipDeg) => {
      const lms = blankPose(0.95)
      const sh = { x: 0.28, y: 0.78, z: 0, visibility: 0.95 }
      const hip = { x: 0.52, y: 0.78, z: 0, visibility: 0.95 }
      const ang = Math.PI - (hipDeg * Math.PI) / 180
      const knee = { x: hip.x + Math.cos(-ang) * 0.18, y: hip.y + Math.sin(-ang) * 0.18, z: 0, visibility: 0.95 }
      const ankle = { x: hip.x + Math.cos(-ang) * 0.36, y: hip.y + Math.sin(-ang) * 0.36, z: 0, visibility: 0.95 }
      for (const s of ['LEFT', 'RIGHT']) {
        lms[LANDMARK[`${s}_SHOULDER`]] = sh
        lms[LANDMARK[`${s}_HIP`]] = hip
        lms[LANDMARK[`${s}_KNEE`]] = knee
        lms[LANDMARK[`${s}_ANKLE`]] = ankle
      }
      return lms
    }
    const lrCycle = [makeLegRaise(172), makeLegRaise(172), makeLegRaise(130), makeLegRaise(96), makeLegRaise(96), makeLegRaise(130), makeLegRaise(172)]
    expect(runSequence(legRaises, Array(5).fill(lrCycle).flat(), 200).total).toBe(5)

    // High Knees alternating L/R
    const hk = getExerciseById('high_knees')
    const makeHK = (sideUp) => {
      const lms = makeSquatPose(172)
      if (sideUp === 'left') lms[LANDMARK.LEFT_KNEE].y = lms[LANDMARK.LEFT_HIP].y
      if (sideUp === 'right') lms[LANDMARK.RIGHT_KNEE].y = lms[LANDMARK.RIGHT_HIP].y
      return lms
    }
    const hkRes = runSequence(hk, [
      makeHK('none'), makeHK('left'), makeHK('none'), makeHK('right'),
      makeHK('none'), makeHK('left'), makeHK('none'), makeHK('right')
    ], 220)
    expect(hkRes.total).toBe(4)
    expect(hkRes.st.leftCount).toBe(2)
    expect(hkRes.st.rightCount).toBe(2)

    // Mountain Climbers alternating L/R in floor plank
    const mc = getExerciseById('mountain_climbers')
    const makeMC = (driveSide) => {
      const p = makePushupPose(170, true)
      if (driveSide === 'left') p[LANDMARK.LEFT_KNEE] = { x: 0.44, y: 0.66, z: 0, visibility: 0.95 }
      if (driveSide === 'right') p[LANDMARK.RIGHT_KNEE] = { x: 0.44, y: 0.66, z: 0, visibility: 0.95 }
      return p
    }
    const mcRes = runSequence(mc, [
      makeMC('none'), makeMC('left'), makeMC('none'), makeMC('right'), makeMC('none')
    ], 220)
    expect(mcRes.total).toBe(2)

    // Jump Squats (regular squat without jump takeoff = 0; squat + airborne rise + landing = 1)
    const js = getExerciseById('jump_squats')
    expect(runSequence(js, [
      makeSquatPose(172, 0.85), makeSquatPose(172, 0.85),
      makeSquatPose(95, 0.85),
      makeSquatPose(172, 0.85), // regular squat without takeoff
      makeSquatPose(172, 0.85)
    ], 350).total).toBe(0)

    expect(runSequence(js, [
      makeSquatPose(172, 0.85), makeSquatPose(172, 0.85),
      makeSquatPose(95, 0.85), makeSquatPose(125, 0.85),
      makeSquatPose(172, 0.78), // jumped up!
      makeSquatPose(172, 0.85)  // landed!
    ], 220).total).toBe(1)

    // Lunges & Reverse Lunges
    const makeLunge = (split) => {
      const p = makeSquatPose(split ? 95 : 172)
      if (split) {
        p[LANDMARK.LEFT_ANKLE].x = 0.36
        p[LANDMARK.RIGHT_ANKLE].x = 0.64
      }
      return p
    }
    const lCycle = [makeLunge(false), makeLunge(false), makeLunge(true), makeLunge(true), makeLunge(false)]
    expect(runSequence(getExerciseById('lunges'), Array(4).fill(lCycle).flat(), 200).total).toBe(4)
    expect(runSequence(getExerciseById('reverse_lunges'), Array(4).fill(lCycle).flat(), 200).total).toBe(4)

    // Plank hold duration accumulates ONLY while aligned
    const plank = getExerciseById('plank')
    const pRes = runSequence(plank, [
      { lms: makePushupPose(170, true), dt: 200 },
      { lms: makePushupPose(170, true), dt: 200 },
      { lms: makePushupPose(170, false), dt: 200 }, // hip sag -> ignored
      { lms: makePushupPose(170, true), dt: 200 }
    ])
    expect(pRes.total).toBe(0)
    expect(pRes.holdMs).toBe(400)
  })

  it('7. Set/Rep/Rest Manager separates AI counts from manual edits & handles rest countdowns cleanly', () => {
    let ctrl = createAiWorkoutController({
      exerciseId: 'squats',
      exerciseName: 'Squats',
      mode: 'reps',
      targetSets: 2,
      targetReps: 2,
      restSec: 30
    })
    ctrl.status = 'tracking'
    ctrl.startedAt = 1_000_000

    // 1 AI rep + 1 manual rep reaches target 2 -> transitions into Set 1 complete & 30s rest
    ctrl = applyDetectorOutput(ctrl, { repIncrement: 1 }, 1_002_000, 0.92)
    expect(ctrl.aiRepsInSet).toBe(1)
    expect(ctrl.status).toBe('tracking')

    ctrl = applyManualRepAdjustment(ctrl, 1, 1_003_000)
    expect(ctrl.completedSets.length).toBe(1)
    expect(ctrl.completedSets[0].aiCountedReps).toBe(1)
    expect(ctrl.completedSets[0].manualAdjustedReps).toBe(1)
    expect(ctrl.currentSet).toBe(2)
    expect(ctrl.status).toBe('resting')

    // Resting blocks rep accumulation even if pose detector fires!
    ctrl = applyDetectorOutput(ctrl, { repIncrement: 1 }, 1_005_000, 0.9)
    expect(ctrl.aiRepsInSet).toBe(0)

    // After 30s rest elapsed, automatically resumes tracking Set 2
    ctrl = tickRestTimer(ctrl, 1_034_000)
    expect(ctrl.status).toBe('tracking')
    expect(ctrl.restRemainingSec).toBe(0)

    ctrl = applyDetectorOutput(ctrl, { repIncrement: 2 }, 1_036_000, 0.95)
    expect(ctrl.status).toBe('completed')

    const summary = summarizeAiWorkoutSession(ctrl, 1_036_000)
    expect(summary.ai_counted_reps).toBe(3)
    expect(summary.manual_adjusted_reps).toBe(1)
    expect(summary.total_completed_reps).toBe(4)
    expect(summary.set_count).toBe(2)
    expect(summary.status).toBe('completed')
  })

  it('8. Navigation, Cardio View, Unsupported Compatibility UI & Untouched Home Page Integration', () => {
    const tabHtml = renderToString(
      <MemoryRouter initialEntries={['/cardio']}>
        <TabBar />
      </MemoryRouter>
    )
    expect(tabHtml).toContain('Cardio')

    const sidebarHtml = renderToString(
      <MemoryRouter initialEntries={['/cardio']}>
        <Sidebar />
      </MemoryRouter>
    )
    expect(sidebarHtml).toContain('Cardio')

    const cardioHtml = renderToString(
      <MemoryRouter>
        <Cardio />
      </MemoryRouter>
    )
    expect(cardioHtml).toContain('AI HOME WORKOUT COACH')
    expect(cardioHtml).toContain('Quick Start Squats')
    expect(cardioHtml).toContain('GPS Activities')
    expect(cardioHtml).toContain('Open GPS Tracker')
    expect(cardioHtml).toContain('Walking')
    expect(cardioHtml).toContain('Cycling')
    expect(cardioHtml).toContain('Squats')
    expect(cardioHtml).toContain('Push-ups')
    expect(cardioHtml).toContain('Russian Twists')
    expect(cardioHtml).toContain('Manual Only')
    expect(cardioHtml).toContain('AI Home Workout History')
    expect(cardioHtml).not.toMatch(/Apple Health|HealthKit/i)
    // AI Home Workout Coach must be prioritized above GPS Activities
    expect(cardioHtml.indexOf('AI HOME WORKOUT COACH')).toBeLessThan(
      cardioHtml.indexOf('GPS Activities')
    )

    // Unsupported exercise displays honest reason & manual fallback
    const unsupHtml = renderToString(<AiCameraWorkout exerciseId="bicycle_crunches" />)
    expect(unsupHtml).toContain('AI Camera Counting Unavailable')
    expect(unsupHtml).toContain('Save Manual Log')

    // Supported exercise displays setup guide, orientation tip, lens selector & Start Camera CTA
    const squatCamHtml = renderToString(<AiCameraWorkout exerciseId="squats" />)
    expect(squatCamHtml).toContain('Camera Placement Guide')
    expect(squatCamHtml).toContain('Orientation Tip:')
    expect(squatCamHtml).toContain('Start Camera')

    // Existing Home page completely untouched
    const homeHtml = renderToString(
      <MemoryRouter>
        <Home />
      </MemoryRouter>
    )
    expect(homeHtml).toContain("Today&#x27;s Meal Tracker")
    expect(homeHtml).toContain('Weekly Activity')
    expect(homeHtml).toContain('Day Streak')
  })

  it('9. Camera Lens Selection, Constraint Fallback Chain & Video Recorder Helpers', () => {
    const devices = [
      { kind: 'videoinput', deviceId: 'front-1', label: 'Front Camera' },
      { kind: 'videoinput', deviceId: 'rear-wide', label: 'Back Dual Camera' },
      { kind: 'videoinput', deviceId: 'rear-uw', label: 'Back Ultra Wide Camera (0.5x)' },
      { kind: 'videoinput', deviceId: 'rear-tele', label: 'Back Telephoto Camera' }
    ]

    const classified = classifyCameraDevices(devices)
    expect(classified.totalCameras).toBe(4)
    expect(classified.frontDevices.length).toBe(1)
    expect(classified.rearDevices.length).toBe(3)
    expect(classified.hasUltraWideRear).toBe(true)
    expect(classified.hasTelephotoRear).toBe(true)

    const mockTrack = {
      label: 'Back Ultra Wide Camera',
      getCapabilities: () => ({ zoom: { min: 0.5, max: 3.0 } }),
      getSettings: () => ({ zoom: 0.5 })
    }
    const caps = inspectTrackLensCapabilities(mockTrack)
    expect(caps.zoomSupported).toBe(true)
    expect(caps.minZoom).toBe(0.5)
    expect(caps.maxZoom).toBe(3.0)
    expect(caps.currentZoom).toBe(0.5)
    expect(Array.isArray(caps.supportedPresets)).toBe(true)
    expect(caps.supportedPresets.length).toBeGreaterThan(0)

    const rearWidestChain = buildCameraConstraintChain(devices, 'environment', 'widest')
    expect(rearWidestChain.length).toBeGreaterThanOrEqual(2)
    expect(rearWidestChain[0].audio).toBe(false)
    // Last fallback stays safe generic constraint so camera never breaks
    expect(rearWidestChain[rearWidestChain.length - 1]).toMatchObject({ audio: false, video: true })

    // Filename helper builds safe downloadable filename with exercise & extension
    const filename = buildWorkoutVideoFilename('squats', 'mp4', new Date('2026-12-01T10:15:30Z'))
    expect(filename).toContain('squats')
    expect(filename.endsWith('.mp4')).toBe(true)

    // In Node/SSR without MediaRecorder, helper reports unsupported gracefully without throwing
    const recSupport = selectSupportedRecorderMimeType()
    expect(typeof recSupport.supported).toBe('boolean')
  })
})
