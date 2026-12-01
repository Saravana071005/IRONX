/**
 * IRONX Camera Device, Optical Lens Selection & Workout Video Recording Helpers
 * Detects real hardware capabilities (device labels & MediaTrackCapabilities.zoom)
 * without simulating wide-angle via CSS scaling, and wraps browser MediaRecorder safely.
 */

export const SUPPORTED_RECORDER_MIMES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm'
]

/**
 * Classifies videoinput MediaDeviceInfo entries into front/rear lens options using real device labels.
 */
export function classifyCameraDevices(devices = []) {
  const videoInputs = (Array.isArray(devices) ? devices : []).filter(d => d && d.kind === 'videoinput')
  const frontDevices = []
  const rearDevices = []

  for (const d of videoInputs) {
    const label = String(d.label || '').toLowerCase()
    const isFront = /\bfront\b|facetime|user|selfie|truedepth/.test(label)
    const isRear = /\bback\b|\brear\b|environment|triple|dual|ultra|wide|telephoto/.test(label)
    const isUltraWide = /ultra\s*-?\s*wide|0\.5x|0\.5|ultrawide/.test(label)
    const isTelephoto = /telephoto|1\.5x|2x|3x|5x/.test(label)

    const lensTag = isUltraWide ? '0.5x' : isTelephoto ? '1.5x' : '1x'
    const entry = {
      deviceId: d.deviceId,
      label: d.label || 'Camera',
      lensTag,
      isUltraWide,
      isTelephoto
    }

    if (isFront && !isRear) frontDevices.push(entry)
    else if (isRear) rearDevices.push(entry)
    else {
      // Unlabeled devices before permission grant remain accessible via facingMode
      rearDevices.push(entry)
    }
  }

  return {
    totalCameras: videoInputs.length,
    frontDevices,
    rearDevices,
    hasUltraWideRear: rearDevices.some(d => d.isUltraWide),
    hasUltraWideFront: frontDevices.some(d => d.isUltraWide),
    hasTelephotoRear: rearDevices.some(d => d.isTelephoto)
  }
}

/**
 * Queries real hardware zoom capabilities from a live VideoStreamTrack.
 * Never fabricates optical zoom steps when browser/device does not expose `zoom` capabilities.
 */
export function inspectTrackLensCapabilities(videoTrack) {
  if (!videoTrack || typeof videoTrack.getCapabilities !== 'function') {
    return {
      zoomSupported: false,
      minZoom: 1,
      maxZoom: 1,
      currentZoom: 1,
      supportedPresets: ['1x'],
      label: videoTrack?.label || ''
    }
  }

  let caps = {}
  let settings = {}
  try { caps = videoTrack.getCapabilities() || {} } catch { caps = {} }
  try { settings = typeof videoTrack.getSettings === 'function' ? (videoTrack.getSettings() || {}) : {} } catch { settings = {} }

  const zoomCap = caps.zoom
  const zoomSupported = !!(zoomCap && Number.isFinite(zoomCap.min) && Number.isFinite(zoomCap.max) && zoomCap.max > zoomCap.min)
  const minZoom = zoomSupported ? Number(zoomCap.min) : 1
  const maxZoom = zoomSupported ? Number(zoomCap.max) : 1
  const currentZoom = settings.zoom != null ? Number(settings.zoom) : 1

  const supportedPresets = []
  if (zoomSupported && minZoom <= 0.65) supportedPresets.push('0.5x')
  supportedPresets.push('1x')
  if (zoomSupported && maxZoom >= 1.45) supportedPresets.push('1.5x')

  return {
    zoomSupported,
    minZoom: Math.round(minZoom * 100) / 100,
    maxZoom: Math.round(maxZoom * 100) / 100,
    currentZoom: Math.round(currentZoom * 100) / 100,
    supportedPresets,
    label: videoTrack.label || ''
  }
}

/**
 * Selects the best getUserMedia constraint candidates for a requested facing & lens preset.
 * Prefers hardware ultra-wide deviceId when available for '0.5x' or 'widest'; safely falls back to facingMode.
 */
export function buildCameraConstraintChain(devices = [], facingMode = 'user', desiredLens = 'widest') {
  const classified = classifyCameraDevices(devices)
  const pool = facingMode === 'environment' ? classified.rearDevices : classified.frontDevices
  const chain = []

  if (desiredLens === '0.5x' || desiredLens === 'widest') {
    const ultra = pool.find(d => d.isUltraWide && d.deviceId)
    if (ultra) {
      chain.push({
        audio: false,
        video: { deviceId: { exact: ultra.deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } },
        _note: `${facingMode === 'user' ? 'Front' : 'Rear'} · 0.5x Ultra-Wide`
      })
    }
  } else if (desiredLens === '1.5x') {
    const tele = pool.find(d => d.isTelephoto && d.deviceId)
    if (tele) {
      chain.push({
        audio: false,
        video: { deviceId: { exact: tele.deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } },
        _note: `${facingMode === 'user' ? 'Front' : 'Rear'} · 1.5x`
      })
    }
  }

  // Standard 1x facingMode constraints (wide FOV preferred on mobile)
  chain.push({
    audio: false,
    video: { facingMode: { ideal: facingMode }, width: { ideal: 1280 }, height: { ideal: 720 } },
    _note: `${facingMode === 'user' ? 'Front' : 'Rear'} · 1x Standard`
  })
  chain.push({
    audio: false,
    video: { facingMode },
    _note: `${facingMode === 'user' ? 'Front' : 'Rear'} · Default`
  })
  chain.push({
    audio: false,
    video: true,
    _note: 'Default Camera'
  })

  return chain
}

/**
 * Detects whether MediaRecorder is supported and chooses the best playable MIME format
 * (MP4 prioritized for iPhone Safari Photos/Files compatibility, WebM fallback for Chrome/Edge).
 */
export function selectSupportedRecorderMimeType() {
  if (typeof MediaRecorder === 'undefined') {
    return { supported: false, mimeType: null, extension: 'mp4' }
  }
  if (typeof MediaRecorder.isTypeSupported !== 'function') {
    return { supported: true, mimeType: '', extension: 'webm' }
  }
  for (const mime of SUPPORTED_RECORDER_MIMES) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) {
        const isMp4 = mime.toLowerCase().includes('mp4')
        return { supported: true, mimeType: mime, extension: isMp4 ? 'mp4' : 'webm' }
      }
    } catch {}
  }
  return { supported: true, mimeType: '', extension: 'webm' }
}

/**
 * Formats recorded file name cleanly with date and exercise slug.
 */
export function buildWorkoutVideoFilename(exerciseId = 'workout', extension = 'mp4', now = new Date()) {
  const slug = String(exerciseId || 'workout').toLowerCase().replace(/[^a-z0-9_-]+/g, '_')
  const datePart = now.toISOString().slice(0, 10)
  const timePart = now.toISOString().slice(11, 16).replace(':', '')
  return `ironx_${slug}_${datePart}_${timePart}.${extension || 'mp4'}`
}
