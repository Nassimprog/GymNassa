<script lang="ts">
  let {
    open,
    title,
    message,
    confirmLabel = 'Delete',
    cancelLabel = 'Cancel',
    busy = false,
    onConfirm,
    onCancel,
  }: {
    open: boolean;
    title: string;
    message: string;
    confirmLabel?: string;
    cancelLabel?: string;
    busy?: boolean;
    onConfirm: () => void;
    onCancel: () => void;
  } = $props();
</script>

{#if open}
  <div class="confirm-backdrop" onclick={onCancel} role="presentation"></div>
  <div class="confirm-dialog" role="alertdialog" aria-modal="true" aria-label={title}>
    <h2>{title}</h2>
    <p>{message}</p>
    <div class="confirm-actions">
      <button class="confirm-cancel" onclick={onCancel} disabled={busy}>{cancelLabel}</button>
      <button class="confirm-ok" onclick={onConfirm} disabled={busy}>{busy ? 'Working…' : confirmLabel}</button>
    </div>
  </div>
{/if}

<style>
  .confirm-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.5);
    z-index: 90;
  }

  .confirm-dialog {
    position: fixed;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    width: min(88vw, 340px);
    background: var(--color-surface);
    border-radius: var(--radius-lg);
    padding: 1.25rem;
    z-index: 91;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .confirm-dialog h2 {
    margin: 0;
    font-size: 1.1rem;
  }

  .confirm-dialog p {
    margin: 0;
    color: var(--color-text-muted);
    font-size: 0.9rem;
    line-height: 1.45;
  }

  .confirm-actions {
    display: flex;
    gap: 0.6rem;
    margin-top: 0.25rem;
  }

  .confirm-actions button {
    flex: 1;
    min-height: 2.75rem;
    border: none;
    border-radius: var(--radius-md);
    font-weight: 700;
    font-size: 0.9rem;
  }

  .confirm-actions button:disabled {
    opacity: 0.6;
  }

  .confirm-cancel {
    background: var(--color-surface-raised);
    color: var(--color-text);
  }

  .confirm-ok {
    background: var(--color-push);
    color: #fff;
  }
</style>
