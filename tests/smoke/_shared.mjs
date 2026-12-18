// Shared harness for the smoke suite (see tests/smoke/README.md for why
// this exists and what it deliberately doesn't cover). Plain Node + a
// browser via puppeteer-core — no test framework, since three scripts with
// a shared assert() don't need one, and it keeps the dependency footprint
// small on a single-user project (see the convenience-review discussion
// that led to this suite for the "small, not broad" brief).
import fs from 'node:fs';
import puppeteerCore from 'puppeteer-core';

export const BASE_URL = process.env.SMOKE_BASE_URL ?? 'http://localhost:5199';

// No bundled-Chromium download (puppeteer-core, deliberately — see
// tests/smoke/README.md) means an existing browser install has to be
// pointed at explicitly. Defaults to the Edge install already present on
// the dev machine this was built on; override via SMOKE_BROWSER_PATH on
// any other machine.
const DEFAULT_BROWSER_PATH = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

export class AssertionError extends Error {}

export function assert(condition, message) {
  if (!condition) throw new AssertionError(message);
}

export function resolveBrowserPath() {
  const configured = process.env.SMOKE_BROWSER_PATH ?? DEFAULT_BROWSER_PATH;
  if (!fs.existsSync(configured)) {
    throw new Error(
      `No browser found at "${configured}". Set SMOKE_BROWSER_PATH to a Chromium-based browser executable ` +
        `(Edge/Chrome) to run the smoke suite.`,
    );
  }
  return configured;
}

export async function launchBrowser() {
  return puppeteerCore.launch({ headless: 'new', executablePath: resolveBrowserPath() });
}

// A host that can't exist, so no test can ever reach a real server: every
// request to it is answered by the mock in freshPage().
const TEST_SYNC_URL = 'https://sync.smoke.invalid/gymnassa';
// Likewise for the LLM server.
export const TEST_LLM_URL = 'https://llm.smoke.invalid';
const TEST_USERNAME = 'smoketest';
const TEST_PASSWORD = 'smoke-test-password-123';

/**
 * A fresh page with a clean IndexedDB/localStorage and a mocked sync server.
 *
 * Each call gets its own incognito-style browser context, not just a new
 * tab in the shared one `browser.newPage()` would give it. Plain
 * `newPage()` tabs share storage within one browser instance, so one test's
 * saved sync credentials would carry straight into the next.
 *
 * The mock server's mode is `window.__smokeServer`: 'ok' answers the
 * connection check (and leaves replication requests open), 'unauthorized'
 * answers 401, 'offline' fails like a dead network. Every request made to it
 * is recorded in `window.__smokeRequests`.
 */
export async function freshPage(browser) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  page.on('pageerror', (e) => console.error('  [pageerror]', e.message));

  await page.evaluateOnNewDocument(
    (syncUrl, llmUrl) => {
    // The LLM mock: window.__smokeLlm is what it replies with (a list of
    // streamed deltas), and every request is kept in __smokeLlmRequests.
    window.__smokeLlm = { deltas: [{ content: 'ok' }], toolsSupported: true };
    window.__smokeLlmRequests = [];
    const llm = async (url, opts) => {
      const body = opts?.body ? JSON.parse(opts.body) : null;
      window.__smokeLlmRequests.push({ url, auth: new Headers(opts?.headers).get('Authorization'), body });
      if (window.__smokeLlm.down) return Promise.reject(new TypeError('smoke test: the LLM server is down'));
      if (url === `${llmUrl}/v1/models`) return new Response(JSON.stringify({ data: [{ id: 'smoke-model' }, { id: 'other-model' }] }));
      if (url !== `${llmUrl}/v1/chat/completions`) return new Response('not found', { status: 404 });
      if (body.tools && !window.__smokeLlm.toolsSupported) {
        return new Response('{"error":{"message":"smoke-model does not support tools"}}', { status: 400 });
      }
      const events = window.__smokeLlm.deltas.map((delta) => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`);
      const text = events.join('') + 'data: [DONE]\n\n';
      // Delivered in small pieces, so lines get split across reads.
      return new Response(
        new ReadableStream({
          start(controller) {
            const bytes = new TextEncoder().encode(text);
            for (let i = 0; i < bytes.length; i += 17) controller.enqueue(bytes.slice(i, i + 17));
            controller.close();
          },
        }),
      );
    };
    window.__smokeServer = 'ok';
    window.__smokeRequests = [];
    const realFetch = window.fetch.bind(window);
    const origin = new URL(syncUrl).origin;

    // Mode 'pouch': a small CouchDB stand-in backed by a real in-browser
    // PouchDB called 'smoke-remote', so the app's own sync code replicates to
    // it for real. Covers the endpoints PouchDB's replicator uses.
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    const couch = async (url, opts) => {
      const { PouchDB } = await import('/tests/smoke/fixtures/rawPouch.ts');
      const remote = (window.__smokeRemote ??= new PouchDB('smoke-remote'));
      const u = new URL(url);
      const path = decodeURIComponent(u.pathname.slice(new URL(syncUrl).pathname.length).replace(/^\//, ''));
      const method = (opts?.method ?? 'GET').toUpperCase();
      const body = opts?.body ? JSON.parse(opts.body) : null;
      const q = Object.fromEntries(u.searchParams);
      try {
        if (path === '') {
          const info = await remote.info();
          return json({ db_name: 'gymnassa', update_seq: info.update_seq, doc_count: info.doc_count });
        }
        if (path.startsWith('_local/')) {
          if (method === 'GET') return json(await remote.get(path));
          const res = await remote.put({ ...body, _id: path });
          return json({ ok: true, id: res.id, rev: res.rev }, 201);
        }
        if (path === '_revs_diff') return json(await remote.revsDiff(body));
        if (path === '_bulk_docs') return json(await remote.bulkDocs(body.docs, { new_edits: body.new_edits ?? true }), 201);
        if (path === '_bulk_get') return json(await remote.bulkGet({ docs: body.docs, revs: q.revs === 'true', latest: q.latest === 'true' }));
        if (path === '_ensure_full_commit') return json({ ok: true }, 201);
        if (path === '_all_docs') {
          const keys = body?.keys ?? (q.keys ? JSON.parse(q.keys) : undefined);
          return json(await remote.allDocs({ keys, include_docs: q.include_docs === 'true' }));
        }
        if (path === '_changes') {
          const since = q.since && /^\d+$/.test(q.since) ? Number(q.since) : (q.since ?? 0);
          const limit = q.limit ? Number(q.limit) : undefined;
          const read = () => remote.changes({ since, limit, style: q.style, include_docs: q.include_docs === 'true' });
          let res = await read();
          if (res.results.length === 0 && q.feed === 'longpoll') {
            // Wait a little (or until cancelled) instead of a busy loop of empty answers.
            await new Promise((resolve, reject) => {
              const t = setTimeout(resolve, 400);
              opts?.signal?.addEventListener('abort', () => {
                clearTimeout(t);
                reject(new DOMException('aborted', 'AbortError'));
              });
            });
            res = await read();
          }
          return json({ results: res.results, last_seq: res.last_seq });
        }
        // A single document.
        const getOpts = { revs: q.revs === 'true', latest: q.latest === 'true' };
        if (q.open_revs) getOpts.open_revs = q.open_revs === 'all' ? 'all' : JSON.parse(q.open_revs);
        if (q.rev) getOpts.rev = q.rev;
        return json(await remote.get(path, getOpts));
      } catch (err) {
        return json({ error: err.name ?? 'error', reason: err.message }, err.status ?? 500);
      }
    };

    window.fetch = (input, opts) => {
      const url = typeof input === 'string' ? input : input.url;
      if (url.startsWith(llmUrl)) return llm(url, opts);
      if (!url.startsWith(origin)) return realFetch(input, opts);
      const auth = new Headers(opts?.headers).get('Authorization');
      window.__smokeRequests.push({ url, auth, credentials: opts?.credentials });
      if (window.__smokeServer === 'offline') return Promise.reject(new TypeError('smoke test: simulated network failure'));
      if (window.__smokeServer === 'unauthorized') return Promise.resolve(new Response('{}', { status: 401 }));
      if (window.__smokeServer === 'pouch') return couch(url, opts);
      if (url.split('?')[0] === syncUrl) return Promise.resolve(new Response('{"db_name":"gymnassa"}', { status: 200 }));
      return new Promise((_, reject) => {
        opts?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    };
  }, TEST_SYNC_URL, TEST_LLM_URL);

  await page.goto(BASE_URL, { waitUntil: 'networkidle0' });
  await page.evaluate(async () => {
    const dbs = await indexedDB.databases();
    await Promise.all(
      dbs.map(
        (d) =>
          new Promise((res) => {
            const req = indexedDB.deleteDatabase(d.name);
            req.onsuccess = req.onerror = req.onblocked = () => res();
          }),
      ),
    );
    localStorage.clear();
  });
  await page.reload({ waitUntil: 'networkidle0' });
  return page;
}

export async function setServerMode(page, mode) {
  await page.evaluate((m) => {
    window.__smokeServer = m;
  }, mode);
}

export async function clearAndType(page, selector, text) {
  const el = await page.$(selector);
  assert(el, `clearAndType: no element matching "${selector}"`);
  await el.evaluate((node) => {
    node.value = '';
    node.dispatchEvent(new Event('input', { bubbles: true }));
    node.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await el.type(text);
}

/** With the app lock off (the default) the app opens straight onto Home. */
export async function openApp(page) {
  await page.waitForSelector('.title', { timeout: 8000 });
}

/** Enters and saves the sync credentials through the real Config screen. */
export async function saveCredentials(page) {
  await openApp(page);
  await page.evaluate(async () => {
    const { router } = await import('/src/lib/router.svelte.ts');
    router.navigate('/config');
  });
  // With nothing saved yet, Config shows the local-only note and a button for the form.
  await page.waitForSelector('input[name="sync-url"], .connect-sync-btn', { timeout: 8000 });
  if (await page.$('.connect-sync-btn')) await page.click('.connect-sync-btn');
  await page.waitForSelector('input[name="sync-url"]', { timeout: 8000 });
  await clearAndType(page, 'input[name="sync-url"]', TEST_SYNC_URL);
  await clearAndType(page, 'input[name="sync-username"]', TEST_USERNAME);
  await clearAndType(page, 'input[name="sync-password"]', TEST_PASSWORD);
  await page.click('.card .save-btn');
  await page.waitForSelector('.saved-title', { timeout: 8000 });
}

export const credentials = { syncUrl: TEST_SYNC_URL, username: TEST_USERNAME, password: TEST_PASSWORD };

/** Runs one test module's default-exported `run(browser)`, reporting pass/fail without throwing. */
export async function runCase(name, browser, run) {
  const start = Date.now();
  try {
    await run(browser);
    console.log(`  \u2713 ${name} (${Date.now() - start}ms)`);
    return true;
  } catch (err) {
    console.error(`  \u2717 ${name} (${Date.now() - start}ms)`);
    console.error(`    ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}
