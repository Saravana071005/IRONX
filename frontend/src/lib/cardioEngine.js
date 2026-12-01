/**
 * IRONX GPS Cardio Tracking & Intelligence Engine
 * Deterministic formulas for geodesic distance (Haversine), coordinate validation,
 * multi-segment route continuity, pace, speed, MET calories, and timestamp-based timing.
 */

export const MET_VALUES = {
  walking: 3.5,
  Walking: 3.5,
  jogging: 7.0,
  Jogging: 7.0,
  running: 8.0,
  Running: 8.0,
  cycling: 6.0,
  Cycling: 6.0
}

// Per-activity maximum plausible physical speed threshold (km/h) for teleport-jump filtering
export const ACTIVITY_MAX_SPEED_KMH = {
  walking: 20,
  Walking: 20,
  jogging: 28,
  Jogging: 28,
  running: 38,
  Running: 38,
  cycling: 80,
  Cycling: 80,
  default: 90
}

/**
 * Validates whether latitude and longitude are finite numbers within Earth coordinate bounds.
 */
export function isValidCoordinate(lat, lng) {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false
  if (lat < -90 || lat > 90) return false
  if (lng < -180 || lng > 180) return false
  return true
}

/**
 * Calculates geodesic distance between two GPS coordinates using the Haversine formula (in km).
 */
export function calculateHaversineDistance(lat1, lon1, lat2, lon2) {
  if (!isValidCoordinate(lat1, lon1) || !isValidCoordinate(lat2, lon2)) return 0
  if (lat1 === lat2 && lon1 === lon2) return 0

  const R = 6371 // Earth radius in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLon = ((lon2 - lon1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2)
  const clampedA = Math.min(1, Math.max(0, a))
  const c = 2 * Math.atan2(Math.sqrt(clampedA), Math.sqrt(1 - clampedA))
  return R * c
}

/**
 * Evaluates a candidate GPS fix against accuracy, coordinate validity, timestamp order,
 * duplicate suppression, gap boundaries, and physical speed plausibility.
 *
 * Returns: { accepted: boolean, reason?: string, segmentBreak?: boolean, distKm?: number, speedKmh?: number }
 */
export function assessGpsPoint(newPoint, prevPoint, options = {}) {
  const {
    maxAccuracyMeters = 30,
    activity = 'default',
    minStepMeters = 1,
    maxGapSeconds = 30
  } = options

  if (!newPoint || !isValidCoordinate(Number(newPoint.lat), Number(newPoint.lng))) {
    return { accepted: false, reason: 'invalid_coordinates' }
  }

  const lat = Number(newPoint.lat)
  const lng = Number(newPoint.lng)
  const accuracy = newPoint.accuracy != null ? Number(newPoint.accuracy) : null
  const ts = Number(newPoint.timestamp)

  if (!Number.isFinite(ts) || ts <= 0) {
    return { accepted: false, reason: 'invalid_timestamp' }
  }

  if (accuracy != null && (!Number.isFinite(accuracy) || accuracy <= 0 || accuracy > maxAccuracyMeters)) {
    return { accepted: false, reason: 'low_accuracy', accuracy }
  }

  if (!prevPoint) {
    return { accepted: true, segmentBreak: true, distKm: 0, speedKmh: 0 }
  }

  const prevTs = Number(prevPoint.timestamp)
  const timeDiffSec = (ts - prevTs) / 1000

  // Enforce strict chronological order and reject duplicate timestamps
  if (timeDiffSec <= 0) {
    return { accepted: false, reason: 'out_of_order_or_duplicate_timestamp' }
  }

  // Exact same position
  if (lat === Number(prevPoint.lat) && lng === Number(prevPoint.lng)) {
    return { accepted: false, reason: 'duplicate_coordinate' }
  }

  const distKm = calculateHaversineDistance(Number(prevPoint.lat), Number(prevPoint.lng), lat, lng)
  const distMeters = distKm * 1000

  // Filter stationary GPS jitter under threshold
  if (distMeters < minStepMeters) {
    return { accepted: false, reason: 'stationary_jitter' }
  }

  // Documented teleport jump rejection based on activity ceiling speed
  const maxSpeedKmh = ACTIVITY_MAX_SPEED_KMH[activity] || ACTIVITY_MAX_SPEED_KMH.default
  const speedKmh = distKm / (timeDiffSec / 3600)
  if (speedKmh > maxSpeedKmh) {
    return { accepted: false, reason: 'impossible_speed_jump', speedKmh, maxSpeedKmh }
  }

  // Long GPS signal gap: mark segmentBreak so no straight line bridges the gap
  const segmentBreak = timeDiffSec > maxGapSeconds

  return {
    accepted: true,
    segmentBreak,
    distKm,
    speedKmh: Math.round(speedKmh * 10) / 10
  }
}

/**
 * Boolean wrapper around assessGpsPoint for backward-compatible stream filtering.
 */
export function filterGpsPoint(newPoint, prevPoint, maxAccuracyMeters = 30, options = {}) {
  const res = assessGpsPoint(newPoint, prevPoint, { ...options, maxAccuracyMeters })
  return res.accepted
}

/**
 * Splits a coordinate array into contiguous segments separated by pause or GPS gap breaks.
 * Prevents drawing misleading straight lines across pause intervals or long signal losses.
 */
export function splitCoordinatesIntoSegments(coords = []) {
  if (!Array.isArray(coords) || coords.length === 0) return []
  const valid = coords.filter(c => c && isValidCoordinate(Number(c.lat), Number(c.lng)))
  if (valid.length === 0) return []

  const sorted = valid.slice().sort((a, b) => (Number(a.timestamp) || 0) - (Number(b.timestamp) || 0))
  const segments = []
  let current = [sorted[0]]

  for (let i = 1; i < sorted.length; i++) {
    const pt = sorted[i]
    const prev = sorted[i - 1]
    const gapSec = ((Number(pt.timestamp) || 0) - (Number(prev.timestamp) || 0)) / 1000
    if (pt.segmentBreak || pt.breakBefore || gapSec > 30) {
      if (current.length > 0) segments.push(current)
      current = [pt]
    } else {
      current.push(pt)
    }
  }
  if (current.length > 0) segments.push(current)
  return segments
}

/**
 * Calculates exact unrounded route distance in km across contiguous segments only.
 */
export function calculateExactRouteDistanceKm(coords = []) {
  const segments = splitCoordinatesIntoSegments(coords)
  let totalKm = 0
  for (const seg of segments) {
    for (let i = 1; i < seg.length; i++) {
      totalKm += calculateHaversineDistance(
        Number(seg[i - 1].lat),
        Number(seg[i - 1].lng),
        Number(seg[i].lat),
        Number(seg[i].lng)
      )
    }
  }
  return totalKm
}

/**
 * Calculates total route distance in km rounded to 2 decimals, strictly consistent with displayed segments.
 */
export function calculateTotalRouteDistance(coords = []) {
  return Math.round(calculateExactRouteDistanceKm(coords) * 100) / 100
}

/**
 * Calculates total elapsed wall-clock seconds between start and end (or now).
 */
export function calculateTotalElapsedSeconds(startTimeMs, endTimeMs = null, now = Date.now()) {
  if (!startTimeMs || !Number.isFinite(startTimeMs)) return 0
  const end = endTimeMs && Number.isFinite(endTimeMs) ? endTimeMs : now
  return Math.max(0, Math.floor((end - startTimeMs) / 1000))
}

/**
 * Calculates active workout seconds excluding all paused intervals.
 */
export function calculateActiveElapsedSeconds(startTimeMs, pauses = [], status = 'running', endTimeMs = null, now = Date.now()) {
  if (!startTimeMs || !Number.isFinite(startTimeMs)) return 0
  const end = endTimeMs && Number.isFinite(endTimeMs) ? endTimeMs : now
  const totalMs = Math.max(0, end - startTimeMs)

  let pausedMs = 0
  for (const p of (Array.isArray(pauses) ? pauses : [])) {
    if (!p) continue
    const pauseStart = p.start ?? p.pause
    if (!pauseStart) continue
    const rawEnd = p.end ?? p.resume
    const pauseEnd = rawEnd != null ? rawEnd : (status === 'paused' || status === 'stopped' ? end : now)
    if (pauseEnd > pauseStart) {
      pausedMs += (pauseEnd - pauseStart)
    }
  }

  return Math.max(0, Math.floor((totalMs - pausedMs) / 1000))
}

/**
 * Formats pace (min/km) from distance and active seconds.
 */
export function formatPace(distanceKm, seconds) {
  if (!distanceKm || distanceKm <= 0 || !seconds || seconds <= 0) return '—'
  const totalMin = seconds / 60
  const pacePerKm = totalMin / distanceKm
  if (!isFinite(pacePerKm) || pacePerKm > 60) return '—'

  const mins = Math.floor(pacePerKm)
  let secs = Math.round((pacePerKm - mins) * 60)
  if (secs === 60) {
    return `${mins + 1}'00" /km`
  }
  return `${mins}'${secs.toString().padStart(2, '0')}" /km`
}

/**
 * Calculates height-based estimated steps from distance (marked explicitly as estimate in UI).
 */
export function calculateEstimatedSteps(distanceKm, heightCm = 175, activityType = 'Walking') {
  if (String(activityType).toLowerCase() === 'cycling') return 0
  if (!distanceKm || distanceKm <= 0) return 0
  const stepLengthMeters = ((parseFloat(heightCm) || 175) * 0.415) / 100
  const distanceMeters = distanceKm * 1000
  return Math.round(distanceMeters / stepLengthMeters)
}

/**
 * Calculates estimated energy expenditure using standard MET formula.
 */
export function calculateMETCalories(activityType = 'Walking', durationHours = 0, bodyWeightKg = 70) {
  const met = MET_VALUES[activityType] || 4.0
  const w = parseFloat(bodyWeightKg) || 70
  const h = parseFloat(durationHours) || 0
  return Math.round(met * w * h)
}

/**
 * Progressive Cardio Boost Engine
 */
export function calculateCardioBoost(cardioLogs = []) {
  const now = Date.now()
  const sevenDaysAgo = now - 7 * 86400000
  const fourteenDaysAgo = now - 14 * 86400000

  let pastWeekKm = 0
  let prevWeekKm = 0
  const activityBreakdown = {}

  for (const log of cardioLogs) {
    const logTime = log.t || (log.d ? new Date(log.d).getTime() : (log.createdAt ? new Date(log.createdAt).getTime() : 0))
    const km = Number(log.distance_km || log.distanceKm) || 0
    const act = log.activity_type || log.activity || 'Walking'

    if (logTime >= sevenDaysAgo) {
      pastWeekKm += km
      activityBreakdown[act] = (activityBreakdown[act] || 0) + km
    } else if (logTime >= fourteenDaysAgo) {
      prevWeekKm += km
    }
  }

  pastWeekKm = Math.round(pastWeekKm * 10) / 10
  prevWeekKm = Math.round(prevWeekKm * 10) / 10

  const baseTarget = pastWeekKm > 0 ? pastWeekKm : 5.0
  const recommendedIncreaseKm = Math.round(baseTarget * 0.08 * 10) / 10
  const nextTargetKm = Math.round((baseTarget + recommendedIncreaseKm) * 10) / 10

  return {
    pastWeekKm,
    prevWeekKm,
    deltaKm: Math.round((pastWeekKm - prevWeekKm) * 10) / 10,
    recommendedIncreaseKm,
    nextTargetKm,
    activityBreakdown,
    recommendationMessage: pastWeekKm > 0
      ? `Cardio Boost: Increase weekly distance by +${recommendedIncreaseKm} km next week (Target: ${nextTargetKm} km) for safe cardiovascular adaptation.`
      : 'Cardio Boost: Begin with 5.0 km total outdoor walking or jogging this week to establish your aerobic baseline.'
  }
}
