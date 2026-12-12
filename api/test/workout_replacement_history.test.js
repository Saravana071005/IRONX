import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import handleRequest, { db, makeSession } from '../server.js';

describe('Smart Exercise Replacement Backend Persistence & Isolation', () => {
  let server;
  let baseUrl;
  let userToken;
  let testUser;

  before(async () => {
    testUser = {
      id: 'usr_replace_test_' + Date.now(),
      name: 'Replacement Tester',
      email: 'replace@ironx.test',
      sessionVersion: 0
    };
    db.users = db.users || [];
    db.users.push(testUser);
    userToken = makeSession(testUser);

    server = http.createServer(handleRequest);
    await new Promise(resolve => {
      server.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
  });

  it('persists session replacement metadata in /api/workout/active without altering workoutTemplates', async () => {
    const initialState = {
      workoutTemplates: [
        {
          id: 'tpl_monday_sh',
          name: 'Monday Shoulder',
          exercises: [{ id: '0310', name: 'dumbbell front raise', sets: 3, reps: 12, weight: 10 }]
        }
      ],
      weeklySchedule: { 1: 'tpl_monday_sh' },
      workouts: []
    };

    const putStateRes = await fetch(`${baseUrl}/api/data`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`
      },
      body: JSON.stringify({ state: initialState })
    });
    assert.equal(putStateRes.status, 200);

    const activeWithReplacement = {
      id: 'w_active_rep_01',
      routineId: 'tpl_monday_sh',
      name: 'Monday Shoulder',
      d: '2026-12-12',
      start: Date.now(),
      cur: 0,
      unavailableEquipment: ['Dumbbells'],
      entries: [
        {
          id: '0041',
          exerciseId: '0041',
          name: 'barbell front raise',
          plannedExerciseId: '0310',
          plannedExerciseName: 'dumbbell front raise',
          replacedFrom: { id: '0310', name: 'dumbbell front raise', at: Date.now() },
          sets: [{ w: 20, r: 12, done: true }]
        }
      ]
    };

    const putActive = await fetch(`${baseUrl}/api/workout/active`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`
      },
      body: JSON.stringify({ active: activeWithReplacement })
    });
    assert.equal(putActive.status, 200);

    const getActive = await fetch(`${baseUrl}/api/workout/active`, {
      headers: { Authorization: `Bearer ${userToken}` }
    });
    assert.equal(getActive.status, 200);
    const activeData = await getActive.json();
    assert.equal(activeData.active.entries[0].id, '0041');
    assert.equal(activeData.active.entries[0].plannedExerciseId, '0310');
    assert.equal(activeData.active.entries[0].plannedExerciseName, 'dumbbell front raise');
    assert.deepEqual(activeData.active.unavailableEquipment, ['Dumbbells']);

    // Verify GET /api/data retains original workoutTemplates untouched
    const getState = await fetch(`${baseUrl}/api/data`, {
      headers: { Authorization: `Bearer ${userToken}` }
    });
    const stateData = await getState.json();
    assert.equal(stateData.state.workoutTemplates[0].exercises[0].id, '0310');
  });

  it('records both planned and performed exercise fields in completed workouts and /api/muscle-history', async () => {
    const completedState = {
      workoutTemplates: [
        {
          id: 'tpl_monday_sh',
          name: 'Monday Shoulder',
          exercises: [{ id: '0310', name: 'dumbbell front raise', sets: 3, reps: 12, weight: 10 }]
        }
      ],
      workouts: [
        {
          id: 'w_done_rep_01',
          routineId: 'tpl_monday_sh',
          name: 'Monday Shoulder',
          d: '2026-12-12',
          start: Date.now() - 1800000,
          end: Date.now(),
          completed: true,
          entries: [
            {
              id: '0041',
              exerciseId: '0041',
              name: 'barbell front raise',
              plannedExerciseId: '0310',
              plannedExerciseName: 'dumbbell front raise',
              wasReplaced: true,
              primaryMuscles: ['deltoids'],
              secondaryMuscles: ['trapezius'],
              sets: [{ w: 20, r: 12, done: true }]
            }
          ]
        }
      ],
      active: null
    };

    const putRes = await fetch(`${baseUrl}/api/data`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`
      },
      body: JSON.stringify({ state: completedState })
    });
    assert.equal(putRes.status, 200);

    const histRes = await fetch(`${baseUrl}/api/muscle-history?date=2026-12-12`, {
      headers: { Authorization: `Bearer ${userToken}` }
    });
    assert.equal(histRes.status, 200);
    const histData = await histRes.json();
    assert.equal(histData.ok, true);
    assert.equal(histData.history.length, 1);
    assert.equal(histData.history[0].exerciseId, '0041');
    assert.equal(histData.history[0].exerciseName, 'barbell front raise');
    assert.equal(histData.history[0].plannedExerciseId, '0310');
    assert.equal(histData.history[0].plannedExerciseName, 'dumbbell front raise');
    assert.equal(histData.history[0].wasReplaced, true);

    // Resetting workout rebuilds fresh active session from original untouched template (0310, not 0041)
    const resetRes = await fetch(`${baseUrl}/api/workout/reset`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userToken}`
      },
      body: JSON.stringify({ workoutId: 'w_done_rep_01' })
    });
    assert.equal(resetRes.status, 200);
    const resetBody = await resetRes.json();
    assert.equal(resetBody.ok, true);
    assert.equal(resetBody.active.entries[0].id, '0310');
  });
});
