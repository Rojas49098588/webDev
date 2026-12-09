// The one place the website talks to the API. Every call returns
// { ok: true, ...data } or { ok: false, error, status } and never throws, so
// pages can keep showing result.error the way they always have.

let csrfToken = ''
let onSessionExpired = () => {}
let sessionToken = ''

export function setSessionToken(token) {
  sessionToken = token || ''

  if (typeof sessionStorage !== 'undefined') {
    if (sessionToken) {
      sessionStorage.setItem('sc_session', sessionToken)
    } else {
      sessionStorage.removeItem('sc_session')
    }
  }
}

if (typeof sessionStorage !== 'undefined') {
  sessionToken = sessionStorage.getItem('sc_session') || ''
}

export function setCsrfToken(token) {
  csrfToken = token || ''
}

// AppContext registers this so an expired session sends the user to sign in.
export function setSessionExpiredHandler(handler) {
  onSessionExpired = handler
}

export async function api(method, path, body) {
  let response
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(method !== 'GET' ? { 'X-CSRF-Token': csrfToken } : {}),
        ...(sessionToken ? { 'X-Session-Token': sessionToken } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  } catch {
    return { ok: false, status: 0, error: "Can't reach the server. Check your connection and try again." }
  }

  const data = await response.json().catch(() => ({}))
    if (response.ok) {
      if (data.csrfToken) {
        setCsrfToken(data.csrfToken)
      }
      if (data.sessionToken) {
        setSessionToken(data.sessionToken)
      }
      return { ok: true, ...data }
    }
    if (response.status === 401 && !path.startsWith('/auth/login') && !path.startsWith('/auth/verify') && !path.startsWith('/auth/resend')) {
      onSessionExpired()
    }
    return { ok: false, status: response.status, error: data.error || 'Something went wrong. Please try again.' }
  }

export const get = (path) => api('GET', path)
export const post = (path, body = {}) => api('POST', path, body)
export const patch = (path, body = {}) => api('PATCH', path, body)