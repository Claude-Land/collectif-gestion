import type { ReactNode } from 'react';

const TOKEN_REGEX = /@\[([^\]\n]{1,120})\]\(user:(\d+)\)/g;

export function MentionText({ text }: { text: string }): ReactNode {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  const regex = new RegExp(TOKEN_REGEX.source, 'g');
  let key = 0;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) nodes.push(text.slice(lastIndex, match.index));
    nodes.push(
      <span className="mention" key={`m-${key++}`}>
        @{match[1]}
      </span>,
    );
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return <>{nodes}</>;
}

export function mentionPreviewText(text: string): string {
  return text
    .replace(TOKEN_REGEX, (_m, name: string) => `@${name}`)
    .replace(/\s+/g, ' ')
    .trim();
}

export function truncateMention(text: string, max = 120): string {
  const preview = mentionPreviewText(text);
  return preview.length > max ? `${preview.slice(0, max - 1)}…` : preview;
}
