import { useState } from 'react'
import { useApp } from '../context/AppContext.jsx'
import DataRow from '../components/ui/DataRow.jsx'
import Button from '../components/ui/Button.jsx'

export default function RemoveUserRequestsTab() {
  const { users, removeRequests, approveRemoveUserRequest, rejectRemoveUserRequest } = useApp()
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  async function handleDeny(requestId) {
    const confirmed = window.confirm('Are you sure you want to deny this removal request?')
    if (!confirmed) {
      return
    }
    setError('')
    setSuccess('')
    const result = await rejectRemoveUserRequest(requestId)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setSuccess('Removal request denied.')
  }

  async function handleApprove(requestId) {
    const confirmed = window.confirm(
      'Are you sure you want to archive this user? This action cannot be undone.'
    )

    if (!confirmed) {
      return
    }

    setError('')
    setSuccess('')

    const result = await approveRemoveUserRequest(requestId)

    if (!result.ok) {
      setError(result.error)
      return
    }

    setSuccess('User archived successfully.')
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
        {removeRequests.length === 0 ? (
          <p className="no-results">No pending remove requests.</p>
        ) : (
          removeRequests.map((request) => {
            const user = users.find((item) => item.id === request.userId)
            if (!user) {
              return null
            }
            const hasConnectedChildren = user.activeChildCount > 0
            return (
              <DataRow
                key={request.id}
                warn={hasConnectedChildren}
                firstName={user.firstName}
                lastName={user.lastName}
                secondary={`@${user.username}`}
                fields={[
                  { label: 'Role', value: user.role === 'staff' ? 'Staff' : 'Caretaker' },
                  ...(hasConnectedChildren
                    ? [{ label: 'Note', value: 'Primary caretaker of an enrolled child; remove the child first' }]
                    : []),
                ]}
                actions={
                  <>
                    <Button size="sm" variant="ghost" onClick={() => handleDeny(request.id)}>
                      Deny
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => handleApprove(request.id)}>
                      Archive user
                    </Button>
                  </>
                }
              />
            )
          })
        )}
      </div>
    </>
  )
}
