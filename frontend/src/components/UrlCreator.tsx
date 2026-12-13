import { useEffect, useState, type FormEvent } from "react";
import {
  ArrowRight,
  Calendar,
  Check,
  Copy,
  ExternalLink,
  Link2,
} from "lucide-react";
import {
  ApiRequestError,
  checkShortCodeAvailability,
  createUrl,
  getShortUrlBase,
  type CreateUrlData,
} from "../lib/api";
import { Button } from "./ui/Button";
import { InputBox } from "./ui/InputBox";
import { StatusBadge } from "./ui/StatusBadge";

interface UrlCreatorProps {
  token: string;
  recentLinks: CreateUrlData[];
  selectedShortCode: string;
  onCreated: (created: CreateUrlData) => void;
  onSelectShortCode: (code: string) => void;
}

const EXPIRATION_PRESETS = [
  { id: "none", label: "No expiry", hours: null },
  { id: "1h", label: "1 hour", hours: 1 },
  { id: "24h", label: "24 hours", hours: 24 },
  { id: "7d", label: "7 days", hours: 24 * 7 },
] as const;

function toLocalDateTimeValue(hoursFromNow: number): string {
  const target = new Date(Date.now() + hoursFromNow * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}T${pad(target.getHours())}:${pad(target.getMinutes())}`;
}

function isRateLimitedError(err: unknown): boolean {
  if (typeof ApiRequestError === "function" && err instanceof ApiRequestError) {
    return err.status === 429;
  }
  return (
    typeof err === "object" &&
    err !== null &&
    "status" in err &&
    (err as { status?: unknown }).status === 429
  );
}

export function UrlCreator({
  token,
  recentLinks,
  selectedShortCode,
  onCreated,
  onSelectShortCode,
}: UrlCreatorProps) {
  const [longUrl, setLongUrl] = useState("");
  const [customCode, setCustomCode] = useState("");
  const [availability, setAvailability] = useState<{
    code: string;
    status: "checking" | "available" | "unavailable" | "rate_limited";
    reason?: string;
  } | null>(null);
  const [expiresAtLocal, setExpiresAtLocal] = useState("");
  const [activePreset, setActivePreset] = useState<string>("none");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CreateUrlData | null>(null);
  const [copied, setCopied] = useState(false);

  const shortUrlPrefix = `${getShortUrlBase().replace(/^https?:\/\//, "")}/`;

  useEffect(() => {
    const trimmed = customCode.trim();
    if (!trimmed) {
      setAvailability(null);
      return;
    }

    const controller = new AbortController();
    setAvailability({ code: trimmed, status: "checking" });

    const timer = window.setTimeout(async () => {
      try {
        const res = await checkShortCodeAvailability(trimmed, controller.signal);
        if (controller.signal.aborted) {
          return;
        }
        setAvailability(
          res.available
            ? { code: trimmed, status: "available" }
            : { code: trimmed, status: "unavailable", reason: res.reason ?? "Unavailable" }
        );
      } catch (err) {
        if (!controller.signal.aborted) {
          if (isRateLimitedError(err)) {
            setAvailability({
              code: trimmed,
              status: "rate_limited",
              reason: "Too many availability checks — wait a moment",
            });
            return;
          }
          setAvailability(null);
        }
      }
    }, 300);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [customCode]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setCopied(false);

    if (!token.trim()) {
      setError("Enter a Bearer token above before creating a short URL");
      return;
    }

    const trimmedUrl = longUrl.trim();
    if (!trimmedUrl) {
      setError("Enter a destination URL");
      return;
    }

    const trimmedAlias = customCode.trim();
    const expiresAt = expiresAtLocal ? new Date(expiresAtLocal).toISOString() : undefined;

    setSubmitting(true);
    try {
      const payload = trimmedAlias
        ? { longUrl: trimmedUrl, expiresAt, customCode: trimmedAlias }
        : { longUrl: trimmedUrl, expiresAt };
      const created = await createUrl(payload, token);
      setResult(created);
      setLongUrl("");
      setCustomCode("");
      setAvailability(null);
      setExpiresAtLocal("");
      setActivePreset("none");
      onCreated(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create short URL");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopy() {
    if (!result) {
      return;
    }
    try {
      await navigator.clipboard?.writeText(result.shortUrl);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  function applyPreset(presetId: string, hours: number | null) {
    setActivePreset(presetId);
    if (hours === null) {
      setExpiresAtLocal("");
      return;
    }
    setExpiresAtLocal(toLocalDateTimeValue(hours));
  }

  const trimmedCustom = customCode.trim();
  const matchingAvailability =
    trimmedCustom && availability?.code === trimmedCustom ? availability : null;
  const customHint =
    matchingAvailability?.status === "checking"
      ? "Checking availability..."
      : matchingAvailability?.status === "available"
        ? "Available"
        : "3–32 chars: letters, numbers, - and _";

  return (
    <section className="panel col-creator" aria-labelledby="creator-heading">
      <div className="panel__header">
        <div className="panel__title-group">
          <h2 id="creator-heading" className="panel__title">
            Shorten URL
          </h2>
          <p className="panel__desc">
            Allocate a Base62 code or claim a custom link on {shortUrlPrefix}
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="form-stack">
        <InputBox
          id="long-url-input"
          label="Destination URL"
          type="url"
          size="lg"
          leftIcon={<Link2 size={16} strokeWidth={1.5} />}
          placeholder="https://example.com/very/long/path"
          value={longUrl}
          onChange={(e) => setLongUrl(e.target.value)}
          clearable
          onClear={() => setLongUrl("")}
          required
        />

        <InputBox
          id="custom-code-input"
          label="Custom alias (optional)"
          hint={customHint}
          type="text"
          size="md"
          prefix={shortUrlPrefix}
          placeholder="my-launch"
          value={customCode}
          onChange={(e) => setCustomCode(e.target.value)}
          clearable
          onClear={() => setCustomCode("")}
          error={
            matchingAvailability?.status === "unavailable"
              ? (matchingAvailability.reason ?? "Short code is already taken")
              : matchingAvailability?.status === "rate_limited"
                ? (matchingAvailability.reason ?? "Too many availability checks — wait a moment")
                : null
          }
        />

        <div className="ui-field">
          <div className="ui-field__header">
            <span className="ui-field__label">Quick expiration</span>
            <span className="ui-field__hint">Optional local timestamp</span>
          </div>

          <div className="preset-row" role="group" aria-label="Expiration presets">
            {EXPIRATION_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`preset-chip ${activePreset === preset.id ? "is-active" : ""}`}
                onClick={() => applyPreset(preset.id, preset.hours)}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <InputBox
            id="expires-at-input"
            label="Expiration (optional, local time)"
            hideLabel
            type="datetime-local"
            size="md"
            leftIcon={<Calendar size={16} strokeWidth={1.5} />}
            value={expiresAtLocal}
            onChange={(e) => {
              setExpiresAtLocal(e.target.value);
              setActivePreset(e.target.value ? "custom" : "none");
            }}
            clearable
            onClear={() => {
              setExpiresAtLocal("");
              setActivePreset("none");
            }}
          />
        </div>

        <div className="action-row">
          <Button
            type="submit"
            variant="primary"
            size="lg"
            loading={submitting}
            rightIcon={<ArrowRight size={16} strokeWidth={1.5} />}
          >
            {submitting ? "Shortening..." : "Create Short URL"}
          </Button>
        </div>
      </form>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}

      {result && (
        <div className="route-ticket" aria-label="Created short URL">
          <div className="route-ticket__top">
            <StatusBadge
              tone="positive"
              label={result.status === "ACTIVE" ? "Active" : "Disabled"}
            />
            <div className="route-ticket__meta mono">
              <span>Code: {result.shortCode}</span>
              <span>302</span>
            </div>
          </div>

          <div className="route-ticket__url-row">
            <a
              href={result.shortUrl}
              target="_blank"
              rel="noreferrer"
              className="route-ticket__link"
            >
              <span>{result.shortUrl}</span>
              <ExternalLink size={14} strokeWidth={1.5} aria-hidden="true" />
            </a>

            <Button
              variant="secondary"
              size="sm"
              leftIcon={
                copied ? <Check size={15} strokeWidth={1.5} /> : <Copy size={15} strokeWidth={1.5} />
              }
              onClick={handleCopy}
            >
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        </div>
      )}

      {recentLinks.length > 0 && (
        <div className="recent-links">
          <p className="recent-links__heading">Your links</p>
          <ul className="recent-links__list">
            {recentLinks.map((item) => (
              <li key={item.shortCode}>
                <button
                  type="button"
                  className={`recent-links__item ${selectedShortCode === item.shortCode ? "is-selected" : ""
                    }`}
                  onClick={() => onSelectShortCode(item.shortCode)}
                >
                  <span className="recent-links__code">/{item.shortCode}</span>
                  <span className="recent-links__target">{item.longUrl}</span>
                  <span
                    className="mono tabular"
                    style={{ fontSize: "12px", color: "var(--text-muted)" }}
                  >
                    {item.expiresAt ? "Expiring" : "Permanent"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
