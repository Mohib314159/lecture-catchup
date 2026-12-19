import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { renderMarkdown } from './markdown';
import { MarkdownView } from './MarkdownView';
import { parseClock } from './time';

describe('renderMarkdown', () => {
  it('strips script tags and event handlers', () => {
    const html = renderMarkdown('hi <img src=x onerror="alert(1)"> <script>alert(2)</script> <a href="javascript:alert(3)">x</a>');
    expect(html).not.toMatch(/onerror/i);
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/javascript:/i);
  });
  it('renders inline and display maths with katex markup', () => {
    const html = renderMarkdown('so $x^2$ and\n\n$$\\int_0^1 f$$');
    expect(html).toContain('class="katex"');
    expect(html).toContain('katex-display');
  });
  it('does not mistake prices or code for maths', () => {
    expect(renderMarkdown('costs $5 and $10')).not.toContain('katex');
    expect(renderMarkdown('`$x$`')).not.toContain('katex');
  });
  it('keeps underscores inside maths intact', () => {
    expect(renderMarkdown('$a_1 + b_2$')).toContain('katex');
  });
  it('bad tex does not throw', () => {
    expect(() => renderMarkdown('$\\frac{$')).not.toThrow();
  });
  it('links open in a new tab with noopener', () => {
    const html = renderMarkdown('[a](https://example.com)');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('noopener');
  });
  it('component output has no img onerror node', () => {
    const { container } = render(<MarkdownView source={'<img src=x onerror="alert(1)">$x^2$'} />);
    expect(container.querySelector('[onerror]')).toBeNull();
    expect(container.querySelector('.katex')).not.toBeNull();
  });
});

describe('parseClock', () => {
  it('parses', () => {
    expect(parseClock('12:34')).toBe(754);
    expect(parseClock('1:02:34')).toBe(3754);
    expect(parseClock('90')).toBe(90);
    expect(parseClock('1:99')).toBeUndefined();
    expect(parseClock('abc')).toBeUndefined();
  });
});
