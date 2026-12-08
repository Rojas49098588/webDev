import Button from '../ui/Button.jsx'

// The code itself is never shown on this page: it only goes to the user's
// email (for now, the API server's terminal window stands in for email).
export default function SecurityCodeStep({ maskedEmail, code, setCode, error, notice, busy, onSubmit, onResend, onStartOver }) {
  return (
    <form className="auth-form" onSubmit={onSubmit} noValidate>
      <h2>Enter your code</h2>
      <p className="auth-subtitle">
        We sent a 4-digit code to {maskedEmail}. It expires in 5 minutes.
      </p>

      <label htmlFor="code">Security code</label>
      <input
        id="code"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={4}
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
        aria-invalid={Boolean(error)}
      />

      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="success-message" role="status">
          {notice}
        </p>
      )}

      <Button type="submit" disabled={busy || code.length !== 4}>
        Verify and continue
      </Button>
      <Button type="button" variant="quiet" onClick={onResend} disabled={busy}>
        Resend code
      </Button>
      <Button type="button" variant="quiet" onClick={onStartOver} disabled={busy}>
        Use a different account
      </Button>
    </form>
  )
}
