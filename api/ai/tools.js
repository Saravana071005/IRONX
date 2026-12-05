/**
 * Allowlisted AI Coach Tool Layer & User-Approved Write Executor
 *
 * Security Invariants:
 * - Claude NEVER executes arbitrary MongoDB/SQL queries or direct DB writes.
 * - READ tools return consent-gated summaries scoped strictly to authenticated user.id.
 * - PROPOSE tools queue structured action proposals (`pending` status) requiring explicit
 *   user confirmation before any schedule or template change is saved.
 * - WRITE execution NEVER creates fake completed workouts, food/water entries, or medications,
 *   and NEVER modifies weight logs.
 */
import crypto from 'node:crypto';
import { getMongoDb } from '../db/mongo.js';
import {
  createAiProposal,
  getProposalById,
  saveAiConsent,
  updateProposalStatus
} from './storage.js';

export const ALLOWED_READ_TOOLS = new Set([
  'get_user_profile_and_weight',
  'get_today_workout_and_history',
  'get_cardio_history',
  'get_nutrition_and_water_logs',
  'get_recovery_status'
]);

export const ALLOWED_PROPOSE_TOOLS = new Set([
  'propose_workout_plan',
  'propose_schedule_adjustment',
  'propose_cardio_session',
  'propose_coaching_preference'
]);

export function buildToolDefinitions(consent) {
  const tools = [];

  if (consent?.profileWeight) {
    tools.push({
      name: 'get_user_profile_and_weight',
      description: 'Read authenticated user profile (age, height, goal, level, equipment) and latest weight / 7-day weight trend.',
      input_schema: { type: 'object', properties: {}, additionalProperties: false }
    });
  }

  if (consent?.workoutCardio) {
    tools.push({
      name: 'get_today_workout_and_history',
      description: 'Read scheduled workout for today and recent saved strength/AI workout sessions.',
      input_schema: { type: 'object', properties: {}, additionalProperties: false }
    });
    tools.push({
      name: 'get_cardio_history',
      description: 'Read recent Walking, Jogging, Running, Cycling and GPS cardio activity records.',
      input_schema: { type: 'object', properties: {}, additionalProperties: false }
    });
  }

  if (consent?.nutrition || consent?.hydrationRecovery) {
    tools.push({
      name: 'get_nutrition_and_water_logs',
      description: 'Read today calorie/macro targets, logged meals, and recorded water intake.',
      input_schema: { type: 'object', properties: {}, additionalProperties: false }
    });
  }

  if (consent?.hydrationRecovery) {
    tools.push({
      name: 'get_recovery_status',
      description: 'Read latest user fatigue, muscle soreness, sleep feedback, and rest days.',
      input_schema: { type: 'object', properties: {}, additionalProperties: false }
    });
  }

  // Safe PROPOSE tools — always create pending user confirmation cards
  tools.push(
    {
      name: 'propose_workout_plan',
      description: 'Propose a personalized workout plan template for the user to review and optionally save to their plan.',
      input_schema: {
        type: 'object',
        required: ['name', 'difficulty', 'exercises'],
        properties: {
          name: { type: 'string', description: 'Short workout plan name, e.g. Beginner Fat-Loss Full Body' },
          difficulty: { type: 'string', enum: ['Beginner', 'Intermediate', 'Recovery'] },
          estimatedDurationMin: { type: 'number' },
          assignWeekday: { type: 'integer', minimum: 0, maximum: 6, description: 'Optional day of week 0=Sun..6=Sat to schedule it on' },
          rationale: { type: 'string' },
          exercises: {
            type: 'array',
            items: {
              type: 'object',
              required: ['name', 'sets', 'reps'],
              properties: {
                name: { type: 'string' },
                sets: { type: 'number' },
                reps: { type: 'string' },
                restSec: { type: 'number' }
              }
            }
          }
        }
      }
    },
    {
      name: 'propose_schedule_adjustment',
      description: 'Propose adjusting the user weekly workout schedule (e.g. turning today into a Rest & Recovery day). Does NOT overwrite until user approves.',
      input_schema: {
        type: 'object',
        required: ['weekday', 'action', 'reason'],
        properties: {
          weekday: { type: 'integer', minimum: 0, maximum: 6 },
          action: { type: 'string', enum: ['rest', 'swap_to_light_cardio'] },
          reason: { type: 'string' }
        }
      }
    },
    {
      name: 'propose_cardio_session',
      description: 'Propose a structured cardio session recommendation with duration, intensity, warm-up, cool-down, and indoor/outdoor alternative.',
      input_schema: {
        type: 'object',
        required: ['activityType', 'durationMin', 'intensity', 'whySelected', 'howToPerform'],
        properties: {
          activityType: { type: 'string' },
          durationMin: { type: 'number' },
          intensity: { type: 'string' },
          indoorOrOutdoor: { type: 'string', enum: ['indoor', 'outdoor', 'either'] },
          whySelected: { type: 'string' },
          warmup: { type: 'string' },
          howToPerform: { type: 'string' },
          cooldown: { type: 'string' },
          alternative: { type: 'string' }
        }
      }
    },
    {
      name: 'propose_coaching_preference',
      description: 'Propose saving a user-requested AI coaching preference (e.g. prefer indoor cardio or gentler beginner pacing). Requires user approval.',
      input_schema: {
        type: 'object',
        required: ['cardioPreference'],
        properties: {
          cardioPreference: { type: 'string', enum: ['indoor', 'outdoor', 'either'] },
          difficultyPreference: { type: 'string', enum: ['beginner', 'moderate', 'auto'] },
          notes: { type: 'string' }
        }
      }
    }
  );

  return tools;
}

export function createValidatedToolExecutor({ userId, consent, userContext }) {
  return async function executeTool(toolName, input = {}) {
    if (!ALLOWED_READ_TOOLS.has(toolName) && !ALLOWED_PROPOSE_TOOLS.has(toolName)) {
      throw new Error(`Disallowed tool call blocked: ${toolName}`);
    }

    // READ TOOLS (consent-checked strictly per category)
    if (toolName === 'get_user_profile_and_weight') {
      if (!consent?.profileWeight) throw new Error('Profile & weight consent not enabled');
      return { ok: true, data: userContext.profileAndWeight || null };
    }
    if (toolName === 'get_today_workout_and_history') {
      if (!consent?.workoutCardio) throw new Error('Workout & cardio consent not enabled');
      return {
        ok: true,
        data: {
          todayScheduledWorkout: userContext.workoutAndCardio?.todayScheduledWorkout || null,
          recentWorkouts: userContext.workoutAndCardio?.recentWorkouts || [],
          workoutsCompletedLast7Days: userContext.workoutAndCardio?.workoutsCompletedLast7Days ?? 0,
          recentMissedOrRescheduledSignals: userContext.workoutAndCardio?.recentMissedOrRescheduledSignals || []
        }
      };
    }
    if (toolName === 'get_cardio_history') {
      if (!consent?.workoutCardio) throw new Error('Workout & cardio consent not enabled');
      return { ok: true, data: userContext.workoutAndCardio?.recentCardio || [] };
    }
    if (toolName === 'get_nutrition_and_water_logs') {
      return {
        ok: true,
        data: {
          nutrition: consent?.nutrition ? (userContext.nutrition || null) : { locked: 'Nutrition consent disabled' },
          water: consent?.hydrationRecovery ? {
            waterTodayMl: userContext.hydrationAndRecovery?.waterTodayMl ?? 0,
            waterGoalMl: userContext.hydrationAndRecovery?.waterGoalMl ?? 2500,
            waterRemainingMl: userContext.hydrationAndRecovery?.waterRemainingMl ?? 2500
          } : { locked: 'Hydration consent disabled' }
        }
      };
    }
    if (toolName === 'get_recovery_status') {
      if (!consent?.hydrationRecovery) throw new Error('Hydration & recovery consent not enabled');
      return { ok: true, data: userContext.hydrationAndRecovery?.latestRecoveryFeedback || null };
    }

    // PROPOSE TOOLS (never mutate schedules or plans directly — create pending user approval records)
    if (toolName === 'propose_workout_plan') {
      const cleanEx = Array.isArray(input.exercises)
        ? input.exercises.slice(0, 10).map(e => ({
          id: String(e.name || 'ex').toLowerCase().replace(/[^a-z0-9]+/g, '_'),
          name: String(e.name || 'Exercise').slice(0, 80),
          sets: Math.max(1, Math.min(8, Math.round(Number(e.sets) || 2))),
          reps: String(e.reps || '10').slice(0, 24),
          restSec: Math.max(15, Math.min(240, Math.round(Number(e.restSec) || 60)))
        }))
        : [];
      if (cleanEx.length === 0) throw new Error('At least one exercise is required');
      const assignWeekday = input.assignWeekday !== undefined && input.assignWeekday >= 0 && input.assignWeekday <= 6
        ? Math.round(Number(input.assignWeekday))
        : null;
      const proposal = await createAiProposal(userId, {
        actionType: 'save_workout_plan',
        title: `Save Workout Plan: ${String(input.name || 'AI Plan').slice(0, 60)}`,
        payload: {
          name: String(input.name || 'AI Coach Plan').slice(0, 80),
          difficulty: String(input.difficulty || 'Beginner'),
          estimatedDurationMin: Math.max(10, Math.min(120, Math.round(Number(input.estimatedDurationMin) || 30))),
          assignWeekday,
          rationale: String(input.rationale || '').slice(0, 300),
          exercises: cleanEx
        }
      });
      return {
        ok: true,
        status: 'awaiting_user_approval',
        summary: `Queued pending workout plan proposal "${proposal.payload.name}" for user approval.`,
        proposal
      };
    }

    if (toolName === 'propose_schedule_adjustment') {
      const weekday = Math.max(0, Math.min(6, Math.round(Number(input.weekday) || 0)));
      const action = input.action === 'swap_to_light_cardio' ? 'swap_to_light_cardio' : 'rest';
      const proposal = await createAiProposal(userId, {
        actionType: 'adjust_schedule',
        title: `Schedule Adjustment: ${action === 'rest' ? 'Recovery Rest Day' : 'Light Cardio Swap'}`,
        payload: {
          weekday,
          action,
          reason: String(input.reason || 'Recovery-aware adjustment').slice(0, 300)
        }
      });
      return {
        ok: true,
        status: 'awaiting_user_approval',
        summary: `Queued pending schedule adjustment proposal for weekday ${weekday} awaiting user approval.`,
        proposal
      };
    }

    if (toolName === 'propose_cardio_session') {
      const proposal = await createAiProposal(userId, {
        actionType: 'suggest_cardio',
        title: `Cardio Plan: ${String(input.activityType || 'Walking')} (${Math.round(Number(input.durationMin) || 20)} min)`,
        payload: {
          activityType: String(input.activityType || 'Walking').slice(0, 60),
          durationMin: Math.max(5, Math.min(120, Math.round(Number(input.durationMin) || 20))),
          intensity: String(input.intensity || 'Low to Moderate').slice(0, 80),
          indoorOrOutdoor: input.indoorOrOutdoor || 'either',
          whySelected: String(input.whySelected || '').slice(0, 240),
          warmup: String(input.warmup || '3 min easy movement').slice(0, 200),
          howToPerform: String(input.howToPerform || '').slice(0, 400),
          cooldown: String(input.cooldown || '3 min relaxed pace & light stretch').slice(0, 200),
          alternative: String(input.alternative || 'Indoor stationary marching').slice(0, 200)
        }
      });
      return {
        ok: true,
        status: 'awaiting_user_approval',
        summary: `Queued cardio recommendation "${proposal.title}".`,
        proposal
      };
    }

    if (toolName === 'propose_coaching_preference') {
      const proposal = await createAiProposal(userId, {
        actionType: 'save_preference',
        title: `Update Coach Preference (${String(input.cardioPreference || 'either')})`,
        payload: {
          cardioPreference: ['indoor', 'outdoor', 'either'].includes(input.cardioPreference) ? input.cardioPreference : 'either',
          difficultyPreference: ['beginner', 'moderate', 'auto'].includes(input.difficultyPreference) ? input.difficultyPreference : 'auto',
          notes: String(input.notes || '').slice(0, 240)
        }
      });
      return {
        ok: true,
        status: 'awaiting_user_approval',
        summary: 'Queued coaching preference update for user approval.',
        proposal
      };
    }

    throw new Error('Unhandled tool');
  };
}

/**
 * Executes ONLY a user-approved pending proposal belonging to userId.
 * Never alters weight logs, completed workouts, meals, water, or medications.
 */
export async function executeApprovedProposal({ userId, proposalId, readStateFn, writeStateFn }) {
  const proposal = await getProposalById(userId, proposalId);
  if (!proposal || proposal.userId !== userId) {
    throw Object.assign(new Error('Proposal not found'), { statusCode: 404 });
  }
  if (proposal.status !== 'pending') {
    throw Object.assign(new Error(`Proposal already ${proposal.status}`), { statusCode: 400 });
  }

  const now = new Date().toISOString();
  const payload = proposal.payload || {};
  let effect = {};

  if (proposal.actionType === 'save_workout_plan') {
    const newTplId = 'ai_tpl_' + crypto.randomBytes(5).toString('hex');
    const newTemplate = {
      id: newTplId,
      name: payload.name || 'AI Coach Workout',
      source: 'ai_coach',
      difficulty: payload.difficulty || 'Beginner',
      estimatedDurationMin: payload.estimatedDurationMin || 30,
      exercises: (payload.exercises || []).map(ex => ({
        id: ex.id || 'custom',
        name: ex.name,
        sets: Number(ex.sets) || 2,
        reps: parseInt(ex.reps, 10) || 10,
        repsLabel: String(ex.reps || '10'),
        restSec: Number(ex.restSec) || 60
      })),
      createdAt: now
    };

    const curState = (readStateFn && readStateFn(userId)) || {};
    const templates = Array.isArray(curState.workoutTemplates) ? [...curState.workoutTemplates] : [];
    templates.push(newTemplate);
    curState.workoutTemplates = templates;

    if (payload.assignWeekday !== null && payload.assignWeekday >= 0 && payload.assignWeekday <= 6) {
      curState.weeklySchedule = { ...(curState.weeklySchedule || {}), [payload.assignWeekday]: newTplId };
    }
    if (writeStateFn) writeStateFn(userId, curState);

    if (process.env.MONGODB_URI) {
      try {
        const mongo = await getMongoDb();
        if (mongo) {
          await mongo.collection('workout_templates').updateOne(
            { userId },
            { $set: { userId, templates, updatedAt: now } },
            { upsert: true }
          );
          await mongo.collection('user_templates').updateOne(
            { userId, id: newTplId },
            { $set: { ...newTemplate, userId, updatedAt: now } },
            { upsert: true }
          );
          const statePatch = { 'state.workoutTemplates': templates, updatedAt: now };
          if (payload.assignWeekday !== null && payload.assignWeekday >= 0 && payload.assignWeekday <= 6) {
            statePatch[`state.weeklySchedule.${payload.assignWeekday}`] = newTplId;
            await mongo.collection('weekly_schedules').updateOne(
              { userId },
              { $set: { [`schedule.${payload.assignWeekday}`]: newTplId, updatedAt: now } },
              { upsert: true }
            );
          }
          await mongo.collection('states').updateOne({ userId }, { $set: statePatch });
        }
      } catch (err) {
        console.error('Mongo approve save_workout_plan error:', err.message);
      }
    }

    effect = { savedTemplate: newTemplate };
  } else if (proposal.actionType === 'adjust_schedule') {
    const wd = Math.max(0, Math.min(6, Math.round(Number(payload.weekday) || 0)));
    const newVal = payload.action === 'rest' ? 'rest' : (payload.action || 'rest');
    const curState = (readStateFn && readStateFn(userId)) || {};
    curState.weeklySchedule = { ...(curState.weeklySchedule || {}), [wd]: newVal };
    if (writeStateFn) writeStateFn(userId, curState);

    if (process.env.MONGODB_URI) {
      try {
        const mongo = await getMongoDb();
        if (mongo) {
          await mongo.collection('weekly_schedules').updateOne(
            { userId },
            { $set: { [`schedule.${wd}`]: newVal, updatedAt: now } },
            { upsert: true }
          );
          await mongo.collection('states').updateOne(
            { userId },
            { $set: { [`state.weeklySchedule.${wd}`]: newVal, updatedAt: now } }
          );
        }
      } catch (err) {
        console.error('Mongo approve adjust_schedule error:', err.message);
      }
    }
    effect = { updatedWeekday: wd, value: newVal };
  } else if (proposal.actionType === 'save_preference') {
    const updatedConsent = await saveAiConsent(userId, { preferences: payload });
    effect = { preferences: updatedConsent.preferences };
  } else if (proposal.actionType === 'suggest_cardio') {
    effect = { acknowledgedCardioPlan: payload };
  }

  const resolved = await updateProposalStatus(userId, proposalId, 'approved');
  return { ok: true, proposal: resolved, effect };
}
