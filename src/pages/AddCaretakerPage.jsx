import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useApp } from '../context/AppContext.jsx'
import Button from '../components/ui/Button.jsx'
import Avatar from '../components/ui/Avatar.jsx'
import AddressFields from '../components/ui/AddressFields.jsx'
import { EMPTY_ADDRESS, formatAddress } from '../utils/address.js'
import { formatPhone } from '../utils/validation.js'
import './AddCaretakerPage.css'

const EMPTY_FORM = {
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  mailingAddress: EMPTY_ADDRESS,
}

export default function AddCaretakerPage() {
  const {
    session,
    children,
    validateAuthorizedCaretaker,
    addAuthorizedCaretaker,
    removeAuthorizedCaretaker,
  } = useApp()

  const myChildren = children.filter(
    (child) =>
      child.active &&
      child.primaryCaretakerId === session.id
  )

  const [selectedChildId, setSelectedChildId] = useState(
    myChildren[0]?.id ?? ''
  )
  const [existingCaretakerId, setExistingCaretakerId] = useState('')
  const [form, setForm] = useState(EMPTY_FORM)
  const [confirmingCaretaker, setConfirmingCaretaker] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [listError, setListError] = useState('')
  const [listSuccess, setListSuccess] = useState('')
  const [busy, setBusy] = useState(false)

  // ============================================================
  // AUTHORIZED CARETAKERS
  // ============================================================

  const authorizedCaretakers = []

  myChildren.forEach((child) => {
    const childName = `${child.firstName} ${child.lastName}`

    ;(child.authorizedCaretakers ?? []).forEach((caretaker) => {
      authorizedCaretakers.push({
        ...caretaker,
        childId: child.id,
        childName,
      })
    })
  })

  const existingCaretakersById = new Map()
  authorizedCaretakers.forEach((caretaker) => {
    const existing = existingCaretakersById.get(caretaker.id)
    if (existing) {
      existing.childIds.push(caretaker.childId)
      existing.childNames.push(caretaker.childName)
      existing.childLinks.push({ childId: caretaker.childId, childName: caretaker.childName })
    } else {
      existingCaretakersById.set(caretaker.id, {
        ...caretaker,
        childIds: [caretaker.childId],
        childNames: [caretaker.childName],
        childLinks: [{ childId: caretaker.childId, childName: caretaker.childName }],
      })
    }
  })
  const existingCaretakers = [...existingCaretakersById.values()]

  // ============================================================
  // ADD / REMOVE CARETAKER
  // ============================================================

  function updateField(field, value) {
    setForm((current) => ({ ...current, [field]: value }))
    setError('')
    setSuccess('')
  }

  function handleSelectExistingCaretaker(caretakerId) {
    setExistingCaretakerId(caretakerId)
    setError('')
    setSuccess('')

    const caretaker = existingCaretakers.find((item) => item.id === caretakerId)
    if (!caretaker) {
      setForm(EMPTY_FORM)
      return
    }

    setForm({
      firstName: caretaker.firstName,
      lastName: caretaker.lastName,
      email: caretaker.email,
      phone: caretaker.phone,
      mailingAddress: caretaker.address ?? EMPTY_ADDRESS,
    })
  }

  function handleAddCaretaker(event) {
    event.preventDefault()
    setError('')
    setSuccess('')

    const validation = validateAuthorizedCaretaker(selectedChildId, form)
    if (!validation.ok) {
      setError(validation.error)
      return
    }

    setConfirmingCaretaker(true)
  }

  async function handleConfirmAddCaretaker() {
    setError('')
    setSuccess('')

    setBusy(true)
    const result = await addAuthorizedCaretaker(selectedChildId, form)
    setBusy(false)

    if (!result.ok) {
      setConfirmingCaretaker(false)
      setError(result.error)
      return
    }

    setSuccess(
      `${result.caretaker.firstName} ${result.caretaker.lastName} was added as an authorized caretaker.`
    )
    setExistingCaretakerId('')
    setForm(EMPTY_FORM)
    setConfirmingCaretaker(false)
  }

  async function handleRemoveCaretaker(caretaker) {
    setListError('')
    setListSuccess('')

    const confirmed = window.confirm(
      `Are you sure you want to remove ${caretaker.firstName} ${caretaker.lastName} as a caretaker for ${caretaker.childName}?`
    )
    if (!confirmed) {
      return
    }

    const result = await removeAuthorizedCaretaker(caretaker.childId, caretaker.id)

    if (!result.ok) {
      setListError(result.error)
      return
    }

    setListSuccess(
      `${caretaker.firstName} ${caretaker.lastName} was removed as a caretaker for ${caretaker.childName}.`
    )
  }

  return (
    <div className="add-caretaker-page">
      <h1>Caretakers</h1>
      <p>
        View the caretakers authorized for your children, add another caretaker, or remove one.
      </p>

      {/* ========================================================
          AUTHORIZED CARETAKERS
          ======================================================== */}

      <section className="add-caretaker-section">
        <div className="add-caretaker-section-header">
          <h2>Authorized caretakers</h2>
          <p>
            These caretakers are authorized to drop off and pick up your children.
          </p>
        </div>

        {listError && (
          <div className="request-error" role="alert">
            {listError}
          </div>
        )}

        {listSuccess && (
          <div className="request-success" role="status">
            {listSuccess}
          </div>
        )}

        {authorizedCaretakers.length === 0 ? (
          <p className="no-results">
            No authorized caretakers have been added yet.
          </p>
        ) : (
          <div className="authorized-caretaker-list">
            {existingCaretakers.map((caretaker) => (
              <div
                key={caretaker.id}
                className="authorized-caretaker-row"
              >
                <Avatar
                  firstName={caretaker.firstName}
                  lastName={caretaker.lastName}
                />

                <div className="authorized-caretaker-info">
                  <Link
                    to={`/caretaker/caretakers/${caretaker.id}`}
                    state={{ from: '/caretaker/add-caretaker' }}
                  >
                    <strong>
                      {caretaker.firstName} {caretaker.lastName}
                    </strong>
                  </Link>

                  <span>
                    Authorized for {caretaker.childNames.join(', ')}
                  </span>
                </div>

                <div className="authorized-caretaker-child-actions">
                  {caretaker.childLinks.map((child) => (
                    <Button
                      key={child.childId}
                      size="sm"
                      variant="ghost"
                      className="authorized-caretaker-remove"
                      onClick={() => handleRemoveCaretaker({ ...caretaker, ...child })}
                    >
                      Remove from {child.childName}
                    </Button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* ========================================================
          ADD CARETAKER
          ======================================================== */}

      <section className="add-caretaker-section">
        <div className="add-caretaker-section-header">
          <h2>Add a caretaker</h2>
          <p>
            Add an existing caretaker to another child, or enter the details of a new caretaker. All fields are required.
          </p>
        </div>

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

        <form
          onSubmit={handleAddCaretaker}
          className="add-caretaker-form"
          noValidate
        >
          <div className="add-caretaker-field">
            <label htmlFor="caretaker-child">
              Child
            </label>

            <select
              id="caretaker-child"
              value={selectedChildId}
              onChange={(event) => {
                const childId = event.target.value
                const selectedCaretaker = existingCaretakers.find((caretaker) => caretaker.id === existingCaretakerId)
                setSelectedChildId(childId)
                if (selectedCaretaker?.childIds.includes(childId)) {
                  setExistingCaretakerId('')
                  setForm(EMPTY_FORM)
                }
                setError('')
                setSuccess('')
              }}
            >
              {myChildren.map((child) => (
                <option key={child.id} value={child.id}>
                  {child.firstName} {child.lastName}
                </option>
              ))}
            </select>
          </div>

          <div className="add-caretaker-field">
            <label htmlFor="existing-caretaker">
              Existing authorized caretaker
            </label>

            <select
              id="existing-caretaker"
              value={existingCaretakerId}
              onChange={(event) => handleSelectExistingCaretaker(event.target.value)}
            >
              <option value="">Enter a new caretaker</option>
              {existingCaretakers.map((caretaker) => {
                const alreadyAuthorized = caretaker.childIds.includes(selectedChildId)
                const authorizedChildren = caretaker.childNames.join(', ')
                return (
                  <option key={caretaker.id} value={caretaker.id} disabled={alreadyAuthorized}>
                    {caretaker.firstName} {caretaker.lastName} ({caretaker.email}) — authorized for {authorizedChildren}
                    {alreadyAuthorized ? ' (already authorized for this child)' : ''}
                  </option>
                )
              })}
            </select>
            <small>
              Selecting a caretaker fills in their contact details. Contact edits may affect their links to other children.
            </small>
          </div>

          <div className="add-caretaker-field">
            <label htmlFor="caretaker-first-name">
              First name
            </label>

            <input
              id="caretaker-first-name"
              type="text"
              value={form.firstName}
              onChange={(event) => updateField('firstName', event.target.value)}
            />
          </div>

          <div className="add-caretaker-field">
            <label htmlFor="caretaker-last-name">
              Last name
            </label>

            <input
              id="caretaker-last-name"
              type="text"
              value={form.lastName}
              onChange={(event) => updateField('lastName', event.target.value)}
            />
          </div>

          <div className="add-caretaker-field">
            <label htmlFor="caretaker-email">
              Email address
            </label>

            <input
              id="caretaker-email"
              type="email"
              value={form.email}
              onChange={(event) => updateField('email', event.target.value)}
            />
          </div>

          <div className="add-caretaker-field">
            <label htmlFor="caretaker-phone">
              Phone number
            </label>

            <input
              id="caretaker-phone"
              type="tel"
              inputMode="numeric"
              autoComplete="tel"
              maxLength={14}
              placeholder="(214) 555-0123"
              value={formatPhone(form.phone)}
              onChange={(event) => updateField('phone', formatPhone(event.target.value))}
            />
          </div>

          <AddressFields
            idPrefix="caretaker-address"
            value={form.mailingAddress}
            onChange={(address) => updateField('mailingAddress', address)}
            fieldClassName="add-caretaker-field"
          />

          <div className="add-caretaker-form-actions">
            <Button type="submit">
              Add caretaker
            </Button>
          </div>
        </form>
      </section>

      {confirmingCaretaker && (
        <div className="caretaker-confirm-overlay">
          <div className="caretaker-confirm-dialog">
            <h2>Confirm caretaker information</h2>

            <p>
              Please verify that the information below is correct before adding this caretaker.
            </p>

            <div className="caretaker-confirm-details">
              <div>
                <span>Name</span>
                <strong>{form.firstName} {form.lastName}</strong>
              </div>

              <div>
                <span>Email</span>
                <strong>{form.email}</strong>
              </div>

              <div>
                <span>Phone</span>
                <strong>{formatPhone(form.phone)}</strong>
              </div>

              <div>
                <span>Mailing address</span>
                <strong>{formatAddress(form.mailingAddress)}</strong>
              </div>

              <div>
                <span>Authorized for</span>
                <strong>
                  {myChildren.find((child) => child.id === selectedChildId)?.firstName}{' '}
                  {myChildren.find((child) => child.id === selectedChildId)?.lastName}
                </strong>
              </div>
            </div>

            <div className="caretaker-confirm-actions">
              <Button
                variant="ghost"
                onClick={() => setConfirmingCaretaker(false)}
              >
                Cancel
              </Button>

              <Button onClick={handleConfirmAddCaretaker} disabled={busy}>
                Confirm and add
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
