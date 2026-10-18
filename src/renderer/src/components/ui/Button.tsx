import type { ComponentPropsWithRef } from 'react';

export function Button({
  variant = 'ghost',
  busy = false,
  busyLabel = '处理中…',
  className,
  children,
  disabled,
  type = 'button',
  ref,
  ...rest
}: ComponentPropsWithRef<'button'> & {
  variant?: 'primary' | 'ghost' | 'danger';
  busy?: boolean;
  busyLabel?: string;
}) {
  return (
    <button
      {...rest}
      ref={ref}
      type={type}
      className={['btn', `btn-${variant}`, className].filter(Boolean).join(' ')}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
    >
      <span className="btn-stack">
        <span className="btn-label" aria-hidden={busy || undefined}>
          {children}
        </span>
        <span className="btn-label" aria-hidden={busy ? undefined : true}>
          {busyLabel}
        </span>
      </span>
    </button>
  );
}
