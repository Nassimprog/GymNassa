// nginx config test: the real nginx/default.conf.template plus the config that
// docker/40-gymnassa-config.sh generates, served by a real nginx, with a mock
// CouchDB behind it that records every path it's asked for. Proves:
//   - only /couchdb/<database> is forwarded; _all_dbs, _users, _utils, other
//     databases, ../ and %2e%2e / %2f tricks and double slashes never reach
//     CouchDB (404, or 400 when the path climbs above the root);
//   - requests are rate limited (429), and requests without credentials far
//     more strictly;
//   - /healthz answers without CouchDB: with the proxy off, and with an
//     upstream that can't be resolved.
//
//   npm run test:nginx
//
// Needs nginx: NGINX_BIN=/path/to/nginx (Linux, macOS or Windows builds), or
// `nginx` on PATH, or NGINX_DOCKER=1 to use the official nginx:1.27-alpine
// image (Linux only: it uses host networking). Also needs `sh`. Skips with a
// message, exit code 0, when no nginx is available; NGINX_REQUIRED=1 makes
// that a failure.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DB = 'gymnassa';
const MARKER = 'from-mock-couchdb';
const AUTH = 'Basic ' + Buffer.from('gymnassa:test-password-123').toString('base64');

let failures = 0;
function check(ok, message) {
  if (ok) console.log(`  ✓ ${message}`);
  else {
    failures += 1;
    console.error(`  ✗ ${message}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

// --- nginx: a local binary or the official Docker image ---
function findNginx() {
  if (process.env.NGINX_DOCKER === '1') return { docker: true };
  const bin = process.env.NGINX_BIN || 'nginx';
  const probe = spawnSync(bin, ['-v'], { encoding: 'utf8' });
  if (probe.error) return null;
  return { bin, version: (probe.stderr || probe.stdout).trim() };
}

/** Writes the config the container would have, for one COUCHDB_UPSTREAM value. */
function writeConfig(dir, { port, upstream, resolver }) {
  fs.rmSync(dir, { recursive: true, force: true });
  for (const d of ['html', 'gymnassa', 'conf.d', 'logs', 'temp']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  fs.writeFileSync(path.join(dir, 'html', 'index.html'), '<!doctype html><title>app</title>app-index');

  const fwd = (p) => p.split(path.sep).join('/');
  const env = {
    ...process.env,
    GYMNASSA_NGINX_CONF_DIR: path.join(dir, 'gymnassa'),
    GYMNASSA_LIMITS_FILE: path.join(dir, 'conf.d', 'gymnassa-limits.conf'),
    GYMNASSA_PROXY_PARAMS: fwd(path.join(dir, 'proxy-params')),
    GYMNASSA_HTML_DIR: path.join(dir, 'html'),
    COUCHDB_UPSTREAM: upstream ?? '',
    COUCHDB_DATABASE: DB,
    NGINX_RESOLVER: resolver ?? '',
  };
  const hook = spawnSync('sh', [path.join(root, 'docker', '40-gymnassa-config.sh')], { env, encoding: 'utf8' });
  if (hook.status !== 0) throw new Error(`the config hook failed: ${hook.stderr}`);

  // The template the way nginx's entrypoint renders it (only these two variables are set).
  let server = fs
    .readFileSync(path.join(root, 'nginx', 'default.conf.template'), 'utf8')
    .replaceAll('${COUCHDB_ORIGIN}', '')
    .replaceAll('${OLLAMA_ORIGIN}', '');
  server = server
    .replace(/listen 80;/, `listen 127.0.0.1:${port};`)
    .replace('root /usr/share/nginx/html;', `root ${fwd(path.join(dir, 'html'))};`)
    .replace('include /etc/nginx/gymnassa/*.conf;', `include ${fwd(path.join(dir, 'gymnassa'))}/*.conf;`);
  fs.writeFileSync(path.join(dir, 'server.conf'), server);
  fs.writeFileSync(
    path.join(dir, 'nginx.conf'),
    `worker_processes 1;
error_log ${fwd(path.join(dir, 'logs', 'error.log'))} warn;
pid ${fwd(path.join(dir, 'logs', 'nginx.pid'))};
events { worker_connections 512; }
http {
    access_log off;
    client_body_temp_path ${fwd(path.join(dir, 'temp'))};
    proxy_temp_path ${fwd(path.join(dir, 'temp'))};
    include ${fwd(path.join(dir, 'conf.d'))}/*.conf;
    include ${fwd(path.join(dir, 'server.conf'))};
}
`,
  );
}

function startNginx(nginx, dir) {
  const conf = path.join(dir, 'nginx.conf');
  const proc = nginx.docker
    ? spawn('docker', ['run', '--rm', '--network', 'host', '-v', `${dir}:${dir}`, 'nginx:1.27-alpine', 'nginx', '-p', dir, '-c', conf, '-g', 'daemon off;'], { stdio: ['ignore', 'pipe', 'pipe'] })
    : spawn(nginx.bin, ['-p', dir + path.sep, '-c', conf, '-g', 'daemon off;'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  proc.stdout.on('data', (d) => (output += d));
  proc.stderr.on('data', (d) => (output += d));
  proc.output = () => output + (fs.existsSync(path.join(dir, 'logs', 'error.log')) ? fs.readFileSync(path.join(dir, 'logs', 'error.log'), 'utf8') : '');
  return proc;
}

async function stopNginx(nginx, proc, dir) {
  if (!nginx.docker) spawnSync(nginx.bin, ['-p', dir + path.sep, '-c', path.join(dir, 'nginx.conf'), '-s', 'stop']);
  proc.kill();
  await sleep(300);
}

/** A raw request, so the path goes out exactly as written (fetch would normalise ../ itself). */
function raw(port, target, { auth = true, method = 'GET' } = {}) {
  return new Promise((resolve) => {
    const sock = net.connect(port, '127.0.0.1');
    let data = '';
    sock.setTimeout(10000, () => sock.destroy());
    sock.on('data', (d) => (data += d));
    sock.on('close', () => {
      const status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(data)?.[1] ?? 0);
      const split = data.indexOf('\r\n\r\n');
      resolve({ status, headers: data.slice(0, split), body: data.slice(split + 4) });
    });
    sock.on('error', () => resolve({ status: 0, headers: '', body: '' }));
    sock.write(`${method} ${target} HTTP/1.1\r\nHost: localhost\r\n${auth ? `Authorization: ${AUTH}\r\n` : ''}Connection: close\r\n\r\n`);
  });
}

async function waitUp(port, proc) {
  for (let i = 0; i < 50; i++) {
    if ((await raw(port, '/healthz', { auth: false })).status === 200) return true;
    if (proc.exitCode != null) return false;
    await sleep(100);
  }
  return false;
}

async function main() {
  const nginx = findNginx();
  if (!nginx) {
    const msg = 'nginx test skipped: no nginx found (set NGINX_BIN, put nginx on PATH, or NGINX_DOCKER=1 on Linux).';
    if (process.env.NGINX_REQUIRED === '1') {
      console.error(msg);
      process.exit(1);
    }
    console.log(msg);
    return;
  }
  console.log(nginx.docker ? 'Using nginx:1.27-alpine in Docker' : `Using ${nginx.version} (${nginx.bin})`);

  // The mock CouchDB: answers everything, and remembers what it was asked for.
  const seen = [];
  const mock = http.createServer((req, res) => {
    seen.push(req.url);
    res.writeHead(200, { 'Content-Type': 'application/json', 'WWW-Authenticate': 'Basic realm="couch"' });
    res.end(JSON.stringify({ marker: MARKER, path: req.url }));
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  const upstreamPort = mock.address().port;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gymnassa-nginx-'));

  try {
    // --- 1. Proxy on ---
    console.log('\nProxy on');
    let port = await freePort();
    writeConfig(dir, { port, upstream: `http://127.0.0.1:${upstreamPort}` });
    let proc = startNginx(nginx, dir);
    if (!(await waitUp(port, proc))) throw new Error(`nginx didn't start:\n${proc.output()}`);

    const server = await raw(port, '/gymnassa-server.json');
    check(server.status === 200 && server.body.includes(`"syncPath":"/couchdb/${DB}"`), '/gymnassa-server.json offers the sync path');

    const allowed = [
      [`/couchdb/${DB}`, `/${DB}`],
      [`/couchdb/${DB}/`, `/${DB}/`],
      [`/couchdb/${DB}/_all_docs?limit=1`, `/${DB}/_all_docs?limit=1`],
      [`/couchdb//${DB}/_changes`, `/${DB}/_changes`],
      [`/couchdb/${DB}/_local/abc`, `/${DB}/_local/abc`],
    ];
    for (const [target, expected] of allowed) {
      seen.length = 0;
      const res = await raw(port, target);
      check(res.status === 200 && res.body.includes(MARKER) && seen[0] === expected, `forwards ${target} as ${expected} (got ${res.status}, ${seen[0] ?? 'nothing'})`);
      check(!/^WWW-Authenticate:/im.test(res.headers), `${target}: no WWW-Authenticate passed through`);
    }

    // Never forwarded. 404 inside /couchdb; 400 when the path climbs above the root.
    const refused = [
      '/couchdb',
      '/couchdb/',
      '/couchdb/_all_dbs',
      '/couchdb/_users',
      '/couchdb/_users/org.couchdb.user:gymnassa',
      '/couchdb/_utils',
      '/couchdb/_utils/',
      '/couchdb/_node/_local/_config',
      '/couchdb/_session',
      '/couchdb/_replicator',
      `/couchdb/${DB}2`,
      `/couchdb/${DB}-other/_all_docs`,
      `/couchdb/${DB}/../_users`,
      `/couchdb/${DB}/../_all_dbs`,
      `/couchdb/${DB}/%2e%2e/_users`,
      `/couchdb/${DB}/%2E%2E/_all_dbs`,
      `/couchdb/${DB}/.%2e/_utils`,
      `/couchdb/${DB}%2f..%2f_users`,
      `/couchdb/${DB}/..%2f_users`,
      `/couchdb/${DB}%2F%2E%2E%2F_all_dbs`,
      `/couchdb/%67ymnassa/../_users`,
      '//couchdb//_users',
      '/couchdb//_all_dbs',
      '/couchdb///_utils',
      `//couchdb/${DB}/..//_users`,
      `/couchdb/${DB}/../../_users`,
      `/couchdb/${DB}/%2e%2e/%2e%2e/_users`,
      `/couchdb/${DB}/../../../etc/passwd`,
    ];
    for (const target of refused) {
      seen.length = 0;
      const res = await raw(port, target);
      const neverForwarded = seen.length === 0 && !res.body.includes(MARKER);
      // A path that climbs out of /couchdb entirely lands on the app (index.html) or a 400,
      // never on CouchDB; inside /couchdb it's a 404.
      const ok = neverForwarded && (res.status === 404 || res.status === 400 || (res.status === 200 && res.body.includes('app-index')));
      check(ok, `refuses ${target} (got ${res.status}${seen.length ? `, forwarded as ${seen[0]}` : ''})`);
    }
    for (const target of ['/couchdb/_all_dbs', '/couchdb/_users', '/couchdb/_utils', `/couchdb/${DB}/../_users`, `/couchdb/${DB}/%2e%2e/_users`, '//couchdb//_users']) {
      const res = await raw(port, target);
      check(res.status === 404, `${target} is a 404, not the app's page (got ${res.status})`);
    }

    // /healthz never touches CouchDB.
    seen.length = 0;
    check((await raw(port, '/healthz', { auth: false })).status === 200 && seen.length === 0, '/healthz answers without asking CouchDB');

    // Without credentials: 5 allowed in a burst, then 429.
    const noAuth = [];
    for (let i = 0; i < 12; i++) noAuth.push((await raw(port, `/couchdb/${DB}/`, { auth: false })).status);
    const firstRefused = noAuth.indexOf(429);
    check(firstRefused >= 1 && firstRefused <= 7 && noAuth.slice(firstRefused).every((s) => s === 429), `requests without credentials are limited hard (${noAuth.join(' ')})`);

    // A flood with credentials: some get through (some delayed), the rest get 429.
    await sleep(1500);
    seen.length = 0;
    const flood = await Promise.all(Array.from({ length: 150 }, () => raw(port, `/couchdb/${DB}/_all_docs`)));
    const counts = flood.reduce((m, r) => ((m[r.status] = (m[r.status] ?? 0) + 1), m), {});
    check((counts[429] ?? 0) > 50 && (counts[200] ?? 0) >= 20 && seen.length === counts[200], `a flood is rate limited (${JSON.stringify(counts)}, ${seen.length} reached CouchDB)`);
    await stopNginx(nginx, proc, dir);

    // --- 2. Proxy off (local-only image) ---
    console.log('\nProxy off');
    port = await freePort();
    writeConfig(dir, { port, upstream: '' });
    proc = startNginx(nginx, dir);
    check(await waitUp(port, proc), 'starts and /healthz is 200 with no CouchDB at all');
    check((await raw(port, '/gymnassa-server.json')).body.trim() === '{}', '/gymnassa-server.json offers nothing');
    seen.length = 0;
    check((await raw(port, `/couchdb/${DB}/`)).status === 404 && seen.length === 0, `/couchdb/${DB}/ is a 404`);
    check((await raw(port, '/')).body.includes('app-index'), 'the app itself is served');
    await stopNginx(nginx, proc, dir);

    // --- 3. Upstream that can't be resolved (CouchDB down or missing) ---
    console.log('\nUpstream unresolvable');
    port = await freePort();
    const deadDns = await freePort(); // nothing listens there
    writeConfig(dir, { port, upstream: 'http://couchdb.invalid:5984', resolver: `127.0.0.1:${deadDns}` });
    proc = startNginx(nginx, dir);
    check(await waitUp(port, proc), 'starts and /healthz is 200 even though the upstream name resolves to nothing');
    const down = await raw(port, `/couchdb/${DB}/`);
    check(down.status === 502 || down.status === 504, `sync requests fail cleanly meanwhile (got ${down.status})`);
    await stopNginx(nginx, proc, dir);
  } finally {
    mock.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }

  console.log(failures === 0 ? '\nnginx: all checks passed.' : `\nnginx: ${failures} check(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
