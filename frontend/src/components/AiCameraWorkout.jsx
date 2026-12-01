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

function formatClock(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0))
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${m}:${r.toString().padStart(2, '0')}`
}

function formatTwoDigits(n) {
  const val = Math.max(0, Math.floor(Number(n) || 0))
  return val < 10 ? `0${val}` : String(val)
}

export default function AiCameraWorkout({ exerciseId, onClose, onSaved }) {
  const exercise = useMemo(() => getExerciseById(exerciseId), [exerciseId])
  const logAiWorkout = useStore(s => s.logAiWorkout)
  const { toast } = useUI()

  // Configuration state
  const [targetSets, setTargetSets] = useState(exercise?.defaultSets || 3)
  const [targetReps, setTargetReps] = useState(exercise?.defaultReps || 12)
  const [targetDurationSec, setTargetDurationSec] = useState(exercise?.defaultDurationSec || 45)
  const [restSec, setRestSec] = useState(exercise?.defaultRestSec ?? 45)
  const [facingMode, setFacingMode] = useState('user') // 'user' | 'environment'

  // Manual-only state for unsupported exercises
  const [manualSetsDone, setManualSetsDone] = useState(exercise?.defaultSets || 3)
  const [manualRepsPerSet, setManualRepsPerSet] = useState(exercise?.defaultReps || 10)

  // Camera & Pose Engine lifecycle state
  const [uiStage, setUiStage] = useState('setup') // 'setup' | 'live' | 'summary'
  const [activeStream, setActiveStream] = useState(null)
  const [cameraError, setCameraError] = useState(null)
  const [needsManualPlay, setNeedsManualPlay] = useState(false)
  const [bgInterrupted, setBgInterrupted] = useState(false)
  const [facingSupported, setFacingSupported] = useState(true)
  const [switchingCamera, setSwitchingCamera] = useState(false)

  // Honest diagnostics state (never displays fake 0% confidence while idle)
  const [cameraStatusMsg, setCameraStatusMsg] = useState('Waiting for camera...')
  const [modelStatusMsg, setModelStatusMsg] = useState('Not started')
  const [poseStatusMsg, setPoseStatusMsg] = useState('Waiting for video frames...')
  const [videoDims, setVideoDims] = useState('—')
  const [trackState, setTrackState] = useState('none')
  const [framesProcessed, setFramesProcessed] = useState(0)
  const [liveFps, setLiveFps] = useState(null)
  const [confidencePct, setConfidencePct] = useState(null)
  const [showDiagnostics, setShowDiagnostics] = useState(true)

  // Pose tracking state
  const [countdownVal, setCountdownVal] = useState(3)
  const [poseReady, setPoseReady] = useState(false)
  const [positioningHint, setPositioningHint] = useState('Align inside camera frame')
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

  // Stable hardware & loop refs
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

  useEffect(() => { ctrlRef.current = ctrl }, [ctrl])

  // Stop active rAF loop cleanly without destroying persistent model unless unmounting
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

  // Release every MediaStreamTrack & detach <video> element cleanly
  const releaseCameraStream = useCallback(() => {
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
  }, [stopInferenceLoop])

  // Cleanup everything on unmount
  useEffect(() => {
    unmountedRef.current = false
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.enumerateDevices) {
      navigator.mediaDevices.enumerateDevices().then(devs => {
        const cams = devs.filter(d => d.kind === 'videoinput')
        const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '')
        setFacingSupported(cams.length > 1 || isMobile)
      }).catch(() => {})
    }

    return () => {
      unmountedRef.current = true
      stopInferenceLoop()
      if (streamRef.current) {
        try {
          streamRef.current.getTracks().forEach(tr => { try { tr.stop() } catch {} })
        } catch {}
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

  // Auto-pause and release camera safely when Safari PWA loses foreground
  useEffect(() => {
    const onVisChange = () => {
      if (typeof document !== 'undefined' && document.hidden && uiStage === 'live') {
        releaseCameraStream()
        setCtrl(prev => (prev.status === 'tracking' || prev.status === 'countdown' || prev.status === 'ready')
          ? { ...prev, status: 'paused' }
          : prev
        )
        setCameraStatusMsg('Camera stream interrupted (background)')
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

  // Preparation 3..2..1 countdown once full body is visible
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

  // Complete workout transitions out of live camera cleanly
  useEffect(() => {
    if (ctrl.status === 'completed' && uiStage === 'live') {
      releaseCameraStream()
      setUiStage('summary')
    }
  }, [ctrl.status, uiStage, releaseCameraStream])

  // Single guarded rAF pose detection loop (NEVER runs multiple loops simultaneously)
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
        setCameraError(t('Camera stream stopped unexpectedly. Tap Retry Camera.'))
        return
      }

      if (v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0 && !v.paused && !v.ended) {
        const perfNow = performance.now()
        // Cap inference cleanly to <= 30fps and enforce strictly monotonic timestamp for MediaPipe
        if (perfNow - lastDetectTsRef.current >= 32) {
          const tsMs = Math.max(perfNow, lastDetectTsRef.current + 1)
          lastDetectTsRef.current = tsMs
          const epochMs = Date.now()

          let res = null
          try {
            res = landmarker.detectForVideo(v, tsMs)
          } catch (err) {
            // If GPU WebGL delegate fails on an older iOS GPU context, switch ONCE cleanly to CPU
            if (delegateUsedRef.current === 'GPU' && !cpuFallbackAttemptedRef.current) {
              cpuFallbackAttemptedRef.current = true
              setModelStatusMsg('Switching AI to CPU fallback...')
              createPoseLandmarker({ preferCpu: true })
                .then(({ landmarker: cpuLm, delegateUsed }) => {
                  if (unmountedRef.current || loopTokenRef.current !== token) return
                  try { landmarkerRef.current?.close?.() } catch {}
                  landmarkerRef.current = cpuLm
                  delegateUsedRef.current = delegateUsed
                  setModelStatusMsg(`Ready (${delegateUsed})`)
                })
                .catch((e2) => {
                  setModelStatusMsg(`Model error: ${e2?.message || 'detect failed'}`)
                })
            } else {
              setModelStatusMsg(`Detection paused: ${err?.message || 'frame error'}`)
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
                setPoseReady(readiness.ready)
                setPositioningHint(readiness.positioningHint)
                setConfidencePct(Math.round(readiness.avgConfidence * 100))
                setPoseStatusMsg(readiness.ready ? 'Body detected' : 'Body not fully visible')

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
                    setFormCue(out.formCue || '')
                    if (out.romPct != null) setRomPct(out.romPct)
                    setCtrl(prev => applyDetectorOutput(prev, out, epochMs, readiness.avgConfidence))
                  } else {
                    setFormCue(readiness.positioningHint)
                  }
                }
              } else {
                drawPoseOverlay(ctx, null, canvas.width, canvas.height)
                setPoseReady(false)
                setConfidencePct(0)
                setPoseStatusMsg('Detecting body...')
                setPositioningHint('Step back so full body fits inside frame')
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

  // Wait deterministically for loadedmetadata & non-zero videoWidth/Height before loading MediaPipe / running loop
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
      }, 150)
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
      setCameraStatusMsg('Camera stream stalled (0×0 frames)')
      setCameraError(t('Camera permission was granted but video frames did not arrive. Tap Retry Camera.'))
      return
    }

    setVideoDims(`${videoEl.videoWidth}×${videoEl.videoHeight}`)
    setCameraStatusMsg('Camera live')
    setPoseStatusMsg('Detecting body...')

    // Load MediaPipe AFTER live video preview is already visible on screen
    if (!landmarkerRef.current) {
      setModelStatusMsg('Loading AI pose model...')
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
        setModelStatusMsg(`Model load failed`)
        setCameraError(t('Pose AI model failed to load ({0}). Camera preview remains active — check connection and retry.', err?.message || 'load error'))
        return
      }
    } else {
      setModelStatusMsg(`Ready (${delegateUsedRef.current || 'OK'})`)
    }

    if (unmountedRef.current || loopTokenRef.current !== token) return
    fpsCounterRef.current = { frames: 0, startMs: Date.now() }
    startPoseLoop(token)
  }, [startPoseLoop])

  // Synchronously attach stream to mounted <video> whenever stream/stage commits (eliminates rAF mount race)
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
          setCameraError(t('Camera track ended. Tap Retry Camera to reconnect.'))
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
          setCameraStatusMsg('Tap Play Video to unlock iOS preview')
        } else {
          // Even if play() throws transiently on track switch, probe readiness cleanly
          waitForVideoReadyAndStartAi(videoEl, activeStream, token)
        }
      }
    }

    tryPlay()

    return () => {
      // Invalidate previous loop when stream changes
      if (loopTokenRef.current === token) {
        loopTokenRef.current += 1
      }
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
    }
  }, [uiStage, activeStream, waitForVideoReadyAndStartAi])

  // Request camera stream reliably with progressive iPhone Safari constraints fallback
  const requestCameraStream = async (desiredFacing) => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw Object.assign(new Error('Camera access requires HTTPS and a supported browser with getUserMedia().'), { name: 'UnsupportedBrowser' })
    }
    const candidates = [
      { audio: false, video: { facingMode: { ideal: desiredFacing }, width: { ideal: 720 }, height: { ideal: 960 } } },
      { audio: false, video: { facingMode: desiredFacing } },
      { audio: false, video: true }
    ]
    let lastErr = null
    for (const constraints of candidates) {
      try {
        return await navigator.mediaDevices.getUserMedia(constraints)
      } catch (err) {
        lastErr = err
        // Permission denied / not found shouldn't fall back repeatedly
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
      setCameraError(t('Camera permission denied. Enable Camera access in iPhone Settings → Safari → Camera (or browser site settings), then tap Retry.'))
    } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
      setCameraStatusMsg('Camera unavailable')
      setCameraError(t('Requested camera lens is unavailable on this device.'))
    } else if (name === 'NotReadableError' || name === 'TrackStartError') {
      setCameraStatusMsg('Camera busy')
      setCameraError(t('Camera is in use by another app or tab. Close it and tap Retry.'))
    } else if (name === 'SecurityError' || name === 'UnsupportedBrowser') {
      setCameraStatusMsg('HTTPS required')
      setCameraError(t('Live camera requires a secure HTTPS connection and Safari/Chrome browser.'))
    } else {
      setCameraStatusMsg('Camera error')
      setCameraError(err?.message || t('Unable to initialize camera.'))
    }
  }

  // Initial Start from Setup screen
  const startLiveCameraSession = async (chosenFacing = facingMode) => {
    if (!exercise || !exercise.cameraReady || cameraBusyRef.current) return
    cameraBusyRef.current = true
    setCameraError(null)
    setBgInterrupted(false)
    setNeedsManualPlay(false)
    setCameraStatusMsg('Waiting for camera permission...')
    setModelStatusMsg(landmarkerRef.current ? 'Ready' : 'Pending video frames')
    setPoseStatusMsg('Waiting for video frames...')
    setVideoDims('—')
    setTrackState('requesting')
    setFramesProcessed(0)
    setLiveFps(null)
    setConfidencePct(null)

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

    // Release any lingering prior stream BEFORE requesting new stream
    releaseCameraStream()
    setUiStage('live')

    try {
      const stream = await requestCameraStream(chosenFacing)
      if (unmountedRef.current) {
        stream.getTracks().forEach(tr => { try { tr.stop() } catch {} })
        return
      }
      streamRef.current = stream
      setActiveStream(stream)
    } catch (err) {
      releaseCameraStream()
      setUiStage('setup')
      handleCameraErrorObj(err)
    } finally {
      cameraBusyRef.current = false
    }
  }

  // Reliable live Front <-> Rear camera switch (preserves active workout sets/reps!)
  const handleSwitchCamera = async () => {
    if (cameraBusyRef.current || switchingCamera) return
    const nextFacing = facingMode === 'user' ? 'environment' : 'user'
    cameraBusyRef.current = true
    setSwitchingCamera(true)
    setCameraError(null)
    setCameraStatusMsg(`Switching to ${nextFacing === 'user' ? 'Front' : 'Rear'} camera...`)
    setVideoDims('—')
    setLiveFps(null)
    setConfidencePct(null)
    smootherRef.current.reset()
    lastCentroidRef.current = null

    try {
      releaseCameraStream()
      // Give iOS WebKit hardware 120ms to release previous AVCaptureSession cleanly
      await new Promise(r => setTimeout(r, 120))
      const stream = await requestCameraStream(nextFacing)
      if (unmountedRef.current) {
        stream.getTracks().forEach(tr => { try { tr.stop() } catch {} })
        return
      }
      setFacingMode(nextFacing)
      streamRef.current = stream
      setActiveStream(stream)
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
      releaseCameraStream()
      await new Promise(r => setTimeout(r, 120))
      const stream = await requestCameraStream(facingMode)
      if (unmountedRef.current) {
        stream.getTracks().forEach(tr => { try { tr.stop() } catch {} })
        return
      }
      streamRef.current = stream
      setActiveStream(stream)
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
      releaseCameraStream()
      setCtrl(prev => ({ ...prev, status: 'paused' }))
      setCameraStatusMsg('Paused (camera stopped)')
    } else if (ctrl.status === 'paused') {
      await handleRetryCamera()
    }
  }

  const handleFinishNow = () => {
    releaseCameraStream()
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

  const persistSessionPayload = async (payload) => {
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
      toast(t('Saved {0} AI workout ({1} reps)', exercise.name, finalEntry.total_completed_reps))
      if (onSaved) onSaved(finalEntry)
      if (onClose) onClose()
    } finally {
      isSavingRef.current = false
      setSaving(false)
    }
  }

  const handleSaveAiSession = () => {
    const summary = summarizeAiWorkoutSession(ctrlRef.current, Date.now())
    persistSessionPayload(summary)
  }

  const handleSaveManualUnsupported = () => {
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
    })
  }

  const handleSafeClose = () => {
    releaseCameraStream()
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
          <Button variant="acc" onClick={handleSaveManualUnsupported} disabled={saving} style={{ flex: 2 }}>
            {saving ? t('Saving...') : t('Save Manual Log')}
          </Button>
        </div>
      </div>
    )
  }

  const currentTotalReps = getCurrentSetTotalReps(ctrl)
  const currentHoldSec = Math.floor((ctrl.holdMsInSet || 0) / 1000)
  const previewSummary = uiStage === 'summary' ? summarizeAiWorkoutSession(ctrl, Date.now()) : null
  const isSideProfile = /side/i.test(exercise.cameraAngle || '')

  // LIVE FULLSCREEN CAMERA MODE (rendered via Portal into document.body to bypass .sheet backdrop-filter/transform compositing quirks on iOS Safari)
  if (uiStage === 'live') {
    const heroCountStr = exercise.mode === 'hold'
      ? `${currentHoldSec}s`
      : formatTwoDigits(currentTotalReps)

    const remainingVal = exercise.mode === 'hold'
      ? `${Math.max(0, ctrl.targetDurationSec - currentHoldSec)}s`
      : Math.max(0, ctrl.targetReps - currentTotalReps)

    const liveViewport = (
      <div
        data-nodrag="true"
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 1200,
          background: '#09090B',
          color: '#F5F5F5',
          display: 'flex',
          flexDirection: 'column',
          height: '100dvh',
          paddingTop: 'env(safe-area-inset-top, 8px)',
          paddingBottom: 'env(safe-area-inset-bottom, 10px)',
          overflow: 'hidden'
        }}
      >
        {/* Camera Preview Stage (takes majority of iPhone viewport height with zero crop!) */}
        <div style={{ position: 'relative', flex: '1 1 auto', minHeight: 280, background: '#000000', overflow: 'hidden' }}>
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

          {/* UPPER OVERLAY: LARGE HIGH-CONTRAST LIVE REP COUNTER + TOP CONTROLS */}
          <div
            style={{
              position: 'absolute',
              top: 10,
              left: 12,
              right: 12,
              zIndex: 4,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              pointerEvents: 'none'
            }}
          >
            {/* Prominent Large Numerical Rep / Hold Counter */}
            <div
              aria-live="polite"
              aria-label={t('Live rep count')}
              style={{
                background: 'rgba(9, 9, 11, 0.78)',
                border: '1.5px solid rgba(255, 255, 255, 0.35)',
                borderRadius: 16,
                padding: '6px 14px 8px',
                minWidth: 96,
                textAlign: 'center',
                boxShadow: '0 8px 24px rgba(0,0,0,0.55)'
              }}
            >
              <div
                style={{
                  fontSize: 'clamp(48px, 13vw, 76px)',
                  fontWeight: 900,
                  lineHeight: 0.96,
                  color: '#FFFFFF',
                  fontVariantNumeric: 'tabular-nums',
                  letterSpacing: '-0.03em'
                }}
              >
                {heroCountStr}
              </div>
              <div style={{ fontSize: 10, fontWeight: 800, color: '#D4D4D8', letterSpacing: '0.06em', marginTop: 4, textTransform: 'uppercase' }}>
                {exercise.mode === 'hold' ? `${t('Hold')} / ${ctrl.targetDurationSec}s` : `${t('Reps')} / ${ctrl.targetReps}`}
              </div>
            </div>

            {/* Right Controls & Visibility Status */}
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6, pointerEvents: 'auto' }}>
              <div style={{ display: 'flex', gap: 6 }}>
                {facingSupported && (
                  <button
                    type="button"
                    onClick={handleSwitchCamera}
                    disabled={switchingCamera}
                    aria-label={t('Switch camera')}
                    style={{
                      background: 'rgba(24, 24, 28, 0.88)',
                      border: '1px solid rgba(255,255,255,0.28)',
                      color: '#FFFFFF',
                      borderRadius: 9999,
                      padding: '6px 11px',
                      fontSize: 11,
                      fontWeight: 700,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5
                    }}
                  >
                    <Icon name="shuffle" size={12} />
                    <span>{facingMode === 'user' ? t('Front') : t('Rear')}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setShowDiagnostics(d => !d)}
                  style={{
                    background: 'rgba(24, 24, 28, 0.88)',
                    border: '1px solid rgba(255,255,255,0.22)',
                    color: '#D4D4D8',
                    borderRadius: 9999,
                    padding: '6px 10px',
                    fontSize: 11,
                    fontWeight: 700
                  }}
                >
                  {showDiagnostics ? t('Hide Info') : t('Debug')}
                </button>

                <button
                  type="button"
                  onClick={handleSafeClose}
                  aria-label={t('Close AI camera tracker')}
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 9999,
                    background: 'rgba(24, 24, 28, 0.88)',
                    border: '1px solid rgba(255,255,255,0.28)',
                    color: '#FFFFFF',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}
                >
                  <Icon name="xmark" size={15} />
                </button>
              </div>

              <div
                style={{
                  background: 'rgba(9,9,11,0.82)',
                  border: `1px solid ${poseReady ? '#FFFFFF' : '#71717A'}`,
                  color: poseReady ? '#FFFFFF' : '#D4D4D8',
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '4px 10px',
                  borderRadius: 9999,
                  maxWidth: 210,
                  textAlign: 'right'
                }}
              >
                {poseReady ? t('Body detected') : t(poseStatusMsg)}
              </div>
            </div>
          </div>

          {/* Honest Diagnostic / Recovery Overlay when frames aren't live yet OR error OR manual play needed */}
          {(cameraError || needsManualPlay || framesProcessed === 0) && ctrl.status !== 'paused' && (
            <div
              style={{
                position: 'absolute',
                left: 12,
                right: 12,
                bottom: 12,
                zIndex: 4,
                background: 'rgba(9, 9, 11, 0.86)',
                border: `1px solid ${cameraError ? '#EF4444' : '#52525B'}`,
                borderRadius: 12,
                padding: '10px 12px',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10
              }}
            >
              <div style={{ fontSize: 12, color: cameraError ? '#FCA5A5' : '#F5F5F5' }}>
                <strong style={{ display: 'block', marginBottom: 2 }}>{t(exercise.name)} · {t(cameraStatusMsg)}</strong>
                <span style={{ fontSize: 11, color: '#D4D4D8' }}>
                  {cameraError || (framesProcessed === 0 ? `${t('Model')}: ${modelStatusMsg}` : positioningHint)}
                </span>
              </div>

              {needsManualPlay ? (
                <Button variant="acc" size="small" onClick={handleManualPlayTap}>
                  {t('Tap to Play Video')}
                </Button>
              ) : (
                <Button variant="secondary" size="small" onClick={handleRetryCamera}>
                  {t('Retry')}
                </Button>
              )}
            </div>
          )}

          {/* Background Interruption Banner */}
          {bgInterrupted && (
            <div style={{ position: 'absolute', left: 12, right: 12, bottom: 12, zIndex: 5, background: 'rgba(24,24,28,0.92)', border: '1px solid #F59E0B', borderRadius: 10, padding: '8px 12px', fontSize: 11, color: '#FDE68A' }}>
              {t('Camera stream interrupted when app left foreground. Tap Resume to restart live camera.')}
            </div>
          )}

          {/* Multi-Person Banner */}
          {multiPersonWarn && !cameraError && (
            <div style={{ position: 'absolute', left: 12, bottom: 12, zIndex: 4, background: 'rgba(9,9,11,0.82)', border: '1px solid #52525B', borderRadius: 8, padding: '4px 9px', fontSize: 10, color: '#E4E4E7' }}>
              {t('Multiple people detected — locking centered athlete')}
            </div>
          )}

          {/* Start Countdown Overlay */}
          {ctrl.status === 'countdown' && (
            <div style={{ position: 'absolute', inset: 0, zIndex: 5, background: 'rgba(9,9,11,0.58)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
              <div style={{ fontSize: 13, fontWeight: 800, color: '#D4D4D8', textTransform: 'uppercase' }}>{t('Get Ready')}</div>
              <div style={{ fontSize: 78, fontWeight: 900, color: '#FFFFFF', lineHeight: 1 }}>{countdownVal}</div>
            </div>
          )}

          {/* Set Complete & Rest Countdown Overlay */}
          {ctrl.status === 'resting' && (
            <div style={{ position: 'absolute', inset: 0, zIndex: 5, background: 'rgba(9,9,11,0.86)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 18, textAlign: 'center' }}>
              <div style={{ fontSize: 12, fontWeight: 800, color: '#A1A1AA', textTransform: 'uppercase' }}>
                {t('Set {0} Complete — Rest', ctrl.completedSets.length)}
              </div>
              <div style={{ fontSize: 56, fontWeight: 900, color: '#FFFFFF', margin: '4px 0', fontVariantNumeric: 'tabular-nums' }}>
                {formatClock(ctrl.restRemainingSec)}
              </div>
              <Button
                variant="acc"
                onClick={() => setCtrl(prev => ({ ...prev, status: 'tracking', restRemainingSec: 0, restStartedAt: null, detectorState: {} }))}
                style={{ marginTop: 10, padding: '10px 18px', fontSize: 13 }}
              >
                {t('Start Set {0} Now', ctrl.currentSet)}
              </Button>
            </div>
          )}
        </div>

        {/* LOWER CONTROL DOCK (Compact Monochrome HUD + Set Info + Controls) */}
        <div style={{ background: '#111114', borderTop: '1px solid #27272A', padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {/* Secondary Set / Target / Remaining Bar + Form Cue */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span><span style={{ color: '#9CA3AF' }}>{t('Set')}:</span> <strong style={{ color: '#FFFFFF' }}>{ctrl.currentSet}/{ctrl.targetSets}</strong></span>
              <span><span style={{ color: '#9CA3AF' }}>{t('Target')}:</span> <strong style={{ color: '#FFFFFF' }}>{exercise.mode === 'hold' ? `${ctrl.targetDurationSec}s` : ctrl.targetReps}</strong></span>
              <span><span style={{ color: '#9CA3AF' }}>{t('Left')}:</span> <strong style={{ color: '#D4D4D8' }}>{remainingVal}</strong></span>
            </div>

            <span style={{ color: '#F5F5F5', fontWeight: 700, fontSize: 11, textAlign: 'right' }}>
              {exercise.mode === 'alternating_reps'
                ? `L:${ctrl.leftCountInSet} · R:${ctrl.rightCountInSet}`
                : `${t('ROM')} ${romPct}%`}
            </span>
          </div>

          <div style={{ fontSize: 12, color: poseReady ? '#F5F5F5' : '#D4D4D8', fontWeight: 600, background: '#18181C', border: '1px solid #27272A', borderRadius: 8, padding: '6px 10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <span>{formCue || positioningHint}</span>
            {exercise.mode !== 'hold' && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                <span style={{ fontSize: 10, color: '#A1A1AA' }}>AI:{ctrl.aiRepsInSet} {ctrl.manualAdjustInSet !== 0 ? `M:${ctrl.manualAdjustInSet > 0 ? `+${ctrl.manualAdjustInSet}` : ctrl.manualAdjustInSet}` : ''}</span>
                <button type="button" onClick={() => setCtrl(prev => applyManualRepAdjustment(prev, -1))} style={{ width: 24, height: 22, borderRadius: 5, background: '#242429', border: '1px solid #3F3F46', color: '#F5F5F5', fontSize: 12, fontWeight: 800 }}>−</button>
                <button type="button" onClick={() => setCtrl(prev => applyManualRepAdjustment(prev, 1))} style={{ width: 24, height: 22, borderRadius: 5, background: '#242429', border: '1px solid #3F3F46', color: '#F5F5F5', fontSize: 12, fontWeight: 800 }}>+</button>
              </div>
            )}
          </div>

          {/* Transparent Diagnostic Readout for Real-Device Verification */}
          {showDiagnostics && (
            <div style={{ fontSize: 10, color: '#A1A1AA', display: 'flex', flexWrap: 'wrap', gap: '4px 10px', padding: '2px 4px' }}>
              <span>Cam: <strong style={{ color: '#E4E4E7' }}>{cameraStatusMsg}</strong></span>
              <span>Lens: <strong style={{ color: '#E4E4E7' }}>{facingMode === 'user' ? 'Front' : 'Rear'}</strong></span>
              <span>Res: <strong style={{ color: '#E4E4E7' }}>{videoDims}</strong></span>
              <span>Track: <strong style={{ color: '#E4E4E7' }}>{trackState}</strong></span>
              <span>Model: <strong style={{ color: '#E4E4E7' }}>{modelStatusMsg}</strong></span>
              <span>FPS: <strong style={{ color: '#E4E4E7' }}>{liveFps != null ? liveFps : '—'}</strong></span>
              <span>Conf: <strong style={{ color: '#E4E4E7' }}>{confidencePct != null ? `${confidencePct}%` : '—'}</strong></span>
            </div>
          )}

          {/* Action Buttons */}
          <div style={{ display: 'flex', gap: 8 }}>
            <Button variant="secondary" onClick={handlePauseToggle} style={{ flex: 1 }}>
              {ctrl.status === 'paused' ? `▶ ${t('Resume')}` : `⏸ ${t('Pause')}`}
            </Button>
            <Button
              variant="secondary"
              onClick={() => setCtrl(prev => completeCurrentSet(prev, Date.now(), 'manual_set_complete'))}
              style={{ flex: 1 }}
            >
              {t('Complete Set')}
            </Button>
            <Button variant="acc" onClick={handleFinishNow} style={{ flex: 1 }}>
              ■ {t('Finish')}
            </Button>
          </div>
        </div>
      </div>
    )

    return (typeof document !== 'undefined' && document.body)
      ? createPortal(liveViewport, document.body)
      : liveViewport
  }

  return (
    <div style={{ padding: '4px 4px 18px', maxWidth: 480, margin: '0 auto', color: '#F5F5F5' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <div>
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

      {/* SETUP SCREEN */}
      {uiStage === 'setup' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {cameraError && (
            <div style={{ background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.45)', borderRadius: 10, padding: '10px 12px', fontSize: 12, color: '#FCA5A5' }}>
              {cameraError}
            </div>
          )}

          {/* Camera Placement Guide + Orientation Recommendation */}
          <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 12, padding: '12px 14px' }}>
            <div style={{ fontSize: 11, fontWeight: 800, color: '#FFFFFF', textTransform: 'uppercase', marginBottom: 4 }}>
              {t('Camera Placement Guide')}
            </div>
            <div style={{ fontSize: 12, color: '#D4D4D8', lineHeight: 1.45 }}>
              {t(exercise.placementGuide)}
            </div>
            <div style={{ fontSize: 11, color: '#A1A1AA', marginTop: 6 }}>
              {isSideProfile
                ? t('Orientation Tip: Landscape orientation works best for wide side-on floor exercises.')
                : t('Orientation Tip: Portrait mode fits full head-to-ankle framing cleanly.')}
            </div>
          </div>

          {/* Configure Target Sets / Reps / Rest */}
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

          {/* Camera Facing Selector */}
          {facingSupported && (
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
          )}

          {/* Privacy & iPhone Foreground Notice */}
          <div style={{ background: '#111114', border: '1px solid #27272A', borderRadius: 10, padding: '10px 12px', fontSize: 11, color: '#A1A1AA', lineHeight: 1.45 }}>
            <div><strong style={{ color: '#E4E4E7' }}>{t('On-Device Privacy:')}</strong> {POSE_MODEL_INFO.modelName} ({POSE_MODEL_INFO.license}) runs in your browser. Zero video is uploaded.</div>
            <div style={{ marginTop: 4 }}><strong style={{ color: '#E4E4E7' }}>{t('iPhone Safari PWA Notice:')}</strong> {t('Keep screen unlocked and IRONX in the foreground. Switching apps or locking iPhone pauses camera tracking.')}</div>
          </div>

          <Button
            variant="acc"
            onClick={() => startLiveCameraSession(facingMode)}
            style={{ width: '100%', padding: '13px 16px', fontSize: 14, fontWeight: 800 }}
          >
            <Icon name="camera" size={15} /> {t('Allow Camera & Start')}
          </Button>
        </div>
      )}

      {/* COMPLETED SESSION REVIEW & SAVE */}
      {uiStage === 'summary' && previewSummary && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 14, padding: '14px' }}>
            <div style={{ fontSize: 12, fontWeight: 800, color: '#FFFFFF', textTransform: 'uppercase', marginBottom: 10 }}>
              {t('AI Session Summary')}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, textAlign: 'center', marginBottom: 12 }}>
              <div style={{ background: '#111114', borderRadius: 10, padding: '9px 6px' }}>
                <div style={{ fontSize: 10, color: '#9CA3AF' }}>{t('Sets')}</div>
                <strong style={{ fontSize: 18, color: '#FFFFFF' }}>{previewSummary.set_count}/{previewSummary.target_sets}</strong>
              </div>
              <div style={{ background: '#111114', borderRadius: 10, padding: '9px 6px' }}>
                <div style={{ fontSize: 10, color: '#9CA3AF' }}>{t('Total Reps')}</div>
                <strong style={{ fontSize: 18, color: '#FFFFFF' }}>{previewSummary.total_completed_reps}</strong>
              </div>
              <div style={{ background: '#111114', borderRadius: 10, padding: '9px 6px' }}>
                <div style={{ fontSize: 10, color: '#9CA3AF' }}>{t('Duration')}</div>
                <strong style={{ fontSize: 18, color: '#FFFFFF' }}>{formatClock(previewSummary.total_duration_sec)}</strong>
              </div>
            </div>

            <div style={{ fontSize: 11, color: '#A1A1AA', display: 'flex', justifyContent: 'space-between', paddingTop: 8, borderTop: '1px solid #27272A' }}>
              <span>{t('AI Reps')}: <strong style={{ color: '#F5F5F5' }}>{previewSummary.ai_counted_reps}</strong></span>
              <span>{t('Manual')}: <strong style={{ color: '#F5F5F5' }}>{previewSummary.manual_adjusted_reps}</strong></span>
              <span>{t('Quality')}: <strong style={{ color: '#F5F5F5' }}>{Math.round((previewSummary.tracking_quality.avg_confidence || 0) * 100)}%</strong></span>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            <Button variant="secondary" onClick={handleSafeClose} disabled={saving} style={{ flex: 1 }}>
              {t('Discard')}
            </Button>
            <Button variant="acc" onClick={handleSaveAiSession} disabled={saving || !!savedRecord} style={{ flex: 2 }}>
              {saving ? t('Saving...') : `✓ ${t('Save Workout')}`}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
