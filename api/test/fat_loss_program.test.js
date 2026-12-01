import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import handleRequest from '../server.js';
import {
  getFatLossProgram,
  saveFatLossProgram,
  deleteFatLossProgram,
  saveWeightLog,
  getWeightLogs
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

test('30-Day Fat-Loss Coach API endpoints enforce authentication (401 without session)', async () => {
  for (const [method, path] of [
    ['GET', '/api/fat-loss/program'],
    ['POST', '/api/fat-loss/program'],
    ['POST', '/api/fat-loss/reset']
  ]) {
    const { req, res } = createMockReqRes(method, path, method === 'POST' ? { programStartDate: '2026-12-01' } : null);
    await handleRequest(req, res);
    assert.equal(res.statusCode, 401, `${method} ${path} should return 401 when unauthenticated`);
  }
});

test('Fat-Loss Program DB persistence stores user-scoped plan, checkins, completions & leaves weight_logs intact', () => {
  const u1 = 'usr_fl_1_' + Date.now();
  const u2 = 'usr_fl_2_' + Date.now();

  // Seed existing daily weight log for u1
  saveWeightLog(u1, { date: '2026-12-01', weight_kg: 82.5, notes: 'Existing Morning Log' });

  const saved = saveFatLossProgram(u1, {
    programStartDate: '2026-12-01',
    durationDays: 30,
    startingWeightKg: 82.5,
    onboarding: {
      goal: 'fat_loss',
      level: 'beginner',
      daysPerWeek: 4,
      minutesPerDay: 20,
      profilePermissionGranted: true
    },
    bodyFatEstimate: { rangeLabel: '20–24%', estimatedAt: '2026-12-01', isApproximate: true },
    bodyFatHistory: [{ rangeLabel: '20–24%', estimatedAt: '2026-12-01', isApproximate: true }],
    dailyCheckins: {
      '2026-12-01': { date: '2026-12-01', energy: 'moderate', soreness: 'mild', status: 'feeling_good' }
    },
    completedDays: {
      '2026-12-01': { date: '2026-12-01', exercises: ['Squats', 'Calf Raises'], totalSets: 4, totalReps: 36, durationSec: 600 }
    }
  });

  assert.ok(saved);
  assert.equal(saved.userId, u1);
  assert.equal(saved.startingWeightKg, 82.5);
  assert.equal(saved.onboarding.level, 'beginner');
  assert.equal(saved.bodyFatEstimate.rangeLabel, '20–24%');
  assert.equal(saved.completedDays['2026-12-01'].totalReps, 36);

  // User isolation: u2 sees null
  assert.equal(getFatLossProgram(u2), null);

  // Resetting Fat-Loss program deletes only the coach program and preserves Daily Weight Logs
  const deleted = deleteFatLossProgram(u1);
  assert.equal(deleted, true);
  assert.equal(getFatLossProgram(u1), null);
  const logsAfterReset = getWeightLogs(u1, 10);
  assert.equal(logsAfterReset.length, 1);
  assert.equal(logsAfterReset[0].weight_kg, 82.5);
});
