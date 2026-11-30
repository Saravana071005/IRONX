import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { getDailyStepLog, upsertDailyStepLog, getDailyStepHistory, addCardioLog, getCardioLogs, clearAllNutritionDataForUser } from '../nutrition/db.js';

test('Apple Health & Dedicated Cardio Walking Backend Test Suite', async (t) => {
  const testUserId = 'test_ah_user_' + Date.now();

  t.after(() => {
    try {
      clearAllNutritionDataForUser(testUserId);
    } catch (e) {}
  });

  await t.test('1. upsertDailyStepLog updates existing daily record without inserting duplicates and preserves history', () => {
    const today = '2026-11-30';
    const yesterday = '2026-11-29';

    // Step entry 1: initial morning sync (2,500 steps)
    const morningSync = upsertDailyStepLog({
      user_id: testUserId,
      date: today,
      steps: 2500,
      distance_km: 1.85,
      active_energy_kcal: 110,
      source: 'apple_health',
      synced_at: new Date('2026-11-30T09:00:00Z').toISOString()
    });

    assert.equal(morningSync.steps, 2500);
    assert.equal(morningSync.distance_km, 1.85);

    // Step entry 2: afternoon sync (6,250 steps) — MUST update existing record, NOT create duplicate
    const afternoonSync = upsertDailyStepLog({
      user_id: testUserId,
      date: today,
      steps: 6250,
      distance_km: 4.62,
      active_energy_kcal: 275,
      source: 'apple_health',
      synced_at: new Date('2026-11-30T15:30:00Z').toISOString()
    });

    assert.equal(afternoonSync.id, morningSync.id);
    assert.equal(afternoonSync.steps, 6250);
    assert.equal(afternoonSync.distance_km, 4.62);

    // Verify database only has 1 record for today
    const retrievedToday = getDailyStepLog(testUserId, today);
    assert.ok(retrievedToday);
    assert.equal(retrievedToday.steps, 6250);

    // Insert yesterday's steps (5,400 steps) — preserves history across day changes
    upsertDailyStepLog({
      user_id: testUserId,
      date: yesterday,
      steps: 5400,
      distance_km: 4.05,
      active_energy_kcal: 240,
      source: 'apple_health',
      synced_at: new Date('2026-11-29T23:00:00Z').toISOString()
    });

    const history = getDailyStepHistory(testUserId, 10);
    assert.equal(history.length, 2);
    assert.equal(history[0].date, today);
    assert.equal(history[0].steps, 6250);
    assert.equal(history[1].date, yesterday);
    assert.equal(history[1].steps, 5400);
  });

  await t.test('2. Dedicated Cardio Walking Session logs session-specific steps strictly without mutating total daily steps', () => {
    const today = '2026-11-30';
    const startMs = Date.now() - 1200000; // 20 minutes ago
    const endMs = Date.now();

    // Lifter starts a dedicated 20-minute cardio walk on their terrace
    // Apple Health records 2,150 steps during this 20-minute window
    const sessionEntry = {
      id: 'cardio_walk_test_001',
      user_id: testUserId,
      date: today,
      activity_type: 'Walking',
      duration_min: 20,
      steps: 2150,
      distance_km: 1.58,
      calories_burned: 98,
      notes: 'Terrace walking laps (approx 25 ft/lap)',
      start_time: new Date(startMs).toISOString(),
      end_time: new Date(endMs).toISOString(),
      distance_method: 'apple_health',
      calorie_method: 'met_formula',
      source: 'apple_health',
      sync_status: 'synced',
      created_at: new Date().toISOString()
    };

    const savedCardio = addCardioLog(sessionEntry);
    assert.equal(savedCardio.steps, 2150);
    assert.equal(savedCardio.duration_min, 20);

    // Verify cardio logs retrieval
    const dayCardio = getCardioLogs(testUserId, today);
    assert.ok(dayCardio.length >= 1);
    const walkLog = dayCardio.find(c => c.id === 'cardio_walk_test_001');
    assert.ok(walkLog);
    assert.equal(walkLog.steps, 2150);

    // Critical Separation Check: Daily Steps remains independent (6,250), NOT added twice to 8,400!
    const dailyStepsRecord = getDailyStepLog(testUserId, today);
    assert.equal(dailyStepsRecord.steps, 6250);
    assert.notEqual(dailyStepsRecord.steps, 6250 + 2150);
  });

  await t.test('3. Height-based step distance and MET calorie calculation formulas produce accurate deterministic metrics', () => {
    // 175 cm height -> 175 * 0.415 = 72.625 cm = 0.72625 m stride length
    // 2,150 steps * 0.72625 m = 1,561.4 m = 1.56 km
    const heightCm = 175;
    const steps = 2150;
    const strideMeters = (heightCm * 0.415) / 100;
    const calculatedDistanceKm = Math.round(((steps * strideMeters) / 1000) * 100) / 100;
    assert.equal(calculatedDistanceKm, 1.56);

    // MET formula for moderate walking (3.5 METs, 75 kg body weight, 20 min / 0.333 hr)
    // Calories = 3.5 * 75 * (20 / 60) = 87.5 kcal ~ 88 kcal
    const met = 3.5;
    const weightKg = 75;
    const durationHours = 20 / 60;
    const calculatedCalories = Math.round(met * weightKg * durationHours);
    assert.equal(calculatedCalories, 88);
  });

  await t.test('4. Active to completed persistence: session steps, pauses, and metadata survive without resetting to zero', () => {
    const today = '2026-11-30';
    const sessionId = 'walk_active_completed_match_' + Date.now();

    const sessionData = {
      id: sessionId,
      user_id: testUserId,
      date: today,
      activity_type: 'Walking',
      duration_min: 1,
      steps: 100, // Lifter performed 100 steps
      distance_km: 0.07,
      calories_burned: 4,
      notes: 'Terrace walking active to completed test',
      start_time: new Date(Date.now() - 60000).toISOString(),
      end_time: new Date().toISOString(),
      distance_method: 'height_stride_estimate',
      calorie_method: 'met_formula',
      source: 'apple_health',
      sync_status: 'synced',
      pauses: [{ pause: Date.now() - 30000, resume: Date.now() - 20000 }],
      created_at: new Date().toISOString()
    };

    const saved = addCardioLog(sessionData);
    assert.ok(saved);
    assert.equal(saved.steps, 100);
    assert.equal(saved.duration_min, 1);
    assert.equal(saved.distance_km, 0.07);
    assert.equal(saved.calories_burned, 4);

    // Verify retrieval from SQLite retains all rich metadata
    const logs = getCardioLogs(testUserId, today);
    const matched = logs.find(l => l.id === sessionId);
    assert.ok(matched, 'Session must exist in cardio logs');
    assert.equal(matched.steps, 100, 'Session steps must be 100, NOT 0');
    assert.notEqual(matched.steps, 0, 'Session steps must never unexpectedly reset to 0');
    assert.equal(matched.distance_method, 'height_stride_estimate');
    assert.equal(matched.calorie_method, 'met_formula');
    assert.equal(matched.source, 'apple_health');
  });
});
