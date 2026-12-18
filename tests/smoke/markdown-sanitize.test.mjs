// Smoke test: PT chat replies are untrusted input (an LLM reply is exactly
// as trusted as any other server-provided text — see markdown.ts's own
// comment), rendered via {@html} in PtDrawer.svelte. renderMarkdown()'s
// DOMPurify pass is the actual XSS defence, not snarkdown's own escaping.
// Added alongside the dompurify 3.4.13 -> 3.4.17 security bump so a future
// dompurify/snarkdown version bump can't silently reopen this without the
// suite catching it.
import { assert, freshPage } from './_shared.mjs';

export default async function run(browser) {
  const page = await freshPage(browser);
  await page.waitForFunction(() => document.querySelector('.title') != null, { timeout: 8000 });

  const result = await page.evaluate(async () => {
    const { renderMarkdown } = await import('/src/lib/pt/markdown.ts');

    const basicMarkdown = renderMarkdown('**bold** and *italic* and a list:\n- one\n- two');

    // Rendered into a real detached element (not innerHTML-string-matching)
    // so this reflects what the browser's own parser actually does with
    // DOMPurify's output, same as {@html} does in PtDrawer.svelte.
    function rendersTo(html) {
      const el = document.createElement('div');
      el.innerHTML = html;
      return el;
    }

    const scriptTagEl = rendersTo(renderMarkdown('before <script>window.__smokeXss = true;</script> after'));
    const imgOnerrorEl = rendersTo(renderMarkdown('<img src="x" onerror="window.__smokeXss = true">'));
    const anchorJsUrlEl = rendersTo(renderMarkdown('[click me](javascript:window.__smokeXss=true)'));
    const svgOnloadEl = rendersTo(renderMarkdown('<svg onload="window.__smokeXss = true"></svg>'));

    return {
      basicMarkdown,
      hasScriptTag: scriptTagEl.querySelector('script') != null,
      hasOnerrorAttr: imgOnerrorEl.querySelector('img')?.hasAttribute('onerror') ?? false,
      anchorHref: anchorJsUrlEl.querySelector('a')?.getAttribute('href') ?? null,
      hasOnloadAttr: svgOnloadEl.querySelector('svg')?.hasAttribute('onload') ?? false,
      xssFlagSet: window.__smokeXss === true,
    };
  });

  assert(result.basicMarkdown.includes('<strong>bold</strong>'), `bold markdown didn't render: ${result.basicMarkdown}`);
  assert(result.basicMarkdown.includes('<em>italic</em>'), `italic markdown didn't render: ${result.basicMarkdown}`);
  assert(result.basicMarkdown.includes('<li>'), `list markdown didn't render: ${result.basicMarkdown}`);

  assert(!result.hasScriptTag, '<script> tag survived sanitization');
  assert(!result.hasOnerrorAttr, 'onerror attribute survived sanitization');
  assert(
    result.anchorHref == null || !result.anchorHref.startsWith('javascript:'),
    `javascript: URL survived sanitization as href="${result.anchorHref}"`,
  );
  assert(!result.hasOnloadAttr, 'onload attribute survived sanitization');
  assert(!result.xssFlagSet, 'one of the sanitized payloads actually executed when parsed by the real browser DOM');

  await page.close();
}
