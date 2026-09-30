// @vitest-environment node
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Markdown, isSafeHref, parseInline, parseMarkdown } from './markdown';

const html = (src: string) => renderToStaticMarkup(<Markdown source={src} />);

describe('safe Markdown renderer', () => {
  it('shows HTML as plain characters instead of running it', () => {
    const out = html('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>');
    expect(out).not.toContain('<script');
    expect(out).not.toContain('<img');
    expect(out).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(out).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });
  it('escapes HTML inside bold, headings, lists and links too', () => {
    const out = html('# <b>Title</b>\n\n- **<i>x</i>**\n\n[<u>go</u>](https://example.com)');
    expect(out).not.toContain('<b>Title');
    expect(out).not.toContain('<i>x');
    expect(out).not.toContain('<u>go');
    expect(out).toContain('&lt;b&gt;Title&lt;/b&gt;');
  });
  it('renders headings, lists, bold, italic, code and rules', () => {
    const out = html('# One\n## Two\n\ntext with **bold** and *soft* and `code`\n\n- a\n- b\n\n1. first\n2. second\n\n---');
    expect(out).toContain('<h2');
    expect(out).toContain('<h3');
    expect(out).toContain('<strong>bold</strong>');
    expect(out).toContain('<em>soft</em>');
    expect(out).toContain('<code');
    expect(out).toContain('<ul');
    expect(out).toContain('<ol');
    expect(out).toContain('<hr');
    expect(out.match(/<li>/g)?.length).toBe(4);
  });
  it('only makes links out of safe addresses', () => {
    expect(isSafeHref('https://example.com/a?b=1')).toBe(true);
    expect(isSafeHref('http://example.com')).toBe(true);
    expect(isSafeHref('mailto:help@example.com')).toBe(true);
    expect(isSafeHref('/legal/privacy')).toBe(true);
    for (const bad of ['javascript:alert(1)', 'JavaScript:alert(1)', 'data:text/html,<b>x</b>', '//evil.example', 'vbscript:x', 'https://a b']) expect(isSafeHref(bad)).toBe(false);
    const out = html('[click](javascript:alert(1))');
    expect(out).not.toContain('<a');
    expect(out).not.toContain('href=');
    expect(html('[ok](https://example.com)')).toContain('href="https://example.com"');
    expect(html('[ok](https://example.com)')).toContain('rel="noopener noreferrer"');
  });
  it('splits paragraphs on blank lines and joins wrapped lines', () => {
    const blocks = parseMarkdown('line one\nline two\n\nsecond');
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toEqual({ t: 'p', c: [{ t: 'text', v: 'line one line two' }] });
  });
  it('handles Windows line endings, empty text and Arabic', () => {
    expect(parseMarkdown('# A\r\n\r\n- x\r\n- y')).toHaveLength(2);
    expect(parseMarkdown('')).toEqual([]);
    expect(html('## الشروط\n\n- **مهم**')).toContain('<strong>مهم</strong>');
  });
  it('does not treat lone asterisks or snake_case as emphasis', () => {
    expect(parseInline('2 * 3 * 4')).toEqual([{ t: 'text', v: '2 * 3 * 4' }]);
    expect(parseInline('a_b_c')).toEqual([{ t: 'text', v: 'a_b_c' }]);
  });
});
