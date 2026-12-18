<script lang="ts">
  import BackHeader from '../components/BackHeader.svelte';
  import { dateStrDMY } from '../format';
  import notices from '../../../THIRD_PARTY_NOTICES.txt?raw';

  // __APP_VERSION__/__BUILD_TIME__ are baked in at build time (vite.config.ts)
  // — the build time in particular is what actually answers "did my rebuild
  // pick up the latest code", which a version number alone can't (this
  // project doesn't bump package.json's version per change).
  const buildDate = new Date(__BUILD_TIME__);
  const builtAt = `${dateStrDMY(buildDate)} ${String(buildDate.getHours()).padStart(2, '0')}:${String(buildDate.getMinutes()).padStart(2, '0')}`;
</script>

<main class="screen">
  <BackHeader title="Credits" />

  <section class="card">
    <h2>Build info</h2>
    <p class="build-info">Version {__APP_VERSION__} · built {builtAt}</p>
  </section>

  <section class="card">
    <h2>Data sources</h2>
    <p class="source">
      Cardio calorie estimates use MET values based on the Compendium of Physical Activities (pacompendium.com).
    </p>
  </section>

  <section class="card">
    <h2>Open-source libraries</h2>
    <ul>
      <li>Svelte</li>
      <li>PouchDB</li>
      <li>vite-plugin-pwa and Workbox</li>
      <li>snarkdown — PT chat markdown rendering</li>
      <li>DOMPurify — HTML sanitisation for PT chat</li>
      <li>qrcode — gym code QR rendering</li>
      <li>events — used by PouchDB</li>
      <li>body-muscles (Apache-2.0) — front/back muscle diagram on the exercise detail screen</li>
    </ul>
    <details>
      <summary>Licences and notices</summary>
      <pre>{notices}</pre>
    </details>
  </section>
</main>

<style>
  .card {
    background: var(--color-surface);
    border-radius: var(--radius-lg);
    padding: 1.1rem 1.25rem;
    margin-top: 1.1rem;
  }

  .card h2 {
    font-size: 1.05rem;
    margin: 0 0 0.6rem;
  }

  .card ul {
    margin: 0;
    padding-left: 1.2rem;
    line-height: 1.7;
    font-size: 0.92rem;
  }

  details {
    margin-top: 0.8rem;
  }

  summary {
    cursor: pointer;
    min-height: 2.5rem;
  }

  pre {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font-size: 0.7rem;
    color: var(--color-text-muted);
  }

  .source {
    margin: 0;
    font-size: 0.92rem;
    line-height: 1.6;
  }

  .build-info {
    margin: 0;
    color: var(--color-text-muted);
    font-size: 0.9rem;
    font-variant-numeric: tabular-nums;
  }
</style>
