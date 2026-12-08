import { useState } from 'react'
import { useApp } from '../context/AppContext.jsx'
import SearchInput from '../components/ui/SearchInput.jsx'
import { matchesChildSearch } from '../utils/childSearch.js'
import Button from '../components/ui/Button.jsx'
import {
  formatCardNumber,
  getCardBrand,
  validateCardNumber,
  validateCVV,
  validateExpiration,
} from '../utils/validation.js'
import './Payments.css'

// A payment goes toward the child's whole balance. The server applies it to
// the oldest unpaid bill first, then the next, so the caretaker never has
// to split a payment across bills by hand.
export default function CaretakerPaymentsPage() {
  const { session, children, paymentRecords, getChildPayments, getChildBalance, makePayment } = useApp()

  const [search, setSearch] = useState('')
  const [selectedChildId, setSelectedChildId] = useState('')

  const [paying, setPaying] = useState(false)
  const [payAmount, setPayAmount] = useState('')
  const [cardNumber, setCardNumber] = useState('')
  const [nameOnCard, setNameOnCard] = useState('')
  const [expiration, setExpiration] = useState('')
  const [cvv, setCvv] = useState('')
  const [payError, setPayError] = useState('')
  const [paySuccess, setPaySuccess] = useState('')
  const [busy, setBusy] = useState(false)

  const activeChildren = children.filter((child) => child.active && child.primaryCaretakerId === session.id)
  const activeChildIds = new Set(activeChildren.map((child) => child.id))
  const archivedChildrenById = new Map()
  for (const payment of paymentRecords) {
    if (payment.primaryCaretakerId !== session.id || activeChildIds.has(payment.childId)) {
      continue
    }
    const archivedChild = archivedChildrenById.get(payment.childId)
    if (archivedChild) {
      archivedChild.balanceCents += Math.round(payment.balance * 100)
    } else {
      archivedChildrenById.set(payment.childId, {
        id: payment.childId,
        firstName: payment.childFirstName,
        lastName: payment.childLastName,
        primaryCaretakerId: payment.primaryCaretakerId,
        active: false,
        balanceCents: Math.round(payment.balance * 100),
      })
    }
  }
  const archivedChildren = [...archivedChildrenById.values()].filter((child) => child.balanceCents > 0)
  const myChildren = [...activeChildren, ...archivedChildren]
  const searchText = search.trim()
  const filteredChildren = myChildren.filter((child) => matchesChildSearch(child, searchText))
  const selectedChild = myChildren.find((child) => child.id === selectedChildId)

  const cardBrand = getCardBrand(cardNumber)
  const payments = selectedChildId ? getChildPayments(selectedChildId) : []
  const balance = selectedChildId ? getChildBalance(selectedChildId) : 0

  function selectChild(childId) {
    setSelectedChildId(childId)
    setPaying(false)
    setPayError('')
    setPaySuccess('')
  }

  function startPayment() {
    setPaying(true)
    setPayAmount(balance.toFixed(2))
    setCardNumber('')
    setNameOnCard('')
    setExpiration('')
    setCvv('')
    setPayError('')
    setPaySuccess('')
  }

  async function handlePaySubmit(event) {
    event.preventDefault()
    setPayError('')
    setPaySuccess('')

    const amount = Number(payAmount)
    const error =
      (!(amount > 0) && 'Enter an amount greater than $0.00.') ||
      (Math.round(amount * 100) > Math.round(balance * 100) &&
        `The amount can't be more than the balance of $${balance.toFixed(2)}.`) ||
      (!nameOnCard.trim() && 'Enter the name on the card.') ||
      validateCardNumber(cardNumber) ||
      validateExpiration(expiration) ||
      validateCVV(cvv)
    if (error) {
      setPayError(error)
      return
    }

    setBusy(true)
    const result = await makePayment(selectedChildId, payAmount, { cardNumber, nameOnCard, expiration, cvv })
    setBusy(false)

    if (!result.ok) {
      setPayError(result.error)
      return
    }

    setPaySuccess(
      `Payment of $${amount.toFixed(2)} was approved (confirmation ${result.authorizationCode}). ` +
        `Remaining balance: $${result.remainingBalance.toFixed(2)}.`
    )
    setPaying(false)
    setCardNumber('')
    setCvv('')
  }

  return (
    <div className="payments-page">
      <div className="payments-header">
        <div>
          <h1>Payments</h1>
          <p>View payment history and make payments for your children.</p>
        </div>
      </div>

      {paySuccess && (
        <div className="payments-success" role="status">
          {paySuccess}
        </div>
      )}

      <section className="payments-section">
        <div className="caretaker-payments-section-header">
          <div>
            <h2>Search My Children</h2>
            <p>Search by name or birth year. Archived children are shown only while they have a balance.</p>
          </div>
        </div>

        <div className="caretaker-payment-child-search">
          <SearchInput
            id="caretaker-payment-child-search"
            value={search}
            onChange={(value) => {
              setSearch(value)
              if (!value.trim()) {
                selectChild('')
              }
            }}
            placeholder="Search by name or birth year"
            label="Search my children"
          />
        </div>

        {!selectedChild && (
          <div className="payment-child-results">
            {filteredChildren.length === 0 ? (
              <p className="no-results">No children match your search.</p>
            ) : (
              filteredChildren.map((child) => (
                <button
                  key={child.id}
                  type="button"
                  className={`payment-child-result ${selectedChildId === child.id ? 'selected' : ''} ${
                    child.active ? '' : 'archived'
                  }`}
                  onClick={() => {
                    selectChild(child.id)
                    setSearch(`${child.firstName} ${child.lastName}`)
                  }}
                >
                  <strong>
                    {child.firstName} {child.lastName}
                  </strong>
                  <span>
                    {child.active ? '' : 'Archived · '}
                    Balance: ${getChildBalance(child.id).toFixed(2)}
                  </span>
                </button>
              ))
            )}
          </div>
        )}
      </section>

      {selectedChild && (
        <section className="payments-section">
          <div className="payments-section-header">
            <div>
              <h2>
                {selectedChild.firstName} {selectedChild.lastName}
              </h2>
              <p>Balance owed: ${balance.toFixed(2)}</p>
              {!selectedChild.active && <p>This child is archived; payment history remains available.</p>}
            </div>
            {balance > 0 && !paying && <Button onClick={startPayment}>Pay now</Button>}
          </div>

          {paying && (
            <form className="caretaker-payment-form" onSubmit={handlePaySubmit} noValidate>
              <h3>Make a payment</h3>
              <p className="section-description">
                Your payment is applied to the oldest unpaid bill first.
              </p>

              {payError && (
                <div className="payment-error" role="alert">
                  {payError}
                </div>
              )}

              <div className="payment-form-field">
                <label htmlFor="pay-amount">Amount</label>
                <input
                  id="pay-amount"
                  type="number"
                  min="0.01"
                  max={balance}
                  step="0.01"
                  value={payAmount}
                  onChange={(event) => setPayAmount(event.target.value)}
                />
              </div>

              <div className="payment-form-field">
                <label htmlFor="pay-name">Name on card</label>
                <input
                  id="pay-name"
                  type="text"
                  autoComplete="cc-name"
                  value={nameOnCard}
                  onChange={(event) => setNameOnCard(event.target.value)}
                />
              </div>

              <div className="payment-form-field">
                <label htmlFor="pay-card">
                  Card number (16 digits)
                  {cardBrand && <span className="card-brand-badge">{cardBrand.name}</span>}
                </label>
                <input
                  id="pay-card"
                  type="text"
                  inputMode="numeric"
                  autoComplete="cc-number"
                  value={cardNumber}
                  onChange={(event) => setCardNumber(formatCardNumber(event.target.value))}
                />
              </div>

              <div className="payment-form-row">
                <div className="payment-form-field">
                  <label htmlFor="pay-expiration">Expiration</label>
                  <input
                    id="pay-expiration"
                    type="text"
                    placeholder="MM/YY"
                    autoComplete="cc-exp"
                    value={expiration}
                    onChange={(event) => {
                      const value = event.target.value.replace(/\D/g, '').slice(0, 4)
                      setExpiration(value.length > 2 ? `${value.slice(0, 2)}/${value.slice(2)}` : value)
                    }}
                  />
                </div>

                <div className="payment-form-field">
                  <label htmlFor="pay-cvv">CVV</label>
                  <input
                    id="pay-cvv"
                    type="password"
                    inputMode="numeric"
                    autoComplete="cc-csc"
                    placeholder="3 digits"
                    maxLength={3}
                    value={cvv}
                    onChange={(event) => setCvv(event.target.value.replace(/\D/g, ''))}
                  />
                </div>
              </div>

              <div className="payment-form-actions">
                <Button type="submit" disabled={busy}>
                  {busy ? 'Processing…' : 'Submit payment'}
                </Button>
                <Button type="button" variant="secondary" onClick={() => setPaying(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          )}

          <h3>Payment history</h3>
          {payments.length === 0 ? (
            <p className="no-results">No payment records found for this child.</p>
          ) : (
            <div className="payment-records">
              {payments.map((payment) => (
                <div key={payment.id} className="payment-record">
                  <div className="payment-record-header">
                    <strong>Due {payment.dueOn}</strong>
                    <span>
                      {payment.balance > 0 ? `$${payment.balance.toFixed(2)} remaining` : 'Paid in full'}
                    </span>
                  </div>

                  <div className="info-row">
                    <span>Amount due</span>
                    <strong>${payment.amountDue.toFixed(2)}</strong>
                  </div>

                  <div className="info-row">
                    <span>Amount paid</span>
                    <strong>${payment.amountPaid.toFixed(2)}</strong>
                  </div>

                  <div className="info-row">
                    <span>Paid on</span>
                    <strong>{payment.paidOn || 'Not paid yet'}</strong>
                  </div>

                  {payment.notes && (
                    <div className="info-row">
                      <span>Notes</span>
                      <strong>{payment.notes}</strong>
                    </div>
                  )}

                  {payment.transactions.length > 0 && (
                    <ul className="payment-transactions">
                      {payment.transactions.map((t) => (
                        <li key={t.id}>
                          ${t.amount.toFixed(2)} on {t.paidAt.slice(0, 10)}
                          {t.cardLast4 ? ` · card ending ${t.cardLast4}` : ''}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  )
}
