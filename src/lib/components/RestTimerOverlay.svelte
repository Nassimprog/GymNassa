<script lang="ts">
  import { LATE_FINISH_SECONDS, restTimer } from '../restTimer.svelte';

  function ago(seconds: number): string {
    return seconds < 60 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
  }
</script>

<!--
  "Rest over" alert on rest-timer completion (spec 5.3), mounted once in
  App.svelte so it shows whichever screen is up. It stays, with the phone
  buzzing, until dismissed: a flash that vanished after a second was easy to
  miss. Respects prefers-reduced-motion globally (app.css zeroes transition
  durations), so reduced-motion users get no pulse.
-->
{#if restTimer.alerting}
  <div class="alert" role="alertdialog" aria-live="assertive" aria-label="Rest over">
    <p class="alert-title">Rest over</p>
    {#if restTimer.exerciseName}
      <p class="alert-sub">{restTimer.exerciseName}</p>
    {/if}
    {#if restTimer.lateSeconds >= LATE_FINISH_SECONDS}
      <p class="alert-sub">Ended {ago(restTimer.lateSeconds)} ago</p>
      <p class="alert-note">
        Your phone paused GymNassa in the background, so it couldn't alert you on time. Config → Rest Timer explains how to
        get notified.
      </p>
    {/if}
    <button class="dismiss-btn" onclick={() => restTimer.dismiss()}>Dismiss</button>
  </div>
{/if}

<style>
  .alert {
    position: fixed;
    inset: 0;
    z-index: 100;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    background: var(--color-legs);
    color: var(--color-bg);
    font-family: var(--font-display);
    animation: pulse 1.2s ease-in-out infinite alternate;
  }

  .alert-title {
    margin: 0;
    font-weight: 800;
    font-size: 1.8rem;
  }

  .alert-sub {
    margin: 0;
    font-weight: 600;
    font-size: 1rem;
  }

  .alert-note {
    margin: 0.5rem 0 0;
    max-width: 20rem;
    padding: 0 1rem;
    text-align: center;
    font-family: var(--font-body, inherit);
    font-size: 0.85rem;
    line-height: 1.35;
  }

  .dismiss-btn {
    margin-top: 1.5rem;
    min-width: 11rem;
    min-height: 3.25rem;
    border: none;
    border-radius: var(--radius-md);
    background: var(--color-bg);
    color: var(--color-text);
    font-family: var(--font-display);
    font-weight: 800;
    font-size: 1.05rem;
  }

  @keyframes pulse {
    from {
      opacity: 0.95;
    }
    to {
      opacity: 0.75;
    }
  }
</style>
