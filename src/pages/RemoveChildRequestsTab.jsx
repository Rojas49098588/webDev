import { useState } from 'react'
import { useApp } from '../context/AppContext.jsx'
import DataRow from '../components/ui/DataRow.jsx'
import Button from '../components/ui/Button.jsx'

export default function RemoveChildRequestsTab() {
  const { removeChildRequests, approveRemoveChildRequest, denyRemoveChildRequest } = useApp()
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  async function handleApprove(requestId) {
    const confirmed = window.confirm(
    'Are you sure you want to remove this child? This action cannot be undone.'
    )

    if (!confirmed) {
      return
    }
    setError('')
    setSuccess('')
    const result = await approveRemoveChildRequest(requestId)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setSuccess('The child was removed. Their records are kept for auditing.')
  }

  async function handleDeny(requestId) {
    const confirmed = window.confirm(
      'Are you sure you want to deny this removal request?'
    )

    if (!confirmed) {
      return
    }

    setError('')
    setSuccess('')

    const result = await denyRemoveChildRequest(requestId)

    if (!result.ok) {
      setError(result.error)
      return
    }
    setSuccess('The removal request was denied.')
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

      <div className="child-list">
        {removeChildRequests.length === 0 ? (
          <p className="no-results">No pending remove requests.</p>
        ) : (
          removeChildRequests.map((request) => {
            return (
              <DataRow
                key={request.id}
                warn
                firstName={request.childFirstName}
                lastName={request.childLastName}
                fields={[
                  { label: 'Requested by', value: request.requestedByName },
                  ...(request.fromPrimaryCaretaker ? [] : [{ label: 'Note', value: 'Not the primary caretaker' }]),
                ]}
                actions={
                    <>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleDeny(request.id)}
                      >
                        Deny
                      </Button>

                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleApprove(request.id)}
                      >
                        Archive child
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
