import { useEffect, useState, type FormEvent } from "react";
import { Calendar, Power, Search, Trash2 } from "lucide-react";
import {
  disableUrl,
  enableUrl,
  getUrlMetadata,
  softDeleteUrl,
  updateExpiration,
  type UrlMetadataData,
} from "../lib/api";
import { Button } from "./ui/Button";
import { InputBox } from "./ui/InputBox";
import { StatusBadge } from "./ui/StatusBadge";

interface UrlLifecyclePanelProps {
  token: string;
  selectedShortCode: string;
  onSelectShortCode: (code: string) => void;
}

export function UrlLifecyclePanel({
  token,
  selectedShortCode,
  onSelectShortCode,
}: UrlLifecyclePanelProps) {
  const [lookupInput, setLookupInput] = useState(selectedShortCode);
  const [metadata, setMetadata] = useState<UrlMetadataData | null>(null);
  const [nextExpirationLocal, setNextExpirationLocal] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setLookupInput(selectedShortCode);
  }, [selectedShortCode]);

  async function loadMetadata(code: string) {
    const trimmed = code.trim();
    if (!trimmed) {
      setError("Enter a short code to inspect");
      return;
    }

    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const data = await getUrlMetadata(trimmed);
      setMetadata(data);
      onSelectShortCode(data.shortCode);
    } catch (err) {
      setMetadata(null);
      setError(err instanceof Error ? err.message : "Failed to load metadata");
    } finally {
      setLoading(false);
    }
  }

  async function handleLookup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await loadMetadata(lookupInput);
  }

  async function runMutation(action: () => Promise<void>) {
    if (!token.trim()) {
      setError("Enter a Bearer token above to manage this URL");
      return;
    }
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Operation failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="panel col-lifecycle" aria-labelledby="lifecycle-heading">
      <div className="panel__header">
        <div className="panel__title-group">
          <h2 id="lifecycle-heading" className="panel__title">
            Manage Short URL
          </h2>
          <p className="panel__desc">
            Inspect route state, toggle availability, or update expiration
          </p>
        </div>
      </div>

      <form onSubmit={handleLookup}>
        <InputBox
          id="lookup-code-input"
          label="Short code"
          prefix="/"
          size="md"
          placeholder="q0U"
          value={lookupInput}
          onChange={(e) => setLookupInput(e.target.value)}
          clearable
          onClear={() => setLookupInput("")}
          endAddon={
            <Button
              type="submit"
              variant="secondary"
              size="md"
              loading={loading}
              leftIcon={<Search size={15} strokeWidth={1.5} />}
            >
              {loading ? "Loading..." : "Lookup"}
            </Button>
          }
        />
      </form>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}

      {notice && (
        <div className="alert alert-success" role="status">
          {notice}
        </div>
      )}

      {metadata && (
        <div className="inspector-card">
          <div className="inspector-card__header">
            <code>/{metadata.shortCode}</code>
            <StatusBadge
              tone={metadata.status === "ACTIVE" ? "positive" : "warning"}
              label={metadata.status === "ACTIVE" ? "Active" : "Disabled"}
            />
          </div>

          <dl className="meta-list">
            <dt>Target</dt>
            <dd>{metadata.longUrl}</dd>
            <dt>Expires</dt>
            <dd className="mono">{metadata.expiresAt ?? "Never"}</dd>
            <dt>Updated</dt>
            <dd className="mono">{metadata.updatedAt}</dd>
          </dl>

          <div className="action-row">
            {metadata.status === "ACTIVE" ? (
              <Button
                variant="secondary"
                size="md"
                disabled={loading}
                leftIcon={<Power size={15} strokeWidth={1.5} />}
                onClick={() =>
                  runMutation(async () => {
                    const updated = await disableUrl(metadata.shortCode, token);
                    setMetadata(updated);
                    setNotice("Short URL disabled");
                  })
                }
              >
                Disable
              </Button>
            ) : (
              <Button
                variant="accent"
                size="md"
                disabled={loading}
                leftIcon={<Power size={15} strokeWidth={1.5} />}
                onClick={() =>
                  runMutation(async () => {
                    const updated = await enableUrl(metadata.shortCode, token);
                    setMetadata(updated);
                    setNotice("Short URL enabled");
                  })
                }
              >
                Enable
              </Button>
            )}

            <Button
              variant="danger"
              size="md"
              disabled={loading}
              leftIcon={<Trash2 size={15} strokeWidth={1.5} />}
              onClick={() =>
                runMutation(async () => {
                  await softDeleteUrl(metadata.shortCode, token);
                  setMetadata(null);
                  setNotice(`Soft-deleted ${metadata.shortCode}`);
                })
              }
            >
              Soft Delete
            </Button>
          </div>

          <div className="expiration-controls">
            <InputBox
              id="next-expiration-input"
              label="New expiration"
              hideLabel
              aria-label="New expiration"
              type="datetime-local"
              size="sm"
              leftIcon={<Calendar size={15} strokeWidth={1.5} />}
              value={nextExpirationLocal}
              onChange={(e) => setNextExpirationLocal(e.target.value)}
            />

            <div className="action-row">
              <Button
                variant="secondary"
                size="sm"
                disabled={loading || !nextExpirationLocal}
                onClick={() =>
                  runMutation(async () => {
                    const iso = new Date(nextExpirationLocal).toISOString();
                    const updated = await updateExpiration(metadata.shortCode, iso, token);
                    setMetadata(updated);
                    setNextExpirationLocal("");
                    setNotice("Expiration updated");
                  })
                }
              >
                Set Expiration
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={loading}
                onClick={() =>
                  runMutation(async () => {
                    const updated = await updateExpiration(metadata.shortCode, null, token);
                    setMetadata(updated);
                    setNotice("Expiration cleared");
                  })
                }
              >
                Clear Expiration
              </Button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
