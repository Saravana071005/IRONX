import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import handleRequest from '../server.js';
import {
  saveAiWorkoutSession,
  getAiWorkoutHistory,
  deleteAiWorkoutSession
} from '../nutrition/db.js';

function createMockReqRes(method, url, bodyObj = null) {
  const req = new http.IncomingMessage(null);
  req.method = method;
  req.url = url;
  req.headers = { host: 'localhost:3000' };
  if (bodyObj) {
    req.push(JSON.stringify(bodyObj));
  }
  req.push(null);

  let statusCode = 200;
  let body = '';
  const res = {
    writeHead(code) { statusCode = code; },
    setHeader() {},
    end(data) { if (data) body += data; },
    get statusCode() { return statusCode; },
    get body() { return body; }
  };
  return { req, res };
}

test('AI Workout endpoints enforce authentication (401 without session cookie)', async () => {
  for (const [method, path] of [
    ['GET', '/api/ai-workouts/history'],
    ['POST', '/api/ai-workouts/save'],
    ['POST', '/api/ai-workouts/delete']
  ]) {
    const { req, res } = createMockReqRes(method, path, method === 'POST' ? { id: 'x' } : null);
    await handleRequest(req, res);
    assert.equal(res.statusCode, 401, `${method} ${path} should return 401 when unauthenticated`);
  }
});

test('AI Workout DB persistence stores audit counts, prevents duplicate saves & enforces user scoping', () => {
  const u1 = 'usr_ai_db_1_' + Date.now();
  const u2 = 'usr_ai_db_2_' + Date.now();
  const sid = 'aiw_' + Date.now();

  const saved = saveAiWorkoutSession({
    id: sid,
    user_id: u1,
    exercise_id: 'squats',
    exercise_name: 'Squats',
    mode: 'reps',
    date: '2026-12-01',
    start_time: '2026-12-01T10:00:00.000Z',
    end_time: '2026-12-01T10:06:00.000Z',
    total_duration_sec: 360,
    set_count: 4,
    target_sets: 4,
    target_reps_per_set: 12,
    sets: [
      { setNumber: 1, targetReps: 12, aiCountedReps: 12, manualAdjustedReps: 0, completedReps: 12 },
      { setNumber: 2, targetReps: 12, aiCountedReps: 11, manualAdjustedReps: 1, completedReps: 12 }
    ],
    ai_counted_reps: 47,
    manual_adjusted_reps: 1,
    total_completed_reps: 48,
    tracking_quality: { avg_confidence: 0.91, total_frames: 720, avg_fps: 28.4 },
    status: 'completed'
  });

  assert.ok(saved);
  assert.equal(saved.ai_counted_reps, 47);
  assert.equal(saved.manual_adjusted_reps, 1);
  assert.equal(saved.total_completed_reps, 48);
  assert.equal(saved.sets.length, 2);

  // Duplicate save with same id stays single record (idempotent)
  saveAiWorkoutSession({
    id: sid,
    user_id: u1,
    exercise_id: 'squats',
    exercise_name: 'Squats',
    mode: 'reps',
    date: '2026-12-01',
    start_time: '2026-12-01T10:00:00.000Z',
    end_time: '2026-12-01T10:06:00.000Z',
    total_duration_sec: 360,
    set_count: 4,
    target_sets: 4,
    target_reps_per_set: 12,
    sets: saved.sets,
    ai_counted_reps: 47,
    manual_adjusted_reps: 1,
    total_completed_reps: 48,
    tracking_quality: saved.tracking_quality,
    status: 'completed'
  });
  assert.equal(getAiWorkoutHistory(u1, 10).length, 1);

  // Strict cross-user isolation
  assert.equal(getAiWorkoutHistory(u2, 10).length, 0);
  const hijack = saveAiWorkoutSession({
    id: sid,
    user_id: u2,
    exercise_id: 'squats',
    exercise_name: 'Squats',
    date: '2026-12-01',
    start_time: '2026-12-01T10:00:00.000Z',
    end_time: '2026-12-01T10:06:00.000Z'
  });
  assert.equal(hijack, null);
  assert.equal(deleteAiWorkoutSession(sid, u2), false);
  assert.equal(deleteAiWorkoutSession(sid, u1), true);
  assert.equal(getAiWorkoutHistory(u1, 10).length, 0);
});
