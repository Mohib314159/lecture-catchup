import type { ReactNode } from 'react';

export interface EmptyStateProps {
  title: ReactNode;
  body?: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
  className?: string;
}

export function EmptyState({ title, body, action, icon, className = '' }: EmptyStateProps) {
  return (
    <div className={`flex flex-col items-center justify-center px-6 py-12 text-center ${className}`}>
      {icon && <div className="mb-3 text-ink-3">{icon}</div>}
      <div className="lc-empty-title text-base font-medium text-ink">{title}</div>
      {body && <div className="mt-1 max-w-sm text-sm text-ink-3">{body}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
