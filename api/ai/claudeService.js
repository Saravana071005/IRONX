/**
 * Dedicated Backend Anthropic Claude AI Service
 *
 * Security & Reliability Guarantees:
 * - Reads ANTHROPIC_API_KEY strictly on the server (never logged or returned).
 * - Uses a single centralized configurable model ID (CLAUDE_MODEL / ANTHROPIC_MODEL).
 * - Enforces per-user sliding-window rate limiting, request timeouts, and safe error classification.
 * - Never returns fake or fabricated success responses when Claude API calls fail.
 */
import Anthropic from '@anthropic-ai/sdk';

const DEFAULT_CLAUDE_MODEL = 'claude-sonnet-4-5';
const DEFAULT_TIMEOUT_MS = 28000;
const MAX_TOOL_ROUNDS = 4;

// In-memory sliding-window rate limiter keyed by authenticated user ID
const rateLimitBuckets = new Map();

export function getClaudeConfig() {
  const apiKey = (process.env.ANTHROPIC_API_KEY || '').trim();
  const explicitModel = (process.env.ANTHROPIC_MODEL || process.env.CLAUDE_MODEL || '').trim();
  const model = explicitModel || DEFAULT_CLAUDE_MODEL;
  const timeoutRaw = Number(process.env.CLAUDE_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(timeoutRaw) && timeoutRaw >= 3000 && timeoutRaw <= 60000
    ? Math.round(timeoutRaw)
    : DEFAULT_TIMEOUT_MS;

  return {
    configured: Boolean(apiKey),
    hasModelOverride: Boolean(explicitModel),
    model,
    timeoutMs,
    provider: 'anthropic'
  };
}

export function clearRateLimitForTests(userId = null) {
  if (userId) rateLimitBuckets.delete(userId);
  else rateLimitBuckets.clear();
}

export function checkAndConsumeAiRateLimit(userId, opts = {}) {
  const uid = String(userId || '').trim();
  if (!uid) return { allowed: false, retryAfterSec: 60 };
  const maxRequests = opts.maxRequests || Number(process.env.AI_COACH_RATE_LIMIT_MAX || 20);
  const windowMs = opts.windowMs || Number(process.env.AI_COACH_RATE_LIMIT_WINDOW_MS || 10 * 60 * 1000);
  const now = Date.now();
  const cutoff = now - windowMs;

  const existing = (rateLimitBuckets.get(uid) || []).filter(ts => ts > cutoff);
  if (existing.length >= maxRequests) {
    const oldest = existing[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateLimitBuckets.set(uid, existing);
    return { allowed: false, retryAfterSec, remaining: 0 };
  }

  existing.push(now);
  rateLimitBuckets.set(uid, existing);
  return { allowed: true, remaining: Math.max(0, maxRequests - existing.length), retryAfterSec: 0 };
}

export function classifyClaudeError(err) {
  if (!err) {
    return {
      httpStatus: 502,
      code: 'claude_unavailable',
      message: 'Claude AI service is temporarily unavailable.'
    };
  }

  if (err.code === 'claude_not_configured') {
    return {
      httpStatus: 503,
      code: 'claude_not_configured',
      message: 'Claude AI Coach is not configured on the server yet. Set ANTHROPIC_API_KEY in server environment variables.'
    };
  }

  const status = err.status || err.statusCode || err?.error?.status || 0;
  const rawMsg = String(err.message || err?.error?.message || '').toLowerCase();

  if (err.name === 'AbortError' || err.name === 'APIConnectionTimeoutError' || /timed out|timeout|aborted/i.test(rawMsg)) {
    return {
      httpStatus: 504,
      code: 'claude_timeout',
      message: 'Claude AI Coach request timed out. Please try again.'
    };
  }

  if (status === 401 || status === 403 || err.name === 'AuthenticationError' || /invalid x-api-key|authentication|api[_ -]?key/i.test(rawMsg)) {
    return {
      httpStatus: 503,
      code: 'claude_auth_error',
      message: 'Claude API authentication failed on the server. Please verify the configured server key.'
    };
  }

  if (status === 402 || /credit|billing|quota|insufficient|payment|balance/i.test(rawMsg)) {
    return {
      httpStatus: 503,
      code: 'claude_billing_error',
      message: 'Claude API quota or billing credits are exhausted. Please check your Anthropic billing status.'
    };
  }

  if (status === 429 || err.name === 'RateLimitError' || /rate limit|too many requests|overloaded/i.test(rawMsg)) {
    return {
      httpStatus: 429,
      code: 'claude_rate_limited',
      message: 'Claude API rate limit reached right now. Please wait a moment and try again.'
    };
  }

  if (status === 404 || err.name === 'NotFoundError' || /model.*not.*found|not_found_error|invalid.*model|unknown model|does not exist/i.test(rawMsg)) {
    return {
      httpStatus: 502,
      code: 'claude_model_error',
      message: 'Configured Claude model (ANTHROPIC_MODEL) is unavailable or invalid on the server.'
    };
  }

  if (status === 400 || err.name === 'BadRequestError') {
    return {
      httpStatus: 400,
      code: 'claude_bad_request',
      message: 'Invalid coaching request parameters.'
    };
  }

  return {
    httpStatus: 502,
    code: 'claude_unavailable',
    message: 'Unable to reach Claude AI right now. Your workout and nutrition data remain safely saved.'
  };
}

function defaultClientFactory(apiKey, timeoutMs) {
  return new Anthropic({
    apiKey,
    timeout: timeoutMs,
    maxRetries: 1
  });
}

function sanitizeJsonTextBlock(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  // Direct JSON or fenced JSON extraction helper
  try {
    return JSON.parse(s);
  } catch {}
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {}
  }
  const firstBrace = s.indexOf('{');
  const lastBrace = s.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      return JSON.parse(s.slice(firstBrace, lastBrace + 1));
    } catch {}
  }
  return null;
}

/**
 * Invokes Anthropic Claude with controlled tool execution rounds,
 * timeout cancellation, rate limiting, and non-sensitive diagnostic logging.
 */
export async function runClaudeAgent({
  userId,
  systemPrompt,
  messages,
  tools = [],
  toolExecutor = null,
  maxTokens = 1400,
  temperature = 0.35,
  expectJson = false,
  clientOverride = null
}) {
  const cfg = getClaudeConfig();
  const apiKey = (process.env.ANTHROPIC_API_KEY || '').trim();

  if (!clientOverride && !apiKey) {
    const err = new Error('ANTHROPIC_API_KEY missing');
    err.code = 'claude_not_configured';
    throw Object.assign(err, { classified: classifyClaudeError(err) });
  }

  const rate = checkAndConsumeAiRateLimit(userId);
  if (!rate.allowed) {
    const limitErr = new Error('AI Coach rate limit exceeded');
    limitErr.status = 429;
    throw Object.assign(limitErr, {
      classified: {
        httpStatus: 429,
        code: 'user_rate_limited',
        retryAfterSec: rate.retryAfterSec,
        message: `Too many AI Coach requests. Try again in ${rate.retryAfterSec}s.`
      }
    });
  }

  const client = clientOverride || defaultClientFactory(apiKey, cfg.timeoutMs);
  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => controller.abort(), cfg.timeoutMs);

  const startedAt = Date.now();
  const workingMessages = Array.isArray(messages) ? messages.map(m => ({ ...m })) : [];
  const executedTools = [];
  let totalInputTokens = 0;
  let totalOutputTokens = 0;

  try {
    let finalResponse = null;

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const payload = {
        model: cfg.model,
        max_tokens: maxTokens,
        temperature,
        system: systemPrompt,
        messages: workingMessages
      };
      if (Array.isArray(tools) && tools.length > 0) {
        payload.tools = tools;
      }

      const resp = await client.messages.create(payload, { signal: controller.signal });
      if (resp?.usage) {
        totalInputTokens += Number(resp.usage.input_tokens) || 0;
        totalOutputTokens += Number(resp.usage.output_tokens) || 0;
      }
      finalResponse = resp;

      const contentBlocks = Array.isArray(resp?.content) ? resp.content : [];
      const toolUses = contentBlocks.filter(b => b && b.type === 'tool_use');

      if (resp?.stop_reason !== 'tool_use' || toolUses.length === 0 || !toolExecutor) {
        break;
      }

      // Append assistant message with tool_use blocks and execute allowlisted tools
      workingMessages.push({
        role: 'assistant',
        content: contentBlocks
      });

      const toolResults = [];
      for (const block of toolUses) {
        let output;
        let isError = false;
        try {
          output = await toolExecutor(block.name, block.input || {});
          executedTools.push({ name: block.name, ok: true, summary: output?.summary || null, proposal: output?.proposal || null });
        } catch (toolErr) {
          isError = true;
          output = { ok: false, error: toolErr?.message || 'Tool execution failed' };
          executedTools.push({ name: block.name, ok: false, error: output.error });
        }

        toolResults.push({
          type: 'tool_result',
          tool_use_id: block.id,
          is_error: isError,
          content: JSON.stringify(output).slice(0, 14000)
        });
      }

      workingMessages.push({
        role: 'user',
        content: toolResults
      });
    }

    const blocks = Array.isArray(finalResponse?.content) ? finalResponse.content : [];
    const textReply = blocks
      .filter(b => b && b.type === 'text' && typeof b.text === 'string')
      .map(b => b.text)
      .join('\n')
      .trim();

    if (!textReply) {
      const emptyErr = new Error('Claude returned an empty response');
      throw Object.assign(emptyErr, { classified: classifyClaudeError(emptyErr) });
    }

    const parsedJson = expectJson ? sanitizeJsonTextBlock(textReply) : null;
    const durationMs = Date.now() - startedAt;

    // Non-sensitive diagnostic log (never logs health records or keys)
    console.info(`[IRONX Claude] uid=${String(userId).slice(0, 8)} model=${cfg.model} ms=${durationMs} tools=${executedTools.length} tokens=${totalInputTokens + totalOutputTokens}`);

    return {
      ok: true,
      model: cfg.model,
      text: textReply,
      parsedJson,
      executedTools,
      proposals: executedTools.map(t => t.proposal).filter(Boolean),
      usage: {
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens
      },
      durationMs
    };
  } catch (err) {
    if (err?.classified) throw err;
    const classified = classifyClaudeError(err);
    console.warn(`[IRONX Claude Error] uid=${String(userId).slice(0, 8)} model=${cfg.model} code=${classified.code} status=${classified.httpStatus}`);
    throw Object.assign(new Error(classified.message), { classified });
  } finally {
    clearTimeout(timeoutHandle);
  }
}
