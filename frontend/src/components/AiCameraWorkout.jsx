import { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import Icon from './Icon.jsx'
import { Button } from './ui.jsx'
import { uid } from '../lib/format.js'
import { api } from '../lib/api.js'
import { getExerciseById } from '../lib/aiExercises.js'
import {
  LandmarkSmoother,
  selectPrimaryPose,
  evaluatePoseReadiness,
  drawPoseOverlay,
  createPoseLandmarker,
  POSE_MODEL_INFO
} from '../lib/poseEngine.js'
import {
  createAiWorkoutController,
  getCurrentSetTotalReps,
  applyDetectorOutput,
  applyManualRepAdjustment,
  completeCurrentSet,
  tickRestTimer,
  summarizeAiWorkoutSession
} from '../lib/aiSetManager.js'
import {
  classifyCameraDevices,
  inspectTrackLensCapabilities,
  buildCameraConstraintChain,
  selectSupportedRecorderMimeType,
  buildWorkoutVideoFilename
} from '../lib/cameraMedia.js'

function formatClock(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0))
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${m}:${r.toString().padStart(2, '0')}`
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return ''
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

const glassSurface = (opacity = 0.48) => ({
  background: `rgba(12, 12, 16, ${opacity})`,
  backdropFilter: 'blur(18px) saturate(160%)',
  WebkitBackdropFilter: 'blur(18px) saturate(160%)',
  border: '1px solid rgba(255, 255, 255, 0.16)'
})

export default function AiCameraWorkout({ exerciseId, coachPlan = null, onClose, onSaved }) {
  const [queueIndex, setQueueIndex] = useState(coachPlan?.startIndex || 0)
  const queueItems = Array.isArray(coachPlan?.exercises) ? coachPlan.exercises : null
  const activeCoachItem = queueItems ? (queueItems[queueIndex] || null) : null
  const effectiveExerciseId = activeCoachItem?.exerciseId || exerciseId
  const hasNextCoachExercise = !!(queueItems && queueIndex + 1 < queueItems.length)
  const nextCoachExercise = hasNextCoachExercise ? queueItems[queueIndex + 1] : null

  const exercise = useMemo(
    () => getExerciseById(effectiveExerciseId) || activeCoachItem?.manualOnlyMeta || null,
    [effectiveExerciseId, activeCoachItem]
  )
  const logAiWorkout = useStore(s => s.logAiWorkout)
  const { toast } = useUI()

  // Preserved user workout configuration (auto-seeded from adaptive coach plan if present)
  const [targetSets, setTargetSets] = useState(activeCoachItem?.targetSets || exercise?.defaultSets || 3)
  const [targetReps, setTargetReps] = useState(activeCoachItem?.targetReps || exercise?.defaultReps || 12)
  const [targetDurationSec, setTargetDurationSec] = useState(activeCoachItem?.targetDurationSec || exercise?.defaultDurationSec || 45)
  const [restSec, setRestSec] = useState(activeCoachItem?.restSec ?? exercise?.defaultRestSec ?? 45)
  const [facingMode, setFacingMode] = useState('user') // 'user' | 'environment'
  const [preferredLens, setPreferredLens] = useState('widest') // 'widest' | '0.5x' | '1x' | '1.5x'

  // Manual-only fallback state
  const [manualSetsDone, setManualSetsDone] = useState(activeCoachItem?.targetSets || exercise?.defaultSets || 3)
  const [manualRepsPerSet, setManualRepsPerSet] = useState(activeCoachItem?.targetReps || exercise?.defaultReps || 10)

  // Camera & lens capabilities state
  const [uiStage, setUiStage] = useState('setup') // 'setup' | 'live' | 'summary'
  const [activeStream, setActiveStream] = useState(null)
  const [cameraError, setCameraError] = useState(null)
  const [needsManualPlay, setNeedsManualPlay] = useState(false)
  const [bgInterrupted, setBgInterrupted] = useState(false)
  const [facingSupported, setFacingSupported] = useState(true)
  const [switchingCamera, setSwitchingCamera] = useState(false)
  const [lensInfo, setLensInfo] = useState({
    activeLabel: '1x',
    supportedPresets: ['1x'],
    zoomSupported: false,
    minZoom: 1,
    maxZoom: 1,
    hasUltraWideDevice: false,
    note: ''
  })

  // Recording state
  const [isRecording, setIsRecording] = useState(false)
  const [recordingSec, setRecordingSec] = useState(0)
  const [recordingError, setRecordingError] = useState(null)
  const [recordedVideo, setRecordedVideo] = useState(null) // { blob, url, filename, mimeType, size }

  // Honest diagnostics state
  const [cameraStatusMsg, setCameraStatusMsg] = useState('Waiting for camera...')
  const [modelStatusMsg, setModelStatusMsg] = useState('Not started')
  const [poseStatusMsg, setPoseStatusMsg] = useState('Full Body Required')
  const [videoDims, setVideoDims] = useState('—')
  const [trackState, setTrackState] = useState('none')
  const [framesProcessed, setFramesProcessed] = useState(0)
  const [liveFps, setLiveFps] = useState(null)
  const [confidencePct, setConfidencePct] = useState(null)
  const [showDiagnostics, setShowDiagnostics] = useState(false)

  // AI tracking state
  const [countdownVal, setCountdownVal] = useState(3)
  const [poseReady, setPoseReady] = useState(false)
  const [shortGuidance, setShortGuidance] = useState('Full Body Required')
  const [multiPersonWarn, setMultiPersonWarn] = useState(false)
  const [formCue, setFormCue] = useState('')
  const [romPct, setRomPct] = useState(0)
  const [saving, setSaving] = useState(false)
  const [savedRecord, setSavedRecord] = useState(null)
  const [ctrl, setCtrl] = useState(() => createAiWorkoutController({
    exerciseId: exercise?.id || '',
    exerciseName: exercise?.name || '',
    mode: exercise?.mode || 'reps',
    targetSets: exercise?.defaultSets || 3,
    targetReps: exercise?.defaultReps || 12,
    targetDurationSec: exercise?.defaultDurationSec || 45,
    restSec: exercise?.defaultRestSec ?? 45
  }))

  // Stable refs
  const videoRef = useRef(null)
  const canvasRef = useRef(null)
  const streamRef = useRef(null)
  const landmarkerRef = useRef(null)
  const delegateUsedRef = useRef(null)
  const cpuFallbackAttemptedRef = useRef(false)
  const rafRef = useRef(null)
  const loopTokenRef = useRef(0)
  const cameraBusyRef = useRef(false)
  const smootherRef = useRef(new LandmarkSmoother(0.42))
  const lastCentroidRef = useRef(null)
  const lastDetectTsRef = useRef(0)
  const stableReadyFramesRef = useRef(0)
  const ctrlRef = useRef(ctrl)
  const countdownTimerRef = useRef(null)
  const sessionIdRef = useRef('aiw_' + uid())
  const isSavingRef = useRef(false)
  const fpsCounterRef = useRef({ frames: 0, startMs: Date.now() })
  const unmountedRef = useRef(false)

  // MediaRecorder refs
  const recorderRef = useRef(null)
  const recorderChunksRef = useRef([])
  const recorderTimerRef = useRef(null)
  const recordingStartRef = useRef(0)
  const recordedUrlRef = useRef(null)

  useEffect(() => { ctrlRef.current = ctrl }, [ctrl])

  const revokeRecordedVideo = useCallback(() => {
    if (recordedUrlRef.current) {
      try { URL.revokeObjectURL(recordedUrlRef.current) } catch {}
      recordedUrlRef.current = null
    }
    if (!unmountedRef.current) {
      setRecordedVideo(null)
    }
  }, [])

  // Stop active MediaRecorder gracefully and finalize playable video clip
  const stopWorkoutRecording = useCallback(() => {
    return new Promise((resolve) => {
      if (recorderTimerRef.current) {
        clearInterval(recorderTimerRef.current)
        recorderTimerRef.current = null
      }
      const rec = recorderRef.current
      if (!rec || rec.state === 'inactive') {
        if (!unmountedRef.current) {
          setIsRecording(false)
          setRecordingSec(0)
        }
        resolve(null)
        return
      }

      const prevOnStop = rec.onstop
      rec.onstop = (ev) => {
        if (typeof prevOnStop === 'function') {
          try { prevOnStop(ev) } catch {}
        }
        resolve(true)
      }
      try {
        rec.stop()
      } catch {
        recorderRef.current = null
        if (!unmountedRef.current) {
          setIsRecording(false)
          setRecordingSec(0)
        }
        resolve(null)
      }
    })
  }, [])

  // Stop inference loop without disturbing configuration
  const stopInferenceLoop = useCallback(() => {
    loopTokenRef.current += 1
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    if (countdownTimerRef.current) {
      clearInterval(countdownTimerRef.current)
      countdownTimerRef.current = null
    }
  }, [])

  // Stop all active camera tracks safely
  const releaseCameraStream = useCallback(async () => {
    await stopWorkoutRecording()
    stopInferenceLoop()
    const stream = streamRef.current
    if (stream) {
      try {
        stream.getTracks().forEach(track => {
          try {
            track.onended = null
            track.stop()
          } catch {}
        })
      } catch {}
      streamRef.current = null
    }
    if (videoRef.current) {
      try {
        videoRef.current.pause()
        videoRef.current.srcObject = null
      } catch {}
    }
    if (!unmountedRef.current) {
      setActiveStream(null)
      setTrackState('stopped')
    }
  }, [stopInferenceLoop, stopWorkoutRecording])

  // Initial device capabilities check & unmount cleanup
  useEffect(() => {
    unmountedRef.current = false
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.enumerateDevices) {
      navigator.mediaDevices.enumerateDevices().then(devs => {
        const cls = classifyCameraDevices(devs)
        const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '')
        setFacingSupported(cls.totalCameras > 1 || isMobile)
      }).catch(() => {})
    }

    return () => {
      unmountedRef.current = true
      stopInferenceLoop()
      if (recorderTimerRef.current) clearInterval(recorderTimerRef.current)
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try { recorderRef.current.stop() } catch {}
      }
      if (recordedUrlRef.current) {
        try { URL.revokeObjectURL(recordedUrlRef.current) } catch {}
        recordedUrlRef.current = null
      }
      if (streamRef.current) {
        try { streamRef.current.getTracks().forEach(tr => { try { tr.stop() } catch {} }) } catch {}
        streamRef.current = null
      }
      if (videoRef.current) {
        try { videoRef.current.srcObject = null } catch {}
      }
      if (landmarkerRef.current && typeof landmarkerRef.current.close === 'function') {
        try { landmarkerRef.current.close() } catch {}
        landmarkerRef.current = null
      }
    }
  }, [stopInferenceLoop])

  // Background / Screen-lock safety on iOS Safari PWA
  useEffect(() => {
    const onVisChange = () => {
      if (typeof document !== 'undefined' && document.hidden && uiStage === 'live') {
        releaseCameraStream()
        setCtrl(prev => (prev.status === 'tracking' || prev.status === 'countdown' || prev.status === 'ready')
          ? { ...prev, status: 'paused' }
          : prev
        )
        setCameraStatusMsg('Stream interrupted')
        setBgInterrupted(true)
      }
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisChange)
    }
    return () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisChange)
      }
    }
  }, [uiStage, releaseCameraStream])

  // Rest countdown ticker
  useEffect(() => {
    if (ctrl.status !== 'resting') return
    const timer = setInterval(() => {
      setCtrl(prev => tickRestTimer(prev, Date.now()))
    }, 350)
    return () => clearInterval(timer)
  }, [ctrl.status])

  // 3..2..1 start countdown
  useEffect(() => {
    if (ctrl.status !== 'countdown') return
    setCountdownVal(3)
    let rem = 3
    countdownTimerRef.current = setInterval(() => {
      rem -= 1
      if (rem <= 0) {
        clearInterval(countdownTimerRef.current)
        countdownTimerRef.current = null
        setCtrl(prev => ({
          ...prev,
          status: 'tracking',
          startedAt: prev.startedAt || Date.now()
        }))
        setCountdownVal(0)
      } else {
        setCountdownVal(rem)
      }
    }, 1000)

    return () => {
      if (countdownTimerRef.current) {
        clearInterval(countdownTimerRef.current)
        countdownTimerRef.current = null
      }
    }
  }, [ctrl.status])

  // Complete workout transitions cleanly to full-screen completion screen
  useEffect(() => {
    if (ctrl.status === 'completed' && uiStage === 'live') {
      releaseCameraStream().then(() => {
        if (!unmountedRef.current) setUiStage('summary')
      })
    }
  }, [ctrl.status, uiStage, releaseCameraStream])

  // Translate readiness hints cleanly into concise glass chip messages
  const mapConciseGuidance = (readiness) => {
    if (readiness.ready) return 'Required Joints Visible'
    const hint = String(readiness.positioningHint || '').toLowerCase()
    if (hint.includes('closer')) return 'Move Closer'
    if (hint.includes('step back') || hint.includes('center')) return 'Step Back'
    if (hint.includes('no person')) return 'Full Body Required'
    return 'Body Not Fully Visible'
  }

  // Single guarded rAF pose inference loop
  const startPoseLoop = useCallback((token) => {
    const step = () => {
      if (unmountedRef.current || loopTokenRef.current !== token) return
      const v = videoRef.current
      const stream = streamRef.current
      const landmarker = landmarkerRef.current

      if (!v || !stream || !landmarker) return

      const vTrack = stream.getVideoTracks()[0]
      if (vTrack && vTrack.readyState !== 'live') {
        setTrackState(vTrack.readyState)
        setCameraStatusMsg('Camera stream interrupted')
        setCameraError(t('Camera stream stopped unexpectedly. Tap Retry.'))
        return
      }

      if (v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0 && !v.paused && !v.ended) {
        const perfNow = performance.now()
        if (perfNow - lastDetectTsRef.current >= 32) {
          const tsMs = Math.max(perfNow, lastDetectTsRef.current + 1)
          lastDetectTsRef.current = tsMs
          const epochMs = Date.now()

          let res = null
          try {
            res = landmarker.detectForVideo(v, tsMs)
          } catch (err) {
            if (delegateUsedRef.current === 'GPU' && !cpuFallbackAttemptedRef.current) {
              cpuFallbackAttemptedRef.current = true
              setModelStatusMsg('Switching AI to CPU...')
              createPoseLandmarker({ preferCpu: true })
                .then(({ landmarker: cpuLm, delegateUsed }) => {
                  if (unmountedRef.current || loopTokenRef.current !== token) return
                  try { landmarkerRef.current?.close?.() } catch {}
                  landmarkerRef.current = cpuLm
                  delegateUsedRef.current = delegateUsed
                  setModelStatusMsg(`Ready (${delegateUsed})`)
                })
                .catch(() => setModelStatusMsg('Model error'))
            }
            res = null
          }

          if (res) {
            setFramesProcessed(prev => prev + 1)
            fpsCounterRef.current.frames += 1
            const elapsedFpsMs = epochMs - fpsCounterRef.current.startMs
            if (elapsedFpsMs >= 1000) {
              setLiveFps(Math.max(1, Math.round((fpsCounterRef.current.frames * 1000) / elapsedFpsMs)))
              fpsCounterRef.current = { frames: 0, startMs: epochMs }
            }

            const canvas = canvasRef.current
            if (canvas) {
              if (canvas.width !== v.videoWidth || canvas.height !== v.videoHeight) {
                canvas.width = v.videoWidth
                canvas.height = v.videoHeight
              }
              const ctx = canvas.getContext('2d')
              const primary = selectPrimaryPose(res.landmarks || [], lastCentroidRef.current)
              setMultiPersonWarn(primary.multiPersonDetected)

              if (primary.landmarks) {
                lastCentroidRef.current = primary.centroid
                const smoothed = smootherRef.current.update(primary.landmarks)
                const readiness = evaluatePoseReadiness(smoothed, exercise.requiredLandmarks, 0.5)
                const concise = mapConciseGuidance(readiness)
                setPoseReady(readiness.ready)
                setShortGuidance(concise)
                setConfidencePct(Math.round(readiness.avgConfidence * 100))
                setPoseStatusMsg(readiness.ready ? 'Ready' : concise)

                drawPoseOverlay(ctx, smoothed, canvas.width, canvas.height, {
                  highlightJoints: exercise.highlightJoints,
                  poseReady: readiness.ready
                })

                const activeCtrl = ctrlRef.current
                if (activeCtrl.status === 'ready') {
                  if (readiness.ready) {
                    stableReadyFramesRef.current += 1
                    if (stableReadyFramesRef.current >= 6) {
                      setCtrl(prev => prev.status === 'ready' ? { ...prev, status: 'countdown' } : prev)
                    }
                  } else {
                    stableReadyFramesRef.current = 0
                  }
                } else if (activeCtrl.status === 'tracking') {
                  if (readiness.ready) {
                    const out = exercise.detect(activeCtrl.detectorState, smoothed, epochMs)
                    setFormCue(out.formCue || concise)
                    if (out.romPct != null) setRomPct(out.romPct)
                    setCtrl(prev => applyDetectorOutput(prev, out, epochMs, readiness.avgConfidence))
                  } else {
                    setFormCue(concise)
                  }
                }
              } else {
                drawPoseOverlay(ctx, null, canvas.width, canvas.height)
                setPoseReady(false)
                setConfidencePct(0)
                setPoseStatusMsg('Full Body Required')
                setShortGuidance('Full Body Required')
                stableReadyFramesRef.current = 0
              }
            }
          }
        }
      }

      rafRef.current = requestAnimationFrame(step)
    }

    rafRef.current = requestAnimationFrame(step)
  }, [exercise])

  // Inspect real camera track lens / zoom capabilities cleanly
  const updateTrackCapabilities = useCallback(async (stream, chosenFacing, requestedLens) => {
    const vTrack = stream?.getVideoTracks?.()[0]
    let devs = []
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.enumerateDevices) {
      try { devs = await navigator.mediaDevices.enumerateDevices() } catch {}
    }
    const cls = classifyCameraDevices(devs)
    const capInfo = inspectTrackLensCapabilities(vTrack)

    // Attempt real hardware zoom constraint ONLY if browser exposes zoom range covering target
    let activeZoomLabel = capInfo.currentZoom <= 0.65 ? '0.5x' : capInfo.currentZoom >= 1.4 ? '1.5x' : '1x'
    if (vTrack && capInfo.zoomSupported && typeof vTrack.applyConstraints === 'function') {
      let targetZoom = null
      if ((requestedLens === 'widest' || requestedLens === '0.5x') && capInfo.minZoom <= 0.65) {
        targetZoom = Math.max(capInfo.minZoom, 0.5)
      } else if (requestedLens === '1x' && capInfo.minZoom <= 1 && capInfo.maxZoom >= 1) {
        targetZoom = 1
      } else if (requestedLens === '1.5x' && capInfo.maxZoom >= 1.5) {
        targetZoom = 1.5
      }
      if (targetZoom != null) {
        try {
          await vTrack.applyConstraints({ advanced: [{ zoom: targetZoom }] })
          activeZoomLabel = targetZoom <= 0.65 ? '0.5x' : targetZoom >= 1.45 ? '1.5x' : '1x'
        } catch {}
      }
    } else if (/ultra\s*-?\s*wide|0\.5/i.test(capInfo.label)) {
      activeZoomLabel = '0.5x'
    }

    const hasUltraDevice = chosenFacing === 'environment' ? cls.hasUltraWideRear : cls.hasUltraWideFront
    const mergedPresets = Array.from(new Set([
      ...(hasUltraDevice || capInfo.supportedPresets.includes('0.5x') ? ['0.5x'] : []),
      '1x',
      ...(capInfo.supportedPresets.includes('1.5x') || (chosenFacing === 'environment' && cls.hasTelephotoRear) ? ['1.5x'] : [])
    ]))

    let note = ''
    if ((requestedLens === '0.5x' || requestedLens === 'widest') && activeZoomLabel !== '0.5x') {
      note = 'Ultra-wide unavailable in browser — using 1x'
    } else if (requestedLens === '1.5x' && activeZoomLabel !== '1.5x') {
      note = '1.5x unavailable — using ' + activeZoomLabel
    }

    setLensInfo({
      activeLabel: activeZoomLabel,
      supportedPresets: mergedPresets,
      zoomSupported: capInfo.zoomSupported,
      minZoom: capInfo.minZoom,
      maxZoom: capInfo.maxZoom,
      hasUltraWideDevice: hasUltraDevice,
      note
    })
  }, [])

  // Wait for valid video frames before initializing MediaPipe pose detection
  const waitForVideoReadyAndStartAi = useCallback(async (videoEl, stream, token) => {
    const checkReady = () =>
      videoEl &&
      videoEl.readyState >= 2 &&
      videoEl.videoWidth > 0 &&
      videoEl.videoHeight > 0

    setCameraStatusMsg('Waiting for video frames...')

    await new Promise((resolve) => {
      if (checkReady() || unmountedRef.current || loopTokenRef.current !== token) {
        resolve()
        return
      }
      let resolved = false
      const done = () => {
        if (resolved) return
        resolved = true
        cleanup()
        resolve()
      }
      const onEvent = () => {
        if (checkReady()) done()
      }
      const timer = setInterval(() => {
        if (unmountedRef.current || loopTokenRef.current !== token) done()
        else if (checkReady()) done()
      }, 140)
      const timeout = setTimeout(done, 7000)

      const cleanup = () => {
        clearInterval(timer)
        clearTimeout(timeout)
        videoEl.removeEventListener('loadedmetadata', onEvent)
        videoEl.removeEventListener('loadeddata', onEvent)
        videoEl.removeEventListener('canplay', onEvent)
        videoEl.removeEventListener('playing', onEvent)
      }

      videoEl.addEventListener('loadedmetadata', onEvent)
      videoEl.addEventListener('loadeddata', onEvent)
      videoEl.addEventListener('canplay', onEvent)
      videoEl.addEventListener('playing', onEvent)
    })

    if (unmountedRef.current || loopTokenRef.current !== token) return

    if (!videoEl.videoWidth || !videoEl.videoHeight) {
      setCameraStatusMsg('Camera stream stalled')
      setCameraError(t('Camera permission granted but no video frames arrived. Tap Retry.'))
      return
    }

    setVideoDims(`${videoEl.videoWidth}×${videoEl.videoHeight}`)
    setCameraStatusMsg('Camera live')
    setPoseStatusMsg('Full Body Required')

    if (!landmarkerRef.current) {
      setModelStatusMsg('Loading AI model...')
      try {
        const { landmarker, delegateUsed } = await createPoseLandmarker()
        if (unmountedRef.current || loopTokenRef.current !== token) {
          try { landmarker?.close?.() } catch {}
          return
        }
        landmarkerRef.current = landmarker
        delegateUsedRef.current = delegateUsed
        setModelStatusMsg(`Ready (${delegateUsed})`)
      } catch (err) {
        setModelStatusMsg('Model error')
        setCameraError(t('AI pose model failed to load ({0}). Camera preview remains visible.', err?.message || 'load error'))
        return
      }
    } else {
      setModelStatusMsg(`Ready (${delegateUsedRef.current || 'OK'})`)
    }

    if (unmountedRef.current || loopTokenRef.current !== token) return
    fpsCounterRef.current = { frames: 0, startMs: Date.now() }
    startPoseLoop(token)
  }, [startPoseLoop])

  // Bind stream cleanly to <video> whenever stream/stage commits
  useEffect(() => {
    if (uiStage !== 'live' || !activeStream) return
    const videoEl = videoRef.current
    if (!videoEl) return

    const token = ++loopTokenRef.current
    setCameraStatusMsg('Starting video stream...')
    setNeedsManualPlay(false)

    videoEl.muted = true
    videoEl.defaultMuted = true
    videoEl.playsInline = true
    videoEl.autoplay = true
    videoEl.setAttribute('playsinline', 'true')
    videoEl.setAttribute('webkit-playsinline', 'true')
    videoEl.setAttribute('muted', '')
    videoEl.setAttribute('autoplay', '')
    if (videoEl.srcObject !== activeStream) {
      videoEl.srcObject = activeStream
    }

    const vTrack = activeStream.getVideoTracks()[0]
    if (vTrack) {
      setTrackState(vTrack.readyState)
      vTrack.onended = () => {
        if (!unmountedRef.current) {
          setTrackState('ended')
          setCameraStatusMsg('Camera stream interrupted')
          setCameraError(t('Camera track stopped. Tap Retry to reconnect.'))
        }
      }
    }

    const tryPlay = async () => {
      try {
        await videoEl.play()
        setNeedsManualPlay(false)
        waitForVideoReadyAndStartAi(videoEl, activeStream, token)
      } catch (err) {
        if (err?.name === 'NotAllowedError') {
          setNeedsManualPlay(true)
          setCameraStatusMsg('Tap Play Video')
        } else {
          waitForVideoReadyAndStartAi(videoEl, activeStream, token)
        }
      }
    }

    tryPlay()

    return () => {
      if (loopTokenRef.current === token) {
        loopTokenRef.current += 1
      }
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
    }
  }, [uiStage, activeStream, waitForVideoReadyAndStartAi])

  // Acquire hardware camera stream preferring widest suitable lens
  const acquireCameraStream = async (desiredFacing, desiredLens) => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw Object.assign(new Error('Camera access requires HTTPS and getUserMedia().'), { name: 'UnsupportedBrowser' })
    }
    let devices = []
    if (navigator.mediaDevices.enumerateDevices) {
      try { devices = await navigator.mediaDevices.enumerateDevices() } catch {}
    }
    const chain = buildCameraConstraintChain(devices, desiredFacing, desiredLens)
    let lastErr = null
    for (const c of chain) {
      try {
        return await navigator.mediaDevices.getUserMedia({ audio: false, video: c.video })
      } catch (err) {
        lastErr = err
        if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError' || err?.name === 'SecurityError') {
          throw err
        }
      }
    }
    throw lastErr || new Error('Camera unavailable')
  }

  const handleCameraErrorObj = (err) => {
    const name = err?.name || ''
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      setCameraStatusMsg('Camera permission denied')
      setCameraError(t('Camera permission denied. Enable Camera access in Settings → Safari → Camera, then tap Retry.'))
    } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
      setCameraStatusMsg('Camera unavailable')
      setCameraError(t('Requested camera lens is unavailable on this device.'))
    } else if (name === 'NotReadableError' || name === 'TrackStartError') {
      setCameraStatusMsg('Camera busy')
      setCameraError(t('Camera is in use by another app or tab. Close it and tap Retry.'))
    } else if (name === 'SecurityError' || name === 'UnsupportedBrowser') {
      setCameraStatusMsg('HTTPS required')
      setCameraError(t('Camera access requires a secure HTTPS connection.'))
    } else {
      setCameraStatusMsg('Camera error')
      setCameraError(err?.message || t('Unable to initialize camera.'))
    }
  }

  // Initial launch from setup screen
  const startLiveCameraSession = async (chosenFacing = facingMode, chosenLens = preferredLens) => {
    if (!exercise || !exercise.cameraReady || cameraBusyRef.current) return
    cameraBusyRef.current = true
    setCameraError(null)
    setRecordingError(null)
    setBgInterrupted(false)
    setNeedsManualPlay(false)
    setCameraStatusMsg('Waiting for camera permission...')
    setModelStatusMsg(landmarkerRef.current ? 'Ready' : 'Pending video frames')
    setPoseStatusMsg('Full Body Required')
    setShortGuidance('Full Body Required')
    setVideoDims('—')
    setTrackState('requesting')
    setFramesProcessed(0)
    setLiveFps(null)
    setConfidencePct(null)
    revokeRecordedVideo()

    const freshCtrl = createAiWorkoutController({
      exerciseId: exercise.id,
      exerciseName: exercise.name,
      mode: exercise.mode,
      targetSets,
      targetReps,
      targetDurationSec,
      restSec
    })
    freshCtrl.status = 'ready'
    setCtrl(freshCtrl)
    ctrlRef.current = freshCtrl
    sessionIdRef.current = 'aiw_' + uid()
    smootherRef.current.reset()
    lastCentroidRef.current = null
    stableReadyFramesRef.current = 0
    lastDetectTsRef.current = 0

    await releaseCameraStream()
    setUiStage('live')

    try {
      const stream = await acquireCameraStream(chosenFacing, chosenLens)
      if (unmountedRef.current) {
        stream.getTracks().forEach(tr => { try { tr.stop() } catch {} })
        return
      }
      streamRef.current = stream
      setActiveStream(stream)
      await updateTrackCapabilities(stream, chosenFacing, chosenLens)
    } catch (err) {
      await releaseCameraStream()
      setUiStage('setup')
      handleCameraErrorObj(err)
    } finally {
      cameraBusyRef.current = false
    }
  }

  // Reliable live camera or lens switch (stops recording & previous stream cleanly first!)
  const handleSwitchCameraOrLens = async (nextFacing = facingMode, nextLens = preferredLens) => {
    if (cameraBusyRef.current || switchingCamera) return
    cameraBusyRef.current = true
    setSwitchingCamera(true)
    setCameraError(null)
    setCameraStatusMsg(`Switching to ${nextFacing === 'user' ? 'Front' : 'Rear'} (${nextLens})...`)
    setVideoDims('—')
    setLiveFps(null)
    setConfidencePct(null)
    smootherRef.current.reset()
    lastCentroidRef.current = null

    try {
      await releaseCameraStream()
      await new Promise(r => setTimeout(r, 120))
      const stream = await acquireCameraStream(nextFacing, nextLens)
      if (unmountedRef.current) {
        stream.getTracks().forEach(tr => { try { tr.stop() } catch {} })
        return
      }
      setFacingMode(nextFacing)
      setPreferredLens(nextLens)
      streamRef.current = stream
      setActiveStream(stream)
      await updateTrackCapabilities(stream, nextFacing, nextLens)
    } catch (err) {
      handleCameraErrorObj(err)
    } finally {
      cameraBusyRef.current = false
      setSwitchingCamera(false)
    }
  }

  const handleRetryCamera = async () => {
    if (cameraBusyRef.current) return
    cameraBusyRef.current = true
    setCameraError(null)
    setBgInterrupted(false)
    setNeedsManualPlay(false)
    setCameraStatusMsg('Reconnecting camera...')
    try {
      await releaseCameraStream()
      await new Promise(r => setTimeout(r, 120))
      const stream = await acquireCameraStream(facingMode, preferredLens)
      if (unmountedRef.current) {
        stream.getTracks().forEach(tr => { try { tr.stop() } catch {} })
        return
      }
      streamRef.current = stream
      setActiveStream(stream)
      await updateTrackCapabilities(stream, facingMode, preferredLens)
      if (ctrlRef.current.status === 'paused') {
        setCtrl(prev => ({ ...prev, status: 'tracking' }))
      }
    } catch (err) {
      handleCameraErrorObj(err)
    } finally {
      cameraBusyRef.current = false
    }
  }

  const handlePauseToggle = async () => {
    if (ctrl.status === 'tracking' || ctrl.status === 'countdown' || ctrl.status === 'ready') {
      await releaseCameraStream()
      setCtrl(prev => ({ ...prev, status: 'paused' }))
      setCameraStatusMsg('Paused')
    } else if (ctrl.status === 'paused') {
      await handleRetryCamera()
    }
  }

  const handleFinishNow = async () => {
    await releaseCameraStream()
    setCtrl(prev => ({ ...prev, endedAt: prev.endedAt || Date.now() }))
    setUiStage('summary')
  }

  const handleManualPlayTap = async () => {
    const v = videoRef.current
    if (!v || !streamRef.current) return
    try {
      v.muted = true
      v.playsInline = true
      await v.play()
      setNeedsManualPlay(false)
      waitForVideoReadyAndStartAi(v, streamRef.current, loopTokenRef.current)
    } catch (err) {
      handleCameraErrorObj(err)
    }
  }

  // Start / Stop Workout Video Recording without disrupting AI pose inference
  const handleToggleRecording = async () => {
    if (isRecording) {
      await stopWorkoutRecording()
      toast(t('Workout recording stopped'))
      return
    }

    setRecordingError(null)
    const stream = streamRef.current
    if (!stream || stream.getVideoTracks().length === 0) {
      setRecordingError(t('Start camera before recording video.'))
      return
    }

    const fmt = selectSupportedRecorderMimeType()
    if (!fmt.supported) {
      setRecordingError(t('Video recording is not supported in this browser.'))
      toast(t('Recording unsupported on this browser'))
      return
    }

    try {
      revokeRecordedVideo()
      recorderChunksRef.current = []
      const options = fmt.mimeType ? { mimeType: fmt.mimeType } : undefined
      const rec = options ? new MediaRecorder(stream, options) : new MediaRecorder(stream)

      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recorderChunksRef.current.push(ev.data)
        }
      }

      rec.onerror = (ev) => {
        if (recorderTimerRef.current) {
          clearInterval(recorderTimerRef.current)
          recorderTimerRef.current = null
        }
        if (!unmountedRef.current) {
          setIsRecording(false)
          setRecordingSec(0)
          setRecordingError(ev?.error?.message || t('Recording stopped due to device error. AI tracking remains active.'))
        }
      }

      rec.onstop = () => {
        if (recorderTimerRef.current) {
          clearInterval(recorderTimerRef.current)
          recorderTimerRef.current = null
        }
        const chunks = recorderChunksRef.current
        if (!chunks || chunks.length === 0) {
          if (!unmountedRef.current) {
            setIsRecording(false)
            setRecordingSec(0)
          }
          return
        }
        const finalMime = rec.mimeType || fmt.mimeType || (fmt.extension === 'mp4' ? 'video/mp4' : 'video/webm')
        const ext = finalMime.toLowerCase().includes('mp4') ? 'mp4' : 'webm'
        const blob = new Blob(chunks, { type: finalMime })
        const url = URL.createObjectURL(blob)
        recordedUrlRef.current = url
        const filename = buildWorkoutVideoFilename(exercise.id, ext)
        if (!unmountedRef.current) {
          setRecordedVideo({ blob, url, filename, mimeType: finalMime, size: blob.size })
          setIsRecording(false)
          setRecordingSec(0)
          toast(t('Recording saved locally for preview & sharing'))
        }
      }

      rec.start(1000)
      recorderRef.current = rec
      recordingStartRef.current = Date.now()
      setIsRecording(true)
      setRecordingSec(0)
      recorderTimerRef.current = setInterval(() => {
        if (!unmountedRef.current) {
          setRecordingSec(Math.floor((Date.now() - recordingStartRef.current) / 1000))
        }
      }, 500)
    } catch (err) {
      setIsRecording(false)
      setRecordingSec(0)
      setRecordingError(err?.message || t('Unable to start MediaRecorder on this device.'))
    }
  }

  const handleDownloadRecordedVideo = () => {
    if (!recordedVideo?.url) return
    try {
      const a = document.createElement('a')
      a.href = recordedVideo.url
      a.download = recordedVideo.filename
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      toast(t('Downloaded {0}', recordedVideo.filename))
    } catch {
      toast(t('Unable to trigger file download'))
    }
  }

  const handleShareRecordedVideo = async () => {
    if (!recordedVideo?.blob) return
    try {
      const file = new File([recordedVideo.blob], recordedVideo.filename, { type: recordedVideo.mimeType || 'video/mp4' })
      if (typeof navigator !== 'undefined' && navigator.share && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
        await navigator.share({
          title: `${exercise.name} — IRONX AI Workout`,
          text: `${exercise.name}: ${previewSummary?.total_completed_reps || 0} reps`,
          files: [file]
        })
        toast(t('Video shared successfully'))
        return
      }
      handleDownloadRecordedVideo()
      toast(t('Direct share unavailable — downloaded video file instead'))
    } catch (err) {
      if (err?.name !== 'AbortError') {
        handleDownloadRecordedVideo()
      }
    }
  }

  const persistSessionPayload = async (payload, advanceNext = false) => {
    if (isSavingRef.current) return
    isSavingRef.current = true
    setSaving(true)

    try {
      const fullPayload = { id: sessionIdRef.current, ...payload }
      let saved = null
      try {
        const res = await api('/api/ai-workouts/save', {
          method: 'POST',
          body: JSON.stringify(fullPayload)
        })
        if (res?.ok && res.session) saved = res.session
      } catch {}

      const finalEntry = saved || fullPayload
      logAiWorkout(finalEntry)
      setSavedRecord(finalEntry)
      if (onSaved) await Promise.resolve(onSaved(finalEntry, activeCoachItem, queueIndex))
      revokeRecordedVideo()

      if (advanceNext && hasNextCoachExercise && nextCoachExercise) {
        const nextEx = getExerciseById(nextCoachExercise.exerciseId)
        setQueueIndex(q => q + 1)
        setTargetSets(nextCoachExercise.targetSets || nextEx?.defaultSets || 3)
        setTargetReps(nextCoachExercise.targetReps || nextEx?.defaultReps || 12)
        setTargetDurationSec(nextCoachExercise.targetDurationSec || nextEx?.defaultDurationSec || 45)
        setRestSec(nextCoachExercise.restSec ?? nextEx?.defaultRestSec ?? 45)
        setManualSetsDone(nextCoachExercise.targetSets || nextEx?.defaultSets || 3)
        setManualRepsPerSet(nextCoachExercise.targetReps || nextEx?.defaultReps || 10)
        setSavedRecord(null)
        setUiStage('setup')
        sessionIdRef.current = 'aiw_' + uid()
        toast(t('Saved {0} — next: {1}', exercise.name, nextEx?.name || nextCoachExercise.name))
      } else {
        toast(t('Saved {0} ({1} reps)', exercise.name, finalEntry.total_completed_reps))
        if (onClose) onClose()
      }
    } finally {
      isSavingRef.current = false
      setSaving(false)
    }
  }

  const handleSaveAiSession = (advanceNext = false) => {
    const summary = summarizeAiWorkoutSession(ctrlRef.current, Date.now())
    persistSessionPayload(summary, advanceNext)
  }

  const handleSaveManualUnsupported = (advanceNext = false) => {
    const nowIso = new Date().toISOString()
    const sCount = Math.max(1, Number(manualSetsDone) || 1)
    const rCount = Math.max(1, Number(manualRepsPerSet) || 1)
    const sets = Array.from({ length: sCount }, (_, i) => ({
      setNumber: i + 1,
      targetReps: rCount,
      aiCountedReps: 0,
      manualAdjustedReps: rCount,
      completedReps: rCount,
      completionReason: 'manual_log_unsupported_camera',
      completedAt: nowIso
    }))
    persistSessionPayload({
      exercise_id: exercise.id,
      exercise_name: exercise.name,
      mode: 'manual',
      date: nowIso.slice(0, 10),
      start_time: nowIso,
      end_time: nowIso,
      total_duration_sec: sCount * 45,
      set_count: sCount,
      target_sets: sCount,
      target_reps_per_set: rCount,
      sets,
      ai_counted_reps: 0,
      manual_adjusted_reps: sCount * rCount,
      total_completed_reps: sCount * rCount,
      tracking_quality: { avg_confidence: 0, total_frames: 0, avg_fps: 0, model: 'Manual Only (Camera Disabled)' },
      status: 'completed'
    }, advanceNext)
  }

  const handleSafeClose = async () => {
    await releaseCameraStream()
    revokeRecordedVideo()
    if (onClose) onClose()
  }

  if (!exercise) {
    return (
      <div style={{ padding: 20, color: '#F5F5F5' }}>
        <p>{t('Exercise not found in registry.')}</p>
        {onClose && <Button onClick={onClose}>{t('Close')}</Button>}
      </div>
    )
  }

  // Unsupported / Disabled Exercise Screen
  if (!exercise.cameraReady) {
    return (
      <div style={{ padding: '4px 4px 18px', maxWidth: 460, margin: '0 auto', color: '#F5F5F5' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: '#FFFFFF' }}>{t(exercise.name)}</h3>
            <div style={{ fontSize: 11, color: '#A1A1AA' }}>{t(exercise.category)} · {t('Manual Log Only')}</div>
          </div>
          {onClose && (
            <button type="button" className="iconbtn" onClick={handleSafeClose} style={{ background: '#242429', border: '1px solid #303036', color: '#F5F5F5' }}>
              <Icon name="xmark" size={16} />
            </button>
          )}
        </div>

        <div style={{ background: '#18181C', border: '1px solid #52525B', borderRadius: 12, padding: '14px', marginBottom: 14 }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: '#FFFFFF', marginBottom: 6 }}>
            {t('AI Camera Counting Unavailable')}
          </div>
          <p style={{ margin: 0, fontSize: 12, color: '#D4D4D8', lineHeight: 1.5 }}>
            {t(exercise.unsupportedReason)}
          </p>
        </div>

        <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 12, padding: '14px', marginBottom: 14 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#A1A1AA', marginBottom: 10, textTransform: 'uppercase' }}>
            {t('Log Manually Instead (Audited as Manual)')}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ fontSize: 12, color: '#D4D4D8' }}>
              {t('Sets')}
              <input
                type="number"
                min={1}
                max={20}
                value={manualSetsDone}
                onChange={e => setManualSetsDone(Number(e.target.value) || 1)}
                style={{ width: '100%', marginTop: 4, background: '#111114', border: '1px solid #303036', borderRadius: 8, padding: '8px', color: '#FFFFFF' }}
              />
            </label>
            <label style={{ fontSize: 12, color: '#D4D4D8' }}>
              {t('Reps / Set')}
              <input
                type="number"
                min={1}
                max={200}
                value={manualRepsPerSet}
                onChange={e => setManualRepsPerSet(Number(e.target.value) || 1)}
                style={{ width: '100%', marginTop: 4, background: '#111114', border: '1px solid #303036', borderRadius: 8, padding: '8px', color: '#FFFFFF' }}
              />
            </label>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <Button variant="secondary" onClick={handleSafeClose} style={{ flex: 1 }}>{t('Cancel')}</Button>
          {hasNextCoachExercise ? (
            <Button variant="acc" onClick={() => handleSaveManualUnsupported(true)} disabled={saving} style={{ flex: 2 }}>
              {saving ? t('Saving...') : t('Save & Next: {0}', nextCoachExercise.name)}
            </Button>
          ) : (
            <Button variant="acc" onClick={() => handleSaveManualUnsupported(false)} disabled={saving} style={{ flex: 2 }}>
              {saving ? t('Saving...') : t('Save Manual Log')}
            </Button>
          )}
        </div>
      </div>
    )
  }

  const currentTotalReps = getCurrentSetTotalReps(ctrl)
  const currentHoldSec = Math.floor((ctrl.holdMsInSet || 0) / 1000)
  const previewSummary = uiStage === 'summary' ? summarizeAiWorkoutSession(ctrl, Date.now()) : null
  const isSideProfile = /side/i.test(exercise.cameraAngle || '')

  // FULL-SCREEN DEDICATED WORKOUT CAMERA INTERFACE (UI Stage: 'live')
  if (uiStage === 'live') {
    const heroNumeral = exercise.mode === 'hold' ? `${currentHoldSec}s` : String(currentTotalReps)
    const remainingVal = exercise.mode === 'hold'
      ? `${Math.max(0, ctrl.targetDurationSec - currentHoldSec)}s`
      : Math.max(0, ctrl.targetReps - currentTotalReps)

    const statusBadgeText = ctrl.status === 'resting'
      ? t('Rest')
      : ctrl.status === 'paused'
        ? t('Paused')
        : ctrl.status === 'countdown'
          ? t('Ready')
          : framesProcessed === 0
            ? t(cameraStatusMsg)
            : t(shortGuidance)

    const liveViewport = (
      <div
        data-nodrag="true"
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 1200,
          background: '#000000',
          color: '#FFFFFF',
          width: '100vw',
          height: '100dvh',
          overflow: 'hidden'
        }}
      >
        {/* Full-Screen Live Camera Feed + Matched Skeleton Canvas (object-fit: contain keeps full body uncropped) */}
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            background: '#000000',
            transform: facingMode === 'user' ? 'scaleX(-1) translateZ(0)' : 'translateZ(0)',
            WebkitTransform: facingMode === 'user' ? 'scaleX(-1) translateZ(0)' : 'translateZ(0)',
            zIndex: 1
          }}
        />
        <canvas
          ref={canvasRef}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            pointerEvents: 'none',
            transform: facingMode === 'user' ? 'scaleX(-1) translateZ(0)' : 'translateZ(0)',
            WebkitTransform: facingMode === 'user' ? 'scaleX(-1) translateZ(0)' : 'translateZ(0)',
            zIndex: 2
          }}
        />

        {/* TOP LIQUID GLASS BAR */}
        <div
          style={{
            position: 'absolute',
            top: 'calc(env(safe-area-inset-top, 10px) + 6px)',
            left: 12,
            right: 12,
            zIndex: 5,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8
          }}
        >
          {/* Exercise Name & Short Status Chip + Live Recording Pill */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <div style={{ ...glassSurface(0.5), borderRadius: 9999, padding: '6px 12px', display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <span style={{ fontSize: 11, fontWeight: 900, letterSpacing: '0.03em', textTransform: 'uppercase' }}>{t(exercise.name)}</span>
              <span style={{ width: 4, height: 4, borderRadius: '50%', background: poseReady ? '#FFFFFF' : '#71717A' }} />
              <span style={{ fontSize: 11, fontWeight: 600, color: poseReady ? '#FFFFFF' : '#D4D4D8' }}>{statusBadgeText}</span>
            </div>

            {isRecording && (
              <div style={{ background: 'rgba(185, 28, 28, 0.78)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)', border: '1px solid rgba(252, 165, 165, 0.45)', borderRadius: 9999, padding: '5px 10px', fontSize: 11, fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 7, height: 7, borderRadius: '50%', background: '#FFFFFF' }} />
                <span>REC {formatClock(recordingSec)}</span>
              </div>
            )}
          </div>

          {/* Right Controls: Lens Preset Switcher + Front/Rear Flip + Info + Exit */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {/* Real Lens Switcher (only shows hardware-supported lens options; never fakes 0.5x via CSS) */}
            {lensInfo.supportedPresets.length > 1 && (
              <div style={{ ...glassSurface(0.5), borderRadius: 9999, padding: 3, display: 'inline-flex', gap: 2 }}>
                {lensInfo.supportedPresets.map(preset => {
                  const active = lensInfo.activeLabel === preset
                  return (
                    <button
                      key={preset}
                      type="button"
                      disabled={switchingCamera}
                      onClick={() => handleSwitchCameraOrLens(facingMode, preset)}
                      style={{
                        padding: '4px 8px',
                        borderRadius: 9999,
                        fontSize: 10,
                        fontWeight: 800,
                        background: active ? '#FFFFFF' : 'transparent',
                        color: active ? '#09090B' : '#E4E4E7'
                      }}
                    >
                      {preset}
                    </button>
                  )
                })}
              </div>
            )}

            {facingSupported && (
              <button
                type="button"
                onClick={() => handleSwitchCameraOrLens(facingMode === 'user' ? 'environment' : 'user', preferredLens)}
                disabled={switchingCamera}
                aria-label={t('Switch camera')}
                style={{ ...glassSurface(0.52), borderRadius: 9999, padding: '6px 10px', color: '#FFFFFF', fontSize: 11, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 5 }}
              >
                <Icon name="shuffle" size={12} />
                <span>{facingMode === 'user' ? 'Front' : 'Rear'} ({lensInfo.activeLabel})</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowDiagnostics(d => !d)}
              style={{ ...glassSurface(0.52), borderRadius: 9999, padding: '6px 9px', color: '#D4D4D8', fontSize: 10, fontWeight: 700 }}
            >
              {showDiagnostics ? t('Hide') : t('Info')}
            </button>

            <button
              type="button"
              onClick={handleSafeClose}
              aria-label={t('Close AI camera tracker')}
              style={{ ...glassSurface(0.55), width: 32, height: 32, borderRadius: 9999, color: '#FFFFFF', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <Icon name="xmark" size={15} />
            </button>
          </div>
        </div>

        {/* UPPER-MIDDLE LARGE REP COUNTER DIRECTLY OVER CAMERA */}
        <div
          style={{
            position: 'absolute',
            top: 'calc(env(safe-area-inset-top, 10px) + 52px)',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 4,
            pointerEvents: 'none',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center'
          }}
        >
          <div
            aria-live="polite"
            aria-label={t('Live rep counter')}
            style={{
              ...glassSurface(0.42),
              borderRadius: 22,
              padding: '8px 22px 10px',
              textAlign: 'center',
              minWidth: 168,
              boxShadow: '0 10px 30px rgba(0,0,0,0.45)'
            }}
          >
            <div
              style={{
                fontSize: 'clamp(52px, 15vw, 82px)',
                fontWeight: 900,
                lineHeight: 0.94,
                color: '#FFFFFF',
                fontVariantNumeric: 'tabular-nums',
                letterSpacing: '-0.03em'
              }}
            >
              {heroNumeral}
            </div>
            <div style={{ fontSize: 10, fontWeight: 800, color: '#E4E4E7', letterSpacing: '0.12em', marginTop: 4, textTransform: 'uppercase' }}>
              {exercise.mode === 'hold' ? t('SECONDS HELD') : t('REPS COMPLETED')}
            </div>
            <div style={{ fontSize: 11, fontWeight: 700, color: '#D4D4D8', marginTop: 4, display: 'flex', justifyContent: 'center', gap: 12 }}>
              <span>{t('SET')} {ctrl.currentSet} / {ctrl.targetSets}</span>
              <span>·</span>
              <span>{t('TARGET')} {exercise.mode === 'hold' ? `${ctrl.targetDurationSec}s` : ctrl.targetReps}</span>
            </div>
          </div>
        </div>

        {/* START COUNTDOWN GLASS OVERLAY */}
        {ctrl.status === 'countdown' && (
          <div style={{ position: 'absolute', inset: 0, zIndex: 6, background: 'rgba(9,9,11,0.45)', backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
            <div style={{ fontSize: 13, fontWeight: 800, color: '#E4E4E7', textTransform: 'uppercase', letterSpacing: '0.1em' }}>{t('Ready')}</div>
            <div style={{ fontSize: 84, fontWeight: 900, color: '#FFFFFF', lineHeight: 1 }}>{countdownVal}</div>
          </div>
        )}

        {/* SET COMPLETE & REST COUNTDOWN GLASS OVERLAY */}
        {ctrl.status === 'resting' && (
          <div style={{ position: 'absolute', inset: 0, zIndex: 6, background: 'rgba(9,9,11,0.72)', backdropFilter: 'blur(14px)', WebkitBackdropFilter: 'blur(14px)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20, textAlign: 'center' }}>
            <div style={{ ...glassSurface(0.6), borderRadius: 22, padding: '24px 28px', maxWidth: 320, width: '100%' }}>
              <div style={{ fontSize: 11, fontWeight: 800, color: '#D4D4D8', letterSpacing: '0.1em', textTransform: 'uppercase' }}>
                {t('Set Complete')} ({ctrl.completedSets.length}/{ctrl.targetSets})
              </div>
              <div style={{ fontSize: 12, color: '#A1A1AA', marginTop: 4 }}>{t('Rest')}</div>
              <div style={{ fontSize: 60, fontWeight: 900, color: '#FFFFFF', margin: '4px 0 12px', fontVariantNumeric: 'tabular-nums' }}>
                {formatClock(ctrl.restRemainingSec)}
              </div>
              <Button
                variant="acc"
                onClick={() => setCtrl(prev => ({ ...prev, status: 'tracking', restRemainingSec: 0, restStartedAt: null, detectorState: {} }))}
                style={{ width: '100%', padding: '10px 16px', fontSize: 13, fontWeight: 800 }}
              >
                {t('Start Set {0} Now', ctrl.currentSet)}
              </Button>
            </div>
          </div>
        )}

        {/* FLOATING BOTTOM LIQUID-GLASS DOCK OVER CAMERA */}
        <div
          style={{
            position: 'absolute',
            left: 12,
            right: 12,
            bottom: 'calc(env(safe-area-inset-bottom, 10px) + 6px)',
            zIndex: 5,
            display: 'flex',
            flexDirection: 'column',
            gap: 8
          }}
        >
          {/* Error / Play / Recording / Background Recovery Banner */}
          {(cameraError || needsManualPlay || recordingError || bgInterrupted) && (
            <div style={{ ...glassSurface(0.75), borderColor: cameraError || recordingError ? 'rgba(239,68,68,0.65)' : 'rgba(255,255,255,0.28)', borderRadius: 14, padding: '9px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <div style={{ fontSize: 11, color: cameraError || recordingError ? '#FCA5A5' : '#F5F5F5' }}>
                {cameraError || recordingError || (bgInterrupted ? t('Camera paused when app left foreground. Tap Resume.') : t('Tap Play Video to unlock iPhone preview.'))}
              </div>
              {needsManualPlay ? (
                <Button variant="acc" size="small" onClick={handleManualPlayTap}>{t('Play')}</Button>
              ) : (cameraError || bgInterrupted) ? (
                <Button variant="secondary" size="small" onClick={handleRetryCamera}>{t('Retry')}</Button>
              ) : null}
            </div>
          )}

          {/* Optional Glass Telemetry Strip */}
          {showDiagnostics && (
            <div style={{ ...glassSurface(0.52), borderRadius: 12, padding: '6px 10px', fontSize: 10, color: '#D4D4D8', display: 'flex', flexWrap: 'wrap', gap: '3px 10px' }}>
              <span>Cam: <strong>{cameraStatusMsg}</strong></span>
              <span>Lens: <strong>{facingMode === 'user' ? 'Front' : 'Rear'} · {lensInfo.activeLabel}</strong></span>
              <span>Res: <strong>{videoDims}</strong></span>
              <span>Track: <strong>{trackState}</strong></span>
              <span>Model: <strong>{modelStatusMsg}</strong></span>
              <span>FPS: <strong>{liveFps != null ? liveFps : '—'}</strong></span>
              <span>Conf: <strong>{confidencePct != null ? `${confidencePct}%` : '—'}</strong></span>
              {lensInfo.note && <span style={{ color: '#A1A1AA' }}>({lensInfo.note})</span>}
            </div>
          )}

          {/* Main Floating Liquid-Glass Workout Control Panel */}
          <div style={{ ...glassSurface(0.52), borderRadius: 18, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
            {/* Form Guidance + Audit Reps Strip */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 12 }}>
              <div style={{ color: '#FFFFFF', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {multiPersonWarn ? t('Multiple people — centered locked') : (formCue || t(shortGuidance))}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0, fontSize: 11, color: '#D4D4D8' }}>
                {exercise.mode === 'alternating_reps' ? (
                  <span>L:{ctrl.leftCountInSet} R:{ctrl.rightCountInSet}</span>
                ) : (
                  <span>{t('Left')}: <strong>{remainingVal}</strong> · {romPct}%</span>
                )}
                {exercise.mode !== 'hold' && (
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <button type="button" onClick={() => setCtrl(prev => applyManualRepAdjustment(prev, -1))} style={{ width: 24, height: 22, borderRadius: 6, background: 'rgba(255,255,255,0.12)', border: '1px solid rgba(255,255,255,0.2)', color: '#FFFFFF', fontWeight: 800 }}>−</button>
                    <button type="button" onClick={() => setCtrl(prev => applyManualRepAdjustment(prev, 1))} style={{ width: 24, height: 22, borderRadius: 6, background: 'rgba(255,255,255,0.12)', border: '1px solid rgba(255,255,255,0.2)', color: '#FFFFFF', fontWeight: 800 }}>+</button>
                  </div>
                )}
              </div>
            </div>

            {/* 1-Hand Control Row: Pause/Resume, Record, Complete Set, Finish */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
              <button
                type="button"
                onClick={handlePauseToggle}
                style={{ padding: '10px 6px', borderRadius: 11, background: 'rgba(255,255,255,0.12)', border: '1px solid rgba(255,255,255,0.18)', color: '#FFFFFF', fontSize: 11, fontWeight: 700 }}
              >
                {ctrl.status === 'paused' ? `▶ ${t('Resume')}` : `⏸ ${t('Pause')}`}
              </button>

              <button
                type="button"
                onClick={handleToggleRecording}
                style={{
                  padding: '10px 6px',
                  borderRadius: 11,
                  background: isRecording ? 'rgba(220,38,38,0.75)' : 'rgba(255,255,255,0.12)',
                  border: `1px solid ${isRecording ? 'rgba(252,165,165,0.65)' : 'rgba(255,255,255,0.18)'}`,
                  color: '#FFFFFF',
                  fontSize: 11,
                  fontWeight: 800
                }}
              >
                {isRecording ? `■ ${formatClock(recordingSec)}` : `● ${t('Record')}`}
              </button>

              <button
                type="button"
                onClick={() => setCtrl(prev => completeCurrentSet(prev, Date.now(), 'manual_set_complete'))}
                style={{ padding: '10px 6px', borderRadius: 11, background: 'rgba(255,255,255,0.12)', border: '1px solid rgba(255,255,255,0.18)', color: '#FFFFFF', fontSize: 11, fontWeight: 700 }}
              >
                {t('Next Set')}
              </button>

              <button
                type="button"
                onClick={handleFinishNow}
                style={{ padding: '10px 6px', borderRadius: 11, background: '#FFFFFF', border: '1px solid #FFFFFF', color: '#09090B', fontSize: 11, fontWeight: 800 }}
              >
                {t('Finish')}
              </button>
            </div>
          </div>
        </div>
      </div>
    )

    return (typeof document !== 'undefined' && document.body)
      ? createPortal(liveViewport, document.body)
      : liveViewport
  }

  // FULL-SCREEN LIQUID-GLASS COMPLETION SCREEN (UI Stage: 'summary')
  if (uiStage === 'summary' && previewSummary) {
    const isTrulyCompleted = previewSummary.set_count >= previewSummary.target_sets && previewSummary.status === 'completed'

    const completionOverlay = (
      <div
        data-nodrag="true"
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 1200,
          background: 'rgba(9, 9, 11, 0.92)',
          backdropFilter: 'blur(24px)',
          WebkitBackdropFilter: 'blur(24px)',
          color: '#FFFFFF',
          overflowY: 'auto',
          padding: 'calc(env(safe-area-inset-top, 14px) + 14px) 16px calc(env(safe-area-inset-bottom, 16px) + 24px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center'
        }}
      >
        <div style={{ ...glassSurface(0.68), borderRadius: 22, padding: '20px 18px', maxWidth: 460, width: '100%', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
            <div>
              <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: '0.12em', color: isTrulyCompleted ? '#FFFFFF' : '#FBBF24', textTransform: 'uppercase' }}>
                {isTrulyCompleted ? t('Workout Complete') : t('Workout Stopped Early')}
              </div>
              <h2 style={{ margin: '4px 0 0', fontSize: 22, fontWeight: 900, color: '#FFFFFF' }}>{t(exercise.name)}</h2>
              <div style={{ fontSize: 12, color: '#A1A1AA', marginTop: 2 }}>
                {previewSummary.date} · {previewSummary.status === 'cancelled' ? t('No reps logged') : t('AI Coach Session')}
              </div>
            </div>
            <button type="button" onClick={handleSafeClose} aria-label={t('Close')} style={{ width: 32, height: 32, borderRadius: 9999, background: 'rgba(255,255,255,0.1)', color: '#FFFFFF', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="xmark" size={15} />
            </button>
          </div>

          {/* Key Stats Grid */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, textAlign: 'center' }}>
            <div style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 12, padding: '11px 6px' }}>
              <div style={{ fontSize: 10, color: '#A1A1AA', textTransform: 'uppercase', fontWeight: 700 }}>{t('Completed Sets')}</div>
              <strong style={{ fontSize: 20, color: '#FFFFFF', display: 'block', marginTop: 3 }}>{previewSummary.set_count}/{previewSummary.target_sets}</strong>
            </div>
            <div style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 12, padding: '11px 6px' }}>
              <div style={{ fontSize: 10, color: '#A1A1AA', textTransform: 'uppercase', fontWeight: 700 }}>{t('Completed Reps')}</div>
              <strong style={{ fontSize: 20, color: '#FFFFFF', display: 'block', marginTop: 3 }}>{previewSummary.total_completed_reps}</strong>
            </div>
            <div style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 12, padding: '11px 6px' }}>
              <div style={{ fontSize: 10, color: '#A1A1AA', textTransform: 'uppercase', fontWeight: 700 }}>{t('Duration')}</div>
              <strong style={{ fontSize: 20, color: '#FFFFFF', display: 'block', marginTop: 3 }}>{formatClock(previewSummary.total_duration_sec)}</strong>
            </div>
          </div>

          <div style={{ fontSize: 11, color: '#D4D4D8', display: 'flex', justifyContent: 'space-between', padding: '8px 10px', borderRadius: 10, background: 'rgba(255,255,255,0.04)' }}>
            <span>{t('AI Counted')}: <strong>{previewSummary.ai_counted_reps}</strong></span>
            <span>{t('Manual')}: <strong>{previewSummary.manual_adjusted_reps}</strong></span>
            <span>{t('Confidence')}: <strong>{Math.round((previewSummary.tracking_quality.avg_confidence || 0) * 100)}%</strong></span>
          </div>

          {/* Recorded Video Preview, Download & Share */}
          {recordedVideo && (
            <div style={{ background: 'rgba(0,0,0,0.45)', border: '1px solid rgba(255,255,255,0.16)', borderRadius: 14, padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, color: '#D4D4D8' }}>
                <strong>{t('Recorded Workout Video')}</strong>
                <span>{formatBytes(recordedVideo.size)}</span>
              </div>
              <video
                src={recordedVideo.url}
                controls
                playsInline
                style={{ width: '100%', maxHeight: 210, borderRadius: 10, background: '#000000' }}
              />
              <div style={{ display: 'flex', gap: 8 }}>
                <Button variant="secondary" size="small" onClick={handleShareRecordedVideo} style={{ flex: 1 }}>
                  {t('Share / Save to Files')}
                </Button>
                <Button variant="secondary" size="small" onClick={handleDownloadRecordedVideo} style={{ flex: 1 }}>
                  <Icon name="download" size={13} /> {t('Download Video')}
                </Button>
              </div>
            </div>
          )}

          {/* Save & Finish Actions */}
          <div style={{ display: 'flex', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
            <Button variant="secondary" onClick={handleSafeClose} disabled={saving} style={{ flex: 1 }}>
              {t('Discard')}
            </Button>
            <Button variant={hasNextCoachExercise ? 'secondary' : 'acc'} onClick={() => handleSaveAiSession(false)} disabled={saving || !!savedRecord} style={{ flex: 1 }}>
              {saving ? t('Saving...') : `✓ ${t('Save Workout')}`}
            </Button>
            {hasNextCoachExercise && (
              <Button variant="acc" onClick={() => handleSaveAiSession(true)} disabled={saving || !!savedRecord} style={{ flex: 2, minWidth: 180 }}>
                {saving ? t('Saving...') : `${t('Save & Next')}: ${nextCoachExercise.name} →`}
              </Button>
            )}
          </div>
        </div>
      </div>
    )

    return (typeof document !== 'undefined' && document.body)
      ? createPortal(completionOverlay, document.body)
      : completionOverlay
  }

  // SETUP SCREEN (Pre-Session Sets / Reps / Rest + Camera & Widest Lens Selection)
  return (
    <div style={{ padding: '4px 4px 18px', maxWidth: 480, margin: '0 auto', color: '#F5F5F5' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <div>
          {activeCoachItem && (
            <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: '0.08em', color: '#D4D4D8', textTransform: 'uppercase', marginBottom: 3 }}>
              {coachPlan?.dayHeader || t('30-Day Coach')} · {t('Exercise {0} of {1}', queueIndex + 1, queueItems.length)}
            </div>
          )}
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800, color: '#FFFFFF' }}>
            {t(exercise.name)}
          </h3>
          <div style={{ fontSize: 11, color: '#A1A1AA', marginTop: 2 }}>
            {t(exercise.category)} · {t(exercise.cameraAngle)}
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            className="iconbtn"
            onClick={handleSafeClose}
            aria-label={t('Close AI camera tracker')}
            style={{ background: '#242429', border: '1px solid #303036', color: '#F5F5F5' }}
          >
            <Icon name="xmark" size={16} />
          </button>
        )}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {cameraError && (
          <div style={{ background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.45)', borderRadius: 10, padding: '10px 12px', fontSize: 12, color: '#FCA5A5' }}>
            {cameraError}
          </div>
        )}

        <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 12, padding: '12px 14px' }}>
          <div style={{ fontSize: 11, fontWeight: 800, color: '#FFFFFF', textTransform: 'uppercase', marginBottom: 4 }}>
            {t('Camera Placement Guide')}
          </div>
          <div style={{ fontSize: 12, color: '#D4D4D8', lineHeight: 1.45 }}>
            {t(exercise.placementGuide)}
          </div>
          <div style={{ fontSize: 11, color: '#A1A1AA', marginTop: 6 }}>
            {isSideProfile
              ? t('Orientation Tip: Landscape orientation fits wide side-on exercises best.')
              : t('Orientation Tip: Portrait fits full head-to-ankle framing cleanly.')}
          </div>
        </div>

        {/* Preserved Target Sets / Reps / Rest Config */}
        <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 12, padding: '12px 14px' }}>
          <div style={{ fontSize: 11, fontWeight: 800, color: '#A1A1AA', textTransform: 'uppercase', marginBottom: 10 }}>
            {t('Workout Targets')}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
            <label style={{ fontSize: 11, color: '#A1A1AA' }}>
              {t('Sets')}
              <input
                type="number"
                min={1}
                max={12}
                value={targetSets}
                onChange={e => setTargetSets(Math.max(1, Number(e.target.value) || 1))}
                style={{ width: '100%', marginTop: 4, background: '#111114', border: '1px solid #303036', borderRadius: 8, padding: '8px', color: '#FFFFFF', fontWeight: 700 }}
              />
            </label>

            {exercise.mode === 'hold' ? (
              <label style={{ fontSize: 11, color: '#A1A1AA' }}>
                {t('Hold (sec)')}
                <input
                  type="number"
                  min={10}
                  max={300}
                  value={targetDurationSec}
                  onChange={e => setTargetDurationSec(Math.max(10, Number(e.target.value) || 10))}
                  style={{ width: '100%', marginTop: 4, background: '#111114', border: '1px solid #303036', borderRadius: 8, padding: '8px', color: '#FFFFFF', fontWeight: 700 }}
                />
              </label>
            ) : (
              <label style={{ fontSize: 11, color: '#A1A1AA' }}>
                {t('Reps / Set')}
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={targetReps}
                  onChange={e => setTargetReps(Math.max(1, Number(e.target.value) || 1))}
                  style={{ width: '100%', marginTop: 4, background: '#111114', border: '1px solid #303036', borderRadius: 8, padding: '8px', color: '#FFFFFF', fontWeight: 700 }}
                />
              </label>
            )}

            <label style={{ fontSize: 11, color: '#A1A1AA' }}>
              {t('Rest (sec)')}
              <input
                type="number"
                min={0}
                max={300}
                value={restSec}
                onChange={e => setRestSec(Math.max(0, Number(e.target.value) || 0))}
                style={{ width: '100%', marginTop: 4, background: '#111114', border: '1px solid #303036', borderRadius: 8, padding: '8px', color: '#FFFFFF', fontWeight: 700 }}
              />
            </label>
          </div>
        </div>

        {/* Camera & Lens Selector */}
        {facingSupported && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <button
                type="button"
                onClick={() => setFacingMode('user')}
                style={{
                  padding: '9px 10px',
                  borderRadius: 10,
                  background: facingMode === 'user' ? '#FFFFFF' : '#18181C',
                  color: facingMode === 'user' ? '#09090B' : '#A1A1AA',
                  border: '1px solid #303036',
                  fontSize: 12,
                  fontWeight: 700
                }}
              >
                {t('Front Camera')}
              </button>
              <button
                type="button"
                onClick={() => setFacingMode('environment')}
                style={{
                  padding: '9px 10px',
                  borderRadius: 10,
                  background: facingMode === 'environment' ? '#FFFFFF' : '#18181C',
                  color: facingMode === 'environment' ? '#09090B' : '#A1A1AA',
                  border: '1px solid #303036',
                  fontSize: 12,
                  fontWeight: 700
                }}
              >
                {t('Rear Camera')}
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
              {[
                { id: 'widest', label: 'Widest (0.5x/1x)' },
                { id: '1x', label: 'Standard 1x' },
                { id: '1.5x', label: 'Zoom 1.5x' }
              ].map(lOpt => (
                <button
                  key={lOpt.id}
                  type="button"
                  onClick={() => setPreferredLens(lOpt.id)}
                  style={{
                    padding: '7px 6px',
                    borderRadius: 8,
                    background: preferredLens === lOpt.id ? '#242429' : '#111114',
                    color: preferredLens === lOpt.id ? '#FFFFFF' : '#A1A1AA',
                    border: `1px solid ${preferredLens === lOpt.id ? '#FFFFFF' : '#303036'}`,
                    fontSize: 10,
                    fontWeight: preferredLens === lOpt.id ? 800 : 600
                  }}
                >
                  {t(lOpt.label)}
                </button>
              ))}
            </div>
          </div>
        )}

        <div style={{ background: '#111114', border: '1px solid #27272A', borderRadius: 10, padding: '10px 12px', fontSize: 11, color: '#A1A1AA', lineHeight: 1.45 }}>
          <div><strong style={{ color: '#E4E4E7' }}>{t('On-Device Privacy:')}</strong> {POSE_MODEL_INFO.modelName} ({POSE_MODEL_INFO.license}) runs locally. Videos are never uploaded to servers.</div>
          <div style={{ marginTop: 4 }}><strong style={{ color: '#E4E4E7' }}>{t('iPhone Safari PWA Notice:')}</strong> {t('Keep screen unlocked and IRONX in the foreground while tracking or recording.')}</div>
        </div>

        <Button
          variant="acc"
          onClick={() => startLiveCameraSession(facingMode, preferredLens)}
          style={{ width: '100%', padding: '13px 16px', fontSize: 14, fontWeight: 800 }}
        >
          <Icon name="camera" size={15} /> {t('Start Camera')}
        </Button>
      </div>
    </div>
  )
}
