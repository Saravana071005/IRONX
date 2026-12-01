/**
 * IRONX On-Device AI Pose Estimation Engine
 * Powered by @mediapipe/tasks-vision (Apache-2.0 License).
 * Runs 100% in-browser via WebAssembly/WebGL; raw camera frames never leave the device.
 */

export const LANDMARK = {
  NOSE: 0,
  LEFT_EYE_INNER: 1,
  LEFT_EYE: 2,
  LEFT_EYE_OUTER: 3,
  RIGHT_EYE_INNER: 4,
  RIGHT_EYE: 5,
  RIGHT_EYE_OUTER: 6,
  LEFT_EAR: 7,
  RIGHT_EAR: 8,
  MOUTH_LEFT: 9,
  MOUTH_RIGHT: 10,
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13,
  RIGHT_ELBOW: 14,
  LEFT_WRIST: 15,
  RIGHT_WRIST: 16,
  LEFT_PINKY: 17,
  RIGHT_PINKY: 18,
  LEFT_INDEX: 19,
  RIGHT_INDEX: 20,
  LEFT_THUMB: 21,
  RIGHT_THUMB: 22,
  LEFT_HIP: 23,
  RIGHT_HIP: 24,
  LEFT_KNEE: 25,
  RIGHT_KNEE: 26,
  LEFT_ANKLE: 27,
  RIGHT_ANKLE: 28,
  LEFT_HEEL: 29,
  RIGHT_HEEL: 30,
  LEFT_FOOT_INDEX: 31,
  RIGHT_FOOT_INDEX: 32
}

// Anatomical skeleton connections tailored for exercise tracking clarity
export const POSE_SKELETON_CONNECTIONS = [
  // Torso box
  [LANDMARK.LEFT_SHOULDER, LANDMARK.RIGHT_SHOULDER],
  [LANDMARK.LEFT_SHOULDER, LANDMARK.LEFT_HIP],
  [LANDMARK.RIGHT_SHOULDER, LANDMARK.RIGHT_HIP],
  [LANDMARK.LEFT_HIP, LANDMARK.RIGHT_HIP],
  // Head reference lines
  [LANDMARK.NOSE, LANDMARK.LEFT_EAR],
  [LANDMARK.NOSE, LANDMARK.RIGHT_EAR],
  // Left & Right Arms
  [LANDMARK.LEFT_SHOULDER, LANDMARK.LEFT_ELBOW],
  [LANDMARK.LEFT_ELBOW, LANDMARK.LEFT_WRIST],
  [LANDMARK.RIGHT_SHOULDER, LANDMARK.RIGHT_ELBOW],
  [LANDMARK.RIGHT_ELBOW, LANDMARK.RIGHT_WRIST],
  // Left & Right Legs
  [LANDMARK.LEFT_HIP, LANDMARK.LEFT_KNEE],
  [LANDMARK.LEFT_KNEE, LANDMARK.LEFT_ANKLE],
  [LANDMARK.LEFT_ANKLE, LANDMARK.LEFT_HEEL],
  [LANDMARK.LEFT_ANKLE, LANDMARK.LEFT_FOOT_INDEX],
  [LANDMARK.LEFT_HEEL, LANDMARK.LEFT_FOOT_INDEX],
  [LANDMARK.RIGHT_HIP, LANDMARK.RIGHT_KNEE],
  [LANDMARK.RIGHT_KNEE, LANDMARK.RIGHT_ANKLE],
  [LANDMARK.RIGHT_ANKLE, LANDMARK.RIGHT_HEEL],
  [LANDMARK.RIGHT_ANKLE, LANDMARK.RIGHT_FOOT_INDEX],
  [LANDMARK.RIGHT_HEEL, LANDMARK.RIGHT_FOOT_INDEX]
]

export const POSE_MODEL_INFO = {
  packageName: '@mediapipe/tasks-vision',
  packageVersion: '1.2.3',
  license: 'Apache-2.0',
  modelName: 'MediaPipe Pose Landmarker (Lite Float16)',
  localModelPath: '/mediapipe/models/pose_landmarker_lite.task',
  modelUrl: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
  localWasmPath: '/mediapipe/wasm',
  cdnWasmPath: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm'
}

/**
 * Computes landmark visibility score cleanly in [0, 1].
 */
export function getVisibility(lm) {
  if (!lm) return 0
  const v = lm.visibility != null ? Number(lm.visibility) : (lm.presence != null ? Number(lm.presence) : 1)
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0
}

/**
 * Checks whether a single landmark has finite normalized coordinates and sufficient confidence.
 */
export function isLandmarkValid(lm, minVis = 0.5) {
  if (!lm) return false
  if (!Number.isFinite(lm.x) || !Number.isFinite(lm.y)) return false
  return getVisibility(lm) >= minVis
}

/**
 * Euclidean 2D distance between two normalized landmarks.
 */
export function distance2D(a, b) {
  if (!a || !b || !Number.isFinite(a.x) || !Number.isFinite(b.x)) return 0
  return Math.hypot(a.x - b.x, a.y - b.y)
}

/**
 * Midpoint of two landmarks (averaging coordinates and taking minimum visibility).
 */
export function midpoint(a, b) {
  if (!a || !b) return a || b || null
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    z: ((a.z || 0) + (b.z || 0)) / 2,
    visibility: Math.min(getVisibility(a), getVisibility(b))
  }
}

/**
 * Interior vertex angle ABC in degrees [0, 180], where b is the joint vertex.
 */
export function calculateAngleDeg(a, b, c) {
  if (!a || !b || !c) return null
  const v1x = a.x - b.x
  const v1y = a.y - b.y
  const v2x = c.x - b.x
  const v2y = c.y - b.y
  const m1 = Math.hypot(v1x, v1y)
  const m2 = Math.hypot(v2x, v2y)
  if (m1 < 1e-6 || m2 < 1e-6) return null
  const dot = v1x * v2x + v1y * v2y
  const cos = Math.max(-1, Math.min(1, dot / (m1 * m2)))
  return (Math.acos(cos) * 180) / Math.PI
}

/**
 * Angle (0..90 deg) of segment A->B relative to horizontal image X axis.
 * 0 deg = completely horizontal (e.g. floor plank); 90 deg = completely vertical (standing).
 */
export function calculateHorizontalAngleDeg(a, b) {
  if (!a || !b) return null
  const dx = Math.abs(b.x - a.x)
  const dy = Math.abs(b.y - a.y)
  if (dx < 1e-6 && dy < 1e-6) return null
  return (Math.atan2(dy, dx) * 180) / Math.PI
}

/**
 * Angle (0..90 deg) of segment A->B relative to vertical Y axis.
 * 0 deg = straight upright; 90 deg = horizontal.
 */
export function calculateVerticalAngleDeg(a, b) {
  const horiz = calculateHorizontalAngleDeg(a, b)
  return horiz == null ? null : 90 - horiz
}

/**
 * Chooses the clearer anatomical side chain (or averages when both sides exceed threshold).
 */
export function pickVisibleSide(landmarks, leftIndices, rightIndices, minVis = 0.5) {
  if (!Array.isArray(landmarks)) return null
  const leftPts = leftIndices.map(i => landmarks[i])
  const rightPts = rightIndices.map(i => landmarks[i])

  const leftOk = leftPts.every(p => isLandmarkValid(p, minVis))
  const rightOk = rightPts.every(p => isLandmarkValid(p, minVis))

  if (!leftOk && !rightOk) return null

  const leftVis = leftOk ? leftPts.reduce((s, p) => s + getVisibility(p), 0) / leftPts.length : -1
  const rightVis = rightOk ? rightPts.reduce((s, p) => s + getVisibility(p), 0) / rightPts.length : -1

  if (leftOk && !rightOk) return { side: 'left', points: leftPts, visibility: leftVis }
  if (rightOk && !leftOk) return { side: 'right', points: rightPts, visibility: rightVis }

  return leftVis >= rightVis
    ? { side: 'left', points: leftPts, visibility: leftVis }
    : { side: 'right', points: rightPts, visibility: rightVis }
}

/**
 * Exponential Moving Average (EMA) landmark smoother to suppress frame jitter
 * while preserving genuine limb velocity.
 */
export class LandmarkSmoother {
  constructor(alpha = 0.42) {
    this.alpha = Math.max(0.1, Math.min(1, alpha))
    this.prev = null
  }

  reset() {
    this.prev = null
  }

  update(landmarks) {
    if (!Array.isArray(landmarks) || landmarks.length === 0) return null
    if (!this.prev || this.prev.length !== landmarks.length) {
      this.prev = landmarks.map(p => ({ ...p }))
      return this.prev
    }
    const a = this.alpha
    const next = landmarks.map((p, i) => {
      const prevPt = this.prev[i]
      if (!prevPt || !Number.isFinite(p?.x) || !Number.isFinite(p?.y)) {
        return { ...(p || {}) }
      }
      return {
        x: a * p.x + (1 - a) * prevPt.x,
        y: a * p.y + (1 - a) * prevPt.y,
        z: a * (p.z || 0) + (1 - a) * (prevPt.z || 0),
        visibility: p.visibility != null ? (a * p.visibility + (1 - a) * getVisibility(prevPt)) : 1
      }
    })
    this.prev = next
    return next
  }
}

/**
 * Selects the primary athlete pose when multiple people enter the camera frame
 * by preferring the pose closest to center and locking continuity against sudden jumps.
 */
export function selectPrimaryPose(poses, lastCentroid = null) {
  if (!Array.isArray(poses) || poses.length === 0) {
    return { landmarks: null, centroid: null, multiPersonDetected: false }
  }
  const multiPersonDetected = poses.length > 1
  if (poses.length === 1) {
    const lms = poses[0]
    const valid = lms.filter(p => Number.isFinite(p?.x) && Number.isFinite(p?.y))
    if (!valid.length) return { landmarks: null, centroid: null, multiPersonDetected: false }
    const cx = valid.reduce((s, p) => s + p.x, 0) / valid.length
    const cy = valid.reduce((s, p) => s + p.y, 0) / valid.length
    return { landmarks: lms, centroid: { x: cx, y: cy }, multiPersonDetected: false }
  }

  let bestIdx = 0
  let bestScore = Infinity
  let bestCentroid = null

  poses.forEach((lms, idx) => {
    const valid = lms.filter(p => Number.isFinite(p?.x) && Number.isFinite(p?.y))
    if (!valid.length) return
    const cx = valid.reduce((s, p) => s + p.x, 0) / valid.length
    const cy = valid.reduce((s, p) => s + p.y, 0) / valid.length
    // Track closest to previous locked athlete centroid; otherwise closest to frame center (0.5, 0.5)
    const ref = lastCentroid || { x: 0.5, y: 0.5 }
    const dist = Math.hypot(cx - ref.x, cy - ref.y)
    if (dist < bestScore) {
      bestScore = dist
      bestIdx = idx
      bestCentroid = { x: cx, y: cy }
    }
  })

  return {
    landmarks: poses[bestIdx],
    centroid: bestCentroid,
    multiPersonDetected
  }
}

/**
 * Verifies required landmarks for an exercise, frame bounds, and subject scale
 * before allowing repetition detection to arm or advance.
 */
export function evaluatePoseReadiness(landmarks, requiredSpecs = [], minVis = 0.5) {
  if (!Array.isArray(landmarks) || landmarks.length < 29) {
    return {
      ready: false,
      avgConfidence: 0,
      positioningHint: 'No person detected — step into camera view',
      outOfFrame: true
    }
  }

  // requiredSpecs supports: number index OR [leftIdx, rightIdx] meaning at least one side must be visible
  const visScores = []
  let missingCount = 0
  let edgeClipped = false

  for (const spec of requiredSpecs) {
    if (Array.isArray(spec)) {
      const candidates = spec.map(idx => landmarks[idx]).filter(p => isLandmarkValid(p, minVis))
      if (candidates.length === 0) {
        missingCount++
        visScores.push(0)
      } else {
        const best = candidates.reduce((a, b) => (getVisibility(a) >= getVisibility(b) ? a : b))
        visScores.push(getVisibility(best))
        if (best.x < 0.025 || best.x > 0.975 || best.y < 0.025 || best.y > 0.975) edgeClipped = true
      }
    } else {
      const lm = landmarks[spec]
      if (!isLandmarkValid(lm, minVis)) {
        missingCount++
        visScores.push(0)
      } else {
        visScores.push(getVisibility(lm))
        if (lm.x < 0.025 || lm.x > 0.975 || lm.y < 0.025 || lm.y > 0.975) edgeClipped = true
      }
    }
  }

  const avgConfidence = visScores.length > 0
    ? visScores.reduce((s, v) => s + v, 0) / visScores.length
    : 0

  // Estimate body scale using shoulder-to-hip torso distance
  const shMid = midpoint(landmarks[LANDMARK.LEFT_SHOULDER], landmarks[LANDMARK.RIGHT_SHOULDER])
  const hipMid = midpoint(landmarks[LANDMARK.LEFT_HIP], landmarks[LANDMARK.RIGHT_HIP])
  const torsoLen = distance2D(shMid, hipMid)

  if (missingCount > 0) {
    return {
      ready: false,
      avgConfidence: Math.round(avgConfidence * 100) / 100,
      positioningHint: 'Step back so required joints are clearly visible',
      outOfFrame: true
    }
  }

  if (edgeClipped) {
    return {
      ready: false,
      avgConfidence: Math.round(avgConfidence * 100) / 100,
      positioningHint: 'Center yourself inside the frame margins',
      outOfFrame: true
    }
  }

  if (torsoLen > 0 && torsoLen < 0.09) {
    return {
      ready: false,
      avgConfidence: Math.round(avgConfidence * 100) / 100,
      positioningHint: 'Move slightly closer to the camera',
      outOfFrame: false
    }
  }

  return {
    ready: true,
    avgConfidence: Math.round(avgConfidence * 100) / 100,
    positioningHint: 'Body locked — ready to track',
    outOfFrame: false
  }
}

/**
 * Draws the monochrome IRONX skeleton and joint highlights onto a 2D canvas overlay.
 */
export function drawPoseOverlay(ctx, landmarks, width, height, options = {}) {
  if (!ctx || !width || !height) return
  ctx.clearRect(0, 0, width, height)
  if (!Array.isArray(landmarks) || landmarks.length === 0) return

  const minVis = options.minVis ?? 0.45
  const highlightSet = new Set(options.highlightJoints || [])
  const statusGood = options.poseReady !== false

  ctx.save()
  // Bone lines
  for (const [aIdx, bIdx] of POSE_SKELETON_CONNECTIONS) {
    const a = landmarks[aIdx]
    const b = landmarks[bIdx]
    if (!isLandmarkValid(a, minVis) || !isLandmarkValid(b, minVis)) continue

    const isHighlighted = highlightSet.has(aIdx) && highlightSet.has(bIdx)
    ctx.beginPath()
    ctx.moveTo(a.x * width, a.y * height)
    ctx.lineTo(b.x * width, b.y * height)
    ctx.lineWidth = isHighlighted ? 4 : 2.2
    ctx.lineCap = 'round'
    ctx.strokeStyle = isHighlighted
      ? (statusGood ? 'rgba(255, 255, 255, 0.95)' : 'rgba(248, 113, 113, 0.9)')
      : 'rgba(212, 212, 216, 0.6)'
    ctx.stroke()
  }

  // Joint points
  const drawIndices = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32]
  for (const idx of drawIndices) {
    const pt = landmarks[idx]
    if (!isLandmarkValid(pt, minVis)) continue
    const isKey = highlightSet.has(idx)
    const x = pt.x * width
    const y = pt.y * height

    ctx.beginPath()
    ctx.arc(x, y, isKey ? 5.5 : 3.5, 0, Math.PI * 2)
    ctx.fillStyle = isKey ? '#FFFFFF' : '#A1A1AA'
    ctx.fill()
    ctx.lineWidth = 1.6
    ctx.strokeStyle = '#09090B'
    ctx.stroke()
  }
  ctx.restore()
}

/**
 * Loads Google MediaPipe PoseLandmarker safely in browser environments (local-first WASM & model, GPU -> CPU fallback).
 * Returns { landmarker, delegateUsed } so callers can surface diagnostics and switch delegates cleanly.
 */
export async function createPoseLandmarker({ preferCpu = false } = {}) {
  const vision = await import('@mediapipe/tasks-vision')
  const { FilesetResolver, PoseLandmarker } = vision

  let fileset = null
  try {
    fileset = await FilesetResolver.forVisionTasks(POSE_MODEL_INFO.localWasmPath)
  } catch {
    fileset = await FilesetResolver.forVisionTasks(POSE_MODEL_INFO.cdnWasmPath)
  }

  const createWith = async (modelAssetPath, delegate) => {
    const instance = await PoseLandmarker.createFromOptions(fileset, {
      baseOptions: {
        modelAssetPath,
        delegate
      },
      runningMode: 'VIDEO',
      numPoses: 2,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5
    })
    return { landmarker: instance, delegateUsed: delegate }
  }

  const delegates = preferCpu ? ['CPU'] : ['GPU', 'CPU']
  const modelPaths = [POSE_MODEL_INFO.localModelPath, POSE_MODEL_INFO.modelUrl]

  let lastErr = null
  for (const modelPath of modelPaths) {
    for (const del of delegates) {
      try {
        return await createWith(modelPath, del)
      } catch (err) {
        lastErr = err
      }
    }
  }
  throw lastErr || new Error('Unable to load MediaPipe Pose Landmarker model')
}
