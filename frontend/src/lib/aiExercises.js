/**
 * IRONX AI Home Workout Exercise Registry & Independent Biomechanical Detectors
 *
 * Every camera-ready exercise uses an independent geometric detector and state machine
 * with explicit thresholds, hysteresis, minimum excursion/duration, cooldown, and posture gates.
 * Exercises that cannot be measured reliably from single-camera 2D MediaPipe pose landmarks
 * are transparently marked `cameraReady: false` with their technical compatibility reason.
 */

import {
  LANDMARK,
  calculateAngleDeg,
  calculateHorizontalAngleDeg,
  distance2D,
  isLandmarkValid,
  midpoint,
  pickVisibleSide
} from './poseEngine.js'

const L = LANDMARK

// Shared 2-phase hysteresis state machine helper parameterized per exercise geometry
function runStandardCycle(state, timestampMs, metricVal, opts) {
  const {
    startHigh = true, // true: top is large angle -> peak bottom is small angle (squat, pushup, curl)
    startThresh,
    peakThresh,
    hysteresisReturnThresh,
    minCycleMs = 550,
    cooldownMs = 300,
    holdBottomMs = 40,
    cueGo = 'Begin rep',
    cuePeak = 'Peak reached — return cleanly',
    cueIncomplete = 'Finish full range of motion',
    isPostureValid = true,
    invalidPostureCue = 'Hold proper form'
  } = opts

  if (metricVal == null || !Number.isFinite(metricVal)) {
    return { repIncrement: 0, phase: state.phase || 'ready', formCue: 'Keep required joints in frame', validPosture: false, romPct: state.romPct || 0 }
  }

  if (!isPostureValid) {
    return { repIncrement: 0, phase: state.phase || 'ready', formCue: invalidPostureCue, validPosture: false, romPct: state.romPct || 0 }
  }

  const phase = state.phase || 'idle'
  let repIncrement = 0
  let formCue = cueGo

  // Progress bar 0..100 across the configured range
  const span = Math.abs(startThresh - peakThresh) || 1
  const rawPct = startHigh
    ? ((startThresh - metricVal) / span) * 100
    : ((metricVal - startThresh) / span) * 100
  const romPct = Math.max(0, Math.min(100, Math.round(rawPct)))
  state.romPct = romPct

  const inStartZone = startHigh ? metricVal >= startThresh : metricVal <= startThresh
  const inPeakZone = startHigh ? metricVal <= peakThresh : metricVal >= peakThresh
  const returnedToReady = startHigh
    ? metricVal >= (hysteresisReturnThresh ?? startThresh)
    : metricVal <= (hysteresisReturnThresh ?? startThresh)
  const leftStartZone = startHigh
    ? metricVal < startThresh - 10
    : metricVal > startThresh + 10

  if (phase === 'idle' || phase === 'cooldown') {
    if (phase === 'cooldown' && state.lastRepAt && timestampMs - state.lastRepAt < cooldownMs) {
      formCue = 'Rep counted — reset position'
      return { repIncrement: 0, phase: 'cooldown', formCue, validPosture: true, romPct }
    }
    if (inStartZone) {
      state.phase = 'armed'
      state.lastInStartAt = timestampMs
      state.cycleStartAt = null
      state.peakEnteredAt = null
      state.bestPeakMetric = metricVal
      formCue = cueGo
    } else {
      formCue = 'Assume starting position'
    }
  } else if (phase === 'armed') {
    if (inPeakZone) {
      state.phase = 'peak_reached'
      state.cycleStartAt = state.lastInStartAt || timestampMs
      state.peakEnteredAt = timestampMs
      state.bestPeakMetric = metricVal
      formCue = cuePeak
    } else if (leftStartZone) {
      state.phase = 'moving'
      state.cycleStartAt = state.lastInStartAt || timestampMs
      state.bestPeakMetric = metricVal
      formCue = cueIncomplete
    } else if (inStartZone) {
      state.lastInStartAt = timestampMs
    }
  } else if (phase === 'moving') {
    state.bestPeakMetric = startHigh
      ? Math.min(state.bestPeakMetric ?? metricVal, metricVal)
      : Math.max(state.bestPeakMetric ?? metricVal, metricVal)

    if (inPeakZone) {
      state.phase = 'peak_reached'
      state.peakEnteredAt = timestampMs
      formCue = cuePeak
    } else if (returnedToReady) {
      // Returned to top/start WITHOUT reaching depth/peak -> incomplete rep: do not count!
      state.phase = 'armed'
      state.cycleStartAt = null
      state.peakEnteredAt = null
      formCue = cueIncomplete
    } else {
      formCue = cueIncomplete
    }
  } else if (phase === 'peak_reached') {
    state.bestPeakMetric = startHigh
      ? Math.min(state.bestPeakMetric ?? metricVal, metricVal)
      : Math.max(state.bestPeakMetric ?? metricVal, metricVal)

    const peakHeldOk = !state.peakEnteredAt || timestampMs - state.peakEnteredAt >= holdBottomMs
    const cycleDurationOk = !state.cycleStartAt || timestampMs - state.cycleStartAt >= minCycleMs

    if (returnedToReady && peakHeldOk && cycleDurationOk) {
      repIncrement = 1
      state.lastRepAt = timestampMs
      state.phase = 'cooldown'
      state.cycleStartAt = null
      state.peakEnteredAt = null
      formCue = 'Clean rep!'
    } else if (returnedToReady && !cycleDurationOk) {
      // Unnaturally fast snap / noisy glitch rejected cleanly
      state.phase = 'armed'
      state.cycleStartAt = null
      state.peakEnteredAt = null
      formCue = 'Slow down — control the rep'
    } else {
      formCue = cuePeak
    }
  }

  return { repIncrement, phase: state.phase || 'idle', formCue, validPosture: true, romPct }
}

/**
 * Shared alternating Left / Right knee-drive helper (High Knees, Mountain Climbers).
 */
function runAlternatingDrive(state, timestampMs, leftActive, leftReset, rightActive, rightReset, opts) {
  const { minCadenceMs = 180, postureOk = true, invalidCue = 'Hold steady posture', activeCue = 'Keep driving knees' } = opts
  if (!postureOk) {
    return { repIncrement: 0, phase: state.phase || 'idle', formCue: invalidCue, validPosture: false, leftCount: state.leftCount || 0, rightCount: state.rightCount || 0 }
  }

  let repIncrement = 0
  if (state.leftLatched == null) state.leftLatched = false
  if (state.rightLatched == null) state.rightLatched = false
  if (state.leftCount == null) state.leftCount = 0
  if (state.rightCount == null) state.rightCount = 0

  const canStep = !state.lastRepAt || (timestampMs - state.lastRepAt >= minCadenceMs)

  if (!state.leftLatched && leftActive && !rightActive && canStep) {
    state.leftLatched = true
    state.leftCount += 1
    state.lastRepAt = timestampMs
    state.lastSide = 'left'
    repIncrement += 1
  } else if (state.leftLatched && leftReset) {
    state.leftLatched = false
  }

  if (!state.rightLatched && rightActive && !leftActive && canStep) {
    state.rightLatched = true
    state.rightCount += 1
    state.lastRepAt = timestampMs
    state.lastSide = 'right'
    repIncrement += 1
  } else if (state.rightLatched && rightReset) {
    state.rightLatched = false
  }

  return {
    repIncrement,
    phase: repIncrement > 0 ? `${state.lastSide}_drive` : 'alternating',
    formCue: activeCue,
    validPosture: true,
    leftCount: state.leftCount,
    rightCount: state.rightCount,
    romPct: (leftActive || rightActive) ? 100 : 25
  }
}

export const AI_EXERCISES = [
  /* ==================== LOWER BODY ==================== */
  {
    id: 'squats',
    name: 'Squats',
    category: 'Lower Body',
    cameraReady: true,
    mode: 'reps',
    cameraAngle: 'Side or 45° angle',
    placementGuide: 'Stand 2–2.5m back with head-to-ankles visible at a 45° or side angle.',
    defaultSets: 4,
    defaultReps: 12,
    defaultRestSec: 45,
    requiredLandmarks: [[L.LEFT_SHOULDER, L.RIGHT_SHOULDER], [L.LEFT_HIP, L.RIGHT_HIP], [L.LEFT_KNEE, L.RIGHT_KNEE], [L.LEFT_ANKLE, L.RIGHT_ANKLE]],
    highlightJoints: [L.LEFT_HIP, L.LEFT_KNEE, L.LEFT_ANKLE, L.RIGHT_HIP, L.RIGHT_KNEE, L.RIGHT_ANKLE],
    detect(state, landmarks, ts) {
      const leg = pickVisibleSide(landmarks, [L.LEFT_SHOULDER, L.LEFT_HIP, L.LEFT_KNEE, L.LEFT_ANKLE], [L.RIGHT_SHOULDER, L.RIGHT_HIP, L.RIGHT_KNEE, L.RIGHT_ANKLE], 0.5)
      if (!leg) return { repIncrement: 0, phase: state.phase || 'idle', formCue: 'Show full leg profile in frame', validPosture: false, romPct: 0 }
      const [shoulder, hip, knee, ankle] = leg.points
      const kneeAngle = calculateAngleDeg(hip, knee, ankle)
      const uprightOk = shoulder.y < hip.y - 0.06
      const res = runStandardCycle(state, ts, kneeAngle, {
        startHigh: true,
        startThresh: 156,
        peakThresh: 102,
        hysteresisReturnThresh: 154,
        minCycleMs: 600,
        cooldownMs: 320,
        isPostureValid: uprightOk,
        invalidPostureCue: 'Stand tall with shoulders above hips',
        cueGo: 'Lower hips into squat',
        cuePeak: 'Good depth — drive back up',
        cueIncomplete: 'Squat deeper (below parallel)'
      })
      return { ...res, angleDeg: kneeAngle != null ? Math.round(kneeAngle) : null }
    }
  },
  {
    id: 'jump_squats',
    name: 'Jump Squats',
    category: 'Lower Body',
    cameraReady: true,
    mode: 'reps',
    cameraAngle: 'Side or 45° angle',
    placementGuide: 'Leave ~30cm overhead headroom in frame so full jump peak stays visible.',
    defaultSets: 3,
    defaultReps: 12,
    defaultRestSec: 60,
    requiredLandmarks: [[L.LEFT_SHOULDER, L.RIGHT_SHOULDER], [L.LEFT_HIP, L.RIGHT_HIP], [L.LEFT_KNEE, L.RIGHT_KNEE], [L.LEFT_ANKLE, L.RIGHT_ANKLE]],
    highlightJoints: [L.LEFT_HIP, L.LEFT_KNEE, L.LEFT_ANKLE, L.RIGHT_HIP, L.RIGHT_KNEE, L.RIGHT_ANKLE],
    detect(state, landmarks, ts) {
      const leg = pickVisibleSide(landmarks, [L.LEFT_HIP, L.LEFT_KNEE, L.LEFT_ANKLE], [L.RIGHT_HIP, L.RIGHT_KNEE, L.RIGHT_ANKLE], 0.5)
      if (!leg) return { repIncrement: 0, phase: state.phase || 'idle', formCue: 'Show full legs & headroom', validPosture: false, romPct: 0 }
      const [hip, knee, ankle] = leg.points
      const kneeAngle = calculateAngleDeg(hip, knee, ankle)
      const phase = state.phase || 'idle'

      // Capture standing ankle baseline when standing tall before jumping
      if (kneeAngle >= 154 && (phase === 'idle' || phase === 'armed')) {
        state.baselineAnkleY = state.baselineAnkleY == null ? ankle.y : (0.85 * state.baselineAnkleY + 0.15 * ankle.y)
      }

      const liftedOff = state.baselineAnkleY != null && (state.baselineAnkleY - ankle.y) >= 0.022
      let repIncrement = 0
      let formCue = 'Squat down and explode upward'

      if (phase === 'idle' || phase === 'cooldown') {
        if (phase === 'cooldown' && ts - (state.lastRepAt || 0) < 350) {
          return { repIncrement: 0, phase: 'cooldown', formCue: 'Land softly', validPosture: true, romPct: 0, angleDeg: Math.round(kneeAngle) }
        }
        if (kneeAngle >= 154) {
          state.phase = 'armed'
          state.cycleStartAt = null
        }
      } else if (phase === 'armed') {
        if (kneeAngle <= 112) {
          state.phase = 'loaded'
          state.cycleStartAt = ts
          formCue = 'Explode up!'
        }
      } else if (phase === 'loaded') {
        if (kneeAngle >= 150 && liftedOff) {
          state.phase = 'airborne'
          formCue = 'Land under control'
        } else if (kneeAngle >= 158 && !liftedOff && ts - state.cycleStartAt > 1200) {
          // Regular squat without jump takeoff does not count as Jump Squat
          state.phase = 'armed'
          formCue = 'Jump off the floor at the top'
        }
      } else if (phase === 'airborne') {
        if (!liftedOff && kneeAngle >= 140 && ts - state.cycleStartAt >= 550) {
          repIncrement = 1
          state.lastRepAt = ts
          state.phase = 'cooldown'
          formCue = 'Clean jump squat!'
        }
      }

      const romPct = Math.max(0, Math.min(100, Math.round(((156 - kneeAngle) / 50) * 100)))
      return { repIncrement, phase: state.phase || 'idle', formCue, validPosture: true, romPct, angleDeg: Math.round(kneeAngle) }
    }
  },
  {
    id: 'lunges',
    name: 'Lunges',
    category: 'Lower Body',
    cameraReady: true,
    mode: 'reps',
    cameraAngle: 'Side or 45° angle',
    placementGuide: 'Frame full body side-on with room to step forward cleanly.',
    defaultSets: 3,
    defaultReps: 10,
    defaultRestSec: 45,
    requiredLandmarks: [L.LEFT_HIP, L.RIGHT_HIP, L.LEFT_KNEE, L.RIGHT_KNEE, L.LEFT_ANKLE, L.RIGHT_ANKLE],
    highlightJoints: [L.LEFT_HIP, L.LEFT_KNEE, L.LEFT_ANKLE, L.RIGHT_HIP, L.RIGHT_KNEE, L.RIGHT_ANKLE],
    detect(state, landmarks, ts) {
      const lKnee = calculateAngleDeg(landmarks[L.LEFT_HIP], landmarks[L.LEFT_KNEE], landmarks[L.LEFT_ANKLE])
      const rKnee = calculateAngleDeg(landmarks[L.RIGHT_HIP], landmarks[L.RIGHT_KNEE], landmarks[L.RIGHT_ANKLE])
      if (lKnee == null || rKnee == null) return { repIncrement: 0, phase: state.phase || 'idle', formCue: 'Keep both legs visible', validPosture: false, romPct: 0 }

      const legLen = Math.max(distance2D(landmarks[L.LEFT_HIP], landmarks[L.LEFT_ANKLE]), distance2D(landmarks[L.RIGHT_HIP], landmarks[L.RIGHT_ANKLE]), 0.15)
      const strideRatio = Math.abs(landmarks[L.LEFT_ANKLE].x - landmarks[L.RIGHT_ANKLE].x) / legLen
      const minKnee = Math.min(lKnee, rKnee)
      const avgKnee = (lKnee + rKnee) / 2

      // Track peak split depth inside lunge
      const inSplitDepth = minKnee <= 112 && strideRatio >= 0.14
      const res = runStandardCycle(state, ts, inSplitDepth ? minKnee : avgKnee, {
        startHigh: true,
        startThresh: 152,
        peakThresh: 112,
        hysteresisReturnThresh: 150,
        minCycleMs: 600,
        cooldownMs: 320,
        isPostureValid: true,
        cueGo: 'Step forward & drop rear knee',
        cuePeak: 'Good split depth — push back',
        cueIncomplete: 'Step into full split lunge'
      })
      return { ...res, angleDeg: Math.round(minKnee) }
    }
  },
  {
    id: 'reverse_lunges',
    name: 'Reverse Lunges',
    category: 'Lower Body',
    cameraReady: true,
    mode: 'reps',
    cameraAngle: 'Side or 45° angle',
    placementGuide: 'Stand toward front of frame with space behind you to step back.',
    defaultSets: 3,
    defaultReps: 10,
    defaultRestSec: 45,
    requiredLandmarks: [L.LEFT_HIP, L.RIGHT_HIP, L.LEFT_KNEE, L.RIGHT_KNEE, L.LEFT_ANKLE, L.RIGHT_ANKLE],
    highlightJoints: [L.LEFT_HIP, L.LEFT_KNEE, L.LEFT_ANKLE, L.RIGHT_HIP, L.RIGHT_KNEE, L.RIGHT_ANKLE],
    detect(state, landmarks, ts) {
      const lKnee = calculateAngleDeg(landmarks[L.LEFT_HIP], landmarks[L.LEFT_KNEE], landmarks[L.LEFT_ANKLE])
      const rKnee = calculateAngleDeg(landmarks[L.RIGHT_HIP], landmarks[L.RIGHT_KNEE], landmarks[L.RIGHT_ANKLE])
      if (lKnee == null || rKnee == null) return { repIncrement: 0, phase: state.phase || 'idle', formCue: 'Keep both legs visible', validPosture: false, romPct: 0 }

      const legLen = Math.max(distance2D(landmarks[L.LEFT_HIP], landmarks[L.LEFT_ANKLE]), distance2D(landmarks[L.RIGHT_HIP], landmarks[L.RIGHT_ANKLE]), 0.15)
      const strideRatio = Math.abs(landmarks[L.LEFT_ANKLE].x - landmarks[L.RIGHT_ANKLE].x) / legLen
      const minKnee = Math.min(lKnee, rKnee)
      const avgKnee = (lKnee + rKnee) / 2
      const validBottom = minKnee <= 112 && strideRatio >= 0.14

      const res = runStandardCycle(state, ts, validBottom ? minKnee : avgKnee, {
        startHigh: true,
        startThresh: 152,
        peakThresh: 112,
        hysteresisReturnThresh: 150,
        minCycleMs: 600,
        cooldownMs: 320,
        isPostureValid: true,
        cueGo: 'Step back & bend both knees',
        cuePeak: 'Drive up through front heel',
        cueIncomplete: 'Lower rear knee toward floor'
      })
      return { ...res, angleDeg: Math.round(minKnee) }
    }
  },
  {
    id: 'calf_raises',
    name: 'Calf Raises',
    category: 'Lower Body',
    cameraReady: false,
    mode: 'unsupported',
    cameraAngle: 'Unsupported (sub-jitter amplitude)',
    placementGuide: 'Whole-body webcam framing cannot reliably separate ~4cm heel travel from foot landmark jitter.',
    unsupportedReason: 'Disabled after accuracy check: ~3–5 cm heel elevation equals ~1.5–2% vertical travel at full-body camera distance, overlapping monocular pose jitter and causing false counts. Log Calf Raises manually.',
    defaultSets: 4,
    defaultReps: 15,
    defaultRestSec: 30,
    requiredLandmarks: [L.LEFT_ANKLE, L.RIGHT_ANKLE, L.LEFT_HEEL, L.RIGHT_HEEL],
    highlightJoints: [L.LEFT_ANKLE, L.RIGHT_ANKLE]
  },

  /* ==================== FULL BODY & CARDIO ==================== */
  {
    id: 'high_knees',
    name: 'High Knees',
    category: 'Full Body / Cardio',
    cameraReady: true,
    mode: 'alternating_reps',
    cameraAngle: 'Front or 45° angle',
    placementGuide: 'Face camera at ~2m distance with hips, knees, and ankles fully visible.',
    defaultSets: 4,
    defaultReps: 20,
    defaultRestSec: 40,
    requiredLandmarks: [L.LEFT_SHOULDER, L.RIGHT_SHOULDER, L.LEFT_HIP, L.RIGHT_HIP, L.LEFT_KNEE, L.RIGHT_KNEE],
    highlightJoints: [L.LEFT_HIP, L.LEFT_KNEE, L.RIGHT_HIP, L.RIGHT_KNEE],
    detect(state, landmarks, ts) {
      const shMid = midpoint(landmarks[L.LEFT_SHOULDER], landmarks[L.RIGHT_SHOULDER])
      const hipMid = midpoint(landmarks[L.LEFT_HIP], landmarks[L.RIGHT_HIP])
      const torsoLen = Math.max(distance2D(shMid, hipMid), 0.12)
      const uprightOk = shMid && hipMid && shMid.y < hipMid.y - 0.05

      const lKneeHigh = landmarks[L.LEFT_KNEE].y <= landmarks[L.LEFT_HIP].y + 0.07 * torsoLen
      const lKneeLow = landmarks[L.LEFT_KNEE].y >= landmarks[L.LEFT_HIP].y + 0.22 * torsoLen
      const rKneeHigh = landmarks[L.RIGHT_KNEE].y <= landmarks[L.RIGHT_HIP].y + 0.07 * torsoLen
      const rKneeLow = landmarks[L.RIGHT_KNEE].y >= landmarks[L.RIGHT_HIP].y + 0.22 * torsoLen

      return runAlternatingDrive(state, ts, lKneeHigh, lKneeLow, rKneeHigh, rKneeLow, {
        minCadenceMs: 160,
        postureOk: uprightOk,
        invalidCue: 'Stand upright facing camera',
        activeCue: 'Drive knees up to hip height!'
      })
    }
  },
  {
    id: 'mountain_climbers',
    name: 'Mountain Climbers',
    category: 'Full Body / Cardio',
    cameraReady: true,
    mode: 'alternating_reps',
    cameraAngle: 'Side profile',
    placementGuide: 'Place phone on floor or low stand ~2.5m to the side so hands-to-feet plank shows clearly.',
    defaultSets: 4,
    defaultReps: 20,
    defaultRestSec: 45,
    requiredLandmarks: [[L.LEFT_SHOULDER, L.RIGHT_SHOULDER], [L.LEFT_HIP, L.RIGHT_HIP], L.LEFT_KNEE, L.RIGHT_KNEE],
    highlightJoints: [L.LEFT_SHOULDER, L.LEFT_HIP, L.LEFT_KNEE, L.RIGHT_HIP, L.RIGHT_KNEE],
    detect(state, landmarks, ts) {
      const shMid = midpoint(landmarks[L.LEFT_SHOULDER], landmarks[L.RIGHT_SHOULDER])
      const hipMid = midpoint(landmarks[L.LEFT_HIP], landmarks[L.RIGHT_HIP])
      const torsoHoriz = calculateHorizontalAngleDeg(shMid, hipMid)
      const plankOk = torsoHoriz != null && torsoHoriz <= 42

      const lDriveDeg = calculateAngleDeg(shMid, landmarks[L.LEFT_HIP], landmarks[L.LEFT_KNEE])
      const rDriveDeg = calculateAngleDeg(shMid, landmarks[L.RIGHT_HIP], landmarks[L.RIGHT_KNEE])

      const lIn = lDriveDeg != null && lDriveDeg <= 88
      const lOut = lDriveDeg != null && lDriveDeg >= 132
      const rIn = rDriveDeg != null && rDriveDeg <= 88
      const rOut = rDriveDeg != null && rDriveDeg >= 132

      return runAlternatingDrive(state, ts, lIn, lOut, rIn, rOut, {
        minCadenceMs: 160,
        postureOk: plankOk,
        invalidCue: 'Hold horizontal plank posture',
        activeCue: 'Drive knees briskly toward chest'
      })
    }
  },
  {
    id: 'jumping_jacks',
    name: 'Jumping Jacks',
    category: 'Full Body / Cardio',
    cameraReady: true,
    mode: 'reps',
    cameraAngle: 'Front facing',
    placementGuide: 'Face the camera ~2.5m back with generous overhead clearance for full arm sweep.',
    defaultSets: 4,
    defaultReps: 25,
    defaultRestSec: 40,
    requiredLandmarks: [L.LEFT_SHOULDER, L.RIGHT_SHOULDER, L.LEFT_WRIST, L.RIGHT_WRIST, L.LEFT_HIP, L.RIGHT_HIP, L.LEFT_ANKLE, L.RIGHT_ANKLE],
    highlightJoints: [L.LEFT_SHOULDER, L.LEFT_WRIST, L.RIGHT_SHOULDER, L.RIGHT_WRIST, L.LEFT_ANKLE, L.RIGHT_ANKLE],
    detect(state, landmarks, ts) {
      const lArmDeg = calculateAngleDeg(landmarks[L.LEFT_HIP], landmarks[L.LEFT_SHOULDER], landmarks[L.LEFT_WRIST])
      const rArmDeg = calculateAngleDeg(landmarks[L.RIGHT_HIP], landmarks[L.RIGHT_SHOULDER], landmarks[L.RIGHT_WRIST])
      if (lArmDeg == null || rArmDeg == null) return { repIncrement: 0, phase: state.phase || 'idle', formCue: 'Keep arms & legs in view', validPosture: false, romPct: 0 }

      const armAvg = (lArmDeg + rArmDeg) / 2
      const hipWidth = Math.max(Math.abs(landmarks[L.LEFT_HIP].x - landmarks[L.RIGHT_HIP].x), 0.06)
      const ankleRatio = Math.abs(landmarks[L.LEFT_ANKLE].x - landmarks[L.RIGHT_ANKLE].x) / hipWidth
      const legsOpen = ankleRatio >= 1.55
      const legsClosed = ankleRatio <= 1.45

      // Both upper arm elevation AND ankle abduction must agree at peak; otherwise cap metric short of peak
      const coupledMetric = (armAvg >= 122 && !legsOpen) ? 110 : (armAvg <= 52 && !legsClosed ? 60 : armAvg)

      const res = runStandardCycle(state, ts, coupledMetric, {
        startHigh: false, // Closed (arms ~15-40 deg) -> Open peak (arms >= 122 deg) -> Closed
        startThresh: 50,
        peakThresh: 122,
        hysteresisReturnThresh: 54,
        minCycleMs: 420,
        cooldownMs: 220,
        isPostureValid: true,
        cueGo: 'Jump wide & raise arms overhead',
        cuePeak: 'Return arms & feet together',
        cueIncomplete: 'Sync both arms overhead & feet wide'
      })
      return { ...res, angleDeg: Math.round(armAvg) }
    }
  },

  /* ==================== UPPER BODY ==================== */
  {
    id: 'push_ups',
    name: 'Push-ups',
    category: 'Upper Body',
    cameraReady: true,
    mode: 'reps',
    cameraAngle: 'Side or 45° angle',
    placementGuide: 'Set phone on the floor ~2m to your side so full plank body line shows clearly.',
    defaultSets: 4,
    defaultReps: 15,
    defaultRestSec: 45,
    requiredLandmarks: [[L.LEFT_SHOULDER, L.RIGHT_SHOULDER], [L.LEFT_ELBOW, L.RIGHT_ELBOW], [L.LEFT_WRIST, L.RIGHT_WRIST], [L.LEFT_HIP, L.RIGHT_HIP], [L.LEFT_ANKLE, L.RIGHT_ANKLE]],
    highlightJoints: [L.LEFT_SHOULDER, L.LEFT_ELBOW, L.LEFT_WRIST, L.RIGHT_SHOULDER, L.RIGHT_ELBOW, L.RIGHT_WRIST],
    detect(state, landmarks, ts) {
      const chain = pickVisibleSide(
        landmarks,
        [L.LEFT_SHOULDER, L.LEFT_ELBOW, L.LEFT_WRIST, L.LEFT_HIP, L.LEFT_ANKLE],
        [L.RIGHT_SHOULDER, L.RIGHT_ELBOW, L.RIGHT_WRIST, L.RIGHT_HIP, L.RIGHT_ANKLE],
        0.5
      )
      if (!chain) return { repIncrement: 0, phase: state.phase || 'idle', formCue: 'Show side body plank in frame', validPosture: false, romPct: 0 }
      const [shoulder, elbow, wrist, hip, ankle] = chain.points
      const elbowAngle = calculateAngleDeg(shoulder, elbow, wrist)
      const bodyLineDeg = calculateAngleDeg(shoulder, hip, ankle)
      const torsoTilt = calculateHorizontalAngleDeg(shoulder, ankle)
      const plankAligned = bodyLineDeg != null && bodyLineDeg >= 138 && torsoTilt != null && torsoTilt <= 48

      const res = runStandardCycle(state, ts, elbowAngle, {
        startHigh: true,
        startThresh: 152,
        peakThresh: 98,
        hysteresisReturnThresh: 150,
        minCycleMs: 550,
        cooldownMs: 300,
        isPostureValid: plankAligned,
        invalidPostureCue: 'Keep body straight in plank (avoid hip sag)',
        cueGo: 'Lower chest toward floor',
        cuePeak: 'Good depth — press up cleanly',
        cueIncomplete: 'Lower elbows past 90°'
      })
      return { ...res, angleDeg: elbowAngle != null ? Math.round(elbowAngle) : null }
    }
  },
  {
    id: 'knee_push_ups',
    name: 'Knee Push-ups',
    category: 'Upper Body',
    cameraReady: true,
    mode: 'reps',
    cameraAngle: 'Side or 45° angle',
    placementGuide: 'Place camera side-on ~2m away framing wrists, shoulders, hips, and knees.',
    defaultSets: 3,
    defaultReps: 15,
    defaultRestSec: 45,
    requiredLandmarks: [[L.LEFT_SHOULDER, L.RIGHT_SHOULDER], [L.LEFT_ELBOW, L.RIGHT_ELBOW], [L.LEFT_WRIST, L.RIGHT_WRIST], [L.LEFT_HIP, L.RIGHT_HIP], [L.LEFT_KNEE, L.RIGHT_KNEE]],
    highlightJoints: [L.LEFT_SHOULDER, L.LEFT_ELBOW, L.LEFT_WRIST, L.RIGHT_SHOULDER, L.RIGHT_ELBOW, L.RIGHT_WRIST],
    detect(state, landmarks, ts) {
      const chain = pickVisibleSide(
        landmarks,
        [L.LEFT_SHOULDER, L.LEFT_ELBOW, L.LEFT_WRIST, L.LEFT_HIP, L.LEFT_KNEE],
        [L.RIGHT_SHOULDER, L.RIGHT_ELBOW, L.RIGHT_WRIST, L.RIGHT_HIP, L.RIGHT_KNEE],
        0.5
      )
      if (!chain) return { repIncrement: 0, phase: state.phase || 'idle', formCue: 'Show side kneeling plank', validPosture: false, romPct: 0 }
      const [shoulder, elbow, wrist, hip, knee] = chain.points
      const elbowAngle = calculateAngleDeg(shoulder, elbow, wrist)
      const kneePlankLine = calculateAngleDeg(shoulder, hip, knee)
      const torsoTilt = calculateHorizontalAngleDeg(shoulder, knee)
      const aligned = kneePlankLine != null && kneePlankLine >= 135 && torsoTilt != null && torsoTilt <= 50

      const res = runStandardCycle(state, ts, elbowAngle, {
        startHigh: true,
        startThresh: 152,
        peakThresh: 100,
        hysteresisReturnThresh: 150,
        minCycleMs: 550,
        cooldownMs: 300,
        isPostureValid: aligned,
        invalidPostureCue: 'Align shoulders-hips-knees cleanly',
        cueGo: 'Lower chest with elbows ~45°',
        cuePeak: 'Press to full arm lockout',
        cueIncomplete: 'Bend elbows lower before pressing'
      })
      return { ...res, angleDeg: elbowAngle != null ? Math.round(elbowAngle) : null }
    }
  },
  {
    id: 'pull_ups',
    name: 'Pull-ups',
    category: 'Upper Body',
    cameraReady: true,
    mode: 'reps',
    cameraAngle: 'Front or rear 45° angle',
    placementGuide: 'Frame the entire pull-up bar, fully extended arms, and torso overhead.',
    defaultSets: 3,
    defaultReps: 8,
    defaultRestSec: 90,
    requiredLandmarks: [L.LEFT_SHOULDER, L.RIGHT_SHOULDER, L.LEFT_ELBOW, L.RIGHT_ELBOW, L.LEFT_WRIST, L.RIGHT_WRIST, L.NOSE],
    highlightJoints: [L.LEFT_SHOULDER, L.LEFT_ELBOW, L.LEFT_WRIST, L.RIGHT_SHOULDER, L.RIGHT_ELBOW, L.RIGHT_WRIST],
    detect(state, landmarks, ts) {
      const lElb = calculateAngleDeg(landmarks[L.LEFT_SHOULDER], landmarks[L.LEFT_ELBOW], landmarks[L.LEFT_WRIST])
      const rElb = calculateAngleDeg(landmarks[L.RIGHT_SHOULDER], landmarks[L.RIGHT_ELBOW], landmarks[L.RIGHT_WRIST])
      if (lElb == null || rElb == null) return { repIncrement: 0, phase: state.phase || 'idle', formCue: 'Keep bar grip & elbows visible', validPosture: false, romPct: 0 }

      const avgElbow = (lElb + rElb) / 2
      const wristY = (landmarks[L.LEFT_WRIST].y + landmarks[L.RIGHT_WRIST].y) / 2
      const shY = (landmarks[L.LEFT_SHOULDER].y + landmarks[L.RIGHT_SHOULDER].y) / 2
      const handsOverhead = wristY < shY + 0.04

      const res = runStandardCycle(state, ts, avgElbow, {
        startHigh: true,
        startThresh: 145,
        peakThresh: 82,
        hysteresisReturnThresh: 142,
        minCycleMs: 700,
        cooldownMs: 350,
        isPostureValid: handsOverhead,
        invalidPostureCue: 'Hands must stay gripped overhead',
        cueGo: 'Pull chest toward bar',
        cuePeak: 'Chin over bar — lower to full hang',
        cueIncomplete: 'Pull higher before lowering'
      })
      return { ...res, angleDeg: Math.round(avgElbow) }
    }
  },
  {
    id: 'bicep_curls',
    name: 'Bicep Curls',
    category: 'Upper Body',
    cameraReady: true,
    mode: 'reps',
    cameraAngle: 'Front or 45° angle',
    placementGuide: 'Stand facing camera so shoulders, elbows, and wrists stay clearly inside frame.',
    defaultSets: 3,
    defaultReps: 12,
    defaultRestSec: 45,
    requiredLandmarks: [[L.LEFT_SHOULDER, L.RIGHT_SHOULDER], [L.LEFT_ELBOW, L.RIGHT_ELBOW], [L.LEFT_WRIST, L.RIGHT_WRIST], [L.LEFT_HIP, L.RIGHT_HIP]],
    highlightJoints: [L.LEFT_SHOULDER, L.LEFT_ELBOW, L.LEFT_WRIST, L.RIGHT_SHOULDER, L.RIGHT_ELBOW, L.RIGHT_WRIST],
    detect(state, landmarks, ts) {
      const arm = pickVisibleSide(landmarks, [L.LEFT_SHOULDER, L.LEFT_ELBOW, L.LEFT_WRIST, L.LEFT_HIP], [L.RIGHT_SHOULDER, L.RIGHT_ELBOW, L.RIGHT_WRIST, L.RIGHT_HIP], 0.5)
      if (!arm) return { repIncrement: 0, phase: state.phase || 'idle', formCue: 'Keep arms & hips visible', validPosture: false, romPct: 0 }
      const [shoulder, elbow, wrist, hip] = arm.points
      const elbowAngle = calculateAngleDeg(shoulder, elbow, wrist)
      const torsoLen = Math.max(distance2D(shoulder, hip), 0.12)
      const uprightOk = shoulder.y < hip.y - 0.06
      // Prevent overhead swings / shoulder presses from registering as curls
      const elbowPinnedOk = elbow.y >= shoulder.y + 0.06 * torsoLen

      const res = runStandardCycle(state, ts, elbowAngle, {
        startHigh: true,
        startThresh: 146,
        peakThresh: 58,
        hysteresisReturnThresh: 142,
        minCycleMs: 550,
        cooldownMs: 300,
        isPostureValid: uprightOk && elbowPinnedOk,
        invalidPostureCue: 'Keep elbows tucked at your sides',
        cueGo: 'Curl forearms upward',
        cuePeak: 'Full contraction — lower slowly',
        cueIncomplete: 'Curl higher toward shoulder'
      })
      return { ...res, angleDeg: elbowAngle != null ? Math.round(elbowAngle) : null }
    }
  },
  {
    id: 'shoulder_press',
    name: 'Shoulder Press',
    category: 'Upper Body',
    cameraReady: true,
    mode: 'reps',
    cameraAngle: 'Front facing',
    placementGuide: 'Leave space above your head so full overhead lockout fits cleanly in frame.',
    defaultSets: 4,
    defaultReps: 10,
    defaultRestSec: 60,
    requiredLandmarks: [L.LEFT_SHOULDER, L.RIGHT_SHOULDER, L.LEFT_ELBOW, L.RIGHT_ELBOW, L.LEFT_WRIST, L.RIGHT_WRIST, L.NOSE],
    highlightJoints: [L.LEFT_SHOULDER, L.LEFT_ELBOW, L.LEFT_WRIST, L.RIGHT_SHOULDER, L.RIGHT_ELBOW, L.RIGHT_WRIST],
    detect(state, landmarks, ts) {
      const lElb = calculateAngleDeg(landmarks[L.LEFT_SHOULDER], landmarks[L.LEFT_ELBOW], landmarks[L.LEFT_WRIST])
      const rElb = calculateAngleDeg(landmarks[L.RIGHT_SHOULDER], landmarks[L.RIGHT_ELBOW], landmarks[L.RIGHT_WRIST])
      if (lElb == null || rElb == null) return { repIncrement: 0, phase: state.phase || 'idle', formCue: 'Keep both arms visible', validPosture: false, romPct: 0 }

      const avgElbow = (lElb + rElb) / 2
      const wristY = (landmarks[L.LEFT_WRIST].y + landmarks[L.RIGHT_WRIST].y) / 2
      const shY = (landmarks[L.LEFT_SHOULDER].y + landmarks[L.RIGHT_SHOULDER].y) / 2
      const aboveRack = wristY <= shY + 0.09

      const res = runStandardCycle(state, ts, avgElbow, {
        startHigh: false, // Starts at rack (bent <=106°) -> presses to overhead lockout (>=152°) -> back to rack
        startThresh: 106,
        peakThresh: 152,
        hysteresisReturnThresh: 112,
        minCycleMs: 550,
        cooldownMs: 300,
        isPostureValid: aboveRack,
        invalidPostureCue: 'Hold hands at shoulder rack height',
        cueGo: 'Press weights straight overhead',
        cuePeak: 'Lockout achieved — lower to shoulders',
        cueIncomplete: 'Press fully overhead'
      })
      return { ...res, angleDeg: Math.round(avgElbow) }
    }
  },
  {
    id: 'lateral_raises',
    name: 'Lateral Raises',
    category: 'Upper Body',
    cameraReady: true,
    mode: 'reps',
    cameraAngle: 'Front facing',
    placementGuide: 'Face camera with full wingspan clearance on both left and right sides.',
    defaultSets: 3,
    defaultReps: 15,
    defaultRestSec: 45,
    requiredLandmarks: [L.LEFT_HIP, L.RIGHT_HIP, L.LEFT_SHOULDER, L.RIGHT_SHOULDER, L.LEFT_ELBOW, L.RIGHT_ELBOW, L.LEFT_WRIST, L.RIGHT_WRIST],
    highlightJoints: [L.LEFT_SHOULDER, L.LEFT_WRIST, L.RIGHT_SHOULDER, L.RIGHT_WRIST],
    detect(state, landmarks, ts) {
      const lAbd = calculateAngleDeg(landmarks[L.LEFT_HIP], landmarks[L.LEFT_SHOULDER], landmarks[L.LEFT_WRIST])
      const rAbd = calculateAngleDeg(landmarks[L.RIGHT_HIP], landmarks[L.RIGHT_SHOULDER], landmarks[L.RIGHT_WRIST])
      const lElb = calculateAngleDeg(landmarks[L.LEFT_SHOULDER], landmarks[L.LEFT_ELBOW], landmarks[L.LEFT_WRIST])
      const rElb = calculateAngleDeg(landmarks[L.RIGHT_SHOULDER], landmarks[L.RIGHT_ELBOW], landmarks[L.RIGHT_WRIST])
      if (lAbd == null || rAbd == null || lElb == null || rElb == null) return { repIncrement: 0, phase: state.phase || 'idle', formCue: 'Keep full wingspan in frame', validPosture: false, romPct: 0 }

      const avgAbd = (lAbd + rAbd) / 2
      const armsLongEnough = (lElb + rElb) / 2 >= 122

      const res = runStandardCycle(state, ts, avgAbd, {
        startHigh: false, // Bottom at sides (<=35°) -> Horizontal T peak (>=74°) -> Bottom
        startThresh: 35,
        peakThresh: 74,
        hysteresisReturnThresh: 38,
        minCycleMs: 550,
        cooldownMs: 280,
        isPostureValid: armsLongEnough,
        invalidPostureCue: 'Keep slight soft bend in elbows (avoid curling)',
        cueGo: 'Raise arms out to shoulder height',
        cuePeak: 'Shoulder level reached — lower slowly',
        cueIncomplete: 'Lift higher to shoulder level'
      })
      return { ...res, angleDeg: Math.round(avgAbd) }
    }
  },
  {
    id: 'tricep_dips',
    name: 'Tricep Dips',
    category: 'Upper Body',
    cameraReady: true,
    mode: 'reps',
    cameraAngle: 'Side profile',
    placementGuide: 'Film side-on framing bench/chair edge, wrists, elbows, shoulders, and hips.',
    defaultSets: 3,
    defaultReps: 12,
    defaultRestSec: 45,
    requiredLandmarks: [[L.LEFT_SHOULDER, L.RIGHT_SHOULDER], [L.LEFT_ELBOW, L.RIGHT_ELBOW], [L.LEFT_WRIST, L.RIGHT_WRIST], [L.LEFT_HIP, L.RIGHT_HIP]],
    highlightJoints: [L.LEFT_SHOULDER, L.LEFT_ELBOW, L.LEFT_WRIST, L.RIGHT_SHOULDER, L.RIGHT_ELBOW, L.RIGHT_WRIST],
    detect(state, landmarks, ts) {
      const arm = pickVisibleSide(landmarks, [L.LEFT_SHOULDER, L.LEFT_ELBOW, L.LEFT_WRIST, L.LEFT_HIP], [L.RIGHT_SHOULDER, L.RIGHT_ELBOW, L.RIGHT_WRIST, L.RIGHT_HIP], 0.5)
      if (!arm) return { repIncrement: 0, phase: state.phase || 'idle', formCue: 'Keep arm & hip side profile visible', validPosture: false, romPct: 0 }
      const [shoulder, elbow, wrist, hip] = arm.points
      const elbowAngle = calculateAngleDeg(shoulder, elbow, wrist)
      const dipPosture = hip.y >= shoulder.y && wrist.y >= shoulder.y

      const res = runStandardCycle(state, ts, elbowAngle, {
        startHigh: true,
        startThresh: 146,
        peakThresh: 102,
        hysteresisReturnThresh: 145,
        minCycleMs: 550,
        cooldownMs: 300,
        isPostureValid: dipPosture,
        invalidPostureCue: 'Support hands behind hips on bench',
        cueGo: 'Lower hips cleanly',
        cuePeak: 'Press through palms to lockout',
        cueIncomplete: 'Bend elbows deeper toward 90°'
      })
      return { ...res, angleDeg: elbowAngle != null ? Math.round(elbowAngle) : null }
    }
  },

  /* ==================== CORE ==================== */
  {
    id: 'sit_ups',
    name: 'Sit-ups',
    category: 'Core',
    cameraReady: true,
    mode: 'reps',
    cameraAngle: 'Side profile',
    placementGuide: 'Place phone sideways on the floor ~2m away framing mat from head to feet.',
    defaultSets: 3,
    defaultReps: 15,
    defaultRestSec: 45,
    requiredLandmarks: [[L.LEFT_SHOULDER, L.RIGHT_SHOULDER], [L.LEFT_HIP, L.RIGHT_HIP], [L.LEFT_KNEE, L.RIGHT_KNEE]],
    highlightJoints: [L.LEFT_SHOULDER, L.LEFT_HIP, L.LEFT_KNEE, L.RIGHT_SHOULDER, L.RIGHT_HIP, L.RIGHT_KNEE],
    detect(state, landmarks, ts) {
      const side = pickVisibleSide(landmarks, [L.LEFT_SHOULDER, L.LEFT_HIP, L.LEFT_KNEE], [L.RIGHT_SHOULDER, L.RIGHT_HIP, L.RIGHT_KNEE], 0.5)
      if (!side) return { repIncrement: 0, phase: state.phase || 'idle', formCue: 'Lie side-on to camera', validPosture: false, romPct: 0 }
      const [shoulder, hip, knee] = side.points
      const hipAngle = calculateAngleDeg(shoulder, hip, knee)
      const notStanding = hip.y >= knee.y - 0.15

      const res = runStandardCycle(state, ts, hipAngle, {
        startHigh: true, // Supine start ~125-145° -> Peak upright <= 74° -> Return supine >= 118°
        startThresh: 120,
        peakThresh: 74,
        hysteresisReturnThresh: 118,
        minCycleMs: 650,
        cooldownMs: 320,
        isPostureValid: notStanding,
        invalidPostureCue: 'Lie flat with knees bent',
        cueGo: 'Curl torso upright toward knees',
        cuePeak: 'Top reached — lower back cleanly',
        cueIncomplete: 'Sit all the way up'
      })
      return { ...res, angleDeg: hipAngle != null ? Math.round(hipAngle) : null }
    }
  },
  {
    id: 'crunches',
    name: 'Crunches',
    category: 'Core',
    cameraReady: true,
    mode: 'reps',
    cameraAngle: 'Side profile',
    placementGuide: 'Film side-on lying flat with knees bent so shoulder curl is clearly visible.',
    defaultSets: 3,
    defaultReps: 20,
    defaultRestSec: 30,
    requiredLandmarks: [[L.LEFT_SHOULDER, L.RIGHT_SHOULDER], [L.LEFT_HIP, L.RIGHT_HIP], [L.LEFT_KNEE, L.RIGHT_KNEE], [L.LEFT_ANKLE, L.RIGHT_ANKLE]],
    highlightJoints: [L.LEFT_SHOULDER, L.LEFT_HIP, L.LEFT_KNEE, L.RIGHT_SHOULDER, L.RIGHT_HIP, L.RIGHT_KNEE],
    detect(state, landmarks, ts) {
      const side = pickVisibleSide(landmarks, [L.LEFT_SHOULDER, L.LEFT_HIP, L.LEFT_KNEE, L.LEFT_ANKLE], [L.RIGHT_SHOULDER, L.RIGHT_HIP, L.RIGHT_KNEE, L.RIGHT_ANKLE], 0.5)
      if (!side) return { repIncrement: 0, phase: state.phase || 'idle', formCue: 'Show side mat profile', validPosture: false, romPct: 0 }
      const [shoulder, hip, knee, ankle] = side.points
      const hipAngle = calculateAngleDeg(shoulder, hip, knee)
      const kneeAngle = calculateAngleDeg(hip, knee, ankle)
      const bentKnees = kneeAngle != null && kneeAngle <= 142

      const res = runStandardCycle(state, ts, hipAngle, {
        startHigh: true,
        startThresh: 122,
        peakThresh: 102,
        hysteresisReturnThresh: 120,
        minCycleMs: 450,
        cooldownMs: 260,
        isPostureValid: bentKnees,
        invalidPostureCue: 'Keep knees bent on floor',
        cueGo: 'Crunch shoulders off mat',
        cuePeak: 'Pause at peak — lower shoulders',
        cueIncomplete: 'Lift shoulder blades clear of floor'
      })
      return { ...res, angleDeg: hipAngle != null ? Math.round(hipAngle) : null }
    }
  },
  {
    id: 'bicycle_crunches',
    name: 'Bicycle Crunches',
    category: 'Core',
    cameraReady: false,
    mode: 'unsupported',
    cameraAngle: 'Unsupported (self-occlusion)',
    placementGuide: 'Supine oblique rotation repeatedly hides far-side shoulder/knee and swaps Left/Right landmarks.',
    unsupportedReason: 'Disabled after accuracy validation: contralateral elbow-to-knee twisting causes severe self-occlusion and frequent Left/Right limb label swaps in single-camera 2D pose tracking. Use manual logging.',
    defaultSets: 3,
    defaultReps: 20,
    defaultRestSec: 40,
    requiredLandmarks: [L.LEFT_SHOULDER, L.RIGHT_SHOULDER, L.LEFT_KNEE, L.RIGHT_KNEE],
    highlightJoints: []
  },
  {
    id: 'leg_raises',
    name: 'Leg Raises',
    category: 'Core',
    cameraReady: true,
    mode: 'reps',
    cameraAngle: 'Side profile',
    placementGuide: 'Lie side-on flat on the mat framing torso and full extended legs.',
    defaultSets: 3,
    defaultReps: 15,
    defaultRestSec: 45,
    requiredLandmarks: [[L.LEFT_SHOULDER, L.RIGHT_SHOULDER], [L.LEFT_HIP, L.RIGHT_HIP], [L.LEFT_KNEE, L.RIGHT_KNEE], [L.LEFT_ANKLE, L.RIGHT_ANKLE]],
    highlightJoints: [L.LEFT_SHOULDER, L.LEFT_HIP, L.LEFT_ANKLE, L.RIGHT_SHOULDER, L.RIGHT_HIP, L.RIGHT_ANKLE],
    detect(state, landmarks, ts) {
      const side = pickVisibleSide(landmarks, [L.LEFT_SHOULDER, L.LEFT_HIP, L.LEFT_KNEE, L.LEFT_ANKLE], [L.RIGHT_SHOULDER, L.RIGHT_HIP, L.RIGHT_KNEE, L.RIGHT_ANKLE], 0.5)
      if (!side) return { repIncrement: 0, phase: state.phase || 'idle', formCue: 'Keep full body side-on in frame', validPosture: false, romPct: 0 }
      const [shoulder, hip, knee, ankle] = side.points
      const hipRaiseAngle = calculateAngleDeg(shoulder, hip, ankle)
      const legStraight = calculateAngleDeg(hip, knee, ankle) >= 132
      const torsoFlat = calculateHorizontalAngleDeg(shoulder, hip) <= 32

      const res = runStandardCycle(state, ts, hipRaiseAngle, {
        startHigh: true, // Lying flat (~165-180°) -> Raised vertical legs (<=108°) -> Return flat (>=148°)
        startThresh: 150,
        peakThresh: 108,
        hysteresisReturnThresh: 146,
        minCycleMs: 650,
        cooldownMs: 320,
        isPostureValid: legStraight && torsoFlat,
        invalidPostureCue: 'Keep back flat on mat & legs straight',
        cueGo: 'Raise straight legs toward ceiling',
        cuePeak: 'Lower slowly without arching back',
        cueIncomplete: 'Raise legs closer to vertical'
      })
      return { ...res, angleDeg: hipRaiseAngle != null ? Math.round(hipRaiseAngle) : null }
    }
  },
  {
    id: 'flutter_kicks',
    name: 'Flutter Kicks',
    category: 'Core',
    cameraReady: false,
    mode: 'unsupported',
    cameraAngle: 'Unsupported (high-frequency blur)',
    placementGuide: 'Rapid low-amplitude floor ankle kicks trigger motion blur and leg-swap tracking errors.',
    unsupportedReason: 'Disabled after accuracy validation: small rapid vertical ankle kicks near floor height suffer depth ambiguity and Left/Right ankle overlap in 30fps browser pose estimation. Log manually.',
    defaultSets: 3,
    defaultReps: 30,
    defaultRestSec: 30,
    requiredLandmarks: [L.LEFT_ANKLE, L.RIGHT_ANKLE, L.LEFT_HIP, L.RIGHT_HIP],
    highlightJoints: []
  },
  {
    id: 'russian_twists',
    name: 'Russian Twists',
    category: 'Core',
    cameraReady: false,
    mode: 'unsupported',
    cameraAngle: 'Unsupported (Z-depth rotation)',
    placementGuide: 'Seated axial twisting rotates along camera Z-depth where 2D pose accuracy is noisy.',
    unsupportedReason: 'Disabled after accuracy validation: torso twisting moves shoulders primarily along monocular camera Z-depth where single-camera 2D landmarks exhibit high noise. Log manually.',
    defaultSets: 3,
    defaultReps: 20,
    defaultRestSec: 40,
    requiredLandmarks: [L.LEFT_SHOULDER, L.RIGHT_SHOULDER, L.LEFT_HIP, L.RIGHT_HIP],
    highlightJoints: []
  },
  {
    id: 'plank',
    name: 'Plank',
    category: 'Core',
    cameraReady: true,
    mode: 'hold',
    cameraAngle: 'Side profile',
    placementGuide: 'Place camera side-on so full body from head to ankles stays aligned horizontally.',
    defaultSets: 3,
    defaultReps: 1,
    defaultDurationSec: 45,
    defaultRestSec: 45,
    requiredLandmarks: [[L.LEFT_SHOULDER, L.RIGHT_SHOULDER], [L.LEFT_HIP, L.RIGHT_HIP], [L.LEFT_ANKLE, L.RIGHT_ANKLE]],
    highlightJoints: [L.LEFT_SHOULDER, L.LEFT_HIP, L.LEFT_ANKLE, L.RIGHT_SHOULDER, L.RIGHT_HIP, L.RIGHT_ANKLE],
    detect(state, landmarks, ts) {
      const chain = pickVisibleSide(landmarks, [L.LEFT_SHOULDER, L.LEFT_HIP, L.LEFT_ANKLE], [L.RIGHT_SHOULDER, L.RIGHT_HIP, L.RIGHT_ANKLE], 0.5)
      if (!chain) {
        state.lastTs = ts
        return { holdDeltaMs: 0, repIncrement: 0, phase: 'paused_visibility', formCue: 'Keep side plank line in frame', validPosture: false, romPct: 0 }
      }

      const [shoulder, hip, ankle] = chain.points
      const bodyLineDeg = calculateAngleDeg(shoulder, hip, ankle)
      const tiltDeg = calculateHorizontalAngleDeg(shoulder, ankle)

      // Determine whether hips sag or pike
      const aligned = bodyLineDeg != null && bodyLineDeg >= 148 && tiltDeg != null && tiltDeg <= 36
      const dt = state.lastTs ? Math.max(0, Math.min(250, ts - state.lastTs)) : 0
      state.lastTs = ts

      let formCue = 'Hold plank steady'
      if (aligned) {
        formCue = `Strong alignment (${Math.round(bodyLineDeg)}°)`
      } else if (tiltDeg > 36) {
        formCue = 'Get down into horizontal floor plank'
      } else if (bodyLineDeg < 148) {
        formCue = hip.y < (shoulder.y + ankle.y) / 2
          ? 'Lower hips slightly — avoiding pike'
          : 'Lift hips slightly — brace core'
      }

      return {
        holdDeltaMs: aligned ? dt : 0,
        repIncrement: 0,
        phase: aligned ? 'holding' : 'align_form',
        formCue,
        validPosture: aligned,
        romPct: aligned ? 100 : 40,
        angleDeg: bodyLineDeg != null ? Math.round(bodyLineDeg) : null
      }
    }
  }
]

export const AI_EXERCISE_MAP = Object.fromEntries(AI_EXERCISES.map(ex => [ex.id, ex]))

export const AI_EXERCISE_CATEGORIES = ['All', 'Lower Body', 'Full Body / Cardio', 'Upper Body', 'Core']

export function getExerciseById(id) {
  return AI_EXERCISE_MAP[id] || null
}

/**
 * Checks whether all landmarks for an exercise are present in a single frame.
 */
export function hasExerciseLandmarks(exercise, landmarks, minVis = 0.5) {
  if (!exercise || !Array.isArray(landmarks)) return false
  for (const spec of (exercise.requiredLandmarks || [])) {
    if (Array.isArray(spec)) {
      if (!spec.some(idx => isLandmarkValid(landmarks[idx], minVis))) return false
    } else if (!isLandmarkValid(landmarks[spec], minVis)) {
      return false
    }
  }
  return true
}
