// Backend + WebAuthn helpers (ported from the vanilla app).
export const IS_APPLE = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent)
export const IS_ANDROID = /Android/.test(navigator.userAgent)
export const BIO = IS_APPLE ? 'Face ID / Touch ID' : IS_ANDROID ? 'fingerprint or face unlock' : 'your fingerprint, face or PIN'
export const VAULT = IS_APPLE ? 'iCloud Keychain' : IS_ANDROID ? 'Google Password Manager' : 'your password manager'
export const webauthnOK = () => !!(window.PublicKeyCredential && navigator.credentials)

export const API_BASE = (import.meta.env.VITE_API_BASE_URL || import.meta.env.VITE_API_BASE || '').replace(/\/+$/, '')

export async function api(path, opts = {}) {
  const { timeout = 12000, retries = 0, silentAuthCheck = false, signal, headers, ...rest } = opts
  const url = path.startsWith('/api') ? (API_BASE + path) : path
  const token = typeof localStorage !== 'undefined' ? localStorage.getItem('gym_auth_token') : null

  const runAttempt = async () => {
    const controller = new AbortController()
    let externalListener = null
    if (signal) {
      if (signal.aborted) {
        controller.abort(signal.reason)
      } else {
        externalListener = () => controller.abort(signal.reason)
        signal.addEventListener('abort', externalListener, { once: true })
      }
    }

    const timer = timeout > 0 ? setTimeout(() => {
      controller.abort(new DOMException(`Request timed out after ${timeout}ms`, 'TimeoutError'))
    }, timeout) : null

    const mergedHeaders = Object.assign(
      { 'Content-Type': 'application/json' },
      token ? { 'Authorization': `Bearer ${token}` } : {},
      headers || {}
    )

    let body = rest.body
    if (body !== undefined && body !== null) {
      if (typeof body === 'object' && !(body instanceof FormData) && !(body instanceof Blob) && !(body instanceof URLSearchParams)) {
        try {
          body = JSON.stringify(body)
        } catch (err) {
          // preserve original body if stringify fails
        }
      }
      if (body instanceof FormData) {
        delete mergedHeaders['Content-Type']
      }
    }

    try {
      const r = await fetch(url, {
        ...rest,
        body,
        credentials: 'include',
        headers: mergedHeaders,
        signal: controller.signal
      })
      const data = await r.json().catch(() => ({}))
      if (!r.ok) {
        const e = new Error(data.error || ('HTTP ' + r.status))
        e.status = r.status
        if (r.status === 401) {
          e.isAuthExpired = true
          if (!silentAuthCheck && typeof window !== 'undefined') {
            try { window.dispatchEvent(new CustomEvent('ironx:auth-expired', { detail: { path } })) } catch {}
          }
        }
        throw e
      }
      return data
    } catch (err) {
      if (err.name === 'AbortError' || err.name === 'TimeoutError' || controller.signal.aborted) {
        const timeoutErr = new Error(`Network timeout on ${path} after ${timeout}ms`)
        timeoutErr.name = 'TimeoutError'
        timeoutErr.status = 408
        throw timeoutErr
      }
      throw err
    } finally {
      if (timer) clearTimeout(timer)
      if (signal && externalListener) {
        signal.removeEventListener('abort', externalListener)
      }
    }
  }

  let attempt = 0
  while (true) {
    try {
      return await runAttempt()
    } catch (err) {
      const isTransient = err.status === 408 || err.status === 502 || err.status === 503 || err.status === 504 || err.name === 'TypeError'
      if (attempt < retries && isTransient && !(signal?.aborted)) {
        attempt++
        await new Promise(r => setTimeout(r, 350 * attempt))
        continue
      }
      throw err
    }
  }
}

/**
 * Initiates server-side Google OAuth 2.0 authorization code flow.
 */
export function startGoogleLogin(returnUrl = '/home', intent = 'login') {
  const returnTarget = encodeURIComponent(returnUrl)
  const loginUrl = `${API_BASE}/api/auth/google?returnUrl=${returnTarget}&intent=${intent}`
  window.location.href = loginUrl
}

/**
 * Fetches current authenticated user profile from backend.
 */
export async function getProfile() {
  return api('/api/profile', {
    method: 'GET',
    timeout: 10000
  })
}

/**
 * Updates personal fitness profile on the backend.
 * Includes automatic retry on transient timeout/network glitch.
 */
export async function updateProfile(profileData) {
  try {
    return await api('/api/profile', {
      method: 'PUT',
      body: JSON.stringify(profileData),
      timeout: 12000
    })
  } catch (err) {
    if (err.status === 408 || err.name === 'TimeoutError' || (err.message && err.message.includes('timeout'))) {
      // Short backoff then retry once with 15s timeout
      await new Promise(r => setTimeout(r, 400))
      return await api('/api/profile', {
        method: 'PUT',
        body: JSON.stringify(profileData),
        timeout: 15000
      })
    }
    throw err
  }
}

/**
 * Imports local guest progress into the authenticated cloud account.
 */
export async function importGuestProgress(guestState) {
  return api('/api/auth/import-guest', {
    method: 'POST',
    body: JSON.stringify({ guestState })
  })
}

const bufToB64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const b64uToBuf = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)).buffer

function toCreationOptions(o) {
  o.challenge = b64uToBuf(o.challenge)
  o.user.id = b64uToBuf(o.user.id)
  ;(o.excludeCredentials || []).forEach(c => { c.id = b64uToBuf(c.id) })
  return o
}
function toRequestOptions(o) {
  o.challenge = b64uToBuf(o.challenge)
  ;(o.allowCredentials || []).forEach(c => { c.id = b64uToBuf(c.id) })
  return o
}
function credToJSON(cred) {
  const r = cred.response
  const out = {
    id: cred.id, rawId: bufToB64u(cred.rawId), type: cred.type,
    clientExtensionResults: cred.getClientExtensionResults ? cred.getClientExtensionResults() : {},
    authenticatorAttachment: cred.authenticatorAttachment || null,
    response: { clientDataJSON: bufToB64u(r.clientDataJSON) }
  }
  if (r.attestationObject) {
    out.response.attestationObject = bufToB64u(r.attestationObject)
    out.response.transports = r.getTransports ? r.getTransports() : ['internal']
  }
  if (r.authenticatorData) {
    out.response.authenticatorData = bufToB64u(r.authenticatorData)
    out.response.signature = bufToB64u(r.signature)
    out.response.userHandle = r.userHandle ? bufToB64u(r.userHandle) : null
  }
  return out
}
export async function passkeyRegister(name, code) {
  const { cid, options } = await api('/api/register/options', { method: 'POST', body: JSON.stringify({ name, code: code || '' }) })
  const cred = await navigator.credentials.create({ publicKey: toCreationOptions(options) })
  const res = await api('/api/register/verify', { method: 'POST', body: JSON.stringify({ cid, credential: credToJSON(cred) }) })
  return res.user
}
export async function passkeyLogin() {
  const { cid, options } = await api('/api/login/options', { method: 'POST', body: '{}' })
  const cred = await navigator.credentials.get({ publicKey: toRequestOptions(options) })
  const res = await api('/api/login/verify', { method: 'POST', body: JSON.stringify({ cid, credential: credToJSON(cred) }) })
  return res.user
}
