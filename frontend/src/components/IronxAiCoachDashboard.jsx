import { useCallback, useEffect, useMemo, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { todayISO } from '../lib/format.js'
import { t } from '../lib/i18n.js'
import {
  QUICK_COACH_PROMPTS,
  fetchAiCoachStatus,
  updateAiCoachConsent,
  fetchDailyCoachRecommendation,
  sendAiCoachChat,
  approveAiCoachProposal,
  rejectAiCoachProposal,
  addAiCoachMedication,
  deleteAiCoachMedication,
  clearAiCoachHistory,
  saveCoachRecoveryCheckin,
  resolveCoachExerciseVisual
} from '../lib/aiCoachClient.js'
import Icon from './Icon.jsx'
import { Button } from './ui.jsx'
import MuscleAnatomyFallback from './MuscleAnatomyFallback.jsx'
import ExerciseDemoModal from './ExerciseDemoModal.jsx'
import { gpsCardioTrackerSheet } from '../sheets.jsx'

const cardShell = {
  background: '#1C1C20',
  border: '1px solid #303036',
  borderRadius: 18,
  padding: '18px 18px',
  display: 'flex',
  flexDirection: 'column',
  gap: 14
}

const subCard = {
  background: '#242429',
  border: '1px solid #303036',
  borderRadius: 14,
  padding: '13px 14px',
  display: 'flex',
  flexDirection: 'column',
  gap: 6
}

export default function IronxAiCoachDashboard({ onPlanSaved = null, onCardioLogged = null }) {
  const hookUser = useStore(s => s.user)
  const user = typeof window === 'undefined' ? useStore.getState().user : hookUser
  const pullState = useStore(s => s.pullState)
  const { toast } = useUI()

  const [loading, setLoading] = useState(true)
  const [statusError, setStatusError] = useState(null)
  const [aiConfig, setAiConfig] = useState(null)
  const [consent, setConsent] = useState(null)
  const [medications, setMedications] = useState([])
  const [conversation, setConversation] = useState({ memorySummary: '', messages: [] })
  const [proposals, setProposals] = useState([])
  const [dailyBrief, setDailyBrief] = useState(null)
  const [snapshot, setSnapshot] = useState(null)

  const [showPrivacySettings, setShowPrivacySettings] = useState(false)
  const [draftConsent, setDraftConsent] = useState({
    profileWeight: true,
    workoutCardio: true,
    nutrition: true,
    hydrationRecovery: true,
    medication: false
  })

  const [medName, setMedName] = useState('')
  const [medNotes, setMedNotes] = useState('')
  const [savingConsent, setSavingConsent] = useState(false)

  const [dailyLoading, setDailyLoading] = useState(false)
  const [dailyError, setDailyError] = useState(null)

  const [chatInput, setChatInput] = useState('')
  const [chatSending, setChatSending] = useState(false)
  const [chatError, setChatError] = useState(null)
  const [redFlagAlert, setRedFlagAlert] = useState(false)

  const [showRecoveryForm, setShowRecoveryForm] = useState(false)
  const [recoveryFeeling, setRecoveryFeeling] = useState('feeling_good')
  const [recoverySoreness, setRecoverySoreness] = useState('none')
  const [recoverySleep, setRecoverySleep] = useState('7')
  const [savingRecovery, setSavingRecovery] = useState(false)

  const [inspectedExerciseVisual, setInspectedExerciseVisual] = useState(null)
  const [demoModalExercise, setDemoModalExercise] = useState(null)

  const today = useMemo(() => todayISO(), [])

  const loadStatus = useCallback(async () => {
    if (!user) {
      setLoading(false)
      return
    }
    setLoading(true)
    setStatusError(null)
    try {
      const res = await fetchAiCoachStatus()
      if (res?.ok) {
        setAiConfig(res.aiConfig || null)
        setConsent(res.consent || null)
        if (res.consent) {
          setDraftConsent({
            profileWeight: Boolean(res.consent.profileWeight),
            workoutCardio: Boolean(res.consent.workoutCardio),
            nutrition: Boolean(res.consent.nutrition),
            hydrationRecovery: Boolean(res.consent.hydrationRecovery),
            medication: Boolean(res.consent.medication)
          })
        }
        setMedications(res.medications || [])
        setConversation(res.conversation || { memorySummary: '', messages: [] })
        setProposals(res.proposals || [])
        setDailyBrief(res.dailyBrief?.brief || null)
        setSnapshot(res.snapshot || null)
      }
    } catch (err) {
      setStatusError(err?.message || t('Unable to load AI Coach status'))
    } finally {
      setLoading(false)
    }
  }, [user])

  useEffect(() => {
    loadStatus().catch(() => {})
  }, [loadStatus])

  const handleSaveConsent = async (completeOnboarding = true) => {
    setSavingConsent(true)
    try {
      const res = await updateAiCoachConsent({
        ...draftConsent,
        onboardingCompleted: completeOnboarding ? true : consent?.onboardingCompleted
      })
      if (res?.ok) {
        setConsent(res.consent)
        setShowPrivacySettings(false)
        toast(t('AI Coach data permissions updated'))
        await loadStatus()
      }
    } catch (err) {
      toast(err?.message || t('Could not save permissions'))
    } finally {
      setSavingConsent(false)
    }
  }

  const handleToggleSingleConsent = async (field) => {
    const nextVal = !draftConsent[field]
    setDraftConsent(prev => ({ ...prev, [field]: nextVal }))
    if (consent?.onboardingCompleted) {
      try {
        const res = await updateAiCoachConsent({ [field]: nextVal })
        if (res?.ok) {
          setConsent(res.consent)
          await loadStatus()
        }
      } catch (err) {
        toast(err?.message || t('Failed to update setting'))
      }
    }
  }

  const handleAddMed = async () => {
    if (!medName.trim()) return
    try {
      const res = await addAiCoachMedication({ name: medName.trim(), notes: medNotes.trim() })
      if (res?.ok) {
        setMedName('')
        setMedNotes('')
        setMedications(prev => [res.medication, ...prev])
        toast(t('Medication note saved'))
      }
    } catch (err) {
      toast(err?.message || t('Enable medication permission first'))
    }
  }

  const handleDeleteMed = async (id) => {
    try {
      await deleteAiCoachMedication(id)
      setMedications(prev => prev.filter(m => m.id !== id))
    } catch {}
  }

  const handleGenerateDailyPlan = async (forceRefresh = true) => {
    setDailyLoading(true)
    setDailyError(null)
    try {
      const res = await fetchDailyCoachRecommendation({ date: today, forceRefresh })
      if (res?.ok) {
        setDailyBrief(res.dailyBrief)
        if (res.snapshot) setSnapshot(res.snapshot)
        if (Array.isArray(res.proposals) && res.proposals.length > 0) {
          setProposals(prev => [...res.proposals, ...prev])
        }
      } else {
        setDailyError(res?.message || t('Claude daily coaching failed'))
      }
    } catch (err) {
      setDailyError(err?.message || t('Unable to reach Claude AI right now.'))
    } finally {
      setDailyLoading(false)
    }
  }

  const handleSendMessage = async (overrideMsg = null) => {
    const text = (overrideMsg !== null ? overrideMsg : chatInput).trim()
    if (!text || chatSending) return
    if (overrideMsg === null) setChatInput('')
    setChatSending(true)
    setChatError(null)

    try {
      const res = await sendAiCoachChat({ message: text, date: today })
      if (res?.ok) {
        if (res.redFlagAlert) setRedFlagAlert(true)
        if (res.conversation) setConversation(res.conversation)
        if (Array.isArray(res.proposals)) setProposals(res.proposals)
      } else {
        setChatError(res?.message || t('Claude AI Coach did not respond'))
      }
    } catch (err) {
      setChatError(err?.message || t('Claude AI Coach call failed'))
    } finally {
      setChatSending(false)
    }
  }

  const handleApproveProposal = async (proposalId) => {
    try {
      const res = await approveAiCoachProposal(proposalId)
      if (res?.ok) {
        setProposals(prev => prev.map(p => (p.id === proposalId ? res.proposal : p)))
        toast(t('Approved and saved to your IRONX plan'))
        await pullState?.().catch(() => {})
        onPlanSaved?.()
      }
    } catch (err) {
      toast(err?.message || t('Could not apply proposal'))
    }
  }

  const handleRejectProposal = async (proposalId) => {
    try {
      const res = await rejectAiCoachProposal(proposalId)
      if (res?.ok) {
        setProposals(prev => prev.map(p => (p.id === proposalId ? res.proposal : p)))
      }
    } catch {}
  }

  const handleClearChat = async () => {
    try {
      await clearAiCoachHistory()
      setConversation({ memorySummary: '', messages: [] })
      setRedFlagAlert(false)
      toast(t('AI Coach conversation cleared'))
    } catch {}
  }

  const handleSaveRecovery = async () => {
    setSavingRecovery(true)
    try {
      const sleepNum = recoverySleep === '' ? null : Number(recoverySleep)
      await saveCoachRecoveryCheckin({
        date: today,
        recoveryStatus: recoveryFeeling,
        soreness: recoverySoreness,
        sleepHours: Number.isFinite(sleepNum) ? sleepNum : null
      })
      setShowRecoveryForm(false)
      toast(t('Recovery status updated'))
      await loadStatus()
    } catch (err) {
      toast(err?.message || t('Could not save recovery check-in'))
    } finally {
      setSavingRecovery(false)
    }
  }

  const handleOpenExerciseVisual = (ex) => {
    const vis = resolveCoachExerciseVisual(ex)
    setInspectedExerciseVisual({
      ...(typeof ex === 'object' ? ex : { name: String(ex) }),
      ...vis
    })
  }

  const pendingProposals = useMemo(
    () => (proposals || []).filter(p => p && p.status === 'pending'),
    [proposals]
  )

  if (!user) {
    return (
      <div className="card ironx-ai-coach-card" style={cardShell}>
        <div>
          <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: '0.1em', color: '#A1A1AA', textTransform: 'uppercase' }}>
            {t('CLAUDE REASONING ENGINE')}
          </div>
          <h2 style={{ margin: '2px 0 0', fontSize: 18, fontWeight: 900, color: '#FFFFFF' }}>
            {t('IRONX AI FITNESS COACH')}
          </h2>
          <div style={{ fontSize: 12, color: '#D4D4D8', marginTop: 2 }}>
            {t('Your personal fitness coach, powered by Claude.')}
          </div>
        </div>
        <div style={{ ...subCard, color: '#A1A1AA', fontSize: 12 }}>
          {t('Sign in with your IRONX account to unlock personalized coaching connected to your fitness records.')}
        </div>
      </div>
    )
  }

  const needsOnboarding = consent && !consent.onboardingCompleted

  return (
    <div className="card ironx-ai-coach-card" style={cardShell} aria-label={t('IRONX AI FITNESS COACH')}>
      {/* Header Row */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: '0.1em', color: '#A1A1AA', textTransform: 'uppercase' }}>
            {aiConfig?.model ? `Claude (${aiConfig.model})` : 'Anthropic Claude'}
          </div>
          <h2 style={{ margin: '2px 0 0', fontSize: 20, fontWeight: 900, color: '#FFFFFF', letterSpacing: '-0.02em' }}>
            {t('IRONX AI FITNESS COACH')}
          </h2>
          <div style={{ fontSize: 12, color: '#D4D4D8', marginTop: 2 }}>
            {t('Your personal fitness coach, powered by Claude.')}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {!needsOnboarding && (
            <button
              type="button"
              onClick={() => setShowPrivacySettings(v => !v)}
              style={{
                padding: '6px 11px',
                borderRadius: 9,
                background: '#242429',
                border: '1px solid #303036',
                color: '#E4E4E7',
                fontSize: 11,
                fontWeight: 700,
                cursor: 'pointer'
              }}
            >
              {t('Privacy & Data Access')}
            </button>
          )}
          {conversation.messages?.length > 0 && (
            <button
              type="button"
              onClick={handleClearChat}
              style={{
                padding: '6px 10px',
                borderRadius: 9,
                background: '#16161A',
                border: '1px solid #303036',
                color: '#A1A1AA',
                fontSize: 11,
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              {t('Clear Chat')}
            </button>
          )}
        </div>
      </div>

      {/* Honest Server API Configuration Warning */}
      {aiConfig && !aiConfig.configured && (
        <div style={{ background: 'rgba(245, 158, 11, 0.12)', border: '1px solid rgba(251, 191, 36, 0.35)', borderRadius: 12, padding: '10px 12px', fontSize: 12, color: '#FDE68A' }}>
          {t('Claude AI server key (ANTHROPIC_API_KEY) is not configured in the backend environment yet. Privacy controls and local logs remain functional, while live Claude responses await server key setup.')}
        </div>
      )}

      {statusError && (
        <div style={{ background: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.3)', borderRadius: 12, padding: '10px 12px', fontSize: 12, color: '#FCA5A5' }}>
          {statusError}
        </div>
      )}

      {/* First-Time Onboarding OR Privacy Settings Drawer */}
      {(needsOnboarding || showPrivacySettings) && (
        <div style={{ ...subCard, gap: 12 }} aria-label={t('AI Coach Data Permissions')}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 800, color: '#FFFFFF' }}>
              {needsOnboarding ? t('Authorize Your Fitness Coach Data Access') : t('Privacy & Data Access Controls')}
            </div>
            <div style={{ fontSize: 12, color: '#A1A1AA', marginTop: 3, lineHeight: 1.4 }}>
              {t('Choose which records Claude may read for your coaching. Passwords, passkeys, tokens, and unrelated data are never sent.')}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {[
              { key: 'profileWeight', label: 'Profile and weight records', desc: 'Age, height, sex, fitness goal, daily weights & weekly average trend' },
              { key: 'workoutCardio', label: 'Workout and cardio history', desc: 'Templates, exercises, completed sets/reps, GPS/manual cardio sessions' },
              { key: 'nutrition', label: 'Food and nutrition records', desc: 'Daily meal logs, calories, protein, carbs, fat & calorie targets' },
              { key: 'hydrationRecovery', label: 'Water and recovery records', desc: 'Daily water intake, hydration goals, sleep, fatigue & muscle soreness' },
              { key: 'medication', label: 'Medication information (Optional & Separate)', desc: 'Only explicit medication notes you enter below; coach never prescribes or adjusts doses' }
            ].map(item => (
              <label
                key={item.key}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                  padding: '9px 11px',
                  borderRadius: 10,
                  background: '#16161A',
                  border: '1px solid #2E2E35',
                  cursor: 'pointer'
                }}
              >
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#FFFFFF' }}>{t(item.label)}</div>
                  <div style={{ fontSize: 11, color: '#9CA3AF' }}>{t(item.desc)}</div>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(draftConsent[item.key])}
                  onChange={() => handleToggleSingleConsent(item.key)}
                  style={{ width: 18, height: 18, accentColor: '#FFFFFF', flex: 'none' }}
                />
              </label>
            ))}
          </div>

          {/* Separate Optional Medication Manager (only shown when medication consent enabled) */}
          {draftConsent.medication && (
            <div style={{ background: '#16161A', border: '1px solid #303036', borderRadius: 10, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#FFFFFF' }}>
                {t('Optional User-Entered Medication Notes')}
              </div>
              <div style={{ fontSize: 11, color: '#9CA3AF' }}>
                {t('Fitness coach is not a doctor and will never suggest starting, stopping, or changing dosages.')}
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <input
                  type="text"
                  value={medName}
                  onChange={e => setMedName(e.target.value)}
                  placeholder={t('Medication name (optional)')}
                  style={{ flex: '1 1 150px', padding: '7px 10px', borderRadius: 8, background: '#111114', border: '1px solid #303036', color: '#FFFFFF', fontSize: 12 }}
                />
                <input
                  type="text"
                  value={medNotes}
                  onChange={e => setMedNotes(e.target.value)}
                  placeholder={t('Context note (e.g. evening dose)')}
                  style={{ flex: '1 1 150px', padding: '7px 10px', borderRadius: 8, background: '#111114', border: '1px solid #303036', color: '#FFFFFF', fontSize: 12 }}
                />
                <Button size="small" onClick={handleAddMed}>{t('Add')}</Button>
              </div>
              {medications.map(m => (
                <div key={m.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: '#E4E4E7', padding: '4px 0' }}>
                  <span><strong>{m.name}</strong>{m.notes ? ` — ${m.notes}` : ''}</span>
                  <button type="button" onClick={() => handleDeleteMed(m.id)} style={{ fontSize: 11, color: '#EF4444', background: 'transparent', border: 'none', cursor: 'pointer' }}>
                    {t('Remove')}
                  </button>
                </div>
              ))}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            {showPrivacySettings && !needsOnboarding && (
              <Button variant="secondary" size="small" onClick={() => setShowPrivacySettings(false)}>
                {t('Close')}
              </Button>
            )}
            <Button variant="acc" size="small" disabled={savingConsent} onClick={() => handleSaveConsent(true)}>
              {savingConsent ? t('Saving...') : t('Save Permissions & Continue')}
            </Button>
          </div>
        </div>
      )}

      {/* Main Daily Coach Dashboard (Active once consent onboarding completed) */}
      {!loading && consent?.onboardingCompleted && (
        <>
          {/* Daily Plan Header Banner */}
          <div style={{ ...subCard, background: '#141418', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 800, color: '#A1A1AA', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                {t('IRONX AI COACH')}
              </div>
              <div style={{ fontSize: 15, fontWeight: 800, color: '#FFFFFF', marginTop: 2 }}>
                {t("Good morning. Here's your fitness plan for today.")}
              </div>
            </div>

            <Button
              variant="acc"
              size="small"
              disabled={dailyLoading}
              onClick={() => handleGenerateDailyPlan(true)}
            >
              {dailyLoading ? t('Generating...') : dailyBrief ? t('Refresh Daily Plan') : t("Generate Today's Plan")}
            </Button>
          </div>

          {dailyError && (
            <div style={{ background: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.35)', borderRadius: 12, padding: '10px 12px', fontSize: 12, color: '#FCA5A5' }}>
              {dailyError}
            </div>
          )}

          {/* 6 Daily Coach Cards */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 10 }}>
            {/* Card 1: Today's Workout */}
            <div style={subCard}>
              <div style={{ fontSize: 11, fontWeight: 800, color: '#A1A1AA', textTransform: 'uppercase' }}>
                {t("Today's Workout")}
              </div>
              {dailyBrief?.todayRecommendation ? (
                <>
                  <div style={{ fontSize: 14, fontWeight: 800, color: '#FFFFFF' }}>
                    {dailyBrief.todayRecommendation.headline}
                  </div>
                  <div style={{ fontSize: 11, color: '#D4D4D8' }}>
                    {dailyBrief.todayRecommendation.difficulty} · ~{dailyBrief.todayRecommendation.estimatedDurationMin} min
                  </div>
                  <div style={{ fontSize: 12, color: '#A1A1AA', lineHeight: 1.4 }}>
                    {dailyBrief.todayRecommendation.rationale}
                  </div>
                  {(dailyBrief.todayRecommendation.exercises || []).slice(0, 4).map((ex, i) => (
                    <div key={`${ex.name}-${i}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, background: '#16161A', borderRadius: 8, padding: '6px 8px', fontSize: 11 }}>
                      <span style={{ color: '#FFFFFF', fontWeight: 600 }}>
                        {ex.name} ({ex.sets}×{ex.reps})
                      </span>
                      <button
                        type="button"
                        onClick={() => handleOpenExerciseVisual(ex)}
                        style={{ fontSize: 10, padding: '3px 7px', borderRadius: 6, background: '#27272A', color: '#E4E4E7', border: '1px solid #3F3F46', cursor: 'pointer' }}
                      >
                        {t('3D & Form')}
                      </button>
                    </div>
                  ))}
                </>
              ) : snapshot?.workout?.todayScheduledWorkout ? (
                <div style={{ fontSize: 12, color: '#D4D4D8' }}>
                  <strong>{snapshot.workout.todayScheduledWorkout.name}</strong>
                  <div style={{ fontSize: 11, color: '#A1A1AA', marginTop: 2 }}>
                    {t("Click Generate Today's Plan above for Claude coaching guidance.")}
                  </div>
                </div>
              ) : (
                <div style={{ fontSize: 12, color: '#9CA3AF' }}>
                  {t('Generate your daily plan or ask the coach what to train today.')}
                </div>
              )}
            </div>

            {/* Card 2: Cardio Recommendation */}
            <div style={subCard}>
              <div style={{ fontSize: 11, fontWeight: 800, color: '#A1A1AA', textTransform: 'uppercase' }}>
                {t('Cardio Recommendation')}
              </div>
              {dailyBrief?.cardioRecommendation ? (
                <>
                  <div style={{ fontSize: 14, fontWeight: 800, color: '#FFFFFF' }}>
                    {dailyBrief.cardioRecommendation.activityType} · {dailyBrief.cardioRecommendation.durationMin} min
                  </div>
                  <div style={{ fontSize: 11, color: '#D4D4D8' }}>
                    {dailyBrief.cardioRecommendation.intensity} · {dailyBrief.cardioRecommendation.indoorOrOutdoor}
                  </div>
                  <div style={{ fontSize: 11, color: '#A1A1AA', lineHeight: 1.4 }}>
                    {dailyBrief.cardioRecommendation.whySelected}
                  </div>
                  <div style={{ fontSize: 11, color: '#9CA3AF' }}>
                    <strong>{t('Alt')}:</strong> {dailyBrief.cardioRecommendation.alternative}
                  </div>
                </>
              ) : (
                <div style={{ fontSize: 12, color: '#9CA3AF' }}>
                  {t('{0} cardio sessions recorded recently.', snapshot?.workout?.recentCardioCount ?? 0)}
                </div>
              )}
              <button
                type="button"
                onClick={() => gpsCardioTrackerSheet(() => onCardioLogged?.())}
                style={{
                  marginTop: 'auto',
                  padding: '6px 10px',
                  borderRadius: 8,
                  background: '#16161A',
                  border: '1px solid #303036',
                  color: '#FFFFFF',
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                  textAlign: 'center'
                }}
              >
                {t('Open GPS Route Tracker (Location Permission)')}
              </button>
            </div>

            {/* Card 3: Nutrition Guidance */}
            <div style={subCard}>
              <div style={{ fontSize: 11, fontWeight: 800, color: '#A1A1AA', textTransform: 'uppercase' }}>
                {t('Nutrition Guidance')}
              </div>
              {dailyBrief?.nutritionGuidance ? (
                <>
                  <div style={{ fontSize: 12, color: '#FFFFFF', fontWeight: 700 }}>
                    {dailyBrief.nutritionGuidance.calorieNote}
                  </div>
                  <div style={{ fontSize: 11, color: '#D4D4D8' }}>
                    {dailyBrief.nutritionGuidance.proteinGuidance}
                  </div>
                  {(dailyBrief.nutritionGuidance.mealSuggestions || []).slice(0, 2).map((s, idx) => (
                    <div key={idx} style={{ fontSize: 11, color: '#A1A1AA' }}>• {s}</div>
                  ))}
                </>
              ) : snapshot?.nutrition ? (
                <div style={{ fontSize: 12, color: '#D4D4D8' }}>
                  {snapshot.nutrition.todayTotals?.calories ?? 0} / {snapshot.nutrition.calorieTarget || '—'} kcal logged
                  <div style={{ fontSize: 11, color: '#A1A1AA', marginTop: 2 }}>
                    Protein: {snapshot.nutrition.todayTotals?.proteinG ?? 0}g / {snapshot.nutrition.proteinTargetG || '—'}g
                  </div>
                </div>
              ) : (
                <div style={{ fontSize: 12, color: '#9CA3AF' }}>{t('Enable nutrition access or log meals to track guidance.')}</div>
              )}
            </div>

            {/* Card 4: Water Progress */}
            <div style={subCard}>
              <div style={{ fontSize: 11, fontWeight: 800, color: '#A1A1AA', textTransform: 'uppercase' }}>
                {t('Water Progress')}
              </div>
              {snapshot?.hydration ? (
                <>
                  <div style={{ fontSize: 15, fontWeight: 800, color: '#FFFFFF' }}>
                    {snapshot.hydration.waterTodayMl} / {snapshot.hydration.waterGoalMl} ml
                  </div>
                  <div style={{ fontSize: 11, color: '#A1A1AA' }}>
                    {t('Remaining')}: {snapshot.hydration.waterRemainingMl} ml
                  </div>
                </>
              ) : (
                <div style={{ fontSize: 12, color: '#9CA3AF' }}>{t('Hydration records disabled or empty today.')}</div>
              )}
            </div>

            {/* Card 5: Recovery Status */}
            <div style={subCard}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 11, fontWeight: 800, color: '#A1A1AA', textTransform: 'uppercase' }}>
                  {t('Recovery Status')}
                </span>
                <button
                  type="button"
                  onClick={() => setShowRecoveryForm(v => !v)}
                  style={{ fontSize: 10, color: '#FFFFFF', background: '#16161A', border: '1px solid #303036', borderRadius: 6, padding: '2px 7px', cursor: 'pointer' }}
                >
                  {t('Update')}
                </button>
              </div>
              {dailyBrief?.recoveryGuidance ? (
                <div style={{ fontSize: 12, color: '#D4D4D8', lineHeight: 1.4 }}>{dailyBrief.recoveryGuidance}</div>
              ) : snapshot?.recovery ? (
                <div style={{ fontSize: 12, color: '#D4D4D8' }}>
                  {snapshot.recovery.energyStatus || 'Checked in'} {snapshot.recovery.sleepHours != null ? `· ${snapshot.recovery.sleepHours}h sleep` : ''}
                </div>
              ) : (
                <div style={{ fontSize: 12, color: '#9CA3AF' }}>{t('No recovery check-in logged yet today.')}</div>
              )}
              {showRecoveryForm && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 4, borderTop: '1px solid #303036', paddingTop: 8 }}>
                  <select
                    value={recoveryFeeling}
                    onChange={e => setRecoveryFeeling(e.target.value)}
                    style={{ background: '#16161A', border: '1px solid #303036', borderRadius: 6, color: '#FFFFFF', fontSize: 11, padding: '5px 7px' }}
                  >
                    <option value="feeling_good">{t('Feeling Good')}</option>
                    <option value="slightly_tired">{t('Slightly Tired')}</option>
                    <option value="very_tired">{t('Very Tired')}</option>
                  </select>
                  <input
                    type="number"
                    min="0"
                    max="24"
                    step="0.5"
                    value={recoverySleep}
                    onChange={e => setRecoverySleep(e.target.value)}
                    placeholder={t('Sleep hours')}
                    style={{ background: '#16161A', border: '1px solid #303036', borderRadius: 6, color: '#FFFFFF', fontSize: 11, padding: '5px 7px' }}
                  />
                  <Button size="small" disabled={savingRecovery} onClick={handleSaveRecovery}>
                    {savingRecovery ? t('Saving...') : t('Save Check-In')}
                  </Button>
                </div>
              )}
            </div>

            {/* Card 6: Weight Progress */}
            <div style={subCard}>
              <div style={{ fontSize: 11, fontWeight: 800, color: '#A1A1AA', textTransform: 'uppercase' }}>
                {t('Weight Progress')}
              </div>
              {snapshot?.weight?.latestWeightKg != null ? (
                <>
                  <div style={{ fontSize: 15, fontWeight: 800, color: '#FFFFFF' }}>
                    {snapshot.weight.latestWeightKg} kg
                  </div>
                  <div style={{ fontSize: 11, color: '#A1A1AA' }}>
                    7d Avg: {snapshot.weight.weeklyAvgWeightKg ?? snapshot.weight.latestWeightKg} kg
                    {snapshot.weight.weeklyWeightTrendKg != null ? ` (${snapshot.weight.weeklyWeightTrendKg >= 0 ? '+' : ''}${snapshot.weight.weeklyWeightTrendKg} kg)` : ''}
                  </div>
                </>
              ) : (
                <div style={{ fontSize: 12, color: '#9CA3AF' }}>{t('Log your weight in Health Log to track trends.')}</div>
              )}
            </div>
          </div>

          {/* 3D Body & Technique Educational Preview Panel */}
          {inspectedExerciseVisual && (
            <div style={{ ...subCard, background: '#141418', borderColor: '#3F3F46', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <strong style={{ fontSize: 14, color: '#FFFFFF' }}>{inspectedExerciseVisual.name}</strong>
                  <div style={{ fontSize: 11, color: '#A1A1AA' }}>
                    {t('Muscles involved')}: {(inspectedExerciseVisual.muscleLabels || []).join(', ') || t('Full Body')}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setInspectedExerciseVisual(null)}
                  style={{ fontSize: 11, color: '#A1A1AA', background: 'transparent', border: 'none', cursor: 'pointer' }}
                >
                  {t('Close')}
                </button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, alignItems: 'center' }}>
                <MuscleAnatomyFallback
                  muscleStatuses={inspectedExerciseVisual.muscleStatuses}
                  view={inspectedExerciseVisual.view}
                  selectedMuscle={inspectedExerciseVisual.muscleSlugs?.[0] || null}
                />
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 11, color: '#D4D4D8' }}>
                  {inspectedExerciseVisual.startingPosition && (
                    <div><strong>{t('Starting Position')}:</strong> {inspectedExerciseVisual.startingPosition}</div>
                  )}
                  {Array.isArray(inspectedExerciseVisual.movementSequence) && inspectedExerciseVisual.movementSequence.length > 0 && (
                    <div><strong>{t('Sequence')}:</strong> {inspectedExerciseVisual.movementSequence.join(' → ')}</div>
                  )}
                  {Array.isArray(inspectedExerciseVisual.commonMistakes) && inspectedExerciseVisual.commonMistakes.length > 0 && (
                    <div><strong>{t('Common Mistakes')}:</strong> {inspectedExerciseVisual.commonMistakes.join('; ')}</div>
                  )}
                  {inspectedExerciseVisual.demoExercise && (
                    <Button size="small" variant="acc" onClick={() => setDemoModalExercise(inspectedExerciseVisual.demoExercise)}>
                      {t('Watch Exercise Demonstration')}
                    </Button>
                  )}
                  <div style={{ fontSize: 10, color: '#71717A' }}>
                    {t('Educational exercise visualization only — not a medical body scan.')}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Urgent Medical Symptom Alert */}
          {redFlagAlert && (
            <div style={{ background: 'rgba(239, 68, 68, 0.16)', border: '1px solid #EF4444', borderRadius: 12, padding: '10px 12px', fontSize: 12, color: '#FEE2E2', fontWeight: 700 }}>
              {t('Safety Alert: If you experience chest pain, fainting, or severe breathlessness, stop exercising immediately and seek urgent medical attention.')}
            </div>
          )}

          {/* Pending User-Confirmation Action Proposals */}
          {pendingProposals.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontSize: 11, fontWeight: 800, color: '#A1A1AA', textTransform: 'uppercase' }}>
                {t('Coach Proposals Awaiting Your Approval')}
              </div>
              {pendingProposals.map(prop => (
                <div key={prop.id} style={{ ...subCard, borderColor: '#52525B', background: '#18181D' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                    <div>
                      <strong style={{ fontSize: 13, color: '#FFFFFF' }}>{prop.title}</strong>
                      <div style={{ fontSize: 11, color: '#A1A1AA' }}>
                        {prop.payload?.rationale || prop.payload?.reason || prop.payload?.whySelected || ''}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <Button size="small" variant="acc" onClick={() => handleApproveProposal(prop.id)}>
                        {t('Approve & Save')}
                      </Button>
                      <Button size="small" variant="secondary" onClick={() => handleRejectProposal(prop.id)}>
                        {t('Dismiss')}
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Conversational Coach Interface */}
          <div style={{ ...subCard, background: '#141418', gap: 10 }}>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {QUICK_COACH_PROMPTS.map(q => (
                <button
                  key={q}
                  type="button"
                  onClick={() => handleSendMessage(q)}
                  disabled={chatSending}
                  style={{
                    fontSize: 11,
                    padding: '5px 10px',
                    borderRadius: 9999,
                    background: '#242429',
                    border: '1px solid #303036',
                    color: '#E4E4E7',
                    cursor: 'pointer'
                  }}
                >
                  {t(q)}
                </button>
              ))}
            </div>

            {conversation.messages?.length > 0 && (
              <div style={{ maxHeight: 280, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, paddingRight: 4 }}>
                {conversation.messages.map(m => (
                  <div
                    key={m.id}
                    style={{
                      alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start',
                      maxWidth: '90%',
                      background: m.role === 'user' ? '#FFFFFF' : '#242429',
                      color: m.role === 'user' ? '#09090B' : '#F4F4F5',
                      border: m.role === 'user' ? 'none' : '1px solid #303036',
                      borderRadius: 12,
                      padding: '9px 12px',
                      fontSize: 12,
                      lineHeight: 1.45,
                      whiteSpace: 'pre-wrap'
                    }}
                  >
                    {m.content}
                    {Array.isArray(m.recommendedExercises) && m.recommendedExercises.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
                        {m.recommendedExercises.map((ex, i) => (
                          <button
                            key={i}
                            type="button"
                            onClick={() => handleOpenExerciseVisual(ex)}
                            style={{ fontSize: 10, padding: '3px 7px', borderRadius: 6, background: '#16161A', color: '#E4E4E7', border: '1px solid #3F3F46', cursor: 'pointer' }}
                          >
                            {ex.name} · {t('3D')}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {chatError && (
              <div style={{ fontSize: 12, color: '#FCA5A5', background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: 8, padding: '8px 10px' }}>
                {chatError}
              </div>
            )}

            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="text"
                value={chatInput}
                onChange={e => setChatInput(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSendMessage() } }}
                placeholder={t('Ask your fitness coach...')}
                disabled={chatSending}
                style={{
                  flex: 1,
                  padding: '10px 12px',
                  borderRadius: 10,
                  background: '#1C1C20',
                  border: '1px solid #303036',
                  color: '#FFFFFF',
                  fontSize: 13
                }}
              />
              <Button variant="acc" disabled={chatSending || !chatInput.trim()} onClick={() => handleSendMessage()}>
                {chatSending ? t('Sending...') : t('Send')}
              </Button>
            </div>

            <div style={{ fontSize: 10, color: '#71717A', lineHeight: 1.35 }}>
              {t('Fitness coaching guidance only — not medical advice. Consult a qualified doctor for symptoms or medication questions.')}
            </div>
          </div>
        </>
      )}

      {demoModalExercise && (
        <ExerciseDemoModal exercise={demoModalExercise} onClose={() => setDemoModalExercise(null)} />
      )}
    </div>
  )
}
