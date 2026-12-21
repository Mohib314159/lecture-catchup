/**
 * Assistant replies: Markdown + LaTeX -> sanitized HTML. Pure (no React).
 *
 * Same approach as the notes renderer (components/notes/markdown.ts), plus the delimiters ChatGPT
 * uses when you copy an answer: \( ... \) and \[ ... \]. Maths is pulled out as placeholders (skipping
 * code), marked renders the rest, DOMPurify sanitizes it, then locally rendered KaTeX (trust off) is
 * spliced back in, so pasted HTML never reaches the page unsanitized.
 */
import { marked } from 'marked';
import katex from 'katex';
import DOMPurify from 'dompurify';

let hooked = false;
function ensureHook() {
  if (hooked) return;
  hooked = true;
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A') {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
  });
}

// code fence | inline code | $$display$$ | \[display\] | \(inline\) | $inline$ (not "$5 and $10")
const TOKEN =
  /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)|\$\$([\s\S]+?)\$\$|(?<!\\)\\\[([\s\S]+?)\\\]|(?<!\\)\\\(([\s\S]+?)\\\)|\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/g;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function renderMath(tex: string, display: boolean): string {
  try {
    return katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: 'ignore', trust: false, output: 'htmlAndMathml' });
  } catch {
    return `<code>${esc(tex)}</code>`;
  }
}

export function renderAssistantMarkdown(src: string): string {
  ensureHook();
  const math: string[] = [];
  const stash = (tex: string, display: boolean) => {
    math.push(renderMath(tex.trim(), display));
    // Display maths becomes its own paragraph so marked does not glue it into a sentence.
    return display ? `\n\nzzamathzz${math.length - 1}zz\n\n` : `zzamathzz${math.length - 1}zz`;
  };
  const prepared = src.replace(TOKEN, (m, code?: string, d1?: string, d2?: string, i1?: string, i2?: string) => {
    if (code) return m;
    if (d1 !== undefined) return stash(d1, true);
    if (d2 !== undefined) return stash(d2, true);
    if (i1 !== undefined) return stash(i1, false);
    if (i2 !== undefined) return stash(i2, false);
    return m;
  });
  const html = marked.parse(prepared, { async: false, gfm: true, breaks: true }) as string;
  const clean = DOMPurify.sanitize(html, { ADD_ATTR: ['target'], FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe'], FORBID_ATTR: ['style'], ALLOW_DATA_ATTR: false });
  return clean.replace(/zzamathzz(\d+)zz/g, (_m, i: string) => math[Number(i)] ?? '');
}
