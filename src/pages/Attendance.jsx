import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useApp } from '../context/AppContext.jsx'
import './Attendance.css'

// Times are already the center's local time ("2026-12-06T08:15:00").
export function formatTime(dateTime) {
  const [hours, minutes] = dateTime.slice(11, 16).split(':').map(Number)
  const suffix = hours < 12 ? 'AM' : 'PM'
  return `${hours % 12 || 12}:${String(minutes).padStart(2, '0')} ${suffix}`
}

export default function Attendance() {
  const {
  children,
  users,
  recordAttendance,
  getAttendanceForDate,
} = useApp()

  // Local date (toISOString would give tomorrow's date in the evening).
  const [selectedDate, setSelectedDate] = useState(
    new Date().toLocaleDateString('en-CA')
  )

  const [selectedChildId, setSelectedChildId] = useState('')
  const [attendanceType, setAttendanceType] = useState('drop-off')
  const [selectedCaretakerId, setSelectedCaretakerId] = useState('')
  const [medicationsReceived, setMedicationsReceived] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const activeChildren = children.filter((child) => child.active)
  const selectedChild = children.find(
  (child) => child.id === selectedChildId
)

  // The primary caretaker (an account) plus the child's authorized
  // caretakers. The server checks the choice again when recording.
  const primaryCaretaker = selectedChild
    ? users.find((user) => user.id === selectedChild.primaryCaretakerId)
    : null
  const authorizedCaretakers = selectedChild
    ? [
        ...(primaryCaretaker ? [primaryCaretaker] : []),
        ...(selectedChild.authorizedCaretakers ?? []),
      ]
    : []
  const childHasMedications = Boolean(selectedChild?.medications?.length)

  const dailyAttendance = getAttendanceForDate(selectedDate)

  async function handleSubmit(event) {
    event.preventDefault()

    setError('')
    setSuccess('')

    if (!selectedChildId) {
      setError('Please select a child.')
      return
    }

    if (!selectedCaretakerId) {
      setError('Please select the person picking up or dropping off the child.')
      return
    }

    setBusy(true)
    const result = await recordAttendance(
      selectedChildId,
      attendanceType,
      selectedCaretakerId,
      attendanceType === 'drop-off' && childHasMedications ? medicationsReceived : null
    )
    setBusy(false)

    if (!result.ok) {
      setError(result.error)
      return
    }

    setSuccess(
      `${result.record.childFirstName} ${result.record.childLastName} ${
        attendanceType === 'drop-off' ? 'drop-off' : 'pickup'
      } was recorded successfully.`
    )

    setSelectedCaretakerId('')
    setMedicationsReceived(false)

    // Keep the selected child and attendance type so staff can
    // quickly record another attendance event if needed.
  }

  return (
    <div className="attendance-page">
      <div className="attendance-header">
        <div>
          <h1>Attendance</h1>
          <p>Record child drop-off and pickup activity.</p>
        </div>

        <Link to="/staff" className="back-button">
          Back to Staff Home
        </Link>
      </div>

      {/* ============================================================
          RECORD ATTENDANCE
          ============================================================ */}

      <section className="attendance-section">
        <h2>Record Attendance</h2>

        {error && (
          <div className="attendance-error" role="alert">
            {error}
          </div>
        )}

        {success && (
          <div className="attendance-success" role="status">
            {success}
          </div>
        )}

        <form onSubmit={handleSubmit} className="attendance-form">
          <div className="attendance-field">
            <label htmlFor="attendance-child">
              Child
            </label>

            <select
              id="attendance-child"
              value={selectedChildId}
              onChange={(event) => {
                setSelectedChildId(event.target.value)
                setSelectedCaretakerId('')
              }}
            >
              <option value="">Select a child</option>

              {activeChildren.map((child) => (
                <option key={child.id} value={child.id}>
                  {child.firstName} {child.lastName}
                </option>
              ))}
            </select>
          </div>

          <div className="attendance-field">
            <label htmlFor="attendance-type">
              Activity
            </label>

            <select
              id="attendance-type"
              value={attendanceType}
              onChange={(event) => setAttendanceType(event.target.value)}
            >
              <option value="drop-off">Drop-off</option>
              <option value="pickup">Pickup</option>
            </select>
          </div>

          <div className="attendance-field">
            <label htmlFor="attendance-caretaker">
              Person dropping off / picking up
            </label>

            <select
              id="attendance-caretaker"
              value={selectedCaretakerId}
              onChange={(event) => setSelectedCaretakerId(event.target.value)}
              disabled={!selectedChildId}
            >
              <option value="">
                {selectedChildId
                  ? 'Select an authorized caretaker'
                  : 'Select a child first'}
              </option>

              {authorizedCaretakers.map((caretaker) => (
                <option key={caretaker.id} value={caretaker.id}>
                  {caretaker.firstName} {caretaker.lastName}
                  {caretaker.id === selectedChild.primaryCaretakerId
                    ? ' — Primary caretaker'
                    : ''}
                </option>
              ))}
            </select>
          </div>

          {attendanceType === 'drop-off' && childHasMedications && (
            <label className="attendance-checkbox">
              <input
                type="checkbox"
                checked={medicationsReceived}
                onChange={(event) => setMedicationsReceived(event.target.checked)}
              />
              Medications received at drop-off
            </label>
          )}

          <button type="submit" className="attendance-submit" disabled={busy}>
            Record {attendanceType === 'drop-off' ? 'Drop-Off' : 'Pickup'}
          </button>
        </form>
      </section>

      {/* ============================================================
          VIEW ATTENDANCE FOR A DAY
          ============================================================ */}

      <section className="attendance-section">
        <h2>Attendance for a Given Day</h2>

        <div className="attendance-date-picker">
          <label htmlFor="attendance-date">
            Select date
          </label>

          <input
            id="attendance-date"
            type="date"
            value={selectedDate}
            onChange={(event) => setSelectedDate(event.target.value)}
          />
        </div>

        {dailyAttendance.length === 0 ? (
          <p className="attendance-empty">
            No attendance records for this date.
          </p>
        ) : (
          <div className="attendance-table-wrapper">
            <table className="attendance-table">
              <thead>
                <tr>
                  <th>Child</th>
                  <th>Activity</th>
                  <th>Caretaker</th>
                  <th>Time</th>
                </tr>
              </thead>

              <tbody>
                {dailyAttendance.map((record) => (
                  <tr key={record.id}>
                    <td>
                      {record.childFirstName} {record.childLastName}
                      {children.find((child) => child.id === record.childId)?.active === false && (
                        <span className="attendance-archived-badge">Archived</span>
                      )}
                    </td>

                    <td>
                      {record.type === 'drop-off' ? 'Drop-off' : 'Pickup'}
                    </td>

                    <td>
                      {record.caretakerFirstName}{' '}
                      {record.caretakerLastName}
                    </td>

                    <td>{formatTime(record.dateTime)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="attendance-records-link">
        <div>
          <h2>Attendance Records by Child</h2>
          <p>
            View the complete attendance history for an individual child.
          </p>
        </div>

        <Link to="/staff/attendance/records" className="attendance-records-button">
          View Attendance Records by Child
        </Link>
      </div>

    </div>
  )
}