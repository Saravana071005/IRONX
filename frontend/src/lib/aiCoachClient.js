/**
 * Frontend API Client & 3D/Demo Bridge for IRONX AI Fitness Coach
 */
import { api } from './api.js'
import { resolveDashboardExerciseMuscles, DASHBOARD_MUSCLE_MAP } from './homeMuscleDashboard.js'
import { COACH_EXERCISE_DEFINITIONS } from './fatLossCoach.js'

export const QUICK_COACH_PROMPTS = [
  'What should I do today?',
  'Suggest my cardio.',
  'Analyze my food today.',
  'Am I recovering properly?',
  'Review my weekly progress.'
]

export async function fetchAiCoachStatus() {
  return api('/api/ai-coach/status', { timeoutMs: 12000 })
}

export async function updateAiCoachConsent(patch) {
  return api('/api/ai-coach/consent', {
    method: 'PUT',
    body: JSON.stringify(patch),
    timeoutMs: 12000
  })
}

export async function fetchDailyCoachRecommendation({ date, forceRefresh = false } = {}) {
  return api('/api/ai-coach/daily-recommendation', {
    method: 'POST',
    body: JSON.stringify({ date, forceRefresh }),
    timeoutMs: 32000
  })
}

export async function sendAiCoachChat({ message, date }) {
  return api('/api/ai-coach/chat', {
    method: 'POST',
    body: JSON.stringify({ message, date }),
    timeoutMs: 32000
  })
}

export async function approveAiCoachProposal(proposalId) {
  return api('/api/ai-coach/proposals/approve', {
    method: 'POST',
    body: JSON.stringify({ proposalId }),
    timeoutMs: 15000
  })
}

export async function rejectAiCoachProposal(proposalId) {
  return api('/api/ai-coach/proposals/reject', {
    method: 'POST',
    body: JSON.stringify({ proposalId }),
    timeoutMs: 12000
  })
}

export async function addAiCoachMedication({ name, notes }) {
  return api('/api/ai-coach/medications', {
    method: 'POST',
    body: JSON.stringify({ name, notes }),
    timeoutMs: 12000
  })
}

export async function deleteAiCoachMedication(id) {
  return api('/api/ai-coach/medications/delete', {
    method: 'POST',
    body: JSON.stringify({ id }),
    timeoutMs: 12000
  })
}

export async function clearAiCoachHistory() {
  return api('/api/ai-coach/history', {
    method: 'DELETE',
    timeoutMs: 12000
  })
}

export async function saveCoachRecoveryCheckin(payload) {
  return api('/api/ai-coach/recovery-checkin', {
    method: 'POST',
    body: JSON.stringify(payload),
    timeoutMs: 12000
  })
}

/**
 * Maps an AI-recommended exercise object to:
 * - Matching MuscleAnatomyFallback / 3D mannequin status map
 * - Optional ExerciseDemoModal definition ID when available
 */
export function resolveCoachExerciseVisual(ex) {
  const name = typeof ex === 'string' ? ex : (ex?.name || 'Exercise')
  const musclesWeightMap = resolveDashboardExerciseMuscles({ name })
  const muscleSlugs = Object.keys(musclesWeightMap)
  const muscleLabels = muscleSlugs
    .map(slug => DASHBOARD_MUSCLE_MAP[slug]?.label || slug)
    .slice(0, 4)

  const norm = name.toLowerCase().replace(/[^a-z0-9]/g, '')
  const matchedDemoEx = COACH_EXERCISE_DEFINITIONS.find(d => {
    const dNorm = (d.displayName || d.id).toLowerCase().replace(/[^a-z0-9]/g, '')
    return norm.includes(dNorm) || dNorm.includes(norm) || norm.includes(d.id.replace(/_/g, ''))
  }) || null

  const primarySlug = muscleSlugs[0] || 'chest'
  const view = DASHBOARD_MUSCLE_MAP[primarySlug]?.primaryView === 'back' ? 'back' : 'front'

  const muscleStatuses = {}
  for (const slug of muscleSlugs) {
    muscleStatuses[slug] = { status: 'planned' }
  }

  return {
    name,
    muscleSlugs,
    muscleLabels,
    view,
    muscleStatuses,
    demoExercise: matchedDemoEx
  }
}
