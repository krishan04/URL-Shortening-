import { useEffect, useState, type FormEvent } from "react";
import { Lock, Mail, User, X } from "lucide-react";
import {
  getGoogleStartUrl,
  loginUser,
  registerUser,
  type AuthSessionData,
} from "../lib/api";
import { Button } from "./ui/Button";
import { InputBox } from "./ui/InputBox";

interface AuthDialogProps {
  open: boolean;
  googleEnabled: boolean;
  initialError?: string | null;
  onClose: () => void;
  onAuthenticated: (session: AuthSessionData) => void;
}

export function AuthDialog({
  open,
  googleEnabled,
  initialError = null,
  onClose,
  onAuthenticated,
}: AuthDialogProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [identifier, setIdentifier] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(initialError);

  useEffect(() => {
    setError(initialError);
  }, [initialError]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const session =
        mode === "login"
          ? await loginUser({ identifier: identifier.trim(), password })
          : await registerUser({
              username: username.trim(),
              password,
              ...(email.trim() ? { email: email.trim() } : {}),
            });
      onAuthenticated(session);
      setPassword("");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-dialog-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-card__header">
          <div>
            <h2 id="auth-dialog-title" className="panel__title">
              {mode === "login" ? "Sign in" : "Create account"}
            </h2>
            <p className="panel__desc">
              {mode === "login"
                ? "Sign in with your username, email, or Google account"
                : "Register a new account to create and manage short links"}
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            aria-label="Close sign in dialog"
            leftIcon={<X size={16} strokeWidth={1.5} />}
            onClick={onClose}
          />
        </div>

        <div className="auth-tabs" role="tablist" aria-label="Authentication mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "login"}
            className={`auth-tab ${mode === "login" ? "is-active" : ""}`}
            onClick={() => {
              setMode("login");
              setError(null);
            }}
          >
            Sign in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "register"}
            className={`auth-tab ${mode === "register" ? "is-active" : ""}`}
            onClick={() => {
              setMode("register");
              setError(null);
            }}
          >
            Register
          </button>
        </div>

        <form onSubmit={handleSubmit} className="form-stack">
          {mode === "login" ? (
            <InputBox
              id="auth-identifier-input"
              label="Username or email"
              type="text"
              size="md"
              leftIcon={<User size={15} strokeWidth={1.5} />}
              placeholder="alice or alice@example.com"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              autoComplete="username"
              required
            />
          ) : (
            <>
              <InputBox
                id="auth-username-input"
                label="Username"
                type="text"
                size="md"
                leftIcon={<User size={15} strokeWidth={1.5} />}
                placeholder="alice"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                required
              />
              <InputBox
                id="auth-email-input"
                label="Email (optional)"
                type="email"
                size="md"
                leftIcon={<Mail size={15} strokeWidth={1.5} />}
                placeholder="alice@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
              />
            </>
          )}

          <InputBox
            id="auth-password-input"
            label="Password"
            type="password"
            size="md"
            leftIcon={<Lock size={15} strokeWidth={1.5} />}
            placeholder={mode === "register" ? "At least 8 characters" : "Enter password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            revealable
            required
          />

          {error && (
            <div className="alert alert-error" role="alert">
              {error}
            </div>
          )}

          <Button type="submit" variant="primary" size="lg" loading={submitting}>
            {mode === "login" ? "Sign in" : "Create account"}
          </Button>
        </form>

        <div className="auth-divider">
          <span>or</span>
        </div>

        {googleEnabled ? (
          <Button
            variant="secondary"
            size="lg"
            onClick={() => {
              window.location.assign(getGoogleStartUrl());
            }}
          >
            Continue with Google
          </Button>
        ) : (
          <div className="auth-sso-note">
            <Button variant="secondary" size="lg" disabled>
              Continue with Google
            </Button>
            <p className="muted-note">
              Configure <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> in{" "}
              <code>workers/auth-service/.dev.vars</code> to enable Google SSO.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
