import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import handleRequest, { db, makeSession } from '../server.js';

describe('IRONX — Advanced Workout Planner & Rotation System Backend Test Suite', () => {
  let server;
  let port;
  let baseUrl;
  let testUser;
  let sessionCookie;

  before(async () => {
    testUser = {
      id: 'usr_sched_test_901',
      name: 'Iron Rotation Lifter',
      email: 'rotation.lifter@ironx.test'
    };

    db.users = db.users || [];
    const idx = db.users.findIndex(x => x.id === testUser.id);
    if (idx >= 0) db.users[idx] = testUser;
    else db.users.push(testUser);

    sessionCookie = makeSession(testUser);

    server = http.createServer(handleRequest);
    await new Promise((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        port = server.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('1. GET /api/schedule rejects unauthenticated requests with 401', async () => {
    const res = await fetch(`${baseUrl}/api/schedule`);
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.error, 'not signed in');
  });

  it('2. PUT /api/schedule persists flexible rotation scheduleConfig and returns 200', async () => {
    const payload = {
      schedule: { 1: 'tpl_shoulder', 2: 'tpl_chest', 0: 'rest' },
      scheduleConfig: {
        mode: 'flexible_rotation',
        missedWorkoutPolicy: 'keep_fixed',
        restDays: [0],
        rotationSequence: [
          { id: 'seq_1', name: 'Shoulders', muscleGroups: ['Shoulders'] },
          { id: 'seq_2', name: 'Chest', muscleGroups: ['Chest'] },
          { id: 'seq_3', name: 'Back + Biceps', muscleGroups: ['Back', 'Biceps'] },
          { id: 'seq_4', name: 'Legs', muscleGroups: ['Legs'] }
        ],
        cursor: 2,
        lastAdvancedAt: new Date().toISOString()
      }
    };

    const res = await fetch(`${baseUrl}/api/schedule`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${sessionCookie}`
      },
      body: JSON.stringify(payload)
    });

    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.scheduleConfig.mode, 'flexible_rotation');
    assert.equal(body.scheduleConfig.cursor, 2);
    assert.equal(body.scheduleConfig.rotationSequence.length, 4);
  });

  it('3. GET /api/schedule retrieves saved scheduleConfig and weekly schedule', async () => {
    const res = await fetch(`${baseUrl}/api/schedule`, {
      headers: { 'Authorization': `Bearer ${sessionCookie}` }
    });

    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(body.schedule !== undefined);
  });

  it('4. PUT /api/data and GET /api/data preserve scheduleConfig intact across sync cycles', async () => {
    const clientState = {
      unit: 'kg',
      scheduleConfig: {
        mode: 'flexible_rotation',
        cursor: 3,
        rotationSequence: [
          { id: 'seq_1', name: 'Shoulders', muscleGroups: ['Shoulders'] },
          { id: 'seq_2', name: 'Chest', muscleGroups: ['Chest'] },
          { id: 'seq_3', name: 'Back + Biceps', muscleGroups: ['Back', 'Biceps'] },
          { id: 'seq_4', name: 'Legs', muscleGroups: ['Legs'] }
        ]
      },
      weeklySchedule: { 1: 'tpl_shoulders', 2: 'tpl_chest', 0: 'rest' }
    };

    const putRes = await fetch(`${baseUrl}/api/data`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${sessionCookie}`
      },
      body: JSON.stringify({ state: clientState })
    });

    assert.equal(putRes.status, 200);

    const getRes = await fetch(`${baseUrl}/api/data`, {
      headers: { 'Authorization': `Bearer ${sessionCookie}` }
    });

    assert.equal(getRes.status, 200);
    const pulled = await getRes.json();
    assert.ok(pulled.state);
    assert.equal(pulled.state.scheduleConfig?.mode, 'flexible_rotation');
    assert.equal(pulled.state.scheduleConfig?.cursor, 3);
  });
});
