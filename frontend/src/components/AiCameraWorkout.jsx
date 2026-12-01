import { useState, useEffect, useRef, useMemo } from 'react'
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

export default function AiCameraWorkout({ exerciseId, onClose, onSaved }) {
  const exercise = useMemo(() => getExerciseById(exerciseId), [exerciseId])
  const logAiWorkout = useStore(s => s.logAiWorkout)
  const { toast } = useUI()

  // Configuration state
  const [targetSets, setTargetSets] = useState(exercise?.defaultSets || 3)
  const [targetReps, setTargetReps] = useState(exercise?.defaultReps || 12)
  const [targetDurationSec, setTargetDurationSec] = useState(exercise?.defaultDurationSec || 45)
  const [restSec, setRestSec] = useState(exercise?.defaultRestSec ?? 45)
  const [facingMode, setFacingMode] = useState('user') // 'user' (front) | 'environment' (rear)

  // Manual-only state for unsupported exercises
  const [manualSetsDone, setManualSetsDone] = useState(exercise?.defaultSets || 3)
  const [manualRepsPerSet, setManualRepsPerSet] = useState(exercise?.defaultReps || 10)

  // Camera & Pose Engine state
  const [uiStage, setUiStage] = useState('setup') // 'setup' | 'loading_model' | 'live' | 'summary'
  const [cameraError, setCameraError] = useState(null)
  const [bgInterrupted, setBgInterrupted] = useState(false)
  const [facingSupported, setFacingSupported] = useState(true)
  const [countdownVal, setCountdownVal] = useState(3)
  const [poseReady, setPoseReady] = useState(false)
  const [positioningHint, setPositioningHint] = useState('Align inside camera frame')
  const [multiPersonWarn, setMultiPersonWarn] = useState(false)
  const [formCue, setFormCue] = useState('')
  const [romPct, setRomPct] = useState(0)
  const [confidencePct, setConfidencePct] = useState(0)
  const [liveFps, setLiveFps] = useState(0)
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

  // Hardware & tracking refs
  const videoRef = useRef(null)
  const canvasRef = useRef(null)
  const streamRef = useRef(null)
  const landmarkerRef = useRef(null)
  const rafRef = useRef(null)
  const smootherRef = useRef(new LandmarkSmoother(0.42))
  const lastCentroidRef = useRef(null)
  const lastVideoTimeRef = useRef(-1)
  const stableReadyFramesRef = useRef(0)
  const ctrlRef = useRef(ctrl)
  const countdownTimerRef = useRef(null)
  const sessionIdRef = useRef('aiw_' + uid())
  const isSavingRef = useRef(false)
  const fpsCounterRef = useRef({ frames: 0, startMs: Date.now() })

  useEffect(() => { ctrlRef.current = ctrl }, [ctrl])

  const stopCameraAndLoop = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    if (countdownTimerRef.current) {
      clearInterval(countdownTimerRef.current)
      countdownTimerRef.current = null
    }
    if (streamRef.current) {
      try {
        streamRef.current.getTracks().forEach(tr => {
          try { tr.stop() } catch {}
        })
      } catch {}
      streamRef.current = null
    }
    if (videoRef.current) {
      try { videoRef.current.srcObject = null } catch {}
    }
  }

  // Cleanup camera hardware and MediaPipe instance strictly on unmount
  useEffect(() => {
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.enumerateDevices) {
      navigator.mediaDevices.enumerateDevices().then(devs => {
        const cams = devs.filter(d => d.kind === 'videoinput')
        setFacingSupported(cams.length > 1 || /iPhone|iPad|Android/i.test(navigator.userAgent || ''))
      }).catch(() => {})
    }

    return () => {
      stopCameraAndLoop()
      if (landmarkerRef.current && typeof landmarkerRef.current.close === 'function') {
        try { landmarkerRef.current.close() } catch {}
        landmarkerRef.current = null
      }
    }
  }, [])

  // Handle page visibility / screen lock safely (no fake background camera claims)
  useEffect(() => {
    const onVisChange = () => {
      if (typeof document !== 'undefined' && document.hidden && uiStage === 'live') {
        stopCameraAndLoop()
        setCtrl(prev => (prev.status === 'tracking' || prev.status === 'countdown')
          ? { ...prev, status: 'paused' }
          : prev
        )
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
  }, [uiStage])

  // Rest timer 1s ticker
  useEffect(() => {
    if (ctrl.status !== 'resting') return
    const timer = setInterval(() => {
      setCtrl(prev => tickRestTimer(prev, Date.now()))
    }, 400)
    return () => clearInterval(timer)
  }, [ctrl.status])

  // Countdown progression before first set begins counting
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

  // When all sets finish, stop camera & move to review/save summary
  useEffect(() => {
    if (ctrl.status === 'completed' && uiStage === 'live') {
      stopCameraAndLoop()
      setUiStage('summary')
    }
  }, [ctrl.status, uiStage])

  const startLiveCameraSession = async (chosenFacing = facingMode) => {
    if (!exercise || !exercise.cameraReady) return
    setCameraError(null)
    setBgInterrupted(false)

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError(t('Camera access requires HTTPS and a supported browser with getUserMedia().'))
      return
    }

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
    lastVideoTimeRef.current = -1

    setUiStage('loading_model')

    try {
      const [stream, landmarker] = await Promise.all([
        navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: chosenFacing },
            width: { ideal: 640 },
            height: { ideal: 480 },
            frameRate: { ideal: 30, max: 30 }
          }
        }),
        landmarkerRef.current ? Promise.resolve(landmarkerRef.current) : createPoseLandmarker()
      ])

      landmarkerRef.current = landmarker
      streamRef.current = stream
      setUiStage('live')

      // Attach video stream and launch rAF inference loop
      requestAnimationFrame(() => {
        const videoEl = videoRef.current
        if (!videoEl) return
        videoEl.srcObject = stream
        videoEl.play().catch(() => {})

        const processFrame = () => {
          if (!streamRef.current || !videoRef.current || !landmarkerRef.current) return
          const v = videoRef.current
          if (v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0 && v.currentTime !== lastVideoTimeRef.current) {
            lastVideoTimeRef.current = v.videoTime || v.currentTime
            const nowMs = performance.now()
            const epochMs = Date.now()

            let res = null
            try {
              res = landmarkerRef.current.detectForVideo(v, nowMs)
            } catch {
              res = null
            }

            // FPS measurement
            fpsCounterRef.current.frames += 1
            const elapsedFpsMs = epochMs - fpsCounterRef.current.startMs
            if (elapsedFpsMs >= 1000) {
              setLiveFps(Math.round((fpsCounterRef.current.frames * 1000) / elapsedFpsMs))
              fpsCounterRef.current = { frames: 0, startMs: epochMs }
            }

            const canvas = canvasRef.current
            if (canvas) {
              if (canvas.width !== v.videoWidth || canvas.height !== v.videoHeight) {
                canvas.width = v.videoWidth
                canvas.height = v.videoHeight
              }
              const ctx = canvas.getContext('2d')
              const primary = selectPrimaryPose(res?.landmarks || [], lastCentroidRef.current)
              setMultiPersonWarn(primary.multiPersonDetected)

              if (primary.landmarks) {
                lastCentroidRef.current = primary.centroid
                const smoothed = smootherRef.current.update(primary.landmarks)
                const readiness = evaluatePoseReadiness(smoothed, exercise.requiredLandmarks, 0.5)
                setPoseReady(readiness.ready)
                setPositioningHint(readiness.positioningHint)
                setConfidencePct(Math.round(readiness.avgConfidence * 100))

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
                setPositioningHint('Step into full camera view')
                stableReadyFramesRef.current = 0
              }
            }
          }
          rafRef.current = requestAnimationFrame(processFrame)
        }

        rafRef.current = requestAnimationFrame(processFrame)
      })
    } catch (err) {
      stopCameraAndLoop()
      setUiStage('setup')
      const name = err?.name || ''
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setCameraError(t('Camera permission denied. Enable Camera access in iPhone Settings → Safari → Camera (or browser site settings), then retry.'))
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setCameraError(t('No camera device found on this device.'))
      } else if (name === 'NotReadableError') {
        setCameraError(t('Camera is already in use by another app or tab. Close it and retry.'))
      } else if (name === 'SecurityError') {
        setCameraError(t('Camera access requires a secure HTTPS connection.'))
      } else {
        setCameraError(err?.message || t('Unable to initialize camera or pose model.'))
      }
    }
  }

  const handlePauseToggle = async () => {
    if (ctrl.status === 'tracking' || ctrl.status === 'countdown') {
      stopCameraAndLoop()
      setCtrl(prev => ({ ...prev, status: 'paused' }))
    } else if (ctrl.status === 'paused') {
      // Re-acquire stream without losing accumulated sets & reps
      setBgInterrupted(false)
      setUiStage('loading_model')
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: facingMode }, width: { ideal: 640 }, height: { ideal: 480 } }
        })
        streamRef.current = stream
        setUiStage('live')
        setCtrl(prev => ({ ...prev, status: 'tracking' }))
        requestAnimationFrame(() => {
          if (videoRef.current) {
            videoRef.current.srcObject = stream
            videoRef.current.play().catch(() => {})
          }
          // Trigger fresh loop
          startResumeLoop()
        })
      } catch (e) {
        setUiStage('live')
        setCameraError(e?.message || t('Could not resume camera'))
      }
    }
  }

  const startResumeLoop = () => {
    const loop = () => {
      if (!streamRef.current || !videoRef.current || !landmarkerRef.current) return
      const v = videoRef.current
      if (v.readyState >= 2 && v.videoWidth > 0 && v.currentTime !== lastVideoTimeRef.current) {
        lastVideoTimeRef.current = v.currentTime
        const nowMs = performance.now()
        const epochMs = Date.now()
        let res = null
        try { res = landmarkerRef.current.detectForVideo(v, nowMs) } catch {}
        const canvas = canvasRef.current
        if (canvas) {
          if (canvas.width !== v.videoWidth || canvas.height !== v.videoHeight) {
            canvas.width = v.videoWidth
            canvas.height = v.videoHeight
          }
          const ctx = canvas.getContext('2d')
          const primary = selectPrimaryPose(res?.landmarks || [], lastCentroidRef.current)
          if (primary.landmarks) {
            lastCentroidRef.current = primary.centroid
            const smoothed = smootherRef.current.update(primary.landmarks)
            const readiness = evaluatePoseReadiness(smoothed, exercise.requiredLandmarks, 0.5)
            setPoseReady(readiness.ready)
            setPositioningHint(readiness.positioningHint)
            setConfidencePct(Math.round(readiness.avgConfidence * 100))
            drawPoseOverlay(ctx, smoothed, canvas.width, canvas.height, { highlightJoints: exercise.highlightJoints, poseReady: readiness.ready })
            if (ctrlRef.current.status === 'tracking' && readiness.ready) {
              const out = exercise.detect(ctrlRef.current.detectorState, smoothed, epochMs)
              setFormCue(out.formCue || '')
              if (out.romPct != null) setRomPct(out.romPct)
              setCtrl(prev => applyDetectorOutput(prev, out, epochMs, readiness.avgConfidence))
            }
          }
        }
      }
      rafRef.current = requestAnimationFrame(loop)
    }
    rafRef.current = requestAnimationFrame(loop)
  }

  const handleFinishNow = () => {
    stopCameraAndLoop()
    setCtrl(prev => ({ ...prev, endedAt: prev.endedAt || Date.now() }))
    setUiStage('summary')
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
    stopCameraAndLoop()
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

          {/* Camera Placement Guide */}
          <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 12, padding: '12px 14px' }}>
            <div style={{ fontSize: 11, fontWeight: 800, color: '#FFFFFF', textTransform: 'uppercase', marginBottom: 4 }}>
              {t('Camera Placement Guide')}
            </div>
            <div style={{ fontSize: 12, color: '#D4D4D8', lineHeight: 1.45 }}>
              {t(exercise.placementGuide)}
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

      {/* LOADING MODEL */}
      {uiStage === 'loading_model' && (
        <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 14, padding: '36px 20px', textAlign: 'center' }}>
          <div className="simple-loading-spinner" style={{ margin: '0 auto 12px' }} />
          <div style={{ fontSize: 14, fontWeight: 800, color: '#FFFFFF' }}>{t('Initializing Pose Engine & Camera...')}</div>
          <div style={{ fontSize: 11, color: '#A1A1AA', marginTop: 4 }}>{t('Running locally via MediaPipe WebAssembly')}</div>
        </div>
      )}

      {/* LIVE TRACKING VIEWPORT */}
      {uiStage === 'live' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {bgInterrupted && (
            <div style={{ background: '#242429', border: '1px solid #F59E0B', borderRadius: 10, padding: '8px 12px', fontSize: 11, color: '#FDE68A' }}>
              {t('Camera paused safely when browser left foreground. Tap Resume when ready.')}
            </div>
          )}

          {multiPersonWarn && (
            <div style={{ background: '#242429', border: '1px solid #52525B', borderRadius: 10, padding: '6px 10px', fontSize: 11, color: '#E4E4E7' }}>
              {t('Multiple people in view — locked onto primary centered athlete.')}
            </div>
          )}

          {/* Camera Stage with Skeleton Canvas Overlay */}
          <div style={{ position: 'relative', borderRadius: 14, overflow: 'hidden', background: '#09090B', border: '1px solid #303036', aspectRatio: '3 / 4', maxHeight: 360, width: '100%' }}>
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
                objectFit: 'cover',
                transform: facingMode === 'user' ? 'scaleX(-1)' : 'none'
              }}
            />
            <canvas
              ref={canvasRef}
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                pointerEvents: 'none',
                transform: facingMode === 'user' ? 'scaleX(-1)' : 'none'
              }}
            />

            {/* Top HUD Pill */}
            <div style={{ position: 'absolute', top: 10, left: 10, right: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
              <span style={{
                background: 'rgba(9,9,11,0.82)',
                border: `1px solid ${poseReady ? '#FFFFFF' : '#71717A'}`,
                color: poseReady ? '#FFFFFF' : '#D4D4D8',
                fontSize: 10,
                fontWeight: 700,
                padding: '4px 8px',
                borderRadius: 9999
              }}>
                {poseReady ? t('Body Locked') : t(positioningHint)}
              </span>

              <span style={{ background: 'rgba(9,9,11,0.82)', border: '1px solid #303036', color: '#A1A1AA', fontSize: 10, padding: '4px 8px', borderRadius: 9999 }}>
                {confidencePct}% conf · {liveFps} fps
              </span>
            </div>

            {/* Countdown or Rest Overlay */}
            {ctrl.status === 'countdown' && (
              <div style={{ position: 'absolute', inset: 0, background: 'rgba(9,9,11,0.68)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: '#D4D4D8', textTransform: 'uppercase' }}>{t('Get Set')}</div>
                <div style={{ fontSize: 56, fontWeight: 900, color: '#FFFFFF' }}>{countdownVal}</div>
              </div>
            )}

            {ctrl.status === 'resting' && (
              <div style={{ position: 'absolute', inset: 0, background: 'rgba(9,9,11,0.82)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 16, textAlign: 'center' }}>
                <div style={{ fontSize: 12, fontWeight: 800, color: '#A1A1AA', textTransform: 'uppercase' }}>
                  {t('Set {0} Complete — Rest', ctrl.completedSets.length)}
                </div>
                <div style={{ fontSize: 48, fontWeight: 900, color: '#FFFFFF', margin: '4px 0', fontVariantNumeric: 'tabular-nums' }}>
                  {formatClock(ctrl.restRemainingSec)}
                </div>
                <Button
                  variant="acc"
                  onClick={() => setCtrl(prev => ({ ...prev, status: 'tracking', restRemainingSec: 0, restStartedAt: null, detectorState: {} }))}
                  style={{ marginTop: 8, padding: '8px 16px', fontSize: 12 }}
                >
                  {t('Start Set {0} Now', ctrl.currentSet)}
                </Button>
              </div>
            )}
          </div>

          {/* Monochrome Counters Row */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
            <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 12, padding: '10px 8px', textAlign: 'center' }}>
              <div style={{ fontSize: 10, color: '#9CA3AF', fontWeight: 700, textTransform: 'uppercase' }}>
                {exercise.mode === 'hold' ? t('Hold Time') : t('Live Reps')}
              </div>
              <div style={{ fontSize: 24, fontWeight: 900, color: '#FFFFFF', lineHeight: 1.15 }}>
                {exercise.mode === 'hold'
                  ? `${currentHoldSec}s`
                  : currentTotalReps}
                <span style={{ fontSize: 12, color: '#71717A', fontWeight: 700 }}>
                  /{exercise.mode === 'hold' ? `${ctrl.targetDurationSec}s` : ctrl.targetReps}
                </span>
              </div>
            </div>

            <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 12, padding: '10px 8px', textAlign: 'center' }}>
              <div style={{ fontSize: 10, color: '#9CA3AF', fontWeight: 700, textTransform: 'uppercase' }}>{t('Set')}</div>
              <div style={{ fontSize: 24, fontWeight: 900, color: '#FFFFFF', lineHeight: 1.15 }}>
                {ctrl.currentSet}<span style={{ fontSize: 12, color: '#71717A', fontWeight: 700 }}>/{ctrl.targetSets}</span>
              </div>
            </div>

            <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 12, padding: '10px 8px', textAlign: 'center' }}>
              <div style={{ fontSize: 10, color: '#9CA3AF', fontWeight: 700, textTransform: 'uppercase' }}>{t('Remaining')}</div>
              <div style={{ fontSize: 24, fontWeight: 900, color: '#D4D4D8', lineHeight: 1.15 }}>
                {exercise.mode === 'hold'
                  ? `${Math.max(0, ctrl.targetDurationSec - currentHoldSec)}s`
                  : Math.max(0, ctrl.targetReps - currentTotalReps)}
              </div>
            </div>
          </div>

          {/* Form Feedback & Alternating Count Bar */}
          <div style={{ background: '#18181C', border: '1px solid #303036', borderRadius: 10, padding: '9px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
            <span style={{ color: '#F5F5F5', fontWeight: 700 }}>{formCue || t(positioningHint)}</span>
            {exercise.mode === 'alternating_reps' ? (
              <span style={{ color: '#A1A1AA', fontSize: 11 }}>L: {ctrl.leftCountInSet} · R: {ctrl.rightCountInSet}</span>
            ) : (
              <span style={{ color: '#A1A1AA', fontSize: 11 }}>{t('ROM')}: {romPct}%</span>
            )}
          </div>

          {/* Transparent Manual Rep Audit Correction */}
          {exercise.mode !== 'hold' && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#111114', border: '1px solid #27272A', borderRadius: 10, padding: '7px 12px', fontSize: 11 }}>
              <span style={{ color: '#A1A1AA' }}>
                {t('AI Counted:')} <strong style={{ color: '#FFFFFF' }}>{ctrl.aiRepsInSet}</strong> · {t('Manual Adjust:')} <strong style={{ color: '#FFFFFF' }}>{ctrl.manualAdjustInSet >= 0 ? `+${ctrl.manualAdjustInSet}` : ctrl.manualAdjustInSet}</strong>
              </span>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  onClick={() => setCtrl(prev => applyManualRepAdjustment(prev, -1))}
                  style={{ width: 28, height: 26, borderRadius: 6, background: '#242429', border: '1px solid #303036', color: '#F5F5F5', fontWeight: 800 }}
                >
                  −1
                </button>
                <button
                  type="button"
                  onClick={() => setCtrl(prev => applyManualRepAdjustment(prev, 1))}
                  style={{ width: 28, height: 26, borderRadius: 6, background: '#242429', border: '1px solid #303036', color: '#F5F5F5', fontWeight: 800 }}
                >
                  +1
                </button>
              </div>
            </div>
          )}

          {/* Action Controls */}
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
