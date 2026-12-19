import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ShieldAlert,
  UserRound,
} from 'lucide-react';
import type { AlertStatus, RiskLevel } from '../../types/clinical';

export function RiskIndicator({
  level,
  compact = false,
}: {
  level: RiskLevel;
  compact?: boolean;
}) {
  if (level === 'RED') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-red-50 font-medium text-red-800 whitespace-nowrap shrink-0 ${
          compact ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-xs'
        }`}
      >
        <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        RED · Urgent
      </span>
    );
  }
  if (level === 'YELLOW') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 font-medium text-amber-900 whitespace-nowrap shrink-0 ${
          compact ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-xs'
        }`}
      >
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        YELLOW · Attention
      </span>
    );
  }
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border border-teal-200 bg-teal-50 font-medium text-teal-800 whitespace-nowrap shrink-0 ${
        compact ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-xs'
      }`}
    >
      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      GREEN · Normal
    </span>
  );
}

export function formatAlertStatus(status: AlertStatus): string {
  switch (status) {
    case 'new':
      return 'New';
    case 'acknowledged':
      return 'Acknowledged';
    case 'contacting':
      return 'Contacting patient';
    case 'escalated':
      return 'Escalated';
    case 'resolved':
      return 'Resolved';
  }
}

export function AvatarImage({
  src,
  alt,
  size = 'md',
}: {
  src?: string;
  alt: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}) {
  const [failed, setFailed] = useState(false);
  const dims =
    size === 'sm'
      ? 'h-8 w-8'
      : size === 'lg'
        ? 'h-12 w-12'
        : size === 'xl'
          ? 'h-16 w-16'
          : 'h-10 w-10';

  if (!src || failed) {
    return (
      <div
        className={`${dims} shrink-0 rounded-full border border-sky-200 bg-sky-50 flex items-center justify-center text-sky-700`}
        aria-label={alt}
      >
        <UserRound className={size === 'sm' ? 'h-4 w-4' : 'h-5 w-5'} aria-hidden="true" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${dims} shrink-0 rounded-full object-cover border border-slate-200 bg-slate-100`}
    />
  );
}

export function formatShortTime(iso?: string): string {
  if (!iso) return 'Not recorded';
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}
