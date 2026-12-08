import { useState } from 'react'
import { useApp } from '../context/AppContext.jsx'
import DataRow from '../components/ui/DataRow.jsx'
import Button from '../components/ui/Button.jsx'
import { formatPhone } from '../utils/validation.js'

// Lets a long email wrap after the "@" instead of mid-word.
function breakAfterAt(email) {
  const at = email.indexOf('@')
  if (at === -1) {
    return email
  }
  return (
    <>
      {email.slice(0, at + 1)}
      <wbr />
      {email.slice(at + 1)}
    </>
  )
}

export default function AddUserRequestsTab() {
  const { addRequests, approveAddUserRequest, rejectAddUserRequest } = useApp()
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  async function handleApprove(requestId) {
    const confirmed = window.confirm(
      'Are you sure you want to approve this user?'
    )

    if (!confirmed) {
      return
    }

    setError('')
    setSuccess('')
    const result = await approveAddUserRequest(requestId)
    if (!result.ok) {
      setError(result.error)
      return
    }
    // The temporary password goes only to the new user's email (section 6).
    setSuccess(`Account created with username ${result.username}. A temporary password was emailed to ${result.email}.`)
  }

  async function handleDeny(request) {
    const confirmed = window.confirm(
      `Are you sure you want to deny ${request.firstName} ${request.lastName}'s account request?`
    )
    if (!confirmed) {
      return
    }
    setError('')
    setSuccess('')
    const result = await rejectAddUserRequest(request.id)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setSuccess(`${request.firstName} ${request.lastName}'s request was denied.`)
  }

  return (
    <>
      {error && (
        <div className="request-error" role="alert">
          {error}
        </div>
      )}
      {success && (
        <div className="request-success" role="status">
          {success}
        </div>
      )}

      <div className="user-list">
        {addRequests.length === 0 ? (
          <p className="no-results">No pending add requests.</p>
        ) : (
          addRequests.map((request) => (
            <DataRow
              key={request.id}
              firstName={request.firstName}
              lastName={request.lastName}
              fields={[
                { label: 'Role', value: request.role === 'staff' ? 'Staff' : 'Caretaker', grow: 0.7 },
                { label: 'Email', value: breakAfterAt(request.email), grow: 1.7 },
                { label: 'Phone', value: formatPhone(request.phone) },
                { label: 'Address', value: request.mailingAddress || '—', grow: 1.6 },
              ]}
              actions={
                <>
                  <Button size="sm" variant="ghost" onClick={() => handleDeny(request)}>
                    Deny
                  </Button>
                  <Button size="sm" onClick={() => handleApprove(request.id)}>
                    Approve
                  </Button>
                </>
              }
            />
          ))
        )}
      </div>
    </>
  )
}
