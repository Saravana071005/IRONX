import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import handleRequest from '../server.js';
import {
  addCardioLog,
  getCardioLogs,
  getCardioHistory,
  updateCardioLog,
  deleteCardioLog
} from '../nutrition/db.js';

function createMockReqRes(method, url) {
  const req = new http.IncomingMessage(null);
  req.method = method;
  req.url = url;
  req.headers = { host: 'localhost:3000' };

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

test('GPS Cardio DB persistence stores coordinates, pauses, active/elapsed timing & enforces user scoping', () => {
  const u1 = 'usr_gps_test_1_' + Date.now();
  const u2 = 'usr_gps_test_2_' + Date.now();
  const date = '2026-12-01';
  const sessionId = 'cardio_gps_' + Date.now();

  const coords = [
    { lat: 13.0800, lng: 80.2700, timestamp: 100000 },
    { lat: 13.0815, lng: 80.2712, timestamp: 120000 },
    { lat: 13.0840, lng: 80.2720, timestamp: 220000, breakBefore: true },
    { lat: 13.0855, lng: 80.2725, timestamp: 240000 }
  ];
  const pauses = [{ start: 125000, end: 215000 }];

  const saved = addCardioLog({
    id: sessionId,
    user_id: u1,
    date,
    activity_type: 'Running',
    duration_min: 15,
    active_duration_sec: 900,
    total_elapsed_sec: 990,
    distance_km: 2.35,
    avg_speed_kmh: 9.4,
    calories_burned: 175,
    start_time: '2026-12-01T06:00:00.000Z',
    end_time: '2026-12-01T06:16:30.000Z',
    distance_method: 'gps_haversine',
    calorie_method: 'met_estimate',
    source: 'gps',
    sync_status: 'synced',
    status: 'completed',
    pauses,
    coordinates: coords,
    notes: 'Park interval run'
  });

  assert.equal(saved.id, sessionId);

  const dayRows = getCardioLogs(u1, date);
  assert.equal(dayRows.length, 1);
  assert.equal(dayRows[0].activity_type, 'Running');
  assert.equal(dayRows[0].distance_km, 2.35);
  assert.equal(dayRows[0].avg_speed_kmh, 9.4);
  assert.equal(dayRows[0].active_duration_sec, 900);
  assert.equal(dayRows[0].total_elapsed_sec, 990);
  assert.equal(dayRows[0].coordinates.length, 4);
  assert.equal(dayRows[0].pauses.length, 1);

  // History ordering & user isolation
  const hist1 = getCardioHistory(u1, 10);
  assert.equal(hist1.length, 1);
  assert.equal(getCardioHistory(u2, 10).length, 0);

  // Idempotent update / duplicate save with same ID does not double-count
  updateCardioLog(sessionId, u1, { notes: 'Updated note', status: 'completed' });
  assert.equal(getCardioLogs(u1, date).length, 1);
  assert.equal(getCardioLogs(u1, date)[0].notes, 'Updated note');

  // Other user cannot overwrite or delete u1's session
  assert.equal(updateCardioLog(sessionId, u2, { notes: 'Tamper' }), null);
  assert.equal(deleteCardioLog(sessionId, u2), false);
  assert.equal(deleteCardioLog(sessionId, u1), true);
  assert.equal(getCardioLogs(u1, date).length, 0);
});

test('Removed /api/healthkit/* endpoints return 404 and /api/nutrition/cardio/history enforces auth', async () => {
  for (const endpoint of ['/api/healthkit/status', '/api/healthkit/sync', '/api/healthkit/steps/today']) {
    const { req, res } = createMockReqRes(endpoint.includes('sync') ? 'POST' : 'GET', endpoint);
    await handleRequest(req, res);
    assert.equal(res.statusCode, 404, `${endpoint} should be 404`);
  }

  const { req, res } = createMockReqRes('GET', '/api/nutrition/cardio/history?limit=10');
  await handleRequest(req, res);
  assert.equal(res.statusCode, 401);
});
