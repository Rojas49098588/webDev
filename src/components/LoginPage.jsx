import { useState } from 'react'
import { useNavigate, Navigate } from 'react-router-dom'
import { useApp } from '../context/AppContext.jsx'
import AuthSplitLayout from './layout/AuthSplitLayout.jsx'
import SignInStep from './auth/SignInStep.jsx'
import SecurityCodeStep from './auth/SecurityCodeStep.jsx'

function roleHome(role) {
  if (role === 'admin') return '/admin'
  if (role === 'staff') return '/staff'
  return '/caretaker'
}

export default function LoginPage() {
  const { ready, isAuthenticated, session, login, resendCode, verifySecurityCode, cancelLogin, pendingLogin } = useApp()
  const navigate = useNavigate()

  const [step, setStep] = useState('credentials')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  if (!ready) {
    return null
  }
  if (isAuthenticated) {
    return <Navigate to={roleHome(session.role)} replace />
  }

  async function handleCredentialsSubmit(e) {
    e.preventDefault()
    setError('')
    if (!username.trim() || !password) {
      setError('Username and password are required')
      return
    }
    setBusy(true)
    const result = await login(username.trim(), password)
    setBusy(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setPassword('')
    setStep('code')
  }

  async function handleCodeSubmit(e) {
    e.preventDefault()
    setError('')
    setNotice('')
    setBusy(true)
    const result = await verifySecurityCode(code.trim())
    setBusy(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    navigate(roleHome(result.role))
  }

  async function handleResend() {
    setCode('')
    setError('')
    setNotice('')
    const result = await resendCode()
    if (!result.ok) {
      setError(result.error)
      return
    }
    setNotice('A new code is on its way.')
  }

  function handleStartOver() {
    cancelLogin()
    setStep('credentials')
    setCode('')
    setError('')
    setNotice('')
  }

  if (step === 'code' && pendingLogin) {
    return (
      <AuthSplitLayout
        headline="One more step to keep records safe."
        tagline="Two-factor sign-in helps protect the children and families in your center's care."
      >
        <SecurityCodeStep
          maskedEmail={pendingLogin.maskedEmail}
          code={code}
          setCode={setCode}
          error={error}
          notice={notice}
          busy={busy}
          onSubmit={handleCodeSubmit}
          onResend={handleResend}
          onStartOver={handleStartOver}
        />
      </AuthSplitLayout>
    )
  }

  return (
    <AuthSplitLayout
      headline="Every child accounted for, every day."
      tagline="Sign in to manage enrollment, caretakers, and daily records for your center."
    >
      <SignInStep
        username={username}
        setUsername={setUsername}
        password={password}
        setPassword={setPassword}
        error={error}
        busy={busy}
        onSubmit={handleCredentialsSubmit}
      />
    </AuthSplitLayout>
  )
}
