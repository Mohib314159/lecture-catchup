/**
 * Markdown + LaTeX -> sanitized HTML. Pure (no React).
 *
 * Pipeline: pull $...$ / $$...$$ out as placeholders (skipping code), run marked, sanitize the
 * result with DOMPurify, then splice in KaTeX output. KaTeX output is generated locally with
 * trust off, and is inserted after sanitizing so the sanitizer cannot strip its markup, while
 * user-written HTML never reaches the page unsanitized.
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

// code fence | inline code | display math | inline math (not "$5 and $10": no space inside, no digit after)
const TOKEN = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)|\$\$([\s\S]+?)\$\$|\$(?!\s)((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/g;

function renderMath(tex: string, display: boolean): string {
  try {
    return katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: 'ignore', trust: false, output: 'htmlAndMathml' });
  } catch {
    return `<code>${tex.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)}</code>`;
  }
}

export function renderMarkdown(src: string): string {
  ensureHook();
  const math: string[] = [];
  const stash = (tex: string, display: boolean) => {
    math.push(renderMath(tex.trim(), display));
    return `zzmathzz${math.length - 1}zz`;
  };
  const prepared = src.replace(TOKEN, (m, code: string | undefined, disp: string | undefined, inl: string | undefined) => {
    if (code) return m;
    if (disp !== undefined) return stash(disp, true);
    if (inl !== undefined) return stash(inl, false);
    return m;
  });
  const html = marked.parse(prepared, { async: false, gfm: true, breaks: true }) as string;
  const clean = DOMPurify.sanitize(html, { ADD_ATTR: ['target'], FORBID_TAGS: ['style'], FORBID_ATTR: ['style'], ALLOW_DATA_ATTR: false });
  return clean.replace(/zzmathzz(\d+)zz/g, (_m, i: string) => math[Number(i)] ?? '');
}
