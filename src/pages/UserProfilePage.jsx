import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useApp } from '../context/AppContext.jsx'
import Card from '../components/ui/Card.jsx'
import Avatar from '../components/ui/Avatar.jsx'
import Badge from '../components/ui/Badge.jsx'
import Button from '../components/ui/Button.jsx'
import AddressFields from '../components/ui/AddressFields.jsx'
import { parseAddress } from '../utils/address.js'
import { formatPhone } from '../utils/validation.js'
import './UserProfilePage.css'

export default function UserProfilePage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { users, removeRequests, updateUser, requestUserRemoval } = useApp()

  const user = users.find((item) => item.id === id)

  const [editing, setEditing] = useState(false)
  const [email, setEmail] = useState(user?.email ?? '')
  const [phone, setPhone] = useState(user?.phone ?? '')
  const [mailingAddress, setMailingAddress] = useState(() => parseAddress(user?.mailingAddress))
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  if (!user) {
    return (
      <div className="user-profile-page">
        <h1>User not found</h1>
        <Link to="/admin/users">Back to Users</Link>
      </div>
    )
  }

  function handleEdit() {
    setEmail(user.email)
    setPhone(user.phone)
    setMailingAddress(parseAddress(user.mailingAddress))
    setError('')
    setSuccess('')
    setEditing(true)
  }

  async function handleSave() {
    const result = await updateUser(user.id, { email, phone, mailingAddress })
    if (!result.ok) {
      setError(result.error)
      return
    }
    setError('')
    setSuccess('Contact information updated.')
    setEditing(false)
  }

  const removalPending = removeRequests.some((request) => request.userId === user.id)

  async function handleRemove() {
    const confirmed = window.confirm(
      `Are you sure you want to remove ${user.firstName} ${user.lastName}? This adds them to the remove-requests queue for review.`
    )
    if (!confirmed) {
      return
    }
    const result = await requestUserRemoval(user.id)
    if (!result.ok) {
      setError(result.error)
      return
    }
    navigate('/admin/users?tab=remove-requests')
  }

  function handleCancel() {
    setError('')
    setEditing(false)
  }

  return (
    <div className="user-profile-page">
      <Link to="/admin/users" className="profile-back">
        ← Back to Users
      </Link>

      <div className="profile-grid">
        <div className="profile-main">
          <Card className="profile-header-card">
            <Avatar firstName={user.firstName} lastName={user.lastName} />
            <div>
              <h1>
                {user.firstName} {user.lastName}
              </h1>
              <span className="profile-meta">@{user.username}</span>
            </div>
            <Badge variant={user.role === 'staff' ? 'amber' : 'violet'}>
              {user.role === 'staff' ? 'Staff' : 'Caretaker'}
            </Badge>
          </Card>

          <Card>
            <h2>Account information</h2>

            <div className="info-row">
              <span>First name</span>
              <strong>{user.firstName}</strong>
            </div>
            <div className="info-row">
              <span>Last name</span>
              <strong>{user.lastName}</strong>
            </div>
            <div className="info-row">
              <span>Username</span>
              <strong>{user.username}</strong>
            </div>

            <div className="info-row">
              <span>Email</span>
              {editing ? (
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              ) : (
                <strong>{user.email}</strong>
              )}
            </div>
            <div className="info-row">
              <span>Phone</span>
              {editing ? (
                <input
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel"
                  maxLength={14}
                  value={formatPhone(phone)}
                  onChange={(e) => setPhone(formatPhone(e.target.value))}
                />
              ) : (
                <strong>{formatPhone(user.phone)}</strong>
              )}
            </div>
            <div className="info-row info-row-address">
              <span>Mailing address</span>
              {editing ? (
                <div className="address-edit">
                  <AddressFields
                    idPrefix="profile-address"
                    value={mailingAddress}
                    onChange={setMailingAddress}
                    fieldClassName="address-edit-field"
                  />
                </div>
              ) : (
                <strong>{user.mailingAddress}</strong>
              )}
            </div>

            {error && (
              <div className="profile-error" role="alert">
                {error}
              </div>
            )}
            {success && !editing && (
              <div className="profile-success" role="status">
                {success}
              </div>
            )}

            {editing ? (
              <div className="edit-actions">
                <Button onClick={handleSave}>Save changes</Button>
                <Button variant="ghost" onClick={handleCancel}>
                  Cancel
                </Button>
              </div>
            ) : (
              <Button variant="ghost" onClick={handleEdit}>
                Edit contact information
              </Button>
            )}
          </Card>
        </div>

        <div className="profile-sidebar">
          <Card>
            <h2>Quick facts</h2>
            <div className="info-row">
              <span>Role</span>
              <strong>{user.role === 'staff' ? 'Staff' : 'Caretaker'}</strong>
            </div>
            <div className="info-row">
              <span>Username</span>
              <strong>{user.username}</strong>
            </div>
            <div className="info-row">
              <span>Status</span>
              <strong>{user.active ? 'Active' : 'Archived'}</strong>
            </div>
          </Card>

          <Card>
            <h2>Actions</h2>
            {!user.active ? (
              <p className="no-results">This account is archived.</p>
            ) : removalPending ? (
              <Button variant="ghost" onClick={() => navigate('/admin/users?tab=remove-requests')}>
                Removal request pending
              </Button>
            ) : (
              <Button variant="danger" onClick={handleRemove}>
                Remove user
              </Button>
            )}
          </Card>
        </div>
      </div>
    </div>
  )
}
