// Turns real exercise-name mentions in a rendered PT reply into in-app links
// (spec: "PT can direct you to exercises, like a hyperlink to bench press").
// Deliberately not something the model is asked to produce itself (e.g. a
// markdown link with a guessed slug) — the model doesn't reliably know real
// slugs, and getting one wrong would just be a dead/broken link. Instead this
// runs after rendering, matching the reply's plain text against the actual
// exercise library (same "validate against real data" approach as the tool
// call parsers in pt/tools.ts) and only ever links to exercises that exist.
export interface ExerciseLinkTarget {
  slug: string;
  name: string;
}

// Don't walk into content that's already interactive or pre-formatted —
// linkifying inside a code block or re-linkifying inside an existing anchor
// would be wrong.
const SKIP_TAGS = new Set(['A', 'CODE', 'PRE']);

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * `html` must already be sanitised (this only rearranges text nodes, but
 * relies on the input having no unsafe markup to begin with).
 */
export function linkifyExerciseNames(html: string, exercises: readonly ExerciseLinkTarget[]): string {
  if (exercises.length === 0 || !html) return html;

  // Longest name first so e.g. "Overhead Press" wins over a shorter "Press"
  // that also happens to be a real exercise name and would otherwise match
  // first inside it.
  const sorted = [...exercises].sort((a, b) => b.name.length - a.name.length);
  const byLowerName = new Map(sorted.map((e) => [e.name.toLowerCase(), e]));
  // Lookaround, not \b: several real exercise names end in a non-word
  // character (e.g. "Bench Press (Barbell)" ends in ")"), and \b never
  // matches between two non-word characters (the ")" and the space after
  // it), so a trailing \b would silently fail to match those names at all.
  const pattern = new RegExp(`(?<![A-Za-z0-9_])(${sorted.map((e) => escapeRegExp(e.name)).join('|')})(?![A-Za-z0-9_])`, 'i');

  const container = document.createElement('div');
  container.innerHTML = html;

  function linkifyTextNode(textNode: Text): void {
    const parent = textNode.parentNode;
    const text = textNode.textContent ?? '';
    const match = pattern.exec(text);
    if (!match || !parent) return;
    const target = byLowerName.get(match[1].toLowerCase());
    if (!target) return;

    const before = text.slice(0, match.index);
    const after = text.slice(match.index + match[0].length);

    const link = document.createElement('a');
    link.href = `/exercise/${target.slug}`;
    link.className = 'pt-exercise-link';
    link.textContent = match[1];

    if (before) parent.insertBefore(document.createTextNode(before), textNode);
    parent.insertBefore(link, textNode);
    const afterNode = document.createTextNode(after);
    parent.insertBefore(afterNode, textNode);
    parent.removeChild(textNode);

    // Continue matching further mentions in whatever text followed this one.
    linkifyTextNode(afterNode);
  }

  function walk(node: Node): void {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        linkifyTextNode(child as Text);
      } else if (child.nodeType === Node.ELEMENT_NODE && !SKIP_TAGS.has((child as Element).tagName)) {
        walk(child);
      }
    }
  }

  walk(container);
  return container.innerHTML;
}
