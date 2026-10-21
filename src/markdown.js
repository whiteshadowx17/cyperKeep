'use strict';

const { marked } = require('marked');

marked.setOptions({
  gfm: true,
  breaks: true,
  pedantic: false,
});

/**
 * Escape raw HTML before handing text to the markdown parser. Notes are
 * user-authored on a trusted LAN, but a note body is still arbitrary text
 * from any device that can reach the server, so it is never trusted as HTML.
 */
function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Block javascript:/data: URLs out of rendered links and images. */
function hardenUrls(html) {
  return html
    .replace(/href\s*=\s*"\s*(javascript|data|vbscript):[^"]*"/gi, 'href="#"')
    .replace(/src\s*=\s*"\s*(javascript|vbscript):[^"]*"/gi, 'src=""')
    .replace(/<a\s+href=/gi, '<a target="_blank" rel="noopener noreferrer" href=');
}

/**
 * Render a note body to safe HTML for card display.
 * Returns an empty string for blank bodies.
 */
function renderBody(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return '';
  try {
    const html = marked.parse(escapeHtml(raw), { async: false });
    return hardenUrls(String(html));
  } catch {
    return `<p>${escapeHtml(raw)}</p>`;
  }
}

/** Plain-text preview used for search indexing and list summaries. */
function toPlainText(text, max = 200) {
  const s = String(text ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > max ? s.slice(0, max) : s;
}

/**
 * Derive a title from the body when the user left the title blank.
 * Uses the first meaningful line, stripped of markdown decoration.
 */
function deriveTitle(body) {
  const lines = String(body ?? '').split('\n');
  for (const line of lines) {
    const clean = line
      .replace(/^\s*[-*+]\s+\[[ xX]\]\s*/, '')
      .replace(/^\s*[-*+]\s+/, '')
      .replace(/^\s*#{1,6}\s+/, '')
      .replace(/^\s*>\s?/, '')
      .replace(/[*_`~]/g, '')
      .trim();
    if (clean) {
      return clean.length > 120 ? clean.slice(0, 117) + '…' : clean;
    }
  }
  return '';
}

/**
 * Strip the leading line of a body when it has been promoted to the note's
 * title, so the card does not display the same sentence twice.
 * Returns the remaining body text, or the original text when nothing matches.
 */
function stripLeadingTitle(body, title) {
  const raw = String(body ?? '');
  const t = String(title ?? '').trim();
  if (!t) return raw;

  const lines = raw.split('\n');
  if (lines.length === 0) return raw;

  const first = lines[0]
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s*/, '')
    .replace(/^\s*[-*+]\s+/, '')
    .replace(/^\s*#{1,6}\s+/, '')
    .replace(/^\s*>\s?/, '')
    .replace(/[*_`~]/g, '')
    .trim();

  if (first !== t) return raw;

  const rest = lines.slice(1).join('\n').trim();
  return rest;
}

module.exports = { renderBody, toPlainText, deriveTitle, escapeHtml, stripLeadingTitle };
