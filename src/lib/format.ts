const dateFmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
const dateShortFmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
const dateTimeFmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const dateTimeShortFmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const timeFmt = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
const weekdayFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const monthFmt = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' });
const moneyFmt = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });

export function formatDate(iso: string | null | undefined, fallback = '—'): string {
  if (!iso) return fallback;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return fallback;
  return dateFmt.format(d);
}

export function formatDateShort(iso: string | null | undefined, fallback = '—'): string {
  if (!iso) return fallback;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return fallback;
  return dateShortFmt.format(d);
}

export function formatDateTime(iso: string | null | undefined, fallback = '—'): string {
  if (!iso) return fallback;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return fallback;
  return dateTimeFmt.format(d);
}

export function formatDateTimeShort(iso: string | null | undefined, fallback = '—'): string {
  if (!iso) return fallback;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return fallback;
  return dateTimeShortFmt.format(d);
}

export function formatTime(iso: string | null | undefined, fallback = '—'): string {
  if (!iso) return fallback;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return fallback;
  return timeFmt.format(d);
}

export function formatLongDate(date: Date): string {
  const s = weekdayFmt.format(date);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function formatMonth(date: Date): string {
  const s = monthFmt.format(date);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function formatDateOnly(dateOnly: string | null | undefined, fallback = '—'): string {
  if (!dateOnly) return fallback;
  const [y, m, d] = dateOnly.split('-').map(Number);
  if (!y || !m || !d) return dateOnly;
  return dateFmt.format(new Date(y, m - 1, d));
}

export function formatEventPeriod(startAt: string, endAt: string): string {
  const s = new Date(startAt);
  const e = new Date(endAt);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return '—';
  const sameDay = s.toDateString() === e.toDateString();
  const sameYear = s.getFullYear() === new Date().getFullYear();
  if (sameDay) {
    return `${sameYear ? formatDateShort(startAt) : formatDate(startAt)} · ${formatTime(startAt)} – ${formatTime(endAt)}`;
  }
  return `${sameYear ? formatDateShort(startAt) : formatDate(startAt)} ${formatTime(startAt)} → ${formatDateShort(endAt)} ${formatTime(endAt)}`;
}

export function toDateTimeLocal(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromDateTimeLocal(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

export function todayInputDate(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export type DueMeta = { label: string; tone: 'overdue' | 'today' | 'soon' | 'normal' | 'none'; overdue: boolean };

export function dueMeta(iso: string | null | undefined): DueMeta {
  if (!iso) return { label: 'Sans échéance', tone: 'none', overdue: false };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { label: 'Sans échéance', tone: 'none', overdue: false };
  const now = new Date();
  const diff = d.getTime() - now.getTime();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startDue = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((startDue - startToday) / 86400000);
  if (diff < 0) {
    if (dayDiff === 0) return { label: `Aujourd’hui ${formatTime(iso)} · en retard`, tone: 'overdue', overdue: true };
    if (dayDiff === -1) return { label: `Hier ${formatTime(iso)}`, tone: 'overdue', overdue: true };
    return { label: `${formatDateShort(iso)} · en retard`, tone: 'overdue', overdue: true };
  }
  if (dayDiff === 0) return { label: `Aujourd’hui ${formatTime(iso)}`, tone: 'today', overdue: false };
  if (dayDiff === 1) return { label: `Demain ${formatTime(iso)}`, tone: 'soon', overdue: false };
  if (dayDiff > 1 && dayDiff <= 7) return { label: `${formatDateShort(iso)} · dans ${dayDiff} j`, tone: 'soon', overdue: false };
  return { label: formatDate(iso), tone: 'normal', overdue: false };
}

export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso).getTime();
  if (Number.isNaN(d)) return '';
  const diff = Date.now() - d;
  if (diff < 60000) return 'à l’instant';
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `il y a ${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `il y a ${hours} h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `il y a ${days} j`;
  return formatDate(iso);
}

export function formatCents(cents: number | null | undefined): string {
  return moneyFmt.format((cents ?? 0) / 100);
}

export function centsToInput(cents: number | null | undefined): string {
  return ((cents ?? 0) / 100).toFixed(2);
}

export function inputToCents(value: string): number {
  const n = Number(String(value).replace(',', '.'));
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function initialsOf(firstName?: string | null, lastName?: string | null): string {
  const a = (firstName ?? '').trim().charAt(0);
  const b = (lastName ?? '').trim().charAt(0);
  return (a + b || '?').toUpperCase();
}

export function fullName(user: { firstName?: string | null; lastName?: string | null } | null | undefined): string {
  if (!user) return 'Membre supprimé';
  return `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim() || 'Membre';
}

export function avatarTone(id: number | null | undefined): string {
  return `av-${Math.abs(Number(id) || 0) % 7}`;
}

export function pluralize(count: number, singular: string, plural?: string): string {
  return `${count} ${count > 1 ? (plural ?? `${singular}s`) : singular}`;
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

export function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

export function truncate(text: string, max = 120): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

export function percent(value: number, total: number): number {
  if (!total) return 0;
  return Math.max(0, Math.min(100, Math.round((value / total) * 100)));
}

export function roleSummary(roles: { name: string }[]): string {
  if (!roles?.length) return 'Sans rôle';
  return roles.map((r) => r.name).join(' · ');
}

export function toDateInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
