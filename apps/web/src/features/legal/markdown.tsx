import { Fragment, type ReactNode } from 'react';

/**
 * A tiny, safe Markdown renderer for the Terms / Privacy pages and the owner's live preview.
 * It never builds HTML from the text: the text becomes a small tree, and the tree becomes React elements, so anything
 * that looks like HTML (`<script>`, `<img onerror=…>`) is shown as plain characters. Links only work for
 * http(s), mailto and in-app paths; anything else (javascript:, data:) is shown as plain text.
 *
 * Supported: # ## ### headings, - / * bullet lists, 1. numbered lists, **bold**, *italic*, `code`, [links](https://…), --- rules.
 */

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'bold'; c: Inline[] }
  | { t: 'em'; c: Inline[] }
  | { t: 'code'; v: string }
  | { t: 'link'; href: string; c: Inline[] };

export type Block =
  | { t: 'h'; level: 1 | 2 | 3; c: Inline[] }
  | { t: 'p'; c: Inline[] }
  | { t: 'ul'; items: Inline[][] }
  | { t: 'ol'; items: Inline[][] }
  | { t: 'hr' };

/** Only these link targets are allowed. */
export function isSafeHref(href: string): boolean {
  const h = href.trim();
  if (/^https?:\/\/[^\s]+$/i.test(h)) return true;
  if (/^mailto:[^\s]+$/i.test(h)) return true;
  return h.startsWith('/') && !h.startsWith('//') && !/\s/.test(h);
}

const INLINE_RULES: { re: RegExp; make: (m: RegExpExecArray) => Inline | null }[] = [
  { re: /`([^`]+)`/, make: (m) => ({ t: 'code', v: m[1] }) },
  { re: /\*\*([^*]+?)\*\*/, make: (m) => ({ t: 'bold', c: parseInline(m[1]) }) },
  { re: /\[([^\]]+)\]\(([^)\s]+)\)/, make: (m) => (isSafeHref(m[2]) ? { t: 'link', href: m[2].trim(), c: parseInline(m[1]) } : null) },
  { re: /(?<![*\w])\*([^*\s][^*]*?)\*(?![*\w])/, make: (m) => ({ t: 'em', c: parseInline(m[1]) }) },
  { re: /(?<![*\w])_([^_\s][^_]*?)_(?![*\w])/, make: (m) => ({ t: 'em', c: parseInline(m[1]) }) },
];

export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  let rest = src;
  while (rest.length > 0) {
    let best: { index: number; length: number; node: Inline } | null = null;
    for (const rule of INLINE_RULES) {
      const m = rule.re.exec(rest);
      if (!m) continue;
      const node = rule.make(m);
      if (node && (!best || m.index < best.index)) best = { index: m.index, length: m[0].length, node };
    }
    if (!best) {
      out.push({ t: 'text', v: rest });
      break;
    }
    if (best.index > 0) out.push({ t: 'text', v: rest.slice(0, best.index) });
    out.push(best.node);
    rest = rest.slice(best.index + best.length);
  }
  return out;
}

export function parseMarkdown(src: string): Block[] {
  const blocks: Block[] = [];
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  let para: string[] = [];
  let list: { kind: 'ul' | 'ol'; items: string[] } | null = null;

  const flushPara = () => {
    if (para.length) blocks.push({ t: 'p', c: parseInline(para.join(' ')) });
    para = [];
  };
  const flushList = () => {
    if (list) blocks.push({ t: list.kind, items: list.items.map(parseInline) });
    list = null;
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (line.trim() === '') {
      flushPara();
      flushList();
    } else if (heading) {
      flushPara();
      flushList();
      blocks.push({ t: 'h', level: Math.min(3, heading[1].length) as 1 | 2 | 3, c: parseInline(heading[2].trim()) });
    } else if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushPara();
      flushList();
      blocks.push({ t: 'hr' });
    } else if (bullet || numbered) {
      flushPara();
      const kind = bullet ? 'ul' : 'ol';
      if (list && list.kind !== kind) flushList();
      list ??= { kind, items: [] };
      list.items.push((bullet ?? numbered)![1]);
    } else {
      flushList();
      para.push(line.trim());
    }
  }
  flushPara();
  flushList();
  return blocks;
}

function renderInline(nodes: Inline[]): ReactNode {
  return nodes.map((n, i) => {
    switch (n.t) {
      case 'text':
        return <Fragment key={i}>{n.v}</Fragment>;
      case 'bold':
        return <strong key={i}>{renderInline(n.c)}</strong>;
      case 'em':
        return <em key={i}>{renderInline(n.c)}</em>;
      case 'code':
        return (
          <code key={i} className="rounded bg-surface-2 px-1 py-0.5 text-[0.92em]">
            {n.v}
          </code>
        );
      case 'link':
        return (
          <a key={i} href={n.href} target={n.href.startsWith('/') ? undefined : '_blank'} rel="noopener noreferrer" className="font-medium text-accent-text underline underline-offset-2">
            {renderInline(n.c)}
          </a>
        );
    }
  });
}

/** Renders Markdown text as safe, styled elements. `dir` follows the language of the text. */
export function Markdown({ source, dir, className }: { source: string; dir?: 'ltr' | 'rtl'; className?: string }) {
  const blocks = parseMarkdown(source);
  return (
    <div dir={dir} className={className}>
      {blocks.map((b, i) => {
        switch (b.t) {
          case 'h': {
            const cls = b.level === 1 ? 'mt-6 mb-3 text-[24px] font-bold tracking-[-0.015em]' : b.level === 2 ? 'mt-6 mb-2 text-[19px] font-bold' : 'mt-4 mb-1.5 text-[16px] font-semibold';
            const Tag = (`h${b.level + 1}` as 'h2' | 'h3' | 'h4');
            return (
              <Tag key={i} className={`${cls} text-ink first:mt-0`}>
                {renderInline(b.c)}
              </Tag>
            );
          }
          case 'p':
            return (
              <p key={i} className="my-3 text-[15px] leading-[1.75] text-ink-2">
                {renderInline(b.c)}
              </p>
            );
          case 'ul':
          case 'ol': {
            const Tag = b.t;
            return (
              <Tag key={i} className={`my-3 ms-6 flex flex-col gap-1.5 text-[15px] leading-[1.7] text-ink-2 ${b.t === 'ul' ? 'list-disc' : 'list-decimal'}`}>
                {b.items.map((item, j) => (
                  <li key={j}>{renderInline(item)}</li>
                ))}
              </Tag>
            );
          }
          case 'hr':
            return <hr key={i} className="my-6 border-line" />;
        }
      })}
    </div>
  );
}
