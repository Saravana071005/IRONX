import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolated temp directory BEFORE importing server.js / storage
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ironx-ai-coach-'));
fs.writeFileSync(path.join(tmpDir, 'secret'), 'b'.repeat(64), { mode: 0o600 });
process.env.DATA_DIR = tmpDir;

const { default: handleRequest, db, makeSession } = await import('../server.js');
const { aiCoachRoutes } = await import('../ai/routes.js');
const { clearRateLimitForTests, getClaudeConfig, classifyClaudeError } = await import('../ai/claudeService.js');
const { buildUserCoachContext } = await import('../ai/contextBuilder.js');
const { getAiConsent, appendAiConversationTurns } = await import('../ai/storage.js');
const {
  addMealLog,
  addWaterLog,
  addCardioLog,
  saveWeightLog,
  setDailyHealthSettings,
  saveFatLossProgram
} = await import('../nutrition/db.js');

function createMockReqRes(method, url, bodyObj = null, cookieUser = null) {
  const req = new http.IncomingMessage(null);
  req.method = method;
  req.url = url;
  req.headers = { host: 'localhost:3000' };
  if (cookieUser) {
    const userObj = typeof cookieUser === 'object' ? cookieUser : db.users.find(u => u.id === cookieUser);
    if (userObj) {
      req.headers.cookie = `gymsid=${makeSession(userObj)}`;
    }
  }
  if (bodyObj !== null && bodyObj !== undefined) {
    req.push(JSON.stringify(bodyObj));
  }
  req.push(null);

  let statusCode = 200;
  let body = '';
  const headers = {};
  const res = {
    writeHead(code, hdrs) {
      statusCode = code;
      if (hdrs) Object.assign(headers, hdrs);
    },
    setHeader(k, v) { headers[k] = v; },
    end(data) { if (data) body += data; },
    get statusCode() { return statusCode; },
    get body() { return body; },
    get json() { try { return JSON.parse(body); } catch { return null; } },
    headers
  };
  return { req, res };
}

function createTestUser(prefix = 'coach') {
  const id = `${prefix}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const user = {
    id,
    name: 'Sam Athlete',
    email: 'private-secret-email@example.com',
    googleSub: 'secret-google-sub-12345',
    profile: {
      completed: true,
      dateOfBirth: '1994-05-15',
      heightCm: 175,
      sex: 'male',
      fitnessGoal: 'fat_loss',
      experienceLevel: 'beginner',
      availableEquipment: ['dumbbells', 'bodyweight']
    },
    sv: 0
  };
  db.users.push(user);
  return user;
}

function buildInjectedRouter(mockClient) {
  const readSt = uid => {
    try { return JSON.parse(fs.readFileSync(path.join(tmpDir, `state-${uid}.json`), 'utf8')); } catch { return null; }
  };
  const writeSt = (uid, st) => {
    fs.writeFileSync(path.join(tmpDir, `state-${uid}.json`), JSON.stringify(st));
  };
  const jsonFn = (res, status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  const readBodyFn = req => new Promise(resolve => {
    const chunks = [];
    req.on('data', d => chunks.push(d));
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { resolve({}); }
    });
  });
  const readSessFn = req => {
    const c = req.headers.cookie || '';
    const m = c.match(/gymsid=([^;]+)/);
    if (!m) return null;
    const uid = m[1].split(':')[0];
    return db.users.find(u => u.id === uid) || null;
  };
  return {
    router: aiCoachRoutes({
      json: jsonFn,
      readBody: readBodyFn,
      readSession: readSessFn,
      getUserById: uid => db.users.find(u => u.id === uid) || null,
      readStateFn: readSt,
      writeStateFn: writeSt,
      getClaudeClient: () => mockClient
    }),
    readSt,
    writeSt
  };
}

test('1. All AI Coach endpoints enforce authentication (401 without signed session)', async () => {
  const endpoints = [
    ['GET', '/api/ai-coach/status'],
    ['PUT', '/api/ai-coach/consent'],
    ['POST', '/api/ai-coach/daily-recommendation'],
    ['POST', '/api/ai-coach/chat'],
    ['POST', '/api/ai-coach/proposals/approve'],
    ['POST', '/api/ai-coach/proposals/reject'],
    ['POST', '/api/ai-coach/medications'],
    ['POST', '/api/ai-coach/medications/delete'],
    ['DELETE', '/api/ai-coach/history'],
    ['POST', '/api/ai-coach/recovery-checkin']
  ];
  for (const [method, url] of endpoints) {
    const { req, res } = createMockReqRes(method, url, method === 'GET' || method === 'DELETE' ? null : {});
    await handleRequest(req, res);
    assert.equal(res.statusCode, 401, `${method} ${url} must require auth`);
  }
});

test('2. Configurable ANTHROPIC_MODEL, safe health/config endpoints without secret leak, and error classification', async () => {
  const prevModel = process.env.ANTHROPIC_MODEL;
  const prevClaudeModel = process.env.CLAUDE_MODEL;
  const prevKey = process.env.ANTHROPIC_API_KEY;

  process.env.ANTHROPIC_API_KEY = 'sk-ant-test-secret-do-not-leak-12345';
  process.env.ANTHROPIC_MODEL = 'claude-sonnet-4-6';
  process.env.CLAUDE_MODEL = 'claude-3-haiku-20240307';

  try {
    const cfg = getClaudeConfig();
    assert.equal(cfg.model, 'claude-sonnet-4-6', 'ANTHROPIC_MODEL takes precedence over CLAUDE_MODEL');
    assert.equal(cfg.configured, true);
    assert.equal(cfg.hasModelOverride, true);
    assert.equal('apiKey' in cfg, false, 'API key must never exist in public config object');

    // Health endpoints confirm configuration without exposing secrets
    const healthCoach = createMockReqRes('GET', '/api/ai-coach/health');
    await handleRequest(healthCoach.req, healthCoach.res);
    assert.equal(healthCoach.res.statusCode, 200);
    assert.equal(healthCoach.res.json.configured, true);
    assert.equal(healthCoach.res.json.modelConfigured, true);
    assert.equal(healthCoach.res.json.model, 'claude-sonnet-4-6');
    assert.equal(healthCoach.res.json.status, 'ready');
    assert.equal(healthCoach.res.body.includes('sk-ant-'), false, 'secret key must never leak in /api/ai-coach/health');

    const rootHealth = createMockReqRes('GET', '/api/health');
    await handleRequest(rootHealth.req, rootHealth.res);
    assert.equal(rootHealth.res.statusCode, 200);
    assert.equal(rootHealth.res.json.claude.configured, true);
    assert.equal(rootHealth.res.json.claude.model, 'claude-sonnet-4-6');
    assert.equal(rootHealth.res.body.includes('sk-ant-'), false, 'secret key must never leak in /api/health');
  } finally {
    if (prevModel === undefined) delete process.env.ANTHROPIC_MODEL; else process.env.ANTHROPIC_MODEL = prevModel;
    if (prevClaudeModel === undefined) delete process.env.CLAUDE_MODEL; else process.env.CLAUDE_MODEL = prevClaudeModel;
    if (prevKey === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = prevKey;
  }

  const missingErr = classifyClaudeError({ code: 'claude_not_configured' });
  assert.equal(missingErr.httpStatus, 503);

  const authErr = classifyClaudeError({ status: 401, message: 'invalid x-api-key' });
  assert.equal(authErr.httpStatus, 503);
  assert.equal(authErr.code, 'claude_auth_error');

  const billingErr = classifyClaudeError({ status: 402, message: 'insufficient credit balance' });
  assert.equal(billingErr.httpStatus, 503);
  assert.equal(billingErr.code, 'claude_billing_error');

  const modelErr = classifyClaudeError({ status: 404, message: 'model: bad-model not_found_error' });
  assert.equal(modelErr.httpStatus, 502);
  assert.equal(modelErr.code, 'claude_model_error');

  const rateErr = classifyClaudeError({ status: 429, message: 'rate limit' });
  assert.equal(rateErr.httpStatus, 429);

  const timeoutErr = classifyClaudeError({ name: 'AbortError', message: 'aborted' });
  assert.equal(timeoutErr.httpStatus, 504);
});

test('3. Context builder enforces consent gating, user scoping, medication opt-in, and secret scrubbing', async () => {
  const u1 = createTestUser('ctx_u1');
  const u2 = createTestUser('ctx_u2');
  const today = new Date().toISOString().slice(0, 10);

  // Seed user 1 data across Profile, Weight, Cardio, Nutrition, Hydration, Recovery, Medications
  saveWeightLog(u1.id, { date: today, weight_kg: 81.4 });
  setDailyHealthSettings(u1.id, { calorie_target: 2000, water_goal_litres: 3.0 });
  addMealLog({
    id: 'meal_u1_' + Date.now(),
    user_id: u1.id,
    date: today,
    meal_type: 'breakfast',
    food_name: 'Oats & Whey',
    serving_quantity: 1,
    serving_unit: 'bowl',
    energy_kcal: 420,
    protein_g: 32,
    carb_g: 50,
    fat_g: 8,
    fibre_g: 5,
    created_at: new Date().toISOString()
  });
  addWaterLog({
    id: 'wat_u1_' + Date.now(),
    user_id: u1.id,
    date: today,
    amount_ml: 750,
    unit: 'ml',
    created_at: new Date().toISOString()
  });
  addCardioLog({
    id: 'card_u1_' + Date.now(),
    user_id: u1.id,
    date: today,
    activity_type: 'Walking',
    duration_min: 25,
    distance_km: 2.1,
    coordinates: [{ lat: 12.97, lng: 80.24 }],
    created_at: new Date().toISOString()
  });
  saveFatLossProgram(u1.id, {
    programStartDate: today,
    dailyCheckins: { [today]: { recoveryStatus: 'slightly_tired', soreness: 'mild', sleepHours: 6.5 } }
  });

  // Seed separate User 2 weight that MUST NEVER leak into User 1
  saveWeightLog(u2.id, { date: today, weight_kg: 99.9 });

  // Enable only profileWeight & workoutCardio; keep nutrition, hydrationRecovery, medication DISABLED
  const partialConsent = {
    profileWeight: true,
    workoutCardio: true,
    nutrition: false,
    hydrationRecovery: false,
    medication: false,
    onboardingCompleted: true
  };
  const ctxPartial = await buildUserCoachContext({ user: u1, consent: partialConsent, dateStr: today });

  assert.equal(ctxPartial.profileAndWeight.latestWeightKg, 81.4);
  assert.notEqual(ctxPartial.profileAndWeight.latestWeightKg, 99.9);
  assert.equal(ctxPartial.workoutAndCardio.recentCardio[0].activityType, 'Walking');
  assert.equal(ctxPartial.workoutAndCardio.recentCardio[0].hasGpsRoute, true);
  // Raw coordinates & sensitive identity fields scrubbed
  const serialized = JSON.stringify(ctxPartial);
  assert.equal(serialized.includes('12.97'), false, 'raw GPS lat/lng dump should not be exposed in summary context');
  assert.equal(serialized.includes('private-secret-email@example.com'), false);
  assert.equal(serialized.includes('secret-google-sub-12345'), false);
  // Disabled consent categories absent
  assert.equal(ctxPartial.nutrition, undefined);
  assert.equal(ctxPartial.hydrationAndRecovery, undefined);
  assert.equal(ctxPartial.medications, undefined);
});

test('4. Onboarding consent gate, Claude tool-use loop, proposal approval flow, and error honesty', async () => {
  const user = createTestUser('e2e');
  const today = new Date().toISOString().slice(0, 10);
  clearRateLimitForTests(user.id);

  // Mock Claude client verifying real tool-use loop -> tool_result -> final assistant text
  let toolRound = 0;
  const mockClaude = {
    messages: {
      create: async (payload) => {
        if (payload.system.includes('DAILY COACHING OUTPUT FORMAT')) {
          return {
            content: [{
              type: 'text',
              text: JSON.stringify({
                greeting: 'Good morning Sam.',
                todayStatus: { weightSummary: '80 kg', workoutConsistency: '2 workouts', recoverySummary: 'Good', nutritionHydrationSummary: 'Logged' },
                todayRecommendation: {
                  mode: 'workout',
                  headline: 'Beginner Full Body',
                  difficulty: 'Beginner',
                  estimatedDurationMin: 25,
                  rationale: 'Balanced fat-loss start',
                  exercises: [{ name: 'Bodyweight Squats', sets: 2, reps: '10', restSec: 60 }]
                },
                cardioRecommendation: {
                  activityType: 'Walking',
                  durationMin: 20,
                  intensity: 'Moderate',
                  indoorOrOutdoor: 'either',
                  whySelected: 'Joint-friendly calorie burn',
                  warmup: '3 min march',
                  howToPerform: 'Steady brisk stride',
                  cooldown: '3 min slow walk',
                  alternative: 'Indoor marching'
                },
                nutritionGuidance: { calorieNote: '1500 remaining', proteinGuidance: '130g target', mealSuggestions: ['Chicken & vegetables'], portionControlTips: ['Palm-sized protein'] },
                hydration: { recordedMl: 500, targetMl: 2500, remainingMl: 2000, note: 'Drink steadily' },
                recoveryGuidance: 'Aim for 7–8h sleep',
                safetyNote: 'Stop if dizzy or in sharp pain'
              })
            }],
            stop_reason: 'end_turn',
            usage: { input_tokens: 100, output_tokens: 150 }
          };
        }

        // Chat flow: round 0 calls propose_workout_plan tool, round 1 summarizes
        if (toolRound === 0) {
          toolRound++;
          return {
            stop_reason: 'tool_use',
            content: [{
              type: 'tool_use',
              id: 'tu_1',
              name: 'propose_workout_plan',
              input: {
                name: 'AI Fat Loss Starter',
                difficulty: 'Beginner',
                estimatedDurationMin: 25,
                assignWeekday: 1,
                rationale: 'Low-impact starter plan',
                exercises: [{ name: 'Bodyweight Squats', sets: 2, reps: '10', restSec: 60 }]
              }
            }],
            usage: { input_tokens: 90, output_tokens: 80 }
          };
        }
        return {
          stop_reason: 'end_turn',
          content: [{ type: 'text', text: 'I prepared a beginner plan for you to review and approve.' }],
          usage: { input_tokens: 120, output_tokens: 60 }
        };
      }
    }
  };

  const { router, readSt, writeSt } = buildInjectedRouter(mockClaude);
  writeSt(user.id, { workoutTemplates: [], weeklySchedule: {}, workouts: [] });

  // A. Before consent onboarding: daily recommendation & chat return 403 consentRequired
  {
    const { req, res } = createMockReqRes('POST', '/api/ai-coach/daily-recommendation', { date: today }, user.id);
    await router['POST /api/ai-coach/daily-recommendation'](req, res);
    assert.equal(res.statusCode, 403);
    assert.equal(res.json.consentRequired, true);
  }

  // B. Complete consent EXCEPT medication (medication remains disabled)
  {
    const { req, res } = createMockReqRes('PUT', '/api/ai-coach/consent', {
      profileWeight: true,
      workoutCardio: true,
      nutrition: true,
      hydrationRecovery: true,
      medication: false,
      onboardingCompleted: true
    }, user.id);
    await router['PUT /api/ai-coach/consent'](req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.json.consent.medication, false);
  }

  // C. Medication write rejected (403) when medication consent is false
  {
    const { req, res } = createMockReqRes('POST', '/api/ai-coach/medications', { name: 'Metformin' }, user.id);
    await router['POST /api/ai-coach/medications'](req, res);
    assert.equal(res.statusCode, 403);
  }

  // D. Generate daily recommendation via Claude
  {
    const { req, res } = createMockReqRes('POST', '/api/ai-coach/daily-recommendation', { date: today, forceRefresh: true }, user.id);
    await router['POST /api/ai-coach/daily-recommendation'](req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.json.dailyBrief.todayRecommendation.headline, 'Beginner Full Body');
    assert.equal(res.json.dailyBrief.cardioRecommendation.activityType, 'Walking');
  }

  // E. Send chat causing Claude to call `propose_workout_plan` tool
  let proposalId = null;
  {
    const { req, res } = createMockReqRes('POST', '/api/ai-coach/chat', { message: 'What should I work out today?', date: today }, user.id);
    await router['POST /api/ai-coach/chat'](req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.json.newProposals.length, 1);
    proposalId = res.json.newProposals[0].id;
    // Before user confirmation: user's templates must remain UNMODIFIED
    assert.equal(readSt(user.id).workoutTemplates.length, 0);
  }

  // F. Cross-user approval attack blocked (404)
  {
    const intruder = createTestUser('intruder');
    const { req, res } = createMockReqRes('POST', '/api/ai-coach/proposals/approve', { proposalId }, intruder.id);
    await router['POST /api/ai-coach/proposals/approve'](req, res);
    assert.equal(res.statusCode, 404);
  }

  // G. Authorized user approves proposal -> template & weekday schedule updated safely
  {
    const { req, res } = createMockReqRes('POST', '/api/ai-coach/proposals/approve', { proposalId }, user.id);
    await router['POST /api/ai-coach/proposals/approve'](req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.json.proposal.status, 'approved');
    const st = readSt(user.id);
    assert.equal(st.workoutTemplates.length, 1);
    assert.equal(st.workoutTemplates[0].name, 'AI Fat Loss Starter');
    assert.equal(st.weeklySchedule['1'], st.workoutTemplates[0].id);
  }

  // H. Conversation memory compact truncation & Clear Chat History
  {
    const filler = Array.from({ length: 26 }, (_, i) => ({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `Turn number ${i + 1} coaching conversation`
    }));
    const mem = await appendAiConversationTurns(user.id, filler);
    assert.equal(mem.messages.length, 24);
    assert.ok(mem.memorySummary.length > 0);

    const { req, res } = createMockReqRes('DELETE', '/api/ai-coach/history', null, user.id);
    await router['DELETE /api/ai-coach/history'](req, res);
    assert.equal(res.statusCode, 200);
  }

  // I. Failing Claude call never fabricates fake success
  const failingRouter = buildInjectedRouter({
    messages: { create: async () => { throw Object.assign(new Error('rate limit'), { status: 429 }); } }
  }).router;
  {
    const { req, res } = createMockReqRes('POST', '/api/ai-coach/chat', { message: 'Suggest cardio', date: today }, user.id);
    await failingRouter['POST /api/ai-coach/chat'](req, res);
    assert.equal(res.statusCode, 429);
    assert.equal(res.json.ok, false);
    assert.equal(res.json.error, 'claude_rate_limited');
  }
});

test('5. Consent check on server when ANTHROPIC_API_KEY is absent never pretends Claude succeeded', async () => {
  const user = createTestUser('nokey');
  const prevKey = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;

  try {
    const c = await getAiConsent(user.id);
    assert.equal(c.onboardingCompleted, false);

    // Approve onboarding via real server handleRequest
    {
      const { req, res } = createMockReqRes('PUT', '/api/ai-coach/consent', {
        profileWeight: true,
        onboardingCompleted: true
      }, user.id);
      await handleRequest(req, res);
      assert.equal(res.statusCode, 200);
    }

    // Call chat without key -> must return HTTP 503 claude_not_configured
    {
      const { req, res } = createMockReqRes('POST', '/api/ai-coach/chat', { message: 'Hello coach' }, user.id);
      await handleRequest(req, res);
      assert.equal(res.statusCode, 503);
      assert.equal(res.json.ok, false);
      assert.equal(res.json.error, 'claude_not_configured');
    }
  } finally {
    if (prevKey !== undefined) process.env.ANTHROPIC_API_KEY = prevKey;
  }
});

test('6. Direct MongoDB Atlas query builder retrieves all 7 categories scoped strictly by userId even with empty SQLite', async () => {
  const freshUser = createTestUser('mongo_direct');
  const freshNoLocalProfileUser = { id: freshUser.id };
  const today = new Date().toISOString().slice(0, 10);

  const storeByCollection = {
    users: [{ id: freshUser.id, name: 'Maya Mongo', passwordHash: 'SHOULD_NOT_APPEAR', profile: { sex: 'female', heightCm: 165, fitnessGoal: 'fat_loss', experienceLevel: 'beginner' } }],
    states: [{ userId: freshUser.id, state: { weeklySchedule: { [new Date(today + 'T12:00:00Z').getUTCDay()]: 'tpl_m1' } } }],
    workout_templates: [{ userId: freshUser.id, templates: [{ id: 'tpl_m1', name: 'Full Body Light', exercises: [{ name: 'Bodyweight Squats', sets: 2, reps: 10 }] }] }],
    workout_sessions: [{ userId: freshUser.id, id: 'ws1', d: today, name: 'Full Body Light', dur: 1800000, entries: [{ name: 'Bodyweight Squats', sets: [{ done: true, r: 10, w: 0 }] }] }],
    cardio_logs: [{ userId: freshUser.id, id: 'c1', date: today, activity_type: 'Walking', duration_min: 20, distance_km: 1.6 }],
    weight_logs: [{ user_id: freshUser.id, id: 'wl1', date: today, weight_kg: 64.2 }, { user_id: 'OTHER_USER', id: 'wl_other', date: today, weight_kg: 137.4 }],
    user_targets: [{ user_id: freshUser.id, calorie_target: 1750, protein_target_g: 120 }],
    daily_health_settings: [{ user_id: freshUser.id, calorie_target: 1750, water_goal_litres: 2.5 }],
    meal_logs: [{ user_id: freshUser.id, id: 'ml1', date: today, meal_type: 'lunch', food_name: 'Dal & Rice', energy_kcal: 480, protein_g: 22 }],
    water_logs: [{ user_id: freshUser.id, id: 'wt1', date: today, amount_ml: 900 }],
    fat_loss_programs: [{ userId: freshUser.id, dailyCheckins: { [today]: { recoveryStatus: 'feeling_good', soreness: 'mild', sleepHours: 7.5 } } }],
    ai_workout_sessions: []
  };

  const makeMockCursor = (docs) => ({
    sort() { return this; },
    limit(n) { docs = docs.slice(0, n); return this; },
    toArray: async () => docs
  });

  const mockMongo = {
    collection(name) {
      const docs = storeByCollection[name] || [];
      const matchesFilter = (doc, filter) => {
        if (!filter || typeof filter !== 'object') return true;
        if (filter.$or) return filter.$or.some(sub => matchesFilter(doc, sub));
        for (const [k, v] of Object.entries(filter)) {
          if (doc[k] !== v) return false;
        }
        return true;
      };
      return {
        findOne: async (filter, opts) => {
          const hit = docs.find(d => matchesFilter(d, filter)) || null;
          if (!hit || !opts?.projection) return hit;
          const projected = {};
          for (const [k, flag] of Object.entries(opts.projection)) {
            if (flag === 1 && k in hit) projected[k] = hit[k];
          }
          return projected;
        },
        find: (filter) => makeMockCursor(docs.filter(d => matchesFilter(d, filter)))
      };
    }
  };

  const fullConsent = { profileWeight: true, workoutCardio: true, nutrition: true, hydrationRecovery: true, medication: false, onboardingCompleted: true };
  const ctx = await buildUserCoachContext({ user: freshNoLocalProfileUser, consent: fullConsent, dateStr: today, mongoOverride: mockMongo });

  assert.equal(ctx.profileAndWeight.name, 'Maya');
  assert.equal(ctx.profileAndWeight.latestWeightKg, 64.2);
  assert.equal(ctx.workoutAndCardio.recentWorkouts.length, 1);
  assert.equal(ctx.workoutAndCardio.recentCardio[0].activityType, 'Walking');
  assert.equal(ctx.nutrition.calorieTarget, 1750);
  assert.equal(ctx.nutrition.todayTotals.calories, 480);
  assert.equal(ctx.hydrationAndRecovery.waterTodayMl, 900);
  assert.equal(ctx.hydrationAndRecovery.latestRecoveryFeedback.sleepHours, 7.5);
  assert.equal(JSON.stringify(ctx).includes('137.4'), false, 'must isolate OTHER_USER weight records');
  assert.equal(JSON.stringify(ctx).includes('SHOULD_NOT_APPEAR'), false, 'must never project or include password hashes');
});
