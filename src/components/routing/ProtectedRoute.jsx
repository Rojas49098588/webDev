import { Navigate, useLocation } from 'react-router-dom'
import { useApp } from '../../context/AppContext.jsx'

// Page-level gate for a nicer experience. It is not the security boundary:
// the API server checks the session and role on every request.
export default function ProtectedRoute({ children, role, allowMustChangePassword = false }) {
  const { ready, loaded, isAuthenticated, session, currentAccount } = useApp()
  const location = useLocation()

  if (!ready) {
    return <p className="page-loading">Loading…</p>
  }
  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location }} />
  }
  if (role && session.role !== role) {
    return <Navigate to="/login" replace />
  }
  if (currentAccount.mustChangePassword && !allowMustChangePassword) {
    return <Navigate to="/set-password" replace />
  }
  if (!currentAccount.mustChangePassword && !loaded) {
    return <p className="page-loading">Loading…</p>
  }
  return children
}
