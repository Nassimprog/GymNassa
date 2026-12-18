<script lang="ts">
  import { onMount } from 'svelte';
  import QRCode from 'qrcode';

  let { code, onClose }: { code: string; onClose: () => void } = $props();

  let qrDataUrl = $state<string | null>(null);

  onMount(() => {
    QRCode.toDataURL(code, { margin: 1, width: 240, color: { dark: '#0e1116', light: '#e8edf2' } })
      .then((url) => {
        qrDataUrl = url;
      })
      .catch(() => {
        qrDataUrl = null;
      });

    // Dismiss on the mobile/gesture back action too, not just tap/Escape:
    // push one dummy history entry on open, and treat the resulting
    // popstate as "close the overlay" rather than a real navigation. The
    // router's own popstate listener just re-reads the (unchanged)
    // pathname when this fires, so it's a harmless no-op for it.
    history.pushState({ gymCodeOverlay: true }, '', location.href);
    const handlePopState = (): void => onClose();
    window.addEventListener('popstate', handlePopState);

    function handleKeydown(e: KeyboardEvent): void {
      if (e.key === 'Escape') dismiss();
    }
    window.addEventListener('keydown', handleKeydown);

    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('keydown', handleKeydown);
    };
  });

  // Manual dismiss (tap/Escape) consumes the dummy history entry pushed
  // above, so back-navigation stays consistent either way it's closed.
  function dismiss(): void {
    history.back();
  }

  function handleOverlayKeydown(e: KeyboardEvent): void {
    if (e.key === 'Enter' || e.key === ' ') dismiss();
  }
</script>

<div
  class="gym-overlay"
  onclick={dismiss}
  onkeydown={handleOverlayKeydown}
  role="button"
  tabindex="0"
  aria-label="Close"
>
  <div class="gym-card">
    <div class="gym-code-block">
      <p class="gym-pin-label muted">Pin:</p>
      <p class="gym-code tabular">{code}</p>
    </div>
    {#if qrDataUrl}
      <img class="gym-qr" src={qrDataUrl} alt="QR code for gym entry code {code}" />
    {/if}
    <p class="muted hint">Tap anywhere to close</p>
  </div>
</div>

<style>
  .gym-overlay {
    position: fixed;
    inset: 0;
    z-index: 70;
    background: var(--color-bg);
    display: flex;
    align-items: center;
    justify-content: center;
    border: none;
  }

  .gym-card {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 1.5rem;
    padding: 2rem;
  }

  .gym-code-block {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.3rem;
  }

  .gym-pin-label {
    margin: 0;
    font-size: 0.9rem;
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }

  .gym-code {
    font-family: var(--font-display);
    font-weight: 800;
    font-size: 2.5rem;
    letter-spacing: 0.05em;
    margin: 0;
  }

  .gym-qr {
    width: 240px;
    height: 240px;
    border-radius: var(--radius-md);
  }

  .hint {
    margin: 0;
    font-size: 0.85rem;
  }
</style>
