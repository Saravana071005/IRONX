/**
 * User-Scoped Persistence Layer for IRONX AI Fitness Coach
 *
 * Manages SQLite (via nutrition/db.js getDb()) and MongoDB Atlas collections
 * strictly isolated by authenticated userId:
 * - ai_coach_consent (granular per-category consent + preferences)
 * - ai_coach_medications (optional, strictly opt-in user-entered medications)
 * - ai_coach_conversations (compact rolling memory summary + recent messages)
 * - ai_coach_proposals (pending / approved / rejected workout & schedule actions)
 * - ai_coach_daily_briefs (daily AI coaching recommendation cache by date)
 */
import crypto from 'node:crypto';
import { getDb } from '../nutrition/db.js';
import { getMongoDb } from '../db/mongo.js';

let initializedDb = null;

function ensureTables(d) {
  if (!d || initializedDb === d) return;
  d.exec(`
    CREATE TABLE IF NOT EXISTS ai_coach_consent (
      user_id TEXT PRIMARY KEY,
      profile_weight INTEGER NOT NULL DEFAULT 0,
      workout_cardio INTEGER NOT NULL DEFAULT 0,
      nutrition INTEGER NOT NULL DEFAULT 0,
      hydration_recovery INTEGER NOT NULL DEFAULT 0,
      medication INTEGER NOT NULL DEFAULT 0,
      onboarding_completed INTEGER NOT NULL DEFAULT 0,
      preferences_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_coach_medications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      notes TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ai_meds_user ON ai_coach_medications(user_id);

    CREATE TABLE IF NOT EXISTS ai_coach_conversations (
      user_id TEXT PRIMARY KEY,
      memory_summary TEXT NOT NULL DEFAULT '',
      messages_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_coach_proposals (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      action_type TEXT NOT NULL,
      title TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      resolved_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_ai_proposals_user ON ai_coach_proposals(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS ai_coach_daily_briefs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      date TEXT NOT NULL,
      brief_json TEXT NOT NULL,
      model TEXT,
      created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_brief_user_date ON ai_coach_daily_briefs(user_id, date);
  `);
  initializedDb = d;
}

function safeJson(str, fallback) {
  if (!str) return fallback;
  try { return JSON.parse(str); } catch { return fallback; }
}

export function defaultConsent(userId) {
  return {
    userId,
    profileWeight: false,
    workoutCardio: false,
    nutrition: false,
    hydrationRecovery: false,
    medication: false,
    onboardingCompleted: false,
    preferences: {
      cardioPreference: 'either', // 'indoor' | 'outdoor' | 'either'
      difficultyPreference: 'auto',
      notes: ''
    },
    updatedAt: null
  };
}

export async function getAiConsent(userId) {
  if (!userId) return defaultConsent(null);
  const d = getDb();
  ensureTables(d);

  if (process.env.MONGODB_URI) {
    try {
      const mongo = await getMongoDb();
      if (mongo) {
        const doc = await mongo.collection('ai_coach_consent').findOne({ userId });
        if (doc) {
          const clean = {
            userId,
            profileWeight: Boolean(doc.profileWeight),
            workoutCardio: Boolean(doc.workoutCardio),
            nutrition: Boolean(doc.nutrition),
            hydrationRecovery: Boolean(doc.hydrationRecovery),
            medication: Boolean(doc.medication),
            onboardingCompleted: Boolean(doc.onboardingCompleted),
            preferences: { ...defaultConsent(userId).preferences, ...(doc.preferences || {}) },
            updatedAt: doc.updatedAt || null
          };
          saveAiConsentLocalOnly(d, userId, clean);
          return clean;
        }
      }
    } catch {}
  }

  const row = d.prepare('SELECT * FROM ai_coach_consent WHERE user_id = ?').get(userId);
  if (!row) return defaultConsent(userId);
  return {
    userId,
    profileWeight: Boolean(row.profile_weight),
    workoutCardio: Boolean(row.workout_cardio),
    nutrition: Boolean(row.nutrition),
    hydrationRecovery: Boolean(row.hydration_recovery),
    medication: Boolean(row.medication),
    onboardingCompleted: Boolean(row.onboarding_completed),
    preferences: { ...defaultConsent(userId).preferences, ...safeJson(row.preferences_json, {}) },
    updatedAt: row.updated_at || null
  };
}

function saveAiConsentLocalOnly(d, userId, clean) {
  d.prepare(`
    INSERT INTO ai_coach_consent (
      user_id, profile_weight, workout_cardio, nutrition, hydration_recovery,
      medication, onboarding_completed, preferences_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      profile_weight = excluded.profile_weight,
      workout_cardio = excluded.workout_cardio,
      nutrition = excluded.nutrition,
      hydration_recovery = excluded.hydration_recovery,
      medication = excluded.medication,
      onboarding_completed = excluded.onboarding_completed,
      preferences_json = excluded.preferences_json,
      updated_at = excluded.updated_at
  `).run(
    userId,
    clean.profileWeight ? 1 : 0,
    clean.workoutCardio ? 1 : 0,
    clean.nutrition ? 1 : 0,
    clean.hydrationRecovery ? 1 : 0,
    clean.medication ? 1 : 0,
    clean.onboardingCompleted ? 1 : 0,
    JSON.stringify(clean.preferences || {}),
    clean.updatedAt || new Date().toISOString()
  );
}

export async function saveAiConsent(userId, patch = {}) {
  if (!userId) throw new Error('User ID required');
  const d = getDb();
  ensureTables(d);

  const cur = await getAiConsent(userId);
  const next = {
    userId,
    profileWeight: patch.profileWeight !== undefined ? Boolean(patch.profileWeight) : cur.profileWeight,
    workoutCardio: patch.workoutCardio !== undefined ? Boolean(patch.workoutCardio) : cur.workoutCardio,
    nutrition: patch.nutrition !== undefined ? Boolean(patch.nutrition) : cur.nutrition,
    hydrationRecovery: patch.hydrationRecovery !== undefined ? Boolean(patch.hydrationRecovery) : cur.hydrationRecovery,
    medication: patch.medication !== undefined ? Boolean(patch.medication) : cur.medication,
    onboardingCompleted: patch.onboardingCompleted !== undefined ? Boolean(patch.onboardingCompleted) : cur.onboardingCompleted,
    preferences: {
      ...(cur.preferences || {}),
      ...(patch.preferences && typeof patch.preferences === 'object' ? patch.preferences : {})
    },
    updatedAt: new Date().toISOString()
  };

  saveAiConsentLocalOnly(d, userId, next);

  if (process.env.MONGODB_URI) {
    try {
      const mongo = await getMongoDb();
      if (mongo) {
        await mongo.collection('ai_coach_consent').updateOne(
          { userId },
          { $set: next },
          { upsert: true }
        );
      }
    } catch (err) {
      console.error('Mongo save ai_coach_consent error:', err.message);
    }
  }

  return next;
}

/* ---------- Optional Medication Records (Consent-Protected) ---------- */
export async function getUserMedications(userId, consent = null) {
  if (!userId) return [];
  const effectiveConsent = consent || (await getAiConsent(userId));
  if (!effectiveConsent?.medication) return [];

  const d = getDb();
  ensureTables(d);

  if (process.env.MONGODB_URI) {
    try {
      const mongo = await getMongoDb();
      if (mongo) {
        const docs = await mongo.collection('ai_coach_medications')
          .find({ userId })
          .sort({ updatedAt: -1 })
          .toArray();
        if (docs && docs.length > 0) {
          return docs.map(({ _id, ...rest }) => rest);
        }
      }
    } catch {}
  }

  return d.prepare('SELECT id, user_id AS userId, name, notes, updated_at AS updatedAt FROM ai_coach_medications WHERE user_id = ? ORDER BY updated_at DESC').all(userId);
}

export async function addUserMedication(userId, { name, notes = '' }) {
  if (!userId) throw new Error('User ID required');
  const consent = await getAiConsent(userId);
  if (!consent?.medication) {
    throw Object.assign(new Error('Medication data consent must be enabled first'), { statusCode: 403 });
  }
  const cleanName = String(name || '').trim().slice(0, 120);
  if (!cleanName) throw Object.assign(new Error('Medication name is required'), { statusCode: 400 });

  const cleanNotes = String(notes || '').trim().slice(0, 300);
  const item = {
    id: 'med_' + crypto.randomBytes(8).toString('hex'),
    userId,
    name: cleanName,
    notes: cleanNotes,
    updatedAt: new Date().toISOString()
  };

  const d = getDb();
  ensureTables(d);
  d.prepare('INSERT INTO ai_coach_medications (id, user_id, name, notes, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(item.id, userId, item.name, item.notes, item.updatedAt);

  if (process.env.MONGODB_URI) {
    try {
      const mongo = await getMongoDb();
      if (mongo) {
        await mongo.collection('ai_coach_medications').insertOne({ ...item });
      }
    } catch {}
  }
  return item;
}

export async function deleteUserMedication(userId, medId) {
  if (!userId || !medId) return false;
  const d = getDb();
  ensureTables(d);
  const res = d.prepare('DELETE FROM ai_coach_medications WHERE id = ? AND user_id = ?').run(medId, userId);

  if (process.env.MONGODB_URI) {
    try {
      const mongo = await getMongoDb();
      if (mongo) {
        await mongo.collection('ai_coach_medications').deleteOne({ id: medId, userId });
      }
    } catch {}
  }
  return res.changes > 0;
}

/* ---------- Compact AI Conversation Memory ---------- */
export async function getAiConversation(userId) {
  if (!userId) return { memorySummary: '', messages: [], updatedAt: null };
  const d = getDb();
  ensureTables(d);

  if (process.env.MONGODB_URI) {
    try {
      const mongo = await getMongoDb();
      if (mongo) {
        const doc = await mongo.collection('ai_coach_conversations').findOne({ userId });
        if (doc) {
          const clean = {
            memorySummary: String(doc.memorySummary || ''),
            messages: Array.isArray(doc.messages) ? doc.messages.slice(-30) : [],
            updatedAt: doc.updatedAt || null
          };
          d.prepare(`
            INSERT INTO ai_coach_conversations (user_id, memory_summary, messages_json, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(user_id) DO UPDATE SET
              memory_summary = excluded.memory_summary,
              messages_json = excluded.messages_json,
              updated_at = excluded.updated_at
          `).run(userId, clean.memorySummary, JSON.stringify(clean.messages), clean.updatedAt || new Date().toISOString());
          return clean;
        }
      }
    } catch {}
  }

  const row = d.prepare('SELECT * FROM ai_coach_conversations WHERE user_id = ?').get(userId);
  if (!row) return { memorySummary: '', messages: [], updatedAt: null };
  return {
    memorySummary: String(row.memory_summary || ''),
    messages: safeJson(row.messages_json, []).slice(-30),
    updatedAt: row.updated_at || null
  };
}

function buildCompactMemorySummary(existingSummary, droppedMessages) {
  const highlights = [];
  for (const m of droppedMessages) {
    if (!m || !m.content) continue;
    const prefix = m.role === 'user' ? 'User asked' : 'Coach advised';
    const compact = String(m.content).replace(/\s+/g, ' ').trim().slice(0, 140);
    if (compact) highlights.push(`${prefix}: ${compact}`);
  }
  const combined = [existingSummary, ...highlights].filter(Boolean).join(' | ');
  // Keep summary tightly bounded (max 900 chars) so token usage stays predictable
  return combined.length > 900 ? combined.slice(-900) : combined;
}

export async function appendAiConversationTurns(userId, newTurns = []) {
  if (!userId) return null;
  const d = getDb();
  ensureTables(d);

  const cur = await getAiConversation(userId);
  const sanitized = newTurns.map(turn => ({
    id: turn.id || ('msg_' + crypto.randomBytes(6).toString('hex')),
    role: turn.role === 'assistant' ? 'assistant' : 'user',
    content: String(turn.content || '').slice(0, 4000),
    structuredGuidance: turn.structuredGuidance || null,
    proposals: Array.isArray(turn.proposals) ? turn.proposals : [],
    recommendedExercises: Array.isArray(turn.recommendedExercises) ? turn.recommendedExercises : [],
    createdAt: turn.createdAt || new Date().toISOString()
  }));

  let messages = [...cur.messages, ...sanitized];
  let memorySummary = cur.memorySummary || '';
  if (messages.length > 24) {
    const overflow = messages.slice(0, messages.length - 24);
    memorySummary = buildCompactMemorySummary(memorySummary, overflow);
    messages = messages.slice(-24);
  }
  const updatedAt = new Date().toISOString();

  d.prepare(`
    INSERT INTO ai_coach_conversations (user_id, memory_summary, messages_json, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      memory_summary = excluded.memory_summary,
      messages_json = excluded.messages_json,
      updated_at = excluded.updated_at
  `).run(userId, memorySummary, JSON.stringify(messages), updatedAt);

  if (process.env.MONGODB_URI) {
    try {
      const mongo = await getMongoDb();
      if (mongo) {
        await mongo.collection('ai_coach_conversations').updateOne(
          { userId },
          { $set: { userId, memorySummary, messages, updatedAt } },
          { upsert: true }
        );
      }
    } catch {}
  }

  return { memorySummary, messages, updatedAt };
}

export async function clearAiConversation(userId) {
  if (!userId) return false;
  const d = getDb();
  ensureTables(d);
  d.prepare('DELETE FROM ai_coach_conversations WHERE user_id = ?').run(userId);

  if (process.env.MONGODB_URI) {
    try {
      const mongo = await getMongoDb();
      if (mongo) {
        await mongo.collection('ai_coach_conversations').deleteOne({ userId });
      }
    } catch {}
  }
  return true;
}

/* ---------- Controlled Proposals & Daily Recommendations ---------- */
export async function createAiProposal(userId, { actionType, title, payload }) {
  if (!userId) throw new Error('User ID required');
  const d = getDb();
  ensureTables(d);
  const item = {
    id: 'prop_' + crypto.randomBytes(8).toString('hex'),
    userId,
    actionType,
    title: String(title || actionType).slice(0, 140),
    payload: payload && typeof payload === 'object' ? payload : {},
    status: 'pending',
    createdAt: new Date().toISOString(),
    resolvedAt: null
  };

  d.prepare(`
    INSERT INTO ai_coach_proposals (id, user_id, action_type, title, payload_json, status, created_at, resolved_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(item.id, userId, item.actionType, item.title, JSON.stringify(item.payload), item.status, item.createdAt, null);

  if (process.env.MONGODB_URI) {
    try {
      const mongo = await getMongoDb();
      if (mongo) {
        await mongo.collection('ai_coach_proposals').insertOne({ ...item });
      }
    } catch {}
  }
  return item;
}

export async function getUserProposals(userId, statusFilter = null) {
  if (!userId) return [];
  const d = getDb();
  ensureTables(d);

  if (process.env.MONGODB_URI) {
    try {
      const mongo = await getMongoDb();
      if (mongo) {
        const q = statusFilter ? { userId, status: statusFilter } : { userId };
        const docs = await mongo.collection('ai_coach_proposals').find(q).sort({ createdAt: -1 }).limit(20).toArray();
        if (docs && docs.length > 0) {
          return docs.map(({ _id, ...rest }) => rest);
        }
      }
    } catch {}
  }

  const rows = statusFilter
    ? d.prepare('SELECT * FROM ai_coach_proposals WHERE user_id = ? AND status = ? ORDER BY created_at DESC LIMIT 20').all(userId, statusFilter)
    : d.prepare('SELECT * FROM ai_coach_proposals WHERE user_id = ? ORDER BY created_at DESC LIMIT 20').all(userId);

  return rows.map(r => ({
    id: r.id,
    userId: r.user_id,
    actionType: r.action_type,
    title: r.title,
    payload: safeJson(r.payload_json, {}),
    status: r.status,
    createdAt: r.created_at,
    resolvedAt: r.resolved_at
  }));
}

export async function getProposalById(userId, proposalId) {
  if (!userId || !proposalId) return null;
  const d = getDb();
  ensureTables(d);

  if (process.env.MONGODB_URI) {
    try {
      const mongo = await getMongoDb();
      if (mongo) {
        const doc = await mongo.collection('ai_coach_proposals').findOne({ id: proposalId, userId });
        if (doc) {
          const { _id, ...rest } = doc;
          return rest;
        }
      }
    } catch {}
  }

  const r = d.prepare('SELECT * FROM ai_coach_proposals WHERE id = ? AND user_id = ?').get(proposalId, userId);
  if (!r) return null;
  return {
    id: r.id,
    userId: r.user_id,
    actionType: r.action_type,
    title: r.title,
    payload: safeJson(r.payload_json, {}),
    status: r.status,
    createdAt: r.created_at,
    resolvedAt: r.resolved_at
  };
}

export async function updateProposalStatus(userId, proposalId, status) {
  const now = new Date().toISOString();
  const d = getDb();
  ensureTables(d);
  d.prepare('UPDATE ai_coach_proposals SET status = ?, resolved_at = ? WHERE id = ? AND user_id = ?').run(status, now, proposalId, userId);

  if (process.env.MONGODB_URI) {
    try {
      const mongo = await getMongoDb();
      if (mongo) {
        await mongo.collection('ai_coach_proposals').updateOne(
          { id: proposalId, userId },
          { $set: { status, resolvedAt: now } }
        );
      }
    } catch {}
  }
  return getProposalById(userId, proposalId);
}

export async function getDailyBrief(userId, dateStr) {
  if (!userId || !dateStr) return null;
  const d = getDb();
  ensureTables(d);

  if (process.env.MONGODB_URI) {
    try {
      const mongo = await getMongoDb();
      if (mongo) {
        const doc = await mongo.collection('ai_coach_daily_briefs').findOne({ userId, date: dateStr });
        if (doc) {
          const { _id, ...rest } = doc;
          return rest;
        }
      }
    } catch {}
  }

  const r = d.prepare('SELECT * FROM ai_coach_daily_briefs WHERE user_id = ? AND date = ?').get(userId, dateStr);
  if (!r) return null;
  return {
    id: r.id,
    userId: r.user_id,
    date: r.date,
    brief: safeJson(r.brief_json, null),
    model: r.model,
    createdAt: r.created_at
  };
}

export async function saveDailyBrief(userId, dateStr, brief, model) {
  if (!userId || !dateStr || !brief) return null;
  const d = getDb();
  ensureTables(d);
  const item = {
    id: `brief_${userId}_${dateStr}`,
    userId,
    date: dateStr,
    brief,
    model,
    createdAt: new Date().toISOString()
  };

  d.prepare(`
    INSERT INTO ai_coach_daily_briefs (id, user_id, date, brief_json, model, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, date) DO UPDATE SET
      brief_json = excluded.brief_json,
      model = excluded.model,
      created_at = excluded.created_at
  `).run(item.id, userId, dateStr, JSON.stringify(brief), model || '', item.createdAt);

  if (process.env.MONGODB_URI) {
    try {
      const mongo = await getMongoDb();
      if (mongo) {
        await mongo.collection('ai_coach_daily_briefs').updateOne(
          { userId, date: dateStr },
          { $set: item },
          { upsert: true }
        );
      }
    } catch {}
  }
  return item;
}
