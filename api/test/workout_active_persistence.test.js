import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import handleRequest, { db, makeSession } from '../server.js';

describe('Workout Active Session Cloud Persistence & Recovery Test Suite', () => {
  let server;
  let port;
  let baseUrl;
  let testUser;
  let testSession;

  before(async () => {
    testUser = {
      id: 'usr_active_sess_test_101',
      name: 'Session Athlete',
      email: 'athlete.session@ironx.test'
    };
    db.users = db.users || [];
    const idx = db.users.findIndex(u => u.id === testUser.id);
    if (idx >= 0) db.users[idx] = testUser;
    else db.users.push(testUser);

    testSession = makeSession(testUser);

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

  it('rejects unauthenticated requests to /api/workout/active with 401', async () => {
    const resGet = await fetch(`${baseUrl}/api/workout/active`);
    assert.equal(resGet.status, 401);

    const resPut = await fetch(`${baseUrl}/api/workout/active`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active: { id: 'test' } })
    });
    assert.equal(resPut.status, 401);

    const resDel = await fetch(`${baseUrl}/api/workout/active`, {
      method: 'DELETE'
    });
    assert.equal(resDel.status, 401);
  });

  it('PUT /api/data preserves active workout session without stripping it', async () => {
    const activeWorkout = {
      id: 'w_test_sess_01',
      name: 'Chest + Triceps',
      d: '2026-11-30',
      start: Date.now() - 1800000,
      cur: 2,
      entries: [
        {
          id: 'bench-press',
          sets: [
            { w: 80, r: 10, done: true },
            { w: 80, r: 9, done: true },
            { w: 80, r: 8, done: true }
          ]
        },
        {
          id: 'incline-db-press',
          sets: [
            { w: 30, r: 10, done: true },
            { w: 30, r: 9, done: true },
            { w: 30, r: 8, done: true }
          ]
        },
        {
          id: 'tricep-pushdown',
          sets: [
            { w: 35, r: 12, done: false },
            { w: 35, r: 12, done: false },
            { w: 35, r: 12, done: false }
          ]
        }
      ]
    };

    const statePayload = {
      state: {
        workouts: [],
        active: activeWorkout,
        unit: 'kg'
      }
    };

    const res = await fetch(`${baseUrl}/api/data`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${testSession}`
      },
      body: JSON.stringify(statePayload)
    });

    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);

    // Verify GET /api/data returns the active session
    const resGet = await fetch(`${baseUrl}/api/data`, {
      headers: { 'Authorization': `Bearer ${testSession}` }
    });
    assert.equal(resGet.status, 200);
    const getData = await resGet.json();
    assert.ok(getData.state, 'state must be returned');
    assert.ok(getData.state.active, 'active workout must NOT be stripped by server');
    assert.equal(getData.state.active.id, 'w_test_sess_01');
    assert.equal(getData.state.active.entries.length, 3);
  });

  it('PUT /api/workout/active updates active workout and GET /api/workout/active retrieves it', async () => {
    const updatedActive = {
      id: 'w_test_sess_01',
      name: 'Chest + Triceps',
      d: '2026-11-30',
      start: Date.now() - 2000000,
      cur: 2,
      entries: [
        {
          id: 'bench-press',
          sets: [{ w: 82.5, r: 10, done: true }]
        },
        {
          id: 'incline-db-press',
          sets: [{ w: 32, r: 10, done: true }]
        },
        {
          id: 'tricep-pushdown',
          sets: [{ w: 35, r: 12, done: true }]
        }
      ]
    };

    const resPut = await fetch(`${baseUrl}/api/workout/active`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${testSession}`
      },
      body: JSON.stringify({ active: updatedActive })
    });

    assert.equal(resPut.status, 200);
    const putBody = await resPut.json();
    assert.equal(putBody.ok, true);
    assert.ok(putBody.updatedAt);

    // Fetch via GET /api/workout/active
    const resGet = await fetch(`${baseUrl}/api/workout/active`, {
      headers: { 'Authorization': `Bearer ${testSession}` }
    });
    assert.equal(resGet.status, 200);
    const getBody = await resGet.json();
    assert.ok(getBody.active, 'active workout must be present');
    assert.equal(getBody.active.entries[0].sets[0].w, 82.5);
    assert.equal(getBody.active.entries[2].sets[0].done, true);
  });

  it('DELETE /api/workout/active clears active workout cleanly upon finish or discard', async () => {
    const resDel = await fetch(`${baseUrl}/api/workout/active`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${testSession}` }
    });

    assert.equal(resDel.status, 200);
    const delBody = await resDel.json();
    assert.equal(delBody.ok, true);
    assert.equal(delBody.cleared, true);

    // Verify GET /api/workout/active returns null
    const resGet = await fetch(`${baseUrl}/api/workout/active`, {
      headers: { 'Authorization': `Bearer ${testSession}` }
    });
    assert.equal(resGet.status, 200);
    const getBody = await resGet.json();
    assert.equal(getBody.active, null, 'active workout must be cleared');
  });
});
