import { useCallback, useEffect, useRef, useState } from "react";
import { KeyRound, Link2, LogIn, LogOut, Moon, RefreshCw, Sun, User } from "lucide-react";
import {
  exchangeGoogleCode,
  fetchHealth,
  getAuthProviders,
  listMyUrls,
  logoutSession,
  refreshSession,
  type AuthSessionData,
  type CreateUrlData,
  type PublicUser,
} from "./lib/api";
import { AuthDialog } from "./components/AuthDialog";
import { UrlCreator } from "./components/UrlCreator";
import { UrlLifecyclePanel } from "./components/UrlLifecyclePanel";
import { AnalyticsPanel } from "./components/AnalyticsPanel";
import { Button } from "./components/ui/Button";
import { InputBox } from "./components/ui/InputBox";
import { StatusBadge } from "./components/ui/StatusBadge";
import "./App.css";

type Status = "loading" | "healthy" | "unavailable";
type ThemeMode = "light" | "dark";

function getInitialTheme(): ThemeMode {
  if (typeof window === "undefined") {
    return "light";
  }
  const stored = window.localStorage?.getItem("url-shortener-theme");
  if (stored === "light" || stored === "dark") {
    return stored;
  }
  const prefersDark =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches;
  return prefersDark ? "dark" : "light";
}

function formatClockTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

const oauthExchangeCache = new Map<string, Promise<AuthSessionData>>();
let inFlightRefreshPromise: Promise<AuthSessionData> | null = null;

function exchangeGoogleCodeOnce(code: string): Promise<AuthSessionData> {
  const existing = oauthExchangeCache.get(code);
  if (existing) {
    return existing;
  }
  const pending = exchangeGoogleCode(code).finally(() => {
    oauthExchangeCache.delete(code);
  });
  oauthExchangeCache.set(code, pending);
  return pending;
}

function refreshSessionOnce(): Promise<AuthSessionData> {
  if (inFlightRefreshPromise) {
    return inFlightRefreshPromise;
  }
  inFlightRefreshPromise = refreshSession().finally(() => {
    inFlightRefreshPromise = null;
  });
  return inFlightRefreshPromise;
}

function App() {
  const [status, setStatus] = useState<Status>("loading");
  const [lastChecked, setLastChecked] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [user, setUser] = useState<PublicUser | null>(null);
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [selectedShortCode, setSelectedShortCode] = useState("");
  const [recentLinks, setRecentLinks] = useState<CreateUrlData[]>([]);
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage?.setItem("url-shortener-theme", theme);
  }, [theme]);

  const checkHealth = useCallback(async () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setStatus("loading");
    try {
      const result = await fetchHealth(controller.signal);
      if (controller.signal.aborted) {
        return;
      }
      if (result.success && result.data?.status === "ok") {
        setStatus("healthy");
        setLastChecked(new Date().toISOString());
        return;
      }
      setStatus("unavailable");
      setLastChecked(new Date().toISOString());
    } catch {
      if (controller.signal.aborted) {
        return;
      }
      setStatus("unavailable");
      setLastChecked(new Date().toISOString());
    }
  }, []);

  const loadUserLinks = useCallback(async (activeToken: string) => {
    if (!activeToken.trim()) {
      return;
    }
    try {
      const data = await listMyUrls(activeToken, { limit: 12 });
      setRecentLinks(data.items);
    } catch {
      // Ignore if backend uses legacy endpoints or token lacks list permission
    }
  }, []);

  const applySession = useCallback(
    (session: AuthSessionData) => {
      setUser(session.user);
      setToken(session.accessToken);
      void loadUserLinks(session.accessToken);
    },
    [loadUserLinks]
  );

  useEffect(() => {
    checkHealth();
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, [checkHealth]);

  useEffect(() => {
    let active = true;

    async function loadProviders() {
      try {
        const providers = await getAuthProviders();
        if (active && providers) {
          setGoogleEnabled(Boolean(providers.googleEnabled));
        }
      } catch {
        // Auth service optional in unit tests or offline health-only mode
      }
    }

    async function initSession() {
      const params = new URLSearchParams(window.location.search);
      const oauthCode = params.get("oauth_code");
      const oauthError = params.get("oauth_error");

      if (oauthError) {
        if (!active) {
          return;
        }
        setAuthError(`Google sign-in failed: ${oauthError}`);
        setAuthOpen(true);
        params.delete("oauth_error");
        const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}`;
        window.history.replaceState(null, "", nextUrl);
        return;
      }

      if (oauthCode) {
        try {
          const session = await exchangeGoogleCodeOnce(oauthCode);
          if (!active) {
            return;
          }
          params.delete("oauth_code");
          const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}`;
          window.history.replaceState(null, "", nextUrl);
          applySession(session);
        } catch (err) {
          if (!active) {
            return;
          }
          params.delete("oauth_code");
          const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ""}`;
          window.history.replaceState(null, "", nextUrl);
          setAuthError(err instanceof Error ? err.message : "Google sign-in failed");
          setAuthOpen(true);
        }
        return;
      }

      try {
        const session = await refreshSessionOnce();
        if (active && session?.accessToken) {
          applySession(session);
        }
      } catch {
        // No active refresh cookie; stay signed out silently
      }
    }

    void loadProviders();
    void initSession();
    return () => {
      active = false;
    };
  }, [applySession]);

  function handleCreated(created: CreateUrlData) {
    setSelectedShortCode(created.shortCode);
    setRecentLinks((prev) =>
      [created, ...prev.filter((item) => item.shortCode !== created.shortCode)].slice(0, 12)
    );
  }

  async function handleLogout() {
    try {
      await logoutSession(token);
    } catch {
      // Clear local session regardless of network outcome
    }
    setUser(null);
    setToken("");
    setRecentLinks([]);
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar__inner">
          <div className="brand">
            <div className="brand__mark" aria-hidden="true">
              <Link2 size={18} strokeWidth={1.75} />
            </div>
            <div className="brand__text">
              <h1 className="brand__title">URL Shortener</h1>
              <p className="brand__subtitle">Edge routing and click telemetry</p>
            </div>
          </div>

          <div className="topbar__controls">
            <section className="health-pill" aria-label="Backend Connectivity">
              <h2 className="sr-only">Backend Connectivity</h2>
              {status === "loading" && <span>Checking backend status...</span>}
              {status === "healthy" && (
                <>
                  <StatusBadge tone="positive" label="Healthy" />
                  {lastChecked && (
                    <span className="health-pill__time mono tabular">
                      {formatClockTime(lastChecked)}
                    </span>
                  )}
                </>
              )}
              {status === "unavailable" && (
                <>
                  <StatusBadge tone="negative" label="Unavailable" />
                  <Button
                    variant="secondary"
                    size="sm"
                    leftIcon={<RefreshCw size={14} strokeWidth={1.5} />}
                    onClick={checkHealth}
                  >
                    Retry
                  </Button>
                </>
              )}
            </section>

            {user ? (
              <div className="account-pill">
                <User size={14} strokeWidth={1.5} aria-hidden="true" />
                <span className="account-pill__name">
                  {user.displayName || user.username || user.email}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  leftIcon={<LogOut size={14} strokeWidth={1.5} />}
                  onClick={handleLogout}
                >
                  Sign out
                </Button>
              </div>
            ) : (
              <>
                <form className="token-control" onSubmit={(e) => e.preventDefault()}>
                  <InputBox
                    id="bearer-token-input"
                    label="API Bearer Token"
                    hideLabel
                    type="password"
                    size="sm"
                    leftIcon={<KeyRound size={14} strokeWidth={1.5} />}
                    placeholder="Dev JWT (optional if signed in)"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    revealable
                    clearable
                    onClear={() => setToken("")}
                  />
                </form>

                <Button
                  variant="accent"
                  size="sm"
                  leftIcon={<LogIn size={14} strokeWidth={1.5} />}
                  onClick={() => {
                    setAuthError(null);
                    setAuthOpen(true);
                  }}
                >
                  Sign in
                </Button>
              </>
            )}

            <Button
              variant="secondary"
              size="sm"
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
              leftIcon={
                theme === "dark" ? (
                  <Sun size={15} strokeWidth={1.5} />
                ) : (
                  <Moon size={15} strokeWidth={1.5} />
                )
              }
              onClick={() => setTheme((prev) => (prev === "dark" ? "light" : "dark"))}
            >
              {theme === "dark" ? "Light" : "Dark"}
            </Button>
          </div>
        </div>
      </header>

      <main className="workspace">
        <UrlCreator
          token={token}
          recentLinks={recentLinks}
          selectedShortCode={selectedShortCode}
          onCreated={handleCreated}
          onSelectShortCode={setSelectedShortCode}
        />
        <UrlLifecyclePanel
          token={token}
          selectedShortCode={selectedShortCode}
          onSelectShortCode={setSelectedShortCode}
        />
        <AnalyticsPanel token={token} selectedShortCode={selectedShortCode} />
      </main>

      <AuthDialog
        open={authOpen}
        googleEnabled={googleEnabled}
        initialError={authError}
        onClose={() => setAuthOpen(false)}
        onAuthenticated={applySession}
      />
    </div>
  );
}

export default App;
