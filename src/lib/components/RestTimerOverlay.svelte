<script lang="ts">
  import { restTimer } from '../restTimer.svelte';
</script>

<!--
  Fullscreen flash on rest-timer completion (spec 5.3), mounted once in
  App.svelte so it fires regardless of which screen is showing. Respects
  prefers-reduced-motion globally (app.css zeroes transition durations), so
  reduced-motion users get an instant show/hide instead of a fade/pulse.
-->
{#if restTimer.justFinished}
  <div class="flash" aria-live="polite" role="status">Rest over</div>
{/if}

<style>
  .flash {
    position: fixed;
    inset: 0;
    z-index: 100;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--color-legs);
    color: var(--color-bg);
    font-family: var(--font-display);
    font-weight: 800;
    font-size: 1.6rem;
    pointer-events: none;
    animation: pulse 1.2s ease-out forwards;
  }

  @keyframes pulse {
    0% {
      opacity: 0.9;
    }
    70% {
      opacity: 0.55;
    }
    100% {
      opacity: 0;
    }
  }
</style>
