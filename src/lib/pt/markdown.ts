// Renders PT (assistant) chat bubbles as markdown (spec 7) — user messages
// are never run through this, they're always shown as plain text (spec
// doesn't ask for it, and it avoids surprises like a user's own "5x5 *at*
// 60kg" rendering "at" in italics).
//
// snarkdown covers exactly the minimum feature list asked for (bold,
// italic, lists, headings, code blocks, line breaks) with no extra surface
// area — it's ~1KB and does nothing else. DOMPurify sanitises the HTML it
// produces before it's ever handed to {@html}; this is the actual XSS
// defence (an LLM response is untrusted input, same as any other
// server-provided text), not just a nicety — snarkdown's own escaping is
// an implementation detail we don't rely on.
import snarkdown from 'snarkdown';
import DOMPurify from 'dompurify';

/**
 * snarkdown only recognises `- item` / `* item` / `1. item` as a list when
 * the marker sits at column 0 (no leading whitespace at all) — any
 * indentation either drops the line to plain text (1-2 spaces) or makes
 * snarkdown treat it as an indented code block instead (3+ spaces, its
 * "poetry" block type). Models indent list items anyway often enough
 * (nesting, or just habit) that relying on the system prompt alone to stop
 * it isn't enough — real-world testing hit exactly this: an indented list
 * silently rendered as a code block. Dedenting any line that looks like a
 * list item, regardless of how far in it starts, fixes that without
 * needing the model to get indentation right.
 */
function dedentListLines(text: string): string {
  return text
    .split('\n')
    .map((line) => line.replace(/^[ \t]+((?:[-*+>]|\d+\.)\s+.*)$/, '$1'))
    .join('\n');
}

export function renderMarkdown(text: string): string {
  return DOMPurify.sanitize(snarkdown(dedentListLines(text)));
}
