import { useRef, type RefObject } from 'react';
import { AtSign } from 'lucide-react';
import { MentionText } from '../lib/mentions';

export type MemberOption = { id: number; firstName: string; lastName: string; email?: string };

export function MentionTextarea({
  value,
  onChange,
  members,
  placeholder,
  rows = 3,
  disabled = false,
  textareaRef,
  autoFocus = false,
  showPreview = true,
  id,
}: {
  value: string;
  onChange: (value: string) => void;
  members: MemberOption[];
  placeholder?: string;
  rows?: number;
  disabled?: boolean;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
  autoFocus?: boolean;
  showPreview?: boolean;
  id?: string;
}) {
  const innerRef = useRef<HTMLTextAreaElement | null>(null);
  const ref = textareaRef ?? innerRef;

  const insertMention = (userId: number) => {
    if (!userId) return;
    const member = members.find((m) => m.id === userId);
    if (!member) return;
    const token = `@[${member.firstName} ${member.lastName}](user:${member.id}) `;
    const el = ref.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const before = value.slice(0, start);
    const after = value.slice(end);
    const needsSpace = before.length > 0 && !/\s$/.test(before);
    const insertion = `${needsSpace ? ' ' : ''}${token}`;
    const next = `${before}${insertion}${after}`;
    onChange(next);
    const cursor = before.length + insertion.length;
    requestAnimationFrame(() => {
      if (ref.current) {
        ref.current.focus();
        ref.current.setSelectionRange(cursor, cursor);
      }
    });
  };

  return (
    <div className="mention-field">
      <textarea
        id={id}
        ref={ref}
        className="input textarea"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        rows={rows}
        disabled={disabled}
        autoFocus={autoFocus}
      />
      {!disabled && (
        <div className="mention-toolbar">
          <span className="mention-toolbar-label">
            <AtSign size={14} /> Mentionner
          </span>
          <select
            className="select select-sm"
            value=""
            onChange={(e) => {
              insertMention(Number(e.target.value));
              e.target.value = '';
            }}
            aria-label="Insérer une mention"
          >
            <option value="">Choisir un membre…</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.firstName} {m.lastName}
              </option>
            ))}
          </select>
        </div>
      )}
      {showPreview && value.includes('(user:') && (
        <div className="mention-preview">
          <span className="mention-preview-label">Aperçu</span>
          <div className="mention-preview-body">
            <MentionText text={value} />
          </div>
        </div>
      )}
    </div>
  );
}
