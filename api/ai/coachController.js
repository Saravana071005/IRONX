/**
 * IRONX AI Fitness Coach Controller
 *
 * Coordinates:
 * - Granular user consent checks
 * - Context building scoped strictly to the authenticated user
 * - Daily coaching workflow (8-step assessment via Claude API)
 * - Conversational AI coaching with tool calls & safety boundaries
 * - User-approved workout/schedule/preference persistence
 */
import { z } from 'zod';
import { getClaudeConfig, runClaudeAgent } from './claudeService.js';
import {
  getAiConsent,
  saveAiConsent,
  getUserMedications,
  addUserMedication,
  deleteUserMedication,
  getAiConversation,
  appendAiConversationTurns,
  clearAiConversation,
  getUserProposals,
  updateProposalStatus,
  getDailyBrief,
  saveDailyBrief
} from './storage.js';
import { buildUserCoachContext } from './contextBuilder.js';
import { buildToolDefinitions, createValidatedToolExecutor, executeApprovedProposal } from './tools.js';
import { getFatLossProgram, saveFatLossProgram } from '../nutrition/db.js';
import { getMongoDb } from '../db/mongo.js';

export const ConsentSchema = z.object({
  profileWeight: z.boolean().optional(),
  workoutCardio: z.boolean().optional(),
  nutrition: z.boolean().optional(),
  hydrationRecovery: z.boolean().optional(),
  medication: z.boolean().optional(),
  onboardingCompleted: z.boolean().optional(),
  preferences: z.object({
    cardioPreference: z.enum(['indoor', 'outdoor', 'either']).optional(),
    difficultyPreference: z.enum(['beginner', 'moderate', 'auto']).optional(),
    notes: z.string().max(240).optional()
  }).optional()
});

export const ChatInputSchema = z.object({
  message: z.string().trim().min(1, 'Please enter a message for the coach').max(2000),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()
});

export const DailyInputSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  forceRefresh: z.boolean().optional()
});

export const MedicationInputSchema = z.object({
  name: z.string().trim().min(1, 'Medication name required').max(120),
  notes: z.string().trim().max(300).optional()
});

export const RecoveryCheckinSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  recoveryStatus: z.enum(['feeling_good', 'slightly_tired', 'very_tired']),
  soreness: z.enum(['none', 'mild', 'significant', 'pain']).optional(),
  sleepHours: z.number().min(0).max(24).optional().nullable(),
  notes: z.string().trim().max(300).optional()
});

const RED_FLAG_REGEX = /chest pain|tightness in (my )?chest|faint(ing|ed)?|passed out|severe breathlessness|can't catch my breath|shortness of breath at rest|heart palpitation|dizzy and/i;

export function detectMedicalRedFlag(text) {
  return RED_FLAG_REGEX.test(String(text || ''));
}

function buildSystemPrompt({ mode, userContext, hasRedFlag }) {
  const baseRules = [
    'You are the IRONX AI Personal Fitness Coach, powered by Anthropic Claude.',
    'Objective: help the authenticated user pursue sustainable fat loss, gradual beginner-friendly strength & cardio progress, safe intensity pacing, and consistency.',
    'STRICT DATA HONESTY:',
    '- Rely ONLY on the verified user context provided in JSON or via your allowlisted tools.',
    '- NEVER invent weights, completed workouts, meal logs, water intake, GPS routes, or medications.',
    '- If needed fields are missing or null (see missingData), politely ask the user to log or share them.',
    'STRICT MEDICAL & SAFETY BOUNDARIES:',
    '- You are a fitness coach, NOT a licensed medical doctor or pharmacist.',
    '- NEVER diagnose medical conditions, prescribe medication, adjust dosages, or suggest stopping prescribed medication.',
    '- If medication interactions or side effects come up, advise consulting a qualified healthcare professional or pharmacist.',
    '- NEVER promise exact weight loss or fat-loss percentages by a specific date.',
    '- NEVER recommend extreme calorie restriction, dehydration, excessive daily cardio, or exercising through sharp pain.',
    '- Do NOT escalate exercise difficulty automatically every day; respect fatigue, soreness, and rest days.',
    '- Treat 3D exercise visuals/animations strictly as educational technique visuals, never as a physiological scan.',
    '- When outdoor cardio is suggested, do NOT fabricate an external street route; explain the user can use GPS Tracking in IRONX with location permission.'
  ];

  if (hasRedFlag) {
    baseRules.push(
      'URGENT SAFETY OVERRIDE: The user mentioned symptoms like chest pain, fainting, dizziness, or severe breathlessness. IMMEDIATELY advise stopping all exercise right away and seeking urgent medical evaluation from a clinician or emergency services before any further training.'
    );
  }

  if (mode === 'daily') {
    baseRules.push(
      'DAILY COACHING OUTPUT FORMAT: Respond with ONLY valid JSON (no markdown commentary outside JSON) containing:',
      JSON.stringify({
        greeting: 'Short encouraging greeting referencing their real progress',
        todayStatus: {
          weightSummary: 'Current weight & weekly trend or prompt to log weight',
          workoutConsistency: 'Real 7-day completed workouts count',
          recoverySummary: 'Fatigue / soreness / rest insight',
          nutritionHydrationSummary: 'Recorded intake/targets or prompt if missing'
        },
        todayRecommendation: {
          mode: 'workout | recovery | ask_user',
          headline: 'Short title e.g. Beginner Strength & Core',
          difficulty: 'Beginner | Moderate | Recovery',
          estimatedDurationMin: 25,
          rationale: 'Why this suits today based on real records',
          exercises: [
            {
              name: 'Bodyweight Squats',
              sets: 2,
              reps: '10',
              restSec: 60,
              muscleGroups: ['Quadriceps', 'Glutes'],
              startingPosition: 'Stand shoulder-width apart',
              movementSequence: ['Sit hips back cleanly', 'Press through heels to stand'],
              commonMistakes: ['Heels lifting', 'Knees caving inward']
            }
          ]
        },
        cardioRecommendation: {
          activityType: 'Walking | Indoor Walking | Jogging | Cycling | Low-Impact Indoor Cardio',
          durationMin: 20,
          intensity: 'Light-to-Moderate conversational pace',
          indoorOrOutdoor: 'indoor | outdoor | either',
          whySelected: 'Reason tailored to fitness level and history',
          warmup: '3 min relaxed march',
          howToPerform: 'Clear step-by-step guidance',
          cooldown: '3 min slower pace & gentle calf stretch',
          alternative: 'Low-impact indoor marching',
          outdoorRouteNote: 'Use GPS Tracker (requires your location permission; no unverified route invented)'
        },
        nutritionGuidance: {
          calorieNote: 'Remaining or target kcal using verified records only',
          proteinGuidance: 'Practical protein intake note',
          mealSuggestions: ['Suggestion tailored to preferences'],
          portionControlTips: ['Practical beginner portion tip']
        },
        hydration: {
          recordedMl: 0,
          targetMl: 2500,
          remainingMl: 2500,
          note: 'Encouraging hydration check without fabricating intake'
        },
        recoveryGuidance: 'Clear recovery advice honoring soreness/fatigue',
        safetyNote: 'Short reminder on listening to pain & medical disclaimer when relevant'
      })
    );
  } else {
    baseRules.push(
      'CONVERSATION STYLE:',
      '- Warm, clear, concise, beginner-friendly.',
      '- When proposing a new workout template, cardio session, schedule change (e.g. rest day), or preference update, call the matching `propose_*` tool so the user can review and approve saving it—never pretend you silently modified their database without confirmation.',
      '- Include exercise muscle groups, starting position, cues, and common mistakes concisely whenever recommending movements.'
    );
  }

  return `${baseRules.join('\n')}\n\nVERIFIED USER CONTEXT JSON (READ-ONLY):\n${JSON.stringify(userContext)}`;
}

function summarizeStatusSnapshot(userContext) {
  const pw = userContext.profileAndWeight || null;
  const wc = userContext.workoutAndCardio || null;
  const nut = userContext.nutrition || null;
  const hr = userContext.hydrationAndRecovery || null;
  return {
    weight: pw ? {
      latestWeightKg: pw.latestWeightKg,
      latestWeightDate: pw.latestWeightDate,
      weeklyAvgWeightKg: pw.weeklyAvgWeightKg,
      weeklyWeightTrendKg: pw.weeklyWeightTrendKg
    } : null,
    workout: wc ? {
      todayScheduledWorkout: wc.todayScheduledWorkout,
      workoutsCompletedLast7Days: wc.workoutsCompletedLast7Days,
      recentWorkoutsCount: wc.recentWorkouts?.length || 0,
      recentCardioCount: wc.recentCardio?.length || 0
    } : null,
    nutrition: nut ? {
      calorieTarget: nut.calorieTarget,
      proteinTargetG: nut.proteinTargetG,
      todayTotals: nut.todayTotals,
      remainingCalories: nut.remainingCalories
    } : null,
    hydration: hr ? {
      waterTodayMl: hr.waterTodayMl,
      waterGoalMl: hr.waterGoalMl,
      waterRemainingMl: hr.waterRemainingMl
    } : null,
    recovery: hr?.latestRecoveryFeedback || null
  };
}

export async function handleGetStatus({ user }) {
  const cfg = getClaudeConfig();
  const consent = await getAiConsent(user.id);
  const medications = consent.medication ? await getUserMedications(user.id, consent) : [];
  const conversation = await getAiConversation(user.id);
  const proposals = await getUserProposals(user.id);
  const today = new Date().toISOString().slice(0, 10);
  const cachedBrief = await getDailyBrief(user.id, today);

  // Also compute verified non-secret user snapshot according to current consent
  const userContext = await buildUserCoachContext({ user, consent, dateStr: today });

  return {
    ok: true,
    aiConfig: cfg, // Contains ONLY { configured, model, timeoutMs, provider } — zero API key
    consent,
    medications,
    conversation,
    proposals,
    dailyBrief: cachedBrief,
    snapshot: summarizeStatusSnapshot(userContext)
  };
}

export async function handleUpdateConsent({ user, body }) {
  const parsed = ConsentSchema.safeParse(body || {});
  if (!parsed.success) {
    throw Object.assign(new Error(parsed.error.issues[0]?.message || 'Invalid consent fields'), { statusCode: 400 });
  }
  const updated = await saveAiConsent(user.id, parsed.data);
  return { ok: true, consent: updated };
}

export async function handleDailyRecommendation({ user, body, userResolver, claudeClient = null }) {
  const parsed = DailyInputSchema.safeParse(body || {});
  if (!parsed.success) {
    throw Object.assign(new Error('Invalid daily coaching request'), { statusCode: 400 });
  }

  const consent = await getAiConsent(user.id);
  if (!consent.onboardingCompleted) {
    return { ok: false, consentRequired: true, message: 'Complete AI Coach data permissions first.' };
  }

  const targetDate = parsed.data.date || new Date().toISOString().slice(0, 10);
  if (!parsed.data.forceRefresh) {
    const existing = await getDailyBrief(user.id, targetDate);
    if (existing?.brief) {
      return {
        ok: true,
        cached: true,
        date: targetDate,
        model: existing.model,
        dailyBrief: existing.brief,
        snapshot: summarizeStatusSnapshot(await buildUserCoachContext({ user, consent, dateStr: targetDate, userResolver }))
      };
    }
  }

  const userContext = await buildUserCoachContext({ user, consent, dateStr: targetDate, userResolver });
  const systemPrompt = buildSystemPrompt({ mode: 'daily', userContext, hasRedFlag: false });

  const result = await runClaudeAgent({
    userId: user.id,
    systemPrompt,
    messages: [
      {
        role: 'user',
        content: `Generate today's (${targetDate}) personalized IRONX coaching brief strictly from the verified records provided.`
      }
    ],
    tools: buildToolDefinitions(consent),
    toolExecutor: createValidatedToolExecutor({ userId: user.id, consent, userContext }),
    expectJson: true,
    maxTokens: 1600,
    clientOverride: claudeClient
  });

  const structured = result.parsedJson || {
    greeting: "Here's your daily coaching update.",
    todayStatus: {
      weightSummary: userContext.profileAndWeight?.latestWeightKg != null
        ? `${userContext.profileAndWeight.latestWeightKg} kg`
        : 'No weight entry recorded yet',
      workoutConsistency: `${userContext.workoutAndCardio?.workoutsCompletedLast7Days ?? 0} workouts in last 7 days`,
      recoverySummary: userContext.hydrationAndRecovery?.latestRecoveryFeedback?.energyStatus || 'Not checked in today',
      nutritionHydrationSummary: result.text.slice(0, 280)
    },
    todayRecommendation: {
      mode: 'workout',
      headline: 'Daily Coaching Plan',
      difficulty: 'Beginner',
      estimatedDurationMin: 25,
      rationale: result.text,
      exercises: []
    },
    cardioRecommendation: null,
    nutritionGuidance: null,
    hydration: userContext.hydrationAndRecovery ? {
      recordedMl: userContext.hydrationAndRecovery.waterTodayMl,
      targetMl: userContext.hydrationAndRecovery.waterGoalMl,
      remainingMl: userContext.hydrationAndRecovery.waterRemainingMl,
      note: ''
    } : null,
    recoveryGuidance: result.text,
    safetyNote: 'Consult a healthcare professional for medical advice.'
  };

  await saveDailyBrief(user.id, targetDate, structured, result.model);

  return {
    ok: true,
    cached: false,
    date: targetDate,
    model: result.model,
    dailyBrief: structured,
    proposals: result.proposals || [],
    snapshot: summarizeStatusSnapshot(userContext)
  };
}

export async function handleCoachChat({ user, body, userResolver, claudeClient = null }) {
  const parsed = ChatInputSchema.safeParse(body || {});
  if (!parsed.success) {
    throw Object.assign(new Error(parsed.error.issues[0]?.message || 'Message is required'), { statusCode: 400 });
  }

  const consent = await getAiConsent(user.id);
  if (!consent.onboardingCompleted) {
    return { ok: false, consentRequired: true, message: 'Complete AI Coach privacy consent first.' };
  }

  const userMessage = parsed.data.message;
  const targetDate = parsed.data.date || new Date().toISOString().slice(0, 10);
  const hasRedFlag = detectMedicalRedFlag(userMessage);

  const userContext = await buildUserCoachContext({ user, consent, dateStr: targetDate, userResolver });
  const conv = await getAiConversation(user.id);

  // Send compact summary + ONLY last 6 messages (never unbounded entire history)
  const historyMessages = (conv.messages || []).slice(-6).map(m => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: m.content
  }));

  let systemPrompt = buildSystemPrompt({ mode: 'chat', userContext, hasRedFlag });
  if (conv.memorySummary) {
    systemPrompt += `\n\nCOMPACT CONVERSATION MEMORY SUMMARY:\n${conv.memorySummary}`;
  }

  const result = await runClaudeAgent({
    userId: user.id,
    systemPrompt,
    messages: [...historyMessages, { role: 'user', content: userMessage }],
    tools: buildToolDefinitions(consent),
    toolExecutor: createValidatedToolExecutor({ userId: user.id, consent, userContext }),
    expectJson: false,
    maxTokens: 1300,
    clientOverride: claudeClient
  });

  // Collect exercise names proposed so frontend can tie into 3D model + exercise demo videos
  const recommendedExercises = [];
  for (const prop of (result.proposals || [])) {
    if (prop.actionType === 'save_workout_plan' && Array.isArray(prop.payload?.exercises)) {
      for (const ex of prop.payload.exercises) {
        if (ex?.name) recommendedExercises.push(ex);
      }
    }
  }

  const savedConv = await appendAiConversationTurns(user.id, [
    { role: 'user', content: userMessage },
    {
      role: 'assistant',
      content: result.text,
      proposals: result.proposals || [],
      recommendedExercises
    }
  ]);

  const latestProposals = await getUserProposals(user.id);

  return {
    ok: true,
    model: result.model,
    reply: result.text,
    redFlagAlert: hasRedFlag,
    proposals: latestProposals,
    newProposals: result.proposals || [],
    recommendedExercises,
    conversation: savedConv
  };
}

export async function handleApproveProposal({ user, body, readStateFn, writeStateFn }) {
  const proposalId = String(body?.proposalId || '').trim();
  if (!proposalId) {
    throw Object.assign(new Error('proposalId is required'), { statusCode: 400 });
  }
  return executeApprovedProposal({ userId: user.id, proposalId, readStateFn, writeStateFn });
}

export async function handleRejectProposal({ user, body }) {
  const proposalId = String(body?.proposalId || '').trim();
  if (!proposalId) {
    throw Object.assign(new Error('proposalId is required'), { statusCode: 400 });
  }
  const updated = await updateProposalStatus(user.id, proposalId, 'rejected');
  if (!updated) {
    throw Object.assign(new Error('Proposal not found'), { statusCode: 404 });
  }
  return { ok: true, proposal: updated };
}

export async function handleAddMedication({ user, body }) {
  const parsed = MedicationInputSchema.safeParse(body || {});
  if (!parsed.success) {
    throw Object.assign(new Error(parsed.error.issues[0]?.message || 'Invalid medication payload'), { statusCode: 400 });
  }
  const item = await addUserMedication(user.id, parsed.data);
  return { ok: true, medication: item };
}

export async function handleDeleteMedication({ user, body }) {
  const medId = String(body?.id || '').trim();
  if (!medId) throw Object.assign(new Error('Medication id required'), { statusCode: 400 });
  const deleted = await deleteUserMedication(user.id, medId);
  return { ok: true, deleted };
}

export async function handleClearHistory({ user }) {
  await clearAiConversation(user.id);
  return { ok: true };
}

export async function handleSaveRecoveryCheckin({ user, body }) {
  const parsed = RecoveryCheckinSchema.safeParse(body || {});
  if (!parsed.success) {
    throw Object.assign(new Error(parsed.error.issues[0]?.message || 'Invalid recovery check-in'), { statusCode: 400 });
  }
  const dateStr = parsed.data.date || new Date().toISOString().slice(0, 10);
  const existingProg = getFatLossProgram(user.id) || { programStartDate: dateStr, dailyCheckins: {} };
  const dailyCheckins = {
    ...(existingProg.dailyCheckins || {}),
    [dateStr]: {
      ...(existingProg.dailyCheckins?.[dateStr] || {}),
      recoveryStatus: parsed.data.recoveryStatus,
      soreness: parsed.data.soreness || 'none',
      sleepHours: parsed.data.sleepHours ?? null,
      notes: parsed.data.notes || '',
      updatedAt: new Date().toISOString()
    }
  };
  const saved = saveFatLossProgram(user.id, { ...existingProg, dailyCheckins });
  if (process.env.MONGODB_URI) {
    try {
      const mongo = await getMongoDb();
      if (mongo) {
        await mongo.collection('fat_loss_programs').updateOne(
          { userId: user.id },
          { $set: { ...saved, userId: user.id } },
          { upsert: true }
        );
      }
    } catch {}
  }
  return { ok: true, checkin: dailyCheckins[dateStr] };
}
