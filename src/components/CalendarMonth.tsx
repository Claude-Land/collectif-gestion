import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { addDays, formatMonth, sameDay, startOfDay } from '../lib/format';

export type CalendarItem = {
  id: string;
  title: string;
  startAt: string;
  endAt?: string | null;
  kind: 'event' | 'task';
  color?: string;
  href?: string;
  onClick?: () => void;
  subtitle?: string;
  muted?: boolean;
};

const WEEKDAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];

function dateKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function mondayOfWeek(date: Date): Date {
  const d = startOfDay(date);
  const day = d.getDay(); // 0 = dimanche
  const diff = day === 0 ? -6 : 1 - day;
  return addDays(d, diff);
}

function expandItems(items: CalendarItem[], rangeStart: Date, rangeEnd: Date): Map<string, CalendarItem[]> {
  const map = new Map<string, CalendarItem[]>();
  for (const item of items) {
    const start = new Date(item.startAt);
    if (Number.isNaN(start.getTime())) continue;
    const end = item.endAt ? new Date(item.endAt) : start;
    const from = startOfDay(start);
    const last = startOfDay(Number.isNaN(end.getTime()) ? start : end);
    let cursor = from;
    let guard = 0;
    // Un événement de plusieurs jours apparaît sur chaque journée concernée (plafonné à 21 jours).
    while (cursor <= last && guard < 21) {
      if (cursor >= rangeStart && cursor <= rangeEnd) {
        const key = dateKey(cursor);
        const list = map.get(key) ?? [];
        list.push(item);
        map.set(key, list);
      }
      cursor = addDays(cursor, 1);
      guard += 1;
    }
  }
  for (const list of map.values()) {
    list.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'event' ? -1 : 1;
      return new Date(a.startAt).getTime() - new Date(b.startAt).getTime();
    });
  }
  return map;
}

export function CalendarMonth({
  month,
  onMonthChange,
  items,
  compact = false,
}: {
  month: Date;
  onMonthChange: (next: Date) => void;
  items: CalendarItem[];
  compact?: boolean;
}) {
  const firstOfMonth = new Date(month.getFullYear(), month.getMonth(), 1);
  const gridStart = mondayOfWeek(firstOfMonth);
  const gridEnd = addDays(gridStart, 41);
  const byDay = expandItems(items, gridStart, gridEnd);
  const today = new Date();
  const days: Date[] = [];
  for (let i = 0; i < 42; i += 1) days.push(addDays(gridStart, i));

  const goMonth = (delta: number) => onMonthChange(new Date(month.getFullYear(), month.getMonth() + delta, 1));

  return (
    <div className={`calendar ${compact ? 'calendar-compact' : ''}`}>
      <div className="calendar-head">
        <div className="calendar-title">
          <h2>{formatMonth(month)}</h2>
        </div>
        <div className="calendar-nav">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onMonthChange(new Date())}>
            Aujourd’hui
          </button>
          <button type="button" className="icon-btn calendar-arrow" onClick={() => goMonth(-1)} aria-label="Mois précédent">
            <ChevronLeft size={18} />
          </button>
          <button type="button" className="icon-btn calendar-arrow" onClick={() => goMonth(1)} aria-label="Mois suivant">
            <ChevronRight size={18} />
          </button>
        </div>
      </div>
      <div className="calendar-scroll">
        <div className="calendar-weekdays">
          {WEEKDAYS.map((day) => (
            <div key={day} className="calendar-weekday">
              {day}
            </div>
          ))}
        </div>
        <div className="calendar-grid">
          {days.map((day) => {
            const key = dateKey(day);
            const list = byDay.get(key) ?? [];
            const inMonth = day.getMonth() === month.getMonth();
            const isToday = sameDay(day, today);
            return (
              <div key={key} className={`calendar-cell ${inMonth ? '' : 'calendar-cell-out'} ${isToday ? 'calendar-cell-today' : ''}`}>
                <div className="calendar-day">
                  <span>{day.getDate()}</span>
                  {isToday && <em>Aujourd’hui</em>}
                </div>
                <div className="calendar-items">
                  {list.map((item, index) => {
                    const classes = `calendar-item calendar-item-${item.kind} ${item.muted ? 'calendar-item-muted' : ''} ${item.onClick ? 'calendar-item-button' : ''}`;
                    const style = item.color ? ({ '--item-color': item.color } as CSSProperties) : undefined;
                    const content = (
                      <>
                        <span className="calendar-item-dot" style={item.color ? { background: item.color } : undefined} />
                        <span className="calendar-item-label">{item.title}</span>
                      </>
                    );
                    if (item.href) {
                      return (
                        <Link key={`${item.id}-${index}`} to={item.href} className={classes} style={style} title={item.title}>
                          {content}
                        </Link>
                      );
                    }
                    return (
                      <button
                        key={`${item.id}-${index}`}
                        type="button"
                        className={classes}
                        style={style}
                        title={item.title}
                        onClick={item.onClick}
                      >
                        {content}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function monthBounds(month: Date): { from: string; to: string } {
  const start = new Date(month.getFullYear(), month.getMonth(), 1);
  const end = new Date(month.getFullYear(), month.getMonth() + 1, 0, 23, 59, 59);
  const gridStart = mondayOfWeek(start);
  const gridEnd = new Date(addDays(gridStart, 41).getTime() + 23 * 3600 * 1000 + 59 * 60000);
  return { from: gridStart.toISOString(), to: gridEnd.toISOString() };
}
