import { useState, type InputHTMLAttributes, type ReactNode } from "react";
import { Eye, EyeOff, X } from "lucide-react";

export type InputBoxSize = "sm" | "md" | "lg";

export interface InputBoxProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "size" | "prefix"> {
  id: string;
  label?: string;
  hideLabel?: boolean;
  hint?: string;
  error?: string | null;
  size?: InputBoxSize;
  prefix?: ReactNode;
  leftIcon?: ReactNode;
  clearable?: boolean;
  onClear?: () => void;
  revealable?: boolean;
  shortcut?: string;
  endAddon?: ReactNode;
  containerClassName?: string;
}

export function InputBox({
  id,
  label,
  hideLabel = false,
  hint,
  error,
  size = "md",
  prefix,
  leftIcon,
  clearable = false,
  onClear,
  revealable = false,
  shortcut,
  endAddon,
  containerClassName = "",
  className = "",
  type = "text",
  value,
  disabled,
  ...props
}: InputBoxProps) {
  const [revealed, setRevealed] = useState(false);

  const effectiveType = revealable && type === "password" ? (revealed ? "text" : "password") : type;
  const hasValue = typeof value === "string" ? value.length > 0 : Boolean(value);
  const showClear = clearable && hasValue && !disabled && Boolean(onClear);

  return (
    <div className={["ui-field", containerClassName].filter(Boolean).join(" ")}>
      {label && (
        <div className={hideLabel ? "sr-only" : "ui-field__header"}>
          <label htmlFor={id} className="ui-field__label">
            {label}
          </label>
          {hint && <span className="ui-field__hint">{hint}</span>}
        </div>
      )}

      <div className="ui-input-row">
        <div
          className={[
            "ui-input-box",
            `ui-input-box--${size}`,
            error ? "is-invalid" : "",
            disabled ? "is-disabled" : "",
            endAddon ? "has-addon" : "",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          {leftIcon && (
            <span className="ui-input-box__slot ui-input-box__slot--left" aria-hidden="true">
              {leftIcon}
            </span>
          )}

          {prefix && <span className="ui-input-box__prefix mono">{prefix}</span>}

          <input
            id={id}
            type={effectiveType}
            value={value}
            disabled={disabled}
            aria-invalid={error ? true : undefined}
            className={["ui-input-box__input", className].filter(Boolean).join(" ")}
            {...props}
          />

          {(showClear || revealable || (shortcut && !hasValue)) && (
            <span className="ui-input-box__actions">
              {shortcut && !hasValue && <kbd aria-hidden="true">{shortcut}</kbd>}

              {showClear && (
                <button
                  type="button"
                  className="ui-input-box__icon-btn"
                  onClick={onClear}
                  aria-label={`Clear ${label ?? "input"}`}
                >
                  <X size={14} strokeWidth={1.5} />
                </button>
              )}

              {revealable && type === "password" && (
                <button
                  type="button"
                  className="ui-input-box__icon-btn"
                  onClick={() => setRevealed((prev) => !prev)}
                  aria-label={revealed ? "Hide token" : "Show token"}
                  aria-pressed={revealed}
                >
                  {revealed ? (
                    <EyeOff size={15} strokeWidth={1.5} />
                  ) : (
                    <Eye size={15} strokeWidth={1.5} />
                  )}
                </button>
              )}
            </span>
          )}
        </div>

        {endAddon && <div className="ui-input-row__addon">{endAddon}</div>}
      </div>

      {error && (
        <p className="ui-field__error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
