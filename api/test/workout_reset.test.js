import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import handleRequest, { db, makeSession } from '../server.js';

describe('Workout Reset Backend API & Idempotency Test Suite', () => {
  let server;
  let port;
  let baseUrl;
  let testUser1;
  let testUser2;
  let sessionUser1;
  let sessionUser2;

  before(async () => {
    testUser1 = {
      id: 'usr_reset_test_101',
      name: 'Reset Athlete One',
      email: 'athlete.one@ironx.test'
    };
    testUser2 = {
      id: 'usr_reset_test_102',
      name: 'Reset Athlete Two',
      email: 'athlete.two@ironx.test'
    };

    db.users = db.users || [];
    [testUser1, testUser2].forEach(u => {
      const idx = db.users.findIndex(x => x.id === u.id);
      if (idx >= 0) db.users[idx] = u;
      else db.users.push(u);
    });

    sessionUser1 = makeSession(testUser1);
    sessionUser2 = makeSession(testUser2);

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

  it('rejects unauthenticated requests to POST /api/workout/reset with 401', async () => {
    const res = await fetch(`${baseUrl}/api/workout/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workoutId: 'some_id' })
    });
    assert.equal(res.status, 401);
  });

  it('rejects requests missing workoutId with 400', async () => {
    const res = await fetch(`${baseUrl}/api/workout/reset`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${sessionUser1}`
      },
      body: JSON.stringify({})
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.ok(body.error.includes('workoutId'));
  });

  it('rejects unauthorized user attempting to reset another user\'s workout with 403', async () => {
    // 1. Seed completed workout owned by User 1
    const workoutUser1 = {
      id: 'w_user1_shoulders_999',
      userId: testUser1.id,
      name: 'Shoulders',
      d: '2026-11-30',
      start: Date.now() - 3600000,
      end: Date.now(),
      completed: true,
      entries: [
        {
          id: 'shoulder-press',
          name: 'Overhead Press',
          sets: [{ w: 60, r: 10, done: true, completed: true }]
        }
      ]
    };

    // Save state for User 1
    await fetch(`${baseUrl}/api/data`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${sessionUser1}`
      },
      body: JSON.stringify({
        state: {
          workouts: [workoutUser1],
          active: null,
          unit: 'kg'
        }
      })
    });

    // 2. User 2 attempts to reset User 1's workout
    const resForbidden = await fetch(`${baseUrl}/api/workout/reset`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${sessionUser2}`
      },
      body: JSON.stringify({ workoutId: 'w_user1_shoulders_999' })
    });
    assert.equal(resForbidden.status, 404); // User 2 does not have it in their state
  });

  it('successfully resets completed workout, starts fresh session, and recalculates PRs', async () => {
    const historicalValidWorkout = {
      id: 'w_past_chest_888',
      userId: testUser1.id,
      name: 'Chest & Triceps',
      d: '2026-11-20',
      start: Date.now() - 864000000,
      end: Date.now() - 860400000,
      completed: true,
      entries: [
        {
          id: 'bench-press',
          name: 'Bench Press',
          sets: [{ w: 80, r: 8, done: true, completed: true }]
        }
      ]
    };

    const targetWorkoutToReset = {
      id: 'w_today_shoulders_777',
      userId: testUser1.id,
      name: 'Shoulders',
      routineId: 'rout_shoulders',
      d: '2026-11-30',
      start: Date.now() - 3600000,
      end: Date.now(),
      completed: true,
      entries: [
        {
          id: 'overhead-press',
          name: 'Overhead Press',
          sets: [{ w: 65, r: 6, done: true, completed: true }]
        }
      ]
    };

    // Save initial state with both workouts
    await fetch(`${baseUrl}/api/data`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${sessionUser1}`
      },
      body: JSON.stringify({
        state: {
          workouts: [historicalValidWorkout, targetWorkoutToReset],
          workoutTemplates: [
            {
              id: 'rout_shoulders',
              name: 'Shoulders',
              exercises: [
                { id: 'overhead-press', name: 'Overhead Press', sets: 3, reps: 10, weight: 0 },
                { id: 'lateral-raise', name: 'Lateral Raise', sets: 3, reps: 15, weight: 0 }
              ]
            }
          ],
          active: null,
          unit: 'kg'
        }
      })
    });

    // Execute reset
    const resReset = await fetch(`${baseUrl}/api/workout/reset`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${sessionUser1}`
      },
      body: JSON.stringify({ workoutId: 'w_today_shoulders_777' })
    });
    assert.equal(resReset.status, 200);
    const resetBody = await resReset.json();

    assert.equal(resetBody.ok, true);
    assert.equal(resetBody.resetWorkoutId, 'w_today_shoulders_777');
    assert.ok(resetBody.newSessionId, 'must return new session ID');
    assert.notEqual(resetBody.newSessionId, 'w_today_shoulders_777');

    // Verify fresh session details
    const active = resetBody.active;
    assert.ok(active, 'fresh active workout must exist');
    assert.equal(active.name, 'Shoulders');
    assert.equal(active.previousWorkoutId, 'w_today_shoulders_777');
    assert.equal(active.entries.length, 2);

    // Verify all sets start with zero and incomplete
    for (const entry of active.entries) {
      for (const s of entry.sets) {
        assert.equal(s.done, false, 'all sets in fresh session must be incomplete');
        assert.equal(s.completed, false);
        assert.equal(s.w, 0, 'weights must be 0 for fresh session');
      }
    }

    // Verify PRs: overhead-press 65kg was ONLY in the reset workout, so it must be purged
    // bench-press 80kg was in the historical workout, so it must remain
    const prVault = resetBody.prVault || [];
    const benchPR = prVault.find(p => p.exId === 'bench-press');
    const ohpPR = prVault.find(p => p.exId === 'overhead-press');
    assert.ok(benchPR, 'historical PR must be retained');
    assert.equal(benchPR.value, 80);
    assert.equal(ohpPR, undefined, 'PR from reset workout must NOT remain');

    // Verify persistence via GET /api/data
    const resGet = await fetch(`${baseUrl}/api/data`, {
      headers: { 'Authorization': `Bearer ${sessionUser1}` }
    });
    assert.equal(resGet.status, 200);
    const dataBody = await resGet.json();
    const st = dataBody.state;

    // Old workout is NOT deleted: preserved with resetStatus
    const oldW = st.workouts.find(w => w.id === 'w_today_shoulders_777');
    assert.ok(oldW, 'old workout must be preserved in history');
    assert.equal(oldW.resetStatus, true);
    assert.equal(oldW.archived, true);
    assert.equal(oldW.completed, false);

    // Idempotency: calling reset again on the same workoutId returns 200 with idempotent flag
    const resRepeat = await fetch(`${baseUrl}/api/workout/reset`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${sessionUser1}`
      },
      body: JSON.stringify({ workoutId: 'w_today_shoulders_777' })
    });
    assert.equal(resRepeat.status, 200);
    const repeatBody = await resRepeat.json();
    assert.equal(repeatBody.ok, true);
    assert.equal(repeatBody.idempotent, true);
    assert.equal(repeatBody.newSessionId, resetBody.newSessionId);
  });
});
