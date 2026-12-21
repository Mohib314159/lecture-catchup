import { describe, expect, it } from 'vitest';
import { renderAssistantMarkdown as r } from './markdown';

describe('assistant markdown + LaTeX', () => {
  it('renders all four maths delimiters with KaTeX', () => {
    for (const src of ['$x^2$', '\\(x^2\\)']) {
      const html = r(`Let ${src} be given.`);
      expect(html).toContain('class="katex"');
      expect(html).not.toContain('katex-display');
    }
    for (const src of ['$$\\int_0^1 f$$', '\\[\\int_0^1 f\\]']) expect(r(`Then\n${src}\nholds.`)).toContain('katex-display');
  });

  it('copes with ChatGPT-style spacing and matrices', () => {
    expect(r('so \\( \\varepsilon > 0 \\) works')).toContain('class="katex"');
    const m = r('\\[ \\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix} \\]');
    expect(m).toContain('katex-display');
    expect(m).toContain('<mtable');
  });

  it('leaves currency, code and escaped delimiters alone', () => {
    expect(r('costs $5 and $10')).not.toContain('katex');
    expect(r('`$x$` and `\\(y\\)`')).not.toContain('katex');
    expect(r('```\n\\[ a \\]\n```')).not.toContain('katex');
    expect(r('a literal \\\\(not maths\\\\)')).not.toContain('katex');
  });

  it('renders markdown and sanitizes HTML and links', () => {
    const html = r('**bold** and [link](https://example.com)\n\n- one\n- two');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('<li>one</li>');
    const evil = r('<img src=x onerror="alert(1)"><script>alert(2)</script><a href="javascript:alert(3)">x</a><iframe src="https://evil"></iframe><form><input></form>');
    expect(evil).not.toMatch(/onerror|<script|javascript:|<iframe|<form|<input/);
  });

  it('cannot smuggle HTML through the maths placeholders', () => {
    const html = r('$\\href{javascript:alert(1)}{x}$ and $<img src=x onerror=alert(1)>$');
    // Only inert, escaped text may remain: no live link and no real tag.
    expect(html).not.toMatch(/<a\s|href=|<img/);
  });
});
