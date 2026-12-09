import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Loader2 } from "lucide-react";

export type ButtonVariant = "primary" | "accent" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
}

export function Button({
  variant = "secondary",
  size = "md",
  loading = false,
  leftIcon,
  rightIcon,
  disabled,
  className = "",
  type = "button",
  children,
  ...props
}: ButtonProps) {
  const classes = [
    "ui-btn",
    `ui-btn--${variant}`,
    `ui-btn--${size}`,
    loading ? "is-loading" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button type={type} className={classes} disabled={disabled || loading} {...props}>
      {loading ? (
        <span className="ui-btn__icon" aria-hidden="true">
          <Loader2 size={16} strokeWidth={1.5} className="ui-spin" />
        </span>
      ) : (
        leftIcon && (
          <span className="ui-btn__icon" aria-hidden="true">
            {leftIcon}
          </span>
        )
      )}
      <span className="ui-btn__label">{children}</span>
      {!loading && rightIcon && (
        <span className="ui-btn__icon" aria-hidden="true">
          {rightIcon}
        </span>
      )}
    </button>
  );
}
