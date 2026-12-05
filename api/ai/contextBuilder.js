/**
 * Consent-Gated User Context Builder for IRONX AI Fitness Coach
 *
 * Security & Privacy Rules:
 * - Every query uses the authenticated user's ID (user.id).
 * - Queries MongoDB Atlas collections directly first (surviving ephemeral /tmp restarts on Render),
 *   with clean SQLite & state-file fallbacks for offline/local runs.
 * - Retrieves only the minimum-necessary fitness/health summary per request.
 * - Never includes passwords, passkeys, OAuth tokens, emails, cookies, or payment details.
 * - Strictly honors per-category consent flags; never includes medications unless consent.medication === true.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { getMongoDb } from '../db/mongo.js';
import {
  getMealLogs,
  getWaterLogs,
  getWaterHistory,
  getCardioHistory,
  getDailyHealthSettings,
  getCanonicalUserNutritionGoals,
  getWeightStats,
  getAiWorkoutHistory,
  getFatLossProgram
} from '../nutrition/db.js';
import { calculateAge } from '../auth/google.js';
import { getUserMedications } from './storage.js';

function getDataDir() {
  const isVercel = !!(process.env.VERCEL || process.env.NOW_REGION);
  return process.env.DATA_DIR || (isVercel ? path.join(os.tmpdir(), 'opengym-data') : (fs.existsSync('/data') ? '/data' : path.resolve(process.cwd(), 'data')));
}

function readLocalStateSafe(uid) {
  if (!uid) return null;
  try {
    const cleanUid = String(uid).replace(/[^a-zA-Z0-9_-]/g, '');
    const p = path.join(getDataDir(), 'state-' + cleanUid + '.json');
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {}
  return null;
}

async function resolveMongoHandle(mongoOverride = null) {
  if (mongoOverride) return mongoOverride;
  if (!process.env.MONGODB_URI) return null;
  try {
    return await getMongoDb();
  } catch {
    return null;
  }
}

async function readUserStateScoped(userId, mongo = null) {
  if (!userId) return null;
  if (mongo) {
    try {
      const doc = await mongo.collection('states').findOne({ userId });
      if (doc?.state) return doc.state;
    } catch {}
  }
  return readLocalStateSafe(userId);
}

function normalizeIso(val) {
  if (!val) return '';
  const s = String(val).trim();
  if (s.length >= 10 && s[4] === '-' && s[7] === '-') return s.slice(0, 10);
  try {
    const d = new Date(val);
    if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  } catch {}
  return '';
}

function diffDays(isoA, isoB) {
  try {
    const a = Date.parse(isoA + 'T12:00:00Z');
    const b = Date.parse(isoB + 'T12:00:00Z');
    if (isNaN(a) || isNaN(b)) return null;
    return Math.round((b - a) / 86400000);
  } catch {
    return null;
  }
}

function computeWeightStatsFromLogs(logs = []) {
  if (!Array.isArray(logs) || logs.length === 0) return null;
  const normalized = logs
    .map(l => ({
      date: normalizeIso(l?.date || l?.d),
      weight_kg: Number(l?.weight_kg ?? l?.w)
    }))
    .filter(l => l.date && Number.isFinite(l.weight_kg) && l.weight_kg > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (normalized.length === 0) return null;

  const current = normalized[normalized.length - 1].weight_kg;
  const currentDate = normalized[normalized.length - 1].date;
  const latestMs = Date.parse(currentDate + 'T12:00:00Z');
  const sevenAgo = new Date(latestMs - 6 * 86400000).toISOString().slice(0, 10);
  const fourteenAgo = new Date(latestMs - 13 * 86400000).toISOString().slice(0, 10);

  const last7 = normalized.filter(l => l.date >= sevenAgo && l.date <= currentDate);
  const prev7 = normalized.filter(l => l.date >= fourteenAgo && l.date < sevenAgo);

  const sevenDayAvg = last7.length
    ? Math.round((last7.reduce((s, l) => s + l.weight_kg, 0) / last7.length) * 100) / 100
    : current;
  const previousWeekAvg = prev7.length
    ? Math.round((prev7.reduce((s, l) => s + l.weight_kg, 0) / prev7.length) * 100) / 100
    : null;
  const weeklyChangeKg = previousWeekAvg != null
    ? Math.round((sevenDayAvg - previousWeekAvg) * 100) / 100
    : (normalized.length >= 2 ? Math.round((current - normalized[0].weight_kg) * 100) / 100 : null);

  return {
    current,
    currentDate,
    sevenDayAvg,
    weeklyChangeKg,
    history: normalized.slice().reverse().slice(0, 10).map(w => ({ date: w.date, weight_kg: w.weight_kg }))
  };
}

export async function buildUserCoachContext({ user, consent, dateStr = null, userResolver = null, mongoOverride = null }) {
  if (!user || !user.id) throw new Error('Authenticated user required');

  const today = dateStr || new Date().toISOString().slice(0, 10);
  const userId = user.id;
  const mongo = await resolveMongoHandle(mongoOverride);

  // Resolve user profile strictly scoped to userId (never selecting credentials/tokens/email)
  let freshUser = (userResolver ? userResolver(userId) : null) || user;
  if (mongo && (!freshUser?.profile || !freshUser?.name)) {
    try {
      const mUser = await mongo.collection('users').findOne(
        { id: userId },
        { projection: { _id: 0, id: 1, name: 1, profile: 1 } }
      );
      if (mUser) {
        freshUser = { ...freshUser, name: mUser.name || freshUser.name, profile: mUser.profile || freshUser.profile };
      }
    } catch {}
  }

  const state = (await readUserStateScoped(userId, mongo)) || {};
  const fatLossProg = await loadFatLossScoped(userId, mongo);

  // Scoped MongoDB targets/settings loaded once if nutrition or profile/hydration authorized
  let mongoTargets = null;
  let mongoHealthSettings = null;
  if (mongo && (consent?.profileWeight || consent?.nutrition || consent?.hydrationRecovery)) {
    try {
      mongoTargets = await mongo.collection('user_targets').findOne({ $or: [{ user_id: userId }, { userId }] });
    } catch {}
    try {
      mongoHealthSettings = await mongo.collection('daily_health_settings').findOne({ $or: [{ user_id: userId }, { userId }] });
    } catch {}
  }

  const missingData = [];
  const context = {
    today,
    userFirstName: freshUser.name ? String(freshUser.name).split(/\s+/)[0] : null,
    authorizedCategories: {
      profileWeight: Boolean(consent?.profileWeight),
      workoutCardio: Boolean(consent?.workoutCardio),
      nutrition: Boolean(consent?.nutrition),
      hydrationRecovery: Boolean(consent?.hydrationRecovery),
      medication: Boolean(consent?.medication)
    },
    preferences: consent?.preferences || { cardioPreference: 'either', difficultyPreference: 'auto' },
    missingData
  };

  // 1. PROFILE & WEIGHT RECORDS (Consent-Gated, MongoDB Atlas direct first)
  if (consent?.profileWeight) {
    const prof = freshUser.profile || {};
    const flOnboard = fatLossProg?.onboarding || {};
    const goals = safeCall(() => getCanonicalUserNutritionGoals(userId), null);

    let mongoWeightLogs = [];
    if (mongo) {
      try {
        mongoWeightLogs = await mongo.collection('weight_logs')
          .find({ $or: [{ user_id: userId }, { userId }] })
          .sort({ date: -1 })
          .limit(60)
          .toArray();
      } catch {}
    }

    const weightStats = mongoWeightLogs.length > 0
      ? computeWeightStatsFromLogs(mongoWeightLogs)
      : safeCall(() => getWeightStats(userId), null);

    let latestWeight = weightStats?.current ?? null;
    let latestWeightDate = weightStats?.currentDate ?? null;
    let weeklyAvg = weightStats?.sevenDayAvg ?? null;
    let weeklyTrendKg = weightStats?.weeklyChangeKg ?? null;
    let recentWeights = (weightStats?.history || []).slice(0, 10).map(w => ({ date: w.date, weightKg: w.weight_kg }));

    if (latestWeight == null && Array.isArray(state.bodyweight) && state.bodyweight.length > 0) {
      const fromState = computeWeightStatsFromLogs(state.bodyweight);
      if (fromState) {
        latestWeight = fromState.current;
        latestWeightDate = fromState.currentDate;
        weeklyAvg = fromState.sevenDayAvg;
        weeklyTrendKg = fromState.weeklyChangeKg;
        recentWeights = fromState.history.map(w => ({ date: w.date, weightKg: w.weight_kg }));
      }
    }

    const age = prof.age ?? (prof.dateOfBirth ? calculateAge(prof.dateOfBirth) : null) ?? flOnboard.age ?? mongoTargets?.age ?? null;
    const heightCm = prof.heightCm ?? prof.height ?? flOnboard.heightCm ?? mongoTargets?.height_cm ?? goals?.profile?.height_cm ?? null;
    const sex = prof.sex ?? prof.gender ?? flOnboard.sex ?? mongoTargets?.sex ?? goals?.profile?.sex ?? null;
    const fitnessGoal = prof.fitnessGoal || flOnboard.goal || mongoTargets?.goal_type || goals?.goal_type || null;
    const experienceLevel = prof.experienceLevel || flOnboard.level || null;
    const equipment = prof.availableEquipment || flOnboard.equipment || state.coach?.profile?.equipment || null;
    const confirmedBodyFat = fatLossProg?.bodyFatEstimate || null;

    if (latestWeight == null) missingData.push('daily_weight_records');
    if (!fitnessGoal) missingData.push('fitness_goal');

    context.profileAndWeight = {
      name: context.userFirstName,
      age,
      heightCm,
      sex,
      fitnessGoal,
      experienceLevel,
      availableEquipment: equipment,
      latestWeightKg: latestWeight,
      latestWeightDate,
      weeklyAvgWeightKg: weeklyAvg,
      weeklyWeightTrendKg: weeklyTrendKg,
      confirmedBodyFatPct: confirmedBodyFat?.estimatedPct ?? confirmedBodyFat?.value ?? null,
      recentWeights
    };
  }

  // 2. WORKOUT & CARDIO RECORDS (Consent-Gated)
  if (consent?.workoutCardio) {
    const sessions = await loadWorkoutSessionsScoped(userId, state, mongo);
    const templates = await loadTemplatesScoped(userId, state, mongo);
    const schedule = await loadScheduleScoped(userId, state, mongo);
    const cardioHistory = await loadCardioScoped(userId, state, mongo);
    const aiSessions = await loadAiWorkoutsScoped(userId, state, mongo);

    const todayDate = new Date(today + 'T12:00:00Z');
    const dow = todayDate.getUTCDay();
    const dayNames = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    const schedEntry = schedule?.[today] || schedule?.[dayNames[dow]] || schedule?.[dow] || state.dayPlan?.[today] || null;
    let todayScheduledWorkout = null;

    if (schedEntry === 'rest') {
      todayScheduledWorkout = { isRestDay: true, name: 'Scheduled Rest Day', exercises: [] };
    } else if (schedEntry) {
      const tplId = typeof schedEntry === 'string' ? schedEntry : schedEntry?.templateId;
      const tpl = (typeof schedEntry === 'object' && schedEntry?.template) || templates.find(t => t.id === tplId) || null;
      if (tpl) {
        todayScheduledWorkout = {
          isRestDay: false,
          id: tpl.id,
          name: tpl.name || 'Scheduled Workout',
          exercises: (tpl.exercises || tpl.ex || []).slice(0, 12).map(e => ({
            name: e.name || e.n || e.id,
            sets: Array.isArray(e.sets) ? e.sets.length : (Number(e.sets) || 3),
            reps: e.reps || 10
          }))
        };
      }
    }

    const recentWorkouts = sessions
      .filter(w => w && !w.resetStatus && !w.archived)
      .map(w => ({
        date: normalizeIso(w.d || w.date || w.start),
        name: w.name || 'Workout',
        durationMin: w.dur ? Math.max(1, Math.round(Number(w.dur) / 60000)) : null,
        exercises: (w.entries || []).slice(0, 10).map(e => {
          const allSets = Array.isArray(e?.sets) ? e.sets : [];
          const doneSets = allSets.filter(s => s && (s.done || s.completed));
          return {
            name: e?.name || e?.n || e?.id || 'Exercise',
            plannedSets: allSets.length,
            completedSets: doneSets.length,
            completedReps: doneSets.reduce((acc, s) => acc + (Number(s.r ?? s.reps) || 0), 0),
            topWeightKg: doneSets.reduce((mx, s) => Math.max(mx, Number(s.w ?? s.weight) || 0), 0)
          };
        })
      }))
      .filter(w => w.date)
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 8);

    const last7dWorkouts = recentWorkouts.filter(w => {
      const dd = diffDays(w.date, today);
      return dd !== null && dd >= 0 && dd <= 6;
    });

    const recentCheckins = Object.entries(fatLossProg?.dailyCheckins || {})
      .map(([d, c]) => ({ date: d, previousWorkout: c?.previousWorkout || null }))
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 7);

    const recentCardio = cardioHistory
      .slice(0, 10)
      .map(c => ({
        date: normalizeIso(c.date || c.d || c.created_at),
        activityType: c.activity_type || c.activity || 'Cardio',
        durationMin: Number(c.duration_min ?? c.totalDurationMinutes ?? c.durationMinutes) || 0,
        distanceKm: c.distance_km != null ? Number(c.distance_km) : (c.distanceKm != null ? Number(c.distanceKm) : null),
        avgSpeedKmh: c.avg_speed_kmh != null ? Number(c.avg_speed_kmh) : null,
        hasGpsRoute: Array.isArray(c.coordinates) && c.coordinates.length > 0
      }));

    if (recentWorkouts.length === 0 && recentCardio.length === 0) {
      missingData.push('workout_and_cardio_history');
    }

    context.workoutAndCardio = {
      todayScheduledWorkout,
      recentWorkouts,
      recentAiHomeWorkouts: aiSessions.slice(0, 5).map(s => ({
        date: s.date,
        exerciseName: s.exercise_name,
        sets: s.set_count,
        totalReps: s.total_completed_reps,
        durationMin: Math.max(1, Math.round((Number(s.total_duration_sec) || 0) / 60))
      })),
      recentCardio,
      workoutsCompletedLast7Days: last7dWorkouts.length,
      daysSinceLastWorkout: recentWorkouts[0] ? diffDays(recentWorkouts[0].date, today) : null,
      recentMissedOrRescheduledSignals: recentCheckins.filter(c => c.previousWorkout === 'no' || c.previousWorkout === 'partially')
    };
  }

  // 3. NUTRITION RECORDS (Consent-Gated, MongoDB Atlas direct first)
  if (consent?.nutrition) {
    const goals = safeCall(() => getCanonicalUserNutritionGoals(userId), null);
    const settings = mongoHealthSettings || safeCall(() => getDailyHealthSettings(userId), null);
    const calorieTarget = Number(mongoTargets?.calorie_target ?? goals?.calorie_target ?? settings?.calorie_target ?? state.nutritionTargets?.calorie ?? state.nutritionTargets?.calories) || null;
    const proteinTargetG = Number(mongoTargets?.protein_target_g ?? goals?.protein_target ?? state.nutritionTargets?.protein) || null;
    const carbTargetG = Number(mongoTargets?.carb_target_g ?? goals?.carb_target ?? state.nutritionTargets?.carb) || null;
    const fatTargetG = Number(mongoTargets?.fat_target_g ?? goals?.fat_target ?? state.nutritionTargets?.fat) || null;

    let todayMeals = [];
    if (mongo) {
      try {
        todayMeals = await mongo.collection('meal_logs')
          .find({ $or: [{ user_id: userId }, { userId }], date: today })
          .toArray();
      } catch {}
    }
    if (!todayMeals || todayMeals.length === 0) {
      todayMeals = safeCall(() => getMealLogs(userId, today), []);
    }
    if ((!todayMeals || todayMeals.length === 0) && Array.isArray(state.meals)) {
      todayMeals = state.meals.filter(m => m && normalizeIso(m.d || m.date) === today);
    }

    const totals = (todayMeals || []).reduce((acc, m) => {
      acc.calories += Number(m.energy_kcal ?? m.calories) || 0;
      acc.proteinG += Number(m.protein_g ?? m.protein) || 0;
      acc.carbsG += Number(m.carb_g ?? m.carb ?? m.carbs) || 0;
      acc.fatG += Number(m.fat_g ?? m.fat) || 0;
      return acc;
    }, { calories: 0, proteinG: 0, carbsG: 0, fatG: 0 });

    const roundedTotals = {
      calories: Math.round(totals.calories),
      proteinG: Math.round(totals.proteinG * 10) / 10,
      carbsG: Math.round(totals.carbsG * 10) / 10,
      fatG: Math.round(totals.fatG * 10) / 10,
      mealEntriesToday: (todayMeals || []).length
    };

    if ((todayMeals || []).length === 0) {
      missingData.push('food_logs_today');
    }

    context.nutrition = {
      calorieTarget,
      proteinTargetG,
      carbTargetG,
      fatTargetG,
      todayTotals: roundedTotals,
      remainingCalories: calorieTarget != null && roundedTotals.mealEntriesToday > 0
        ? Math.round(calorieTarget - roundedTotals.calories)
        : calorieTarget,
      remainingProteinG: proteinTargetG != null
        ? Math.round((proteinTargetG - roundedTotals.proteinG) * 10) / 10
        : null,
      todayMeals: (todayMeals || []).slice(0, 15).map(m => ({
        mealType: m.meal_type || m.type || 'meal',
        name: m.food_name || m.name || 'Food item',
        calories: Math.round(Number(m.energy_kcal ?? m.calories) || 0),
        proteinG: Math.round((Number(m.protein_g ?? m.protein) || 0) * 10) / 10
      })),
      foodPreferences: freshUser.profile?.dietPreferences || goals?.profile?.diet_type || null
    };
  }

  // 4. HYDRATION & RECOVERY RECORDS (Consent-Gated, MongoDB Atlas direct first)
  if (consent?.hydrationRecovery) {
    const settings = mongoHealthSettings || safeCall(() => getDailyHealthSettings(userId), null);
    const waterGoalLitres = Number(settings?.water_goal_litres ?? state.nutritionTargets?.waterGoal) || 2.5;
    const waterGoalMl = Math.round(waterGoalLitres * 1000);

    let todayWater = [];
    if (mongo) {
      try {
        todayWater = await mongo.collection('water_logs')
          .find({ $or: [{ user_id: userId }, { userId }], date: today })
          .toArray();
      } catch {}
    }
    if (!todayWater || todayWater.length === 0) {
      todayWater = safeCall(() => getWaterLogs(userId, today), []);
    }

    const waterTodayMl = Math.round((todayWater || []).reduce((s, w) => s + (Number(w.amount_ml) || 0), 0));
    const recentWater = safeCall(() => getWaterHistory(userId, 7), []).slice(0, 7);

    const checkins = fatLossProg?.dailyCheckins || {};
    const todayCheckin = checkins[today] || null;
    const latestCheckinKey = Object.keys(checkins).sort().pop() || null;
    const latestCheckin = todayCheckin || (latestCheckinKey ? { date: latestCheckinKey, ...checkins[latestCheckinKey] } : null);

    if (waterTodayMl === 0) missingData.push('water_logs_today');
    if (!latestCheckin) missingData.push('recovery_checkin');

    context.hydrationAndRecovery = {
      waterTodayMl,
      waterGoalMl,
      waterRemainingMl: Math.max(0, waterGoalMl - waterTodayMl),
      waterEntriesCount: (todayWater || []).length,
      recentWaterHistory: recentWater,
      latestRecoveryFeedback: latestCheckin ? {
        date: latestCheckin.date || today,
        energyStatus: latestCheckin.recoveryStatus || latestCheckin.feeling || null,
        soreness: latestCheckin.soreness || null,
        sleepHours: latestCheckin.sleepHours ?? null,
        previousWorkoutCompleted: latestCheckin.previousWorkout || null,
        notes: latestCheckin.notes || null
      } : null
    };
  }

  // 5. MEDICATIONS (Strictly Separate Opt-In Consent Only!)
  if (consent?.medication === true) {
    const meds = await getUserMedications(userId, consent);
    context.medications = {
      enabled: true,
      userConfirmedEntries: (meds || []).map(m => ({
        name: m.name,
        notes: m.notes || null,
        updatedAt: m.updatedAt
      }))
    };
  }

  return context;
}

function safeCall(fn, fallback) {
  try { return fn(); } catch { return fallback; }
}

async function loadFatLossScoped(userId, mongo) {
  if (mongo) {
    try {
      const doc = await mongo.collection('fat_loss_programs').findOne({ userId });
      if (doc) return doc;
    } catch {}
  }
  return safeCall(() => getFatLossProgram(userId), null);
}

async function loadWorkoutSessionsScoped(userId, state, mongo) {
  if (mongo) {
    try {
      const docs = await mongo.collection('workout_sessions').find({ userId }).toArray();
      if (docs && docs.length > 0) return docs;
    } catch {}
  }
  return Array.isArray(state?.workouts) ? state.workouts : [];
}

async function loadTemplatesScoped(userId, state, mongo) {
  if (mongo) {
    try {
      const doc = await mongo.collection('workout_templates').findOne({ userId });
      if (Array.isArray(doc?.templates) && doc.templates.length > 0) return doc.templates;
      const ut = await mongo.collection('user_templates').find({ userId }).toArray();
      if (ut && ut.length > 0) return ut;
    } catch {}
  }
  return Array.isArray(state?.workoutTemplates) ? state.workoutTemplates : [];
}

async function loadScheduleScoped(userId, state, mongo) {
  if (mongo) {
    try {
      const doc = await mongo.collection('weekly_schedules').findOne({ userId });
      if (doc?.schedule) return doc.schedule;
    } catch {}
  }
  return state?.weeklySchedule || state?.week || {};
}

async function loadCardioScoped(userId, state, mongo) {
  let mongoList = [];
  if (mongo) {
    try {
      mongoList = await mongo.collection('cardio_logs')
        .find({ $or: [{ userId }, { user_id: userId }] })
        .sort({ date: -1, created_at: -1 })
        .limit(15)
        .toArray();
    } catch {}
  }
  if (mongoList.length > 0) return mongoList;
  const sqliteLogs = safeCall(() => getCardioHistory(userId, 15), []);
  if (sqliteLogs.length > 0) return sqliteLogs;
  return Array.isArray(state?.cardioLogs) ? state.cardioLogs : [];
}

async function loadAiWorkoutsScoped(userId, state, mongo) {
  if (mongo) {
    try {
      const docs = await mongo.collection('ai_workout_sessions')
        .find({ userId })
        .sort({ date: -1, created_at: -1 })
        .limit(10)
        .toArray();
      if (docs && docs.length > 0) return docs;
    } catch {}
  }
  return safeCall(() => getAiWorkoutHistory(userId, 10), state?.aiWorkoutSessions || []);
}
