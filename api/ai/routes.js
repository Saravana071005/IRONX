/**
 * Authenticated HTTP Route Handlers for IRONX AI Fitness Coach
 *
 * Every endpoint requires a valid session (`readSession(req)`) and strictly
 * scopes database operations to `user.id`.
 */
import { getClaudeConfig } from './claudeService.js';
import {
  handleGetStatus,
  handleUpdateConsent,
  handleDailyRecommendation,
  handleCoachChat,
  handleApproveProposal,
  handleRejectProposal,
  handleAddMedication,
  handleDeleteMedication,
  handleClearHistory,
  handleSaveRecoveryCheckin
} from './coachController.js';

export function aiCoachRoutes({ json, readBody, readSession, getUserById, readStateFn, writeStateFn, getClaudeClient = null }) {
  const requireUser = (req, res) => {
    const user = readSession(req);
    if (!user) {
      json(res, 401, { error: 'not signed in' });
      return null;
    }
    return user;
  };

  const handleErr = (res, err) => {
    if (err?.classified) {
      const c = err.classified;
      return json(res, c.httpStatus || 503, {
        ok: false,
        error: c.code,
        message: c.message,
        ...(c.retryAfterSec ? { retryAfterSec: c.retryAfterSec } : {})
      });
    }
    const status = err?.statusCode || 500;
    return json(res, status, {
      ok: false,
      error: err?.code || 'ai_coach_error',
      message: err?.message || 'Unexpected AI Coach error'
    });
  };

  return {
    'GET /api/ai-coach/health': async (req, res) => {
      const cfg = getClaudeConfig();
      json(res, 200, {
        ok: true,
        service: 'IRONX AI Fitness Coach',
        provider: cfg.provider,
        configured: cfg.configured,
        modelConfigured: cfg.hasModelOverride,
        model: cfg.model,
        timeoutMs: cfg.timeoutMs,
        status: cfg.configured ? 'ready' : 'unconfigured'
      });
    },

    'GET /api/ai-coach/status': async (req, res) => {
      const user = requireUser(req, res);
      if (!user) return;
      try {
        const result = await handleGetStatus({ user });
        json(res, 200, result);
      } catch (err) {
        handleErr(res, err);
      }
    },

    'PUT /api/ai-coach/consent': async (req, res) => {
      const user = requireUser(req, res);
      if (!user) return;
      try {
        const body = await readBody(req);
        const result = await handleUpdateConsent({ user, body });
        json(res, 200, result);
      } catch (err) {
        handleErr(res, err);
      }
    },

    'POST /api/ai-coach/daily-recommendation': async (req, res) => {
      const user = requireUser(req, res);
      if (!user) return;
      try {
        const body = await readBody(req);
        const result = await handleDailyRecommendation({
          user,
          body,
          userResolver: getUserById,
          claudeClient: getClaudeClient ? getClaudeClient() : null
        });
        if (result.consentRequired) {
          return json(res, 403, result);
        }
        json(res, 200, result);
      } catch (err) {
        handleErr(res, err);
      }
    },

    'POST /api/ai-coach/chat': async (req, res) => {
      const user = requireUser(req, res);
      if (!user) return;
      try {
        const body = await readBody(req);
        const result = await handleCoachChat({
          user,
          body,
          userResolver: getUserById,
          claudeClient: getClaudeClient ? getClaudeClient() : null
        });
        if (result.consentRequired) {
          return json(res, 403, result);
        }
        json(res, 200, result);
      } catch (err) {
        handleErr(res, err);
      }
    },

    'POST /api/ai-coach/proposals/approve': async (req, res) => {
      const user = requireUser(req, res);
      if (!user) return;
      try {
        const body = await readBody(req);
        const result = await handleApproveProposal({ user, body, readStateFn, writeStateFn });
        json(res, 200, result);
      } catch (err) {
        handleErr(res, err);
      }
    },

    'POST /api/ai-coach/proposals/reject': async (req, res) => {
      const user = requireUser(req, res);
      if (!user) return;
      try {
        const body = await readBody(req);
        const result = await handleRejectProposal({ user, body });
        json(res, 200, result);
      } catch (err) {
        handleErr(res, err);
      }
    },

    'POST /api/ai-coach/medications': async (req, res) => {
      const user = requireUser(req, res);
      if (!user) return;
      try {
        const body = await readBody(req);
        const result = await handleAddMedication({ user, body });
        json(res, 201, result);
      } catch (err) {
        handleErr(res, err);
      }
    },

    'POST /api/ai-coach/medications/delete': async (req, res) => {
      const user = requireUser(req, res);
      if (!user) return;
      try {
        const body = await readBody(req);
        const result = await handleDeleteMedication({ user, body });
        json(res, 200, result);
      } catch (err) {
        handleErr(res, err);
      }
    },

    'DELETE /api/ai-coach/history': async (req, res) => {
      const user = requireUser(req, res);
      if (!user) return;
      try {
        const result = await handleClearHistory({ user });
        json(res, 200, result);
      } catch (err) {
        handleErr(res, err);
      }
    },

    'POST /api/ai-coach/recovery-checkin': async (req, res) => {
      const user = requireUser(req, res);
      if (!user) return;
      try {
        const body = await readBody(req);
        const result = await handleSaveRecoveryCheckin({ user, body });
        json(res, 200, result);
      } catch (err) {
        handleErr(res, err);
      }
    }
  };
}
