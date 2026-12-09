import { useEffect, useState, type FormEvent } from "react";
import { BarChart3, Globe, Link2 } from "lucide-react";
import { getAnalytics, type AnalyticsSummaryData } from "../lib/api";
import { Button } from "./ui/Button";
import { InputBox } from "./ui/InputBox";

interface AnalyticsPanelProps {
  token: string;
  selectedShortCode: string;
}

export function AnalyticsPanel({ token, selectedShortCode }: AnalyticsPanelProps) {
  const [shortCode, setShortCode] = useState(selectedShortCode);
  const [summary, setSummary] = useState<AnalyticsSummaryData | null>(null);
  const [hoveredDay, setHoveredDay] = useState<{ date: string; clicks: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setShortCode(selectedShortCode);
  }, [selectedShortCode]);

  async function handleFetch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setHoveredDay(null);

    const trimmed = shortCode.trim();
    if (!trimmed) {
      setError("Enter a short code to view analytics");
      return;
    }
    if (!token.trim()) {
      setError("Enter a Bearer token above to query analytics");
      return;
    }

    setLoading(true);
    try {
      const data = await getAnalytics(trimmed, token);
      setSummary(data);
    } catch (err) {
      setSummary(null);
      setError(err instanceof Error ? err.message : "Failed to load analytics");
    } finally {
      setLoading(false);
    }
  }

  const dailySeries = summary?.dailyClicks ?? [];
  const maxDaily = Math.max(1, ...dailySeries.map((d) => d.clicks));
  const maxCountry = Math.max(1, ...(summary?.topCountries.map((c) => c.clicks) ?? [1]));
  const maxReferer = Math.max(1, ...(summary?.topReferers.map((r) => r.clicks) ?? [1]));

  const chartWidth = 640;
  const chartHeight = 200;
  const padLeft = 36;
  const padRight = 12;
  const padTop = 12;
  const padBottom = 28;
  const plotWidth = chartWidth - padLeft - padRight;
  const plotHeight = chartHeight - padTop - padBottom;

  return (
    <section className="panel col-analytics" aria-labelledby="analytics-heading">
      <div className="panel__header">
        <div className="panel__title-group">
          <h2 id="analytics-heading" className="panel__title">
            Click Analytics
          </h2>
          <p className="panel__desc">
            Daily redirect telemetry, top edge countries, and referrer sources
          </p>
        </div>

        <form onSubmit={handleFetch} style={{ minWidth: "280px", flex: "0 1 360px" }}>
          <InputBox
            id="analytics-code-input"
            label="Analytics short code"
            hideLabel
            aria-label="Analytics short code"
            prefix="/"
            size="md"
            placeholder="q0U"
            value={shortCode}
            onChange={(e) => setShortCode(e.target.value)}
            clearable
            onClear={() => setShortCode("")}
            endAddon={
              <Button
                type="submit"
                variant="accent"
                size="md"
                loading={loading}
                leftIcon={<BarChart3 size={15} strokeWidth={1.5} />}
              >
                {loading ? "Loading..." : "Load Analytics"}
              </Button>
            }
          />
        </form>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}

      {!summary && !error && (
        <div className="analytics-empty">
          <BarChart3 size={18} strokeWidth={1.5} aria-hidden="true" />
          <span>Enter a short code and load analytics to inspect click activity</span>
        </div>
      )}

      {summary && (
        <div className="telemetry-grid">
          <div className="chart-card">
            <div className="chart-card__header">
              <div>
                <h3 className="chart-card__label">Total Clicks ({summary.shortCode})</h3>
                <div className="chart-card__total tabular">{summary.totalClicks}</div>
              </div>

              {hoveredDay && (
                <div className="chart-card__hover mono tabular">
                  {hoveredDay.date}: {hoveredDay.clicks} clicks
                </div>
              )}
            </div>

            {dailySeries.length === 0 ? (
              <p className="muted-note">No daily click events recorded yet</p>
            ) : (
              <svg
                className="telemetry-chart"
                viewBox={`0 0 ${chartWidth} ${chartHeight}`}
                role="img"
                aria-label={`Daily click trend for ${summary.shortCode}`}
              >
                {(maxDaily >= 2 ? [0, 0.5, 1] : [0, 1]).map((fraction) => {
                  const y = padTop + plotHeight * (1 - fraction);
                  const tick = Math.round(maxDaily * fraction);
                  return (
                    <g key={fraction}>
                      <line
                        x1={padLeft}
                        y1={y}
                        x2={chartWidth - padRight}
                        y2={y}
                        className="telemetry-chart__grid"
                      />
                      <text
                        x={padLeft - 8}
                        y={y + 4}
                        textAnchor="end"
                        className="telemetry-chart__axis"
                      >
                        {tick}
                      </text>
                    </g>
                  );
                })}

                {dailySeries.map((day, idx) => {
                  const step = plotWidth / dailySeries.length;
                  const barWidth = Math.max(8, Math.min(40, step * 0.6));
                  const barHeight = Math.max(4, (day.clicks / maxDaily) * plotHeight);
                  const x = padLeft + idx * step + (step - barWidth) / 2;
                  const y = padTop + plotHeight - barHeight;
                  const labelStep = Math.max(1, Math.ceil(dailySeries.length / 7));
                  const showTick = idx % labelStep === 0 || idx === dailySeries.length - 1;
                  const isHovered = hoveredDay?.date === day.date;

                  return (
                    <g
                      key={day.date}
                      onMouseEnter={() => setHoveredDay(day)}
                      onMouseLeave={() => setHoveredDay(null)}
                    >
                      <rect
                        x={x}
                        y={y}
                        width={barWidth}
                        height={barHeight}
                        rx={4}
                        className={`telemetry-chart__bar ${isHovered ? "is-hovered" : ""}`}
                      >
                        <title>{`${day.date}: ${day.clicks}`}</title>
                      </rect>
                      {showTick && (
                        <text
                          x={x + barWidth / 2}
                          y={chartHeight - 6}
                          textAnchor="middle"
                          className="telemetry-chart__axis"
                        >
                          {day.date.slice(5)}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
            )}
          </div>

          <div className="breakdown-rail">
            <div className="breakdown-card">
              <h3 className="breakdown-card__title">
                <Globe size={15} strokeWidth={1.5} aria-hidden="true" />
                <span>Top countries</span>
              </h3>
              {summary.topCountries.length === 0 ? (
                <p className="muted-note">No country data yet</p>
              ) : (
                <ul className="breakdown-list">
                  {summary.topCountries.map((item) => (
                    <li key={item.country} className="breakdown-row">
                      <span
                        className="breakdown-row__fill"
                        style={{ width: `${(item.clicks / maxCountry) * 100}%` }}
                        aria-hidden="true"
                      />
                      <span className="breakdown-row__label">{item.country}</span>
                      <strong className="breakdown-row__count">{item.clicks}</strong>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="breakdown-card">
              <h3 className="breakdown-card__title">
                <Link2 size={15} strokeWidth={1.5} aria-hidden="true" />
                <span>Top referrers</span>
              </h3>
              {summary.topReferers.length === 0 ? (
                <p className="muted-note">No referrer data yet</p>
              ) : (
                <ul className="breakdown-list">
                  {summary.topReferers.map((item) => (
                    <li key={item.referer} className="breakdown-row">
                      <span
                        className="breakdown-row__fill"
                        style={{ width: `${(item.clicks / maxReferer) * 100}%` }}
                        aria-hidden="true"
                      />
                      <span className="breakdown-row__label">{item.referer}</span>
                      <strong className="breakdown-row__count">{item.clicks}</strong>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
