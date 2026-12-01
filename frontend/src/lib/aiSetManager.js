/**
 * IRONX AI Workout Set, Rep, Hold Duration & Rest Timer State Manager
 * Keeps AI-counted repetitions strictly audit-separated from manual user corrections.
 */

export function createAiWorkoutController(config = {}) {
  const mode = config.mode === 'hold' ? 'hold' : 'reps'
  const targetSets = Math.max(1, Number(config.targetSets) || 3)
  const targetReps = Math.max(1, Number(config.targetReps) || 12)
  const targetDurationSec = Math.max(5, Number(config.targetDurationSec) || 45)
  const restSec = Math.max(0, Number(config.restSec) ?? 45)

  return {
    exerciseId: config.exerciseId || '',
    exerciseName: config.exerciseName || '',
    mode,
    targetSets,
    targetReps,
    targetDurationSec,
    restSec,
    currentSet: 1,
    // Current active set counters
    aiRepsInSet: 0,
    manualAdjustInSet: 0,
    holdMsInSet: 0,
    leftCountInSet: 0,
    rightCountInSet: 0,
    // Completed sets archive
    completedSets: [],
    // Rest timer state
    status: 'ready', // 'ready' | 'countdown' | 'tracking' | 'resting' | 'paused' | 'completed'
    restStartedAt: null,
    restRemainingSec: 0,
    startedAt: null,
    endedAt: null,
    // Telemetry
    totalFrames: 0,
    confidenceSum: 0,
    detectorState: {}
  }
}

export function getCurrentSetTotalReps(ctrl) {
  return Math.max(0, (ctrl.aiRepsInSet || 0) + (ctrl.manualAdjustInSet || 0))
}

/**
 * Transitions the controller when a completed set finishes (either via target threshold or user action).
 */
export function completeCurrentSet(ctrl, nowMs = Date.now(), reason = 'target_reached') {
  const aiReps = ctrl.aiRepsInSet || 0
  const manualDelta = ctrl.manualAdjustInSet || 0
  const totalReps = Math.max(0, aiReps + manualDelta)
  const holdSec = Math.round((ctrl.holdMsInSet || 0) / 1000)

  const setRecord = {
    setNumber: ctrl.currentSet,
    targetReps: ctrl.mode === 'hold' ? ctrl.targetDurationSec : ctrl.targetReps,
    aiCountedReps: aiReps,
    manualAdjustedReps: manualDelta,
    completedReps: totalReps,
    holdDurationSec: ctrl.mode === 'hold' ? holdSec : undefined,
    leftCount: ctrl.leftCountInSet || 0,
    rightCount: ctrl.rightCountInSet || 0,
    completionReason: reason,
    completedAt: new Date(nowMs).toISOString()
  }

  const nextCompleted = [...ctrl.completedSets, setRecord]
  const allDone = nextCompleted.length >= ctrl.targetSets

  if (allDone) {
    return {
      ...ctrl,
      completedSets: nextCompleted,
      status: 'completed',
      restRemainingSec: 0,
      restStartedAt: null,
      endedAt: nowMs
    }
  }

  // Enter rest countdown (or go directly to ready if restSec === 0)
  return {
    ...ctrl,
    completedSets: nextCompleted,
    currentSet: ctrl.currentSet + 1,
    aiRepsInSet: 0,
    manualAdjustInSet: 0,
    holdMsInSet: 0,
    leftCountInSet: 0,
    rightCountInSet: 0,
    detectorState: {},
    status: ctrl.restSec > 0 ? 'resting' : 'tracking',
    restStartedAt: ctrl.restSec > 0 ? nowMs : null,
    restRemainingSec: ctrl.restSec
  }
}

/**
 * Applies a detector frame result while enforcing set targets and rest-period lock.
 */
export function applyDetectorOutput(ctrl, output, nowMs = Date.now(), frameConfidence = 0) {
  const next = {
    ...ctrl,
    totalFrames: (ctrl.totalFrames || 0) + 1,
    confidenceSum: (ctrl.confidenceSum || 0) + (Number(frameConfidence) || 0)
  }

  if (next.status !== 'tracking') return next

  if (next.mode === 'hold') {
    const delta = Math.max(0, Number(output?.holdDeltaMs) || 0)
    next.holdMsInSet = (next.holdMsInSet || 0) + delta
    if (next.holdMsInSet >= next.targetDurationSec * 1000) {
      return completeCurrentSet(next, nowMs, 'hold_target_reached')
    }
    return next
  }

  const inc = Math.max(0, Number(output?.repIncrement) || 0)
  if (inc > 0) {
    next.aiRepsInSet = (next.aiRepsInSet || 0) + inc
  }
  if (output?.leftCount != null) next.leftCountInSet = output.leftCount
  if (output?.rightCount != null) next.rightCountInSet = output.rightCount

  if (getCurrentSetTotalReps(next) >= next.targetReps) {
    return completeCurrentSet(next, nowMs, 'rep_target_reached')
  }

  return next
}

/**
 * Explicit user-initiated manual adjustment (+1 / -1) tracked separately for full auditability.
 */
export function applyManualRepAdjustment(ctrl, delta = 1, nowMs = Date.now()) {
  if (ctrl.status === 'completed') return ctrl
  const curTotal = getCurrentSetTotalReps(ctrl)
  const clampedDelta = curTotal + delta < 0 ? -curTotal : delta

  const next = {
    ...ctrl,
    manualAdjustInSet: (ctrl.manualAdjustInSet || 0) + clampedDelta
  }

  if (next.mode !== 'hold' && getCurrentSetTotalReps(next) >= next.targetReps && next.status === 'tracking') {
    return completeCurrentSet(next, nowMs, 'manual_target_reached')
  }
  return next
}

/**
 * Updates rest countdown elapsed time cleanly using timestamps.
 */
export function tickRestTimer(ctrl, nowMs = Date.now()) {
  if (ctrl.status !== 'resting' || !ctrl.restStartedAt) return ctrl
  const elapsedSec = Math.floor((nowMs - ctrl.restStartedAt) / 1000)
  const remaining = Math.max(0, ctrl.restSec - elapsedSec)
  if (remaining === 0) {
    return {
      ...ctrl,
      status: 'tracking',
      restStartedAt: null,
      restRemainingSec: 0,
      detectorState: {}
    }
  }
  return {
    ...ctrl,
    restRemainingSec: remaining
  }
}

/**
 * Aggregates final AI workout summary ready for MongoDB Atlas & SQLite persistence.
 */
export function summarizeAiWorkoutSession(ctrl, nowMs = Date.now()) {
  // Include any in-progress set that recorded work if user finishes early
  const sets = [...ctrl.completedSets]
  const currentTotal = getCurrentSetTotalReps(ctrl)
  const currentHoldSec = Math.round((ctrl.holdMsInSet || 0) / 1000)

  if (
    ctrl.status !== 'completed' &&
    ((ctrl.mode !== 'hold' && currentTotal > 0) || (ctrl.mode === 'hold' && currentHoldSec > 0))
  ) {
    sets.push({
      setNumber: ctrl.currentSet,
      targetReps: ctrl.mode === 'hold' ? ctrl.targetDurationSec : ctrl.targetReps,
      aiCountedReps: ctrl.aiRepsInSet || 0,
      manualAdjustedReps: ctrl.manualAdjustInSet || 0,
      completedReps: currentTotal,
      holdDurationSec: ctrl.mode === 'hold' ? currentHoldSec : undefined,
      leftCount: ctrl.leftCountInSet || 0,
      rightCount: ctrl.rightCountInSet || 0,
      completionReason: 'finished_partial_set',
      completedAt: new Date(nowMs).toISOString()
    })
  }

  const aiCountedReps = sets.reduce((s, x) => s + (x.aiCountedReps || 0), 0)
  const manualAdjustedReps = sets.reduce((s, x) => s + (x.manualAdjustedReps || 0), 0)
  const totalCompletedReps = sets.reduce((s, x) => s + (x.completedReps || 0), 0)
  const avgConfidence = ctrl.totalFrames > 0
    ? Math.round((ctrl.confidenceSum / ctrl.totalFrames) * 100) / 100
    : 0
  const startMs = ctrl.startedAt || nowMs
  const endMs = ctrl.endedAt || nowMs
  const totalDurationSec = Math.max(1, Math.round((endMs - startMs) / 1000))

  return {
    exercise_id: ctrl.exerciseId,
    exercise_name: ctrl.exerciseName,
    mode: ctrl.mode,
    date: new Date(startMs).toISOString().slice(0, 10),
    start_time: new Date(startMs).toISOString(),
    end_time: new Date(endMs).toISOString(),
    total_duration_sec: totalDurationSec,
    set_count: sets.length,
    target_sets: ctrl.targetSets,
    target_reps_per_set: ctrl.mode === 'hold' ? ctrl.targetDurationSec : ctrl.targetReps,
    sets,
    ai_counted_reps: aiCountedReps,
    manual_adjusted_reps: manualAdjustedReps,
    total_completed_reps: totalCompletedReps,
    tracking_quality: {
      avg_confidence: avgConfidence,
      total_frames: ctrl.totalFrames || 0,
      avg_fps: totalDurationSec > 0 ? Math.round(((ctrl.totalFrames || 0) / totalDurationSec) * 10) / 10 : 0,
      model: 'MediaPipe Pose Landmarker Lite Float16'
    },
    status: sets.length >= ctrl.targetSets ? 'completed' : (sets.length > 0 ? 'partial' : 'cancelled')
  }
}
