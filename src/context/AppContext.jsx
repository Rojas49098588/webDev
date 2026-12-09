import { createContext, useCallback, useContext, useEffect, useReducer } from 'react'
import { get, post, patch, setCsrfToken, setSessionToken, setSessionExpiredHandler } from '../api/client.js'
import { validateName, validateEmail, validatePhone } from '../utils/validation.js'
import { validateAddress } from '../utils/address.js'

// All data now lives in the MySQL database behind the API server. This
// context keeps a copy of what the signed-in user is allowed to see, so pages
// can read arrays like `children` the way they did before, and every change
// goes through an API call and then reloads the affected data.
//
// The server decides what each role receives and re-checks every action
// (role, ownership, validation). Checks in this file and in the pages are
// only for quick feedback; they are not what keeps data safe.

const EMPTY_DATA = {
  users: [],
  addRequests: [],
  removeRequests: [],
  children: [],
  addChildRequests: [],
  removeChildRequests: [],
  attendanceRecords: [],
  paymentRecords: [],
}

const initialState = {
  ready: false, // finished asking the server whether we're signed in
  loaded: false, // finished loading the signed-in role's data
  session: null, // { role, id }
  account: null, // { username, role, firstName, lastName, email, mustChangePassword }
  pendingLogin: null, // { username, maskedEmail } between the two sign-in steps
  ...EMPTY_DATA,
  activity: [],
}

function reducer(state, action) {
  switch (action.type) {
    case 'READY':
      return { ...state, ready: true }
    case 'PENDING_LOGIN':
      return { ...state, pendingLogin: action.payload }
    case 'SIGNED_IN':
      return {
        ...state,
        ...EMPTY_DATA,
        ready: true,
        loaded: false,
        pendingLogin: null,
        account: action.payload,
        session: { role: action.payload.role, id: action.payload.id },
        activity: [],
      }
    case 'ACCOUNT':
      return { ...state, account: { ...state.account, ...action.payload } }
    case 'DATA':
      return { ...state, ...action.payload, loaded: true }
    case 'SIGNED_OUT':
      return { ...initialState, ready: true }
    case 'LOG_ACTIVITY':
      return { ...state, activity: [action.payload, ...state.activity].slice(0, 10) }
    default:
      return state
  }
}

// What each role loads. Each entry: state key -> [API path, response field].
const LOADERS = {
  admin: {
    users: ['/admin/users', 'users'],
    addRequests: ['/admin/account-requests', 'requests'],
    removeRequests: ['/admin/remove-user-requests', 'requests'],
  },
  staff: {
    children: ['/staff/children', 'children'],
    users: ['/staff/caretakers', 'users'],
    addChildRequests: ['/staff/add-child-requests', 'requests'],
    removeChildRequests: ['/staff/remove-child-requests', 'requests'],
    attendanceRecords: ['/staff/attendance', 'records'],
    paymentRecords: ['/staff/payments', 'payments'],
  },
  caretaker: {
    children: ['/caretaker/children', 'children'],
    users: ['/caretaker/me', 'user'],
    addChildRequests: ['/caretaker/requests', 'addChildRequests'],
    removeChildRequests: ['/caretaker/requests', 'removeChildRequests'],
    attendanceRecords: ['/caretaker/attendance', 'records'],
    paymentRecords: ['/caretaker/payments', 'payments'],
  },
}

const AppContext = createContext(null)

export function AppProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, initialState)
  const role = state.session?.role

  const signOutLocally = useCallback(() => {
    setCsrfToken('')
    setSessionToken('')
    dispatch({ type: 'SIGNED_OUT' })
  }, [])

  // Reloads some (or all) of the signed-in role's data from the server.
  const reload = useCallback(
    async (keys, forRole = role) => {
      const loaders = LOADERS[forRole]
      if (!loaders) return
      const wanted = keys ?? Object.keys(loaders)
      const paths = [...new Set(wanted.map((key) => loaders[key][0]))]
      const responses = Object.fromEntries(await Promise.all(paths.map(async (p) => [p, await get(p)])))
      const update = {}
      for (const key of wanted) {
        const [p, field] = loaders[key]
        const response = responses[p]
        if (response.ok) {
          const value = response[field]
          update[key] = Array.isArray(value) ? value : [value]
        }
      }
      dispatch({ type: 'DATA', payload: update })
    },
    [role]
  )

  // On first load, ask the server if the session cookie is still valid, so a
  // page refresh keeps you signed in.
  useEffect(() => {
    setSessionExpiredHandler(signOutLocally)
    get('/auth/me').then((result) => {
      if (result.ok) {
        dispatch({ type: 'SIGNED_IN', payload: result.account })
      } else {
        dispatch({ type: 'READY' })
      }
    })
  }, [signOutLocally])

  // Load the role's data after signing in (not before the forced password change).
  useEffect(() => {
    if (state.session && !state.account?.mustChangePassword && !state.loaded) {
      reload(undefined, state.session.role)
    }
  }, [state.session, state.account?.mustChangePassword, state.loaded, reload])

  const currentAccount = state.account
    ? role === 'caretaker' || role === 'staff'
      ? { ...state.account, id: state.account.username }
      : state.account
    : null
  const actorName = currentAccount
    ? [currentAccount.firstName, currentAccount.lastName].filter(Boolean).join(' ') || currentAccount.username
    : 'Someone'

  function logActivity(message) {
    dispatch({ type: 'LOG_ACTIVITY', payload: { id: `activity-${Date.now()}`, message, timestamp: Date.now() } })
  }

  // ---------- Sign-in ----------

  async function login(username, password) {
    setSessionToken('')
    setCsrfToken('')

    const result = await post('/auth/login', { username, password })

    if (result.ok) {
      dispatch({
        type: 'PENDING_LOGIN',
        payload: { username, maskedEmail: result.maskedEmail },
      })
    }

    return result
  }

  async function resendCode() {
    if (!state.pendingLogin) return { ok: false, error: 'Sign in again.' }
    return post('/auth/resend-code', { username: state.pendingLogin.username })
  }

  async function verifySecurityCode(code) {
    if (!state.pendingLogin) return { ok: false, error: 'Sign in again.' }
    const result = await post('/auth/verify-code', { username: state.pendingLogin.username, code })
    if (!result.ok) return result
    dispatch({ type: 'SIGNED_IN', payload: result.account })
    return { ok: true, role: result.account.role }
  }

  function cancelLogin() {
    dispatch({ type: 'PENDING_LOGIN', payload: null })
  }

  async function logout() {
    await post('/auth/logout')
    signOutLocally()
  }

  async function setNewPassword(newPassword) {
    const result = await post('/auth/password', { newPassword })
    if (result.ok) dispatch({ type: 'ACCOUNT', payload: { mustChangePassword: false } })
    return result
  }

  async function changePassword(currentPassword, newPassword) {
    return post('/auth/password', { currentPassword, newPassword })
  }

  // ---------- Admin: users ----------

  async function updateUser(userId, { email, phone, mailingAddress }) {
    const result = await patch(`/admin/users/${encodeURIComponent(userId)}`, { email, phone, mailingAddress })
    if (result.ok) {
      await reload(['users'])
      logActivity(`${actorName} updated ${result.user.firstName} ${result.user.lastName}'s contact information`)
    }
    return result
  }

  async function submitAccountRequest(form) {
    return post('/auth/account-requests', form)
  }

  async function approveAddUserRequest(requestId) {
    const result = await post(`/admin/account-requests/${requestId}/approve`)
    if (result.ok) {
      await reload(['users', 'addRequests'])
      logActivity(`${actorName} approved a new account, ${result.username}`)
    }
    return result
  }

  async function rejectAddUserRequest(requestId) {
    const result = await post(`/admin/account-requests/${requestId}/reject`)
    if (result.ok) await reload(['addRequests'])
    return result
  }

  async function requestUserRemoval(username) {
    const result = await post('/admin/remove-user-requests', { username })
    if (result.ok) await reload(['removeRequests'])
    return result
  }

  async function approveRemoveUserRequest(requestId) {
    const request = state.removeRequests.find((r) => r.id === requestId)
    const result = await post(`/admin/remove-user-requests/${requestId}/approve`)
    if (result.ok) {
      await reload(['users', 'removeRequests'])
      logActivity(`${actorName} archived ${request?.userId ?? 'a user'}`)
    }
    return result
  }

  async function rejectRemoveUserRequest(requestId) {
    const result = await post(`/admin/remove-user-requests/${requestId}/reject`)
    if (result.ok) await reload(['removeRequests'])
    return result
  }

  // ---------- Staff: child requests ----------

  async function approveAddChildRequest(requestId) {
    const result = await post(`/staff/add-child-requests/${requestId}/approve`)
    if (result.ok) {
      await reload(['children', 'addChildRequests'])
      logActivity(`${actorName} approved adding ${result.child.firstName} ${result.child.lastName}`)
    }
    return result
  }

  async function denyAddChildRequest(requestId) {
    const result = await post(`/staff/add-child-requests/${requestId}/reject`)
    if (result.ok) await reload(['addChildRequests'])
    return result
  }

  async function approveRemoveChildRequest(requestId) {
    const request = state.removeChildRequests.find((r) => r.id === requestId)
    const result = await post(`/staff/remove-child-requests/${requestId}/approve`)
    if (result.ok) {
      await reload(['children', 'removeChildRequests'])
      logActivity(`${actorName} archived ${request?.childFirstName ?? ''} ${request?.childLastName ?? ''}`.trim())
    }
    return result
  }

  async function denyRemoveChildRequest(requestId) {
    const result = await post(`/staff/remove-child-requests/${requestId}/reject`)
    if (result.ok) await reload(['removeChildRequests'])
    return result
  }

  // ---------- Caretaker: children and caretakers ----------

  async function submitAddChildRequest({ firstName, lastName, dateOfBirth, medication }) {
    const result = await post('/caretaker/add-child-requests', {
      firstName,
      lastName,
      dateOfBirth,
      medications: medication ? [medication] : [],
    })
    if (result.ok) {
      await reload(['addChildRequests', 'removeChildRequests'])
      logActivity(`${actorName} requested to add ${firstName} ${lastName}`)
    }
    return result
  }

  async function submitRemoveChildRequest(childId) {
    const child = state.children.find((c) => c.id === childId)
    const result = await post('/caretaker/remove-child-requests', { childId })
    if (result.ok) {
      await reload(['addChildRequests', 'removeChildRequests'])
      logActivity(`${actorName} requested to remove ${child?.firstName ?? ''} ${child?.lastName ?? ''}`.trim())
    }
    return result
  }

  // Quick check before the confirm dialog; the server checks again on save.
  function validateAuthorizedCaretaker(childId, { firstName, lastName, email, phone, mailingAddress }) {
    const child = state.children.find((item) => item.id === childId)
    if (!child) {
      return { ok: false, error: 'Choose one of your children.' }
    }
    const error =
      validateName(firstName) ||
      validateName(lastName) ||
      validateEmail(email) ||
      validatePhone(phone) ||
      validateAddress(mailingAddress)
    if (error) {
      return { ok: false, error }
    }
    const already = child.authorizedCaretakers.some(
      (c) =>
        c.firstName.toLowerCase() === firstName.trim().toLowerCase() &&
        c.lastName.toLowerCase() === lastName.trim().toLowerCase()
    )
    if (already) {
      return { ok: false, error: 'This caretaker is already authorized for this child.' }
    }
    return { ok: true }
  }

  async function addAuthorizedCaretaker(childId, information) {
    const child = state.children.find((c) => c.id === childId)
    const result = await post(`/caretaker/children/${childId}/authorized-caretakers`, information)
    if (result.ok) {
      await reload(['children'])
      logActivity(
        `${actorName} added ${result.caretaker.firstName} ${result.caretaker.lastName} as an authorized caretaker for ${child?.firstName} ${child?.lastName}`
      )
    }
    return result
  }

  async function removeAuthorizedCaretaker(childId, caretakerId) {
    const child = state.children.find((c) => c.id === childId)
    const caretaker = child?.authorizedCaretakers.find((c) => c.id === caretakerId)
    const result = await post(`/caretaker/children/${childId}/authorized-caretakers/${caretakerId}/remove`)
    if (result.ok) {
      await reload(['children'])
      logActivity(
        `${actorName} removed ${caretaker?.firstName} ${caretaker?.lastName} as a caretaker for ${child?.firstName} ${child?.lastName}`
      )
    }
    return { ...result, caretaker }
  }

  // ---------- Attendance ----------

  async function recordAttendance(childId, type, caretakerId, medicationsReceived) {
    const result = await post('/staff/attendance', { childId, type, personId: caretakerId, medicationsReceived })
    if (result.ok) await reload(['attendanceRecords'])
    return result
  }

  function getChildAttendance(childId) {
    return state.attendanceRecords
      .filter((record) => record.childId === childId)
      .sort((a, b) => b.dateTime.localeCompare(a.dateTime))
  }

  // Times are the center's local time, written YYYY-MM-DDTHH:MM:SS.
  function getAttendanceForDate(date) {
    return state.attendanceRecords
      .filter((record) => record.dateTime.startsWith(date))
      .sort((a, b) => a.dateTime.localeCompare(b.dateTime))
  }

  // ---------- Payments ----------

  function getChildPayments(childId) {
    return state.paymentRecords
      .filter((record) => record.childId === childId)
      .sort((a, b) => b.dueOn.localeCompare(a.dueOn))
  }

  function getChildBalance(childId) {
    return getChildPayments(childId).reduce((total, record) => total + Math.round(record.balance * 100), 0) / 100
  }

  async function addPaymentRecord({ childId, dueOn, amountDue, notes }) {
    const result = await post('/staff/payments', { childId, dueOn, amountDue: String(amountDue), notes })
    if (result.ok) await reload(['paymentRecords'])
    return result
  }

  async function updatePaymentRecord({ id, dueOn, amountDue, notes }) {
    const result = await patch(`/staff/payments/${id}`, { dueOn, amountDue: String(amountDue), notes })
    if (result.ok) await reload(['paymentRecords'])
    return result
  }

  // Pays toward a child's balance; the server applies it to the oldest bill first.
  async function makePayment(childId, amount, card) {
    const child = state.children.find((c) => c.id === childId)
    const archivedChildPayment = state.paymentRecords.find((record) => record.childId === childId)
    const result = await post(`/caretaker/children/${childId}/payments`, { amount: String(amount), card })
    if (result.ok) {
      await reload(['paymentRecords'])
      const childName = child
        ? `${child.firstName} ${child.lastName}`
        : archivedChildPayment
          ? `${archivedChildPayment.childFirstName} ${archivedChildPayment.childLastName}`
          : 'a child'
      logActivity(`${actorName} paid $${Number(amount).toFixed(2)} for ${childName}`)
    }
    return result
  }

  const value = {
    ready: state.ready,
    loaded: state.loaded,
    isAuthenticated: state.session !== null,
    session: state.session,
    currentAccount,
    pendingLogin: state.pendingLogin,
    reload,

    users: state.users,
    addRequests: state.addRequests,
    removeRequests: state.removeRequests,
    updateUser,
    submitAccountRequest,
    approveAddUserRequest,
    rejectAddUserRequest,
    requestUserRemoval,
    approveRemoveUserRequest,
    rejectRemoveUserRequest,

    children: state.children,
    addChildRequests: state.addChildRequests,
    removeChildRequests: state.removeChildRequests,
    approveAddChildRequest,
    denyAddChildRequest,
    approveRemoveChildRequest,
    denyRemoveChildRequest,
    submitAddChildRequest,
    validateAuthorizedCaretaker,
    addAuthorizedCaretaker,
    removeAuthorizedCaretaker,
    submitRemoveChildRequest,

    login,
    resendCode,
    verifySecurityCode,
    cancelLogin,
    logout,
    setNewPassword,
    changePassword,

    activity: state.activity,

    attendanceRecords: state.attendanceRecords,
    paymentRecords: state.paymentRecords,
    recordAttendance,
    getChildAttendance,
    getAttendanceForDate,
    getChildPayments,
    getChildBalance,
    addPaymentRecord,
    updatePaymentRecord,
    makePayment,
  }

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp() {
  const ctx = useContext(AppContext)
  if (!ctx) {
    throw new Error('useApp must be used within AppProvider')
  }
  return ctx
}
