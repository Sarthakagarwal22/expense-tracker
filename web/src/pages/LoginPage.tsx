import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Wallet } from 'lucide-react';
import { getGoogleLoginUrl } from '../services/api';

/** Sign-in page initiating Google OAuth and displaying any OAuth error feedback. */
export function LoginPage() {
  const [searchParams] = useSearchParams();
  const [isRedirecting, setIsRedirecting] = useState(false);

  const errorMessage = searchParams.get('error')
    ? 'Google sign-in failed. Please try again.'
    : null;

  const handleGoogleLogin = () => {
    setIsRedirecting(true);
    window.location.href = getGoogleLoginUrl();
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-brand">
          <div className="login-icon" aria-hidden="true">
            <Wallet size={32} />
          </div>
          <h1>Household Expense Tracker</h1>
          <p className="login-description">
            Track shared household expenses, split bills, and monitor spending together.
          </p>
        </div>

        {errorMessage && (
          <div className="error-banner" role="alert">
            {errorMessage}
          </div>
        )}

        <button
          type="button"
          className="btn btn-primary login-button"
          onClick={handleGoogleLogin}
          disabled={isRedirecting}
        >
          {isRedirecting ? 'Redirecting to Google...' : 'Continue with Google'}
        </button>
      </div>
    </div>
  );
}
