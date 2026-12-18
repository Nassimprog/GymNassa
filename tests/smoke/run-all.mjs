// Entry point: `npm run test:smoke`. Starts a dedicated dev server,
// launches one browser, runs each critical-path test against a freshly
// wiped page, tears everything down, and exits non-zero if anything
// failed. See tests/smoke/README.md for the brief this suite is answering
// and what it deliberately does not cover.
import { execFile, spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser, runCase, BASE_URL } from './_shared.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..');
const PORT = new URL(BASE_URL).port || '5199';

const TESTS = [
  ['log a set', './log-set.test.mjs'],
  ['sync (real two-way replication, no server)', './sync.test.mjs'],
  ['offline unlock', './offline-unlock.test.mjs'],
  ['sync credentials', './sync-credentials.test.mjs'],
  ['markdown sanitization (XSS)', './markdown-sanitize.test.mjs'],
  ['PT log_meal tool', './log-meal-tool.test.mjs'],
  ['PT context freshness', './pt-context-freshness.test.mjs'],
  ['exercise category', './exercise-category.test.mjs'],
  ['sync conflicts (last write wins)', './sync-conflicts.test.mjs'],
  ['PT over the OpenAI-compatible API', './pt-llm.test.mjs'],
  ['PT unreachable', './pt-offline.test.mjs'],
  ['meal quick logging (supplements, log again, search)', './meal-quick-log.test.mjs'],
  ['PT supplement tools', './pt-supplements.test.mjs'],
  ['local-only mode', './local-only.test.mjs'],
  ['connect a sync server later', './connect-later.test.mjs'],
  ['export, wipe, import (and rejected imports)', './export-import.test.mjs'],
  ['settings split migration', './settings-migration.test.mjs'],
  ['rest timer alert', './rest-timer-alert.test.mjs'],
  ['age from date of birth', './age-from-dob.test.mjs'],
];

/**
 * `server.kill()` on Windows, with the `shell: true` spawn below, only
 * kills the cmd.exe shell wrapper — npm's own child (vite) is left
 * running as an orphan, which is exactly what happened the first time
 * this suite ran (a leftover node process holding the port open). Windows
 * needs the whole process tree torn down explicitly.
 */
function killServer(server) {
  if (process.platform === 'win32' && server.pid) {
    return new Promise((resolve) => {
      execFile('taskkill', ['/pid', String(server.pid), '/T', '/F'], () => resolve());
    });
  }
  server.kill();
  return Promise.resolve();
}

function waitForServer(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tryOnce = () => {
      fetch(url)
        .then(() => resolve())
        .catch(() => {
          if (Date.now() > deadline) reject(new Error(`dev server never came up at ${url}`));
          else setTimeout(tryOnce, 300);
        });
    };
    tryOnce();
  });
}

async function main() {
  console.log(`Starting dev server on port ${PORT}...`);
  // Vite's own JS entry point directly, not `npm run dev` — avoids both
  // the Windows `shell: true`-required-for-.cmd dance and the orphaned
  // child process that leaves behind (killing the shell doesn't kill
  // what it launched). This is a plain node invocation, so a normal
  // kill()/taskkill on its own PID is enough.
  const viteBin = path.join(repoRoot, 'node_modules', 'vite', 'bin', 'vite.js');
  const server = spawn(process.execPath, [viteBin, '--port', PORT, '--strictPort'], {
    cwd: repoRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverOutput = '';
  server.stdout.on('data', (d) => (serverOutput += d));
  server.stderr.on('data', (d) => (serverOutput += d));

  let browser;
  const results = [];
  try {
    await waitForServer(BASE_URL);
    browser = await launchBrowser();

    for (const [name, modulePath] of TESTS) {
      console.log(`\n${name}`);
      const mod = await import(modulePath);
      const ok = await runCase(name, browser, mod.default);
      results.push({ name, ok });
    }
  } catch (err) {
    console.error('\nSuite setup failed:', err instanceof Error ? err.message : err);
    console.error('--- dev server output ---\n' + serverOutput);
    process.exitCode = 1;
    return;
  } finally {
    await browser?.close().catch(() => {});
    await killServer(server);
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed.`);
  if (failed.length > 0) {
    console.log(`Failed: ${failed.map((f) => f.name).join(', ')}`);
    process.exitCode = 1;
  }
}

main();
