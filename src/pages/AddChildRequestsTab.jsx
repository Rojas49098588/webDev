import { useState } from 'react'
import { useApp } from '../context/AppContext.jsx'
import DataRow from '../components/ui/DataRow.jsx'
import Button from '../components/ui/Button.jsx'

export default function AddChildRequestsTab() {
  const { addChildRequests, approveAddChildRequest, denyAddChildRequest } = useApp()
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  async function handleApprove(requestId) {
    const confirmed = window.confirm(
      'Are you sure you want to add this child?'
    )

    if (!confirmed) {
      return
    }

    setError('')
    setSuccess('')
    const result = await approveAddChildRequest(requestId)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setSuccess(`${result.child.firstName} ${result.child.lastName} was admitted.`)
  }

  async function handleDeny(requestId) {
    const confirmed = window.confirm(
      'Are you sure you want to deny this add request?'
    )

    if (!confirmed) {
      return
    }

    setError('')
    setSuccess('')

    const result = await denyAddChildRequest(requestId)

    if (!result.ok) {
      setError(result.error)
      return
    }
    setSuccess('The add request was denied.')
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
        {addChildRequests.length === 0 ? (
          <p className="no-results">No pending add requests.</p>
        ) : (
          addChildRequests.map((request) => (
            <DataRow
              key={request.id}
              firstName={request.firstName}
              lastName={request.lastName}
              fields={[
                { label: 'Date of birth', value: request.dateOfBirth },
                { label: 'Primary caretaker', value: request.primaryCaretakerName },
                {
                  label: 'Medications',
                  value: request.medications.length ? request.medications.map((m) => m.name).join(', ') : 'None',
                },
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
                    onClick={() => handleApprove(request.id)}
                  >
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
