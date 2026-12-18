<script lang="ts">
  import HealthDisclaimer from './HealthDisclaimer.svelte';
  import { onMount, tick } from 'svelte';
  import { ptChat } from '../pt/chat.svelte';
  import { navOverlay } from '../navOverlay.svelte';
  import { attachEdgeSwipe } from '../edgeSwipe';
  import { renderMarkdown } from '../pt/markdown';
  import { linkifyExerciseNames } from '../pt/exerciseLinks';
  import { router } from '../router.svelte';

  /** A reply bubble, rendered as markdown then with real exercise-name mentions turned into in-app links (spec: "PT can direct you to exercises"). */
  function renderReply(text: string): string {
    return linkifyExerciseNames(renderMarkdown(text), ptChat.exerciseLinks);
  }

  /** Delegated so it works for every bubble without a per-message click handler — the links are injected via {@html}, not real Svelte elements. */
  function handleMessagesClick(e: MouseEvent): void {
    const link = (e.target as HTMLElement).closest('a.pt-exercise-link');
    if (!link) return;
    e.preventDefault();
    const href = link.getAttribute('href');
    if (!href) return;
    ptChat.close();
    router.navigate(href);
  }

  const PULL_REFRESH_THRESHOLD_PX = 70;

  // Left-edge swipe — the mirror image of the nav overlay's right-edge
  // swipe (NavOverlay.svelte): burger opens from a right-edge swipe, PT
  // opens from a left-edge swipe, in addition to its own header button.
  onMount(() =>
    attachEdgeSwipe({
      edge: 'left',
      isOpen: () => ptChat.isOpen,
      onOpen: () => {
        navOverlay.close();
        void ptChat.open();
      },
      onClose: () => ptChat.close(),
    }),
  );

  // --- Pull-to-refresh within the message list (spec 5.7) ---
  let listEl: HTMLElement | null = null;
  let pullStartY = 0;
  let pulling = false;
  let pullDy = $state(0);

  function handleListTouchStart(e: TouchEvent): void {
    const t = e.touches[0];
    if (!t || !listEl || listEl.scrollTop > 0) return;
    pullStartY = t.clientY;
    pulling = true;
  }

  function handleListTouchMove(e: TouchEvent): void {
    if (!pulling) return;
    const t = e.touches[0];
    if (!t) return;
    const dy = t.clientY - pullStartY;
    if (dy <= 0 || !listEl || listEl.scrollTop > 0) {
      pullDy = 0;
      return;
    }
    e.preventDefault();
    pullDy = Math.min(dy, PULL_REFRESH_THRESHOLD_PX * 1.5);
  }

  function handleListTouchEnd(): void {
    if (pulling && pullDy >= PULL_REFRESH_THRESHOLD_PX) {
      void ptChat.refreshContext();
    }
    pulling = false;
    pullDy = 0;
  }

  // --- Chat input ---
  let inputValue = $state('');

  async function handleSend(): Promise<void> {
    const text = inputValue;
    if (!text.trim() || ptChat.streaming) return;
    inputValue = '';
    await ptChat.sendMessage(text);
  }

  function handleInputKeydown(e: KeyboardEvent): void {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  }

  // Auto-scroll to the newest message/streaming token.
  $effect(() => {
    void ptChat.messages.length;
    void ptChat.streamingText;
    if (!listEl) return;
    tick().then(() => {
      if (listEl) listEl.scrollTop = listEl.scrollHeight;
    });
  });

  function handleClearChat(): void {
    void ptChat.clearChat();
  }

  // --- Tool call confirmation cards (spec 8) ---
  // Tracks the one card currently mid-confirm/cancel so its own buttons can
  // disable without needing per-card component state.
  let actingOnCallId = $state<string | null>(null);

  async function handleConfirmToolCall(chatDocId: string, toolCallId: string): Promise<void> {
    actingOnCallId = toolCallId;
    try {
      await ptChat.confirmToolCall(chatDocId, toolCallId);
    } finally {
      actingOnCallId = null;
    }
  }

  async function handleCancelToolCall(chatDocId: string, toolCallId: string): Promise<void> {
    actingOnCallId = toolCallId;
    try {
      await ptChat.cancelToolCall(chatDocId, toolCallId);
    } finally {
      actingOnCallId = null;
    }
  }
</script>

{#if ptChat.isOpen}
  <div class="pt-backdrop" onclick={() => ptChat.close()} role="presentation"></div>
{/if}

<div class="pt-drawer" class:pt-drawer-open={ptChat.isOpen} role="dialog" aria-label="PT chat" aria-hidden={!ptChat.isOpen}>
  <header class="pt-header">
    <h2>PT</h2>
    <div class="pt-header-actions">
      <button
        class="pt-icon-btn"
        onclick={() => void ptChat.refreshContext()}
        disabled={ptChat.refreshing}
        aria-label="Refresh context"
        title="Refresh context"
      >
        <span class:pt-spin={ptChat.refreshing}>↻</span>
      </button>
      <button class="pt-icon-btn pt-text-btn" onclick={handleClearChat} aria-label="Clear chat">Clear</button>
      <button class="pt-icon-btn" onclick={() => ptChat.close()} aria-label="Close PT chat">×</button>
    </div>
  </header>

  {#if ptChat.justRefreshed && ptChat.reachable !== 'offline'}
    <p class="pt-confirmation">Context updated</p>
  {/if}

  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <!-- The click handler only ever delegates to real <a> elements injected via {@html}
       (see handleMessagesClick) — those are natively focusable/keyboard-activatable on
       their own, so this container isn't itself acting as the interactive control. -->
  <div
    class="pt-messages"
    role="log"
    aria-live="polite"
    bind:this={listEl}
    ontouchstart={handleListTouchStart}
    ontouchmove={handleListTouchMove}
    ontouchend={handleListTouchEnd}
    onclick={handleMessagesClick}
  >
    {#if pullDy > 0}
      <p class="pt-pull-indicator">{pullDy >= PULL_REFRESH_THRESHOLD_PX ? 'Release to refresh' : 'Pull to refresh'}</p>
    {/if}

    {#if ptChat.messages.length === 0 && !ptChat.streaming}
      <p class="muted pt-empty">
        Ask about your training — "What did I train this week?", "Am I overtraining legs?", "Suggest a push day."
      </p>
    {/if}

    {#each ptChat.messages as m (m._id)}
      <div class="pt-bubble-row" class:pt-row-user={m.role === 'user'}>
        {#if m.role === 'user'}
          <div class="pt-bubble pt-bubble-user">{m.content}</div>
        {:else}
          <div class="pt-turn">
            {#if m.content.trim()}
              <div class="pt-bubble">{@html renderReply(m.content)}</div>
            {/if}
            {#if m.notice}
              <p class="pt-notice">⚠️ {m.notice}</p>
            {/if}
            {#each m.toolCalls ?? [] as call (call.id)}
              <div class="pt-tool-card" class:pt-tool-failed={call.status === 'failed'}>
                <p class="pt-tool-description">{call.description}</p>
                {#if call.status === 'pending'}
                  <div class="pt-tool-actions">
                    <button
                      class="pt-tool-cancel"
                      onclick={() => handleCancelToolCall(m._id, call.id)}
                      disabled={actingOnCallId === call.id}
                    >
                      Cancel
                    </button>
                    <button
                      class="pt-tool-confirm"
                      onclick={() => handleConfirmToolCall(m._id, call.id)}
                      disabled={actingOnCallId === call.id}
                    >
                      {actingOnCallId === call.id ? 'Working…' : 'Confirm'}
                    </button>
                  </div>
                {:else if call.status === 'confirmed'}
                  <p class="pt-tool-result pt-tool-result-ok">✓ {call.resultMessage}</p>
                {:else if call.status === 'cancelled'}
                  <p class="pt-tool-result">Cancelled.</p>
                {:else}
                  <p class="pt-tool-result pt-tool-result-error">{call.resultMessage}</p>
                {/if}
              </div>
            {/each}
          </div>
        {/if}
      </div>
    {/each}

    {#if ptChat.reachable === 'offline'}
      <div class="pt-offline-banner" role="alert">
        <span class="pt-offline-mark" aria-hidden="true">!</span>
        <span>Unable to connect to PT</span>
        <button onclick={() => void ptChat.retry()}>Retry</button>
      </div>
    {/if}

    {#if ptChat.streaming}
      <div class="pt-bubble-row">
        <div class="pt-bubble">{@html renderReply(ptChat.streamingText)}<span class="pt-cursor"></span></div>
      </div>
    {/if}
  </div>

  {#if ptChat.sendError}
    <p class="pt-send-error">{ptChat.sendError}</p>
  {/if}

  <div class="pt-disclaimer"><HealthDisclaimer /></div>

  <form class="pt-input-row" onsubmit={(e) => { e.preventDefault(); void handleSend(); }}>
    <textarea
      rows="1"
      placeholder="Ask your PT…"
      bind:value={inputValue}
      onkeydown={handleInputKeydown}
      disabled={ptChat.streaming}
    ></textarea>
    <button type="submit" class="pt-send-btn" disabled={ptChat.streaming || !inputValue.trim()}>Send</button>
  </form>
</div>

<style>
  .pt-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.45);
    z-index: 60;
  }

  .pt-drawer {
    position: fixed;
    top: 0;
    bottom: 0;
    left: 0;
    width: min(88vw, 380px);
    background: var(--color-surface);
    z-index: 61;
    display: flex;
    flex-direction: column;
    transform: translateX(-100%);
    transition: transform 0.25s ease;
    padding-top: env(safe-area-inset-top);
    padding-bottom: env(safe-area-inset-bottom);
  }

  .pt-drawer-open {
    transform: translateX(0);
  }

  .pt-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.9rem 1rem;
    border-bottom: 1px solid var(--color-surface-raised);
  }

  .pt-header h2 {
    margin: 0;
    font-size: 1.1rem;
  }

  .pt-header-actions {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }

  .pt-icon-btn {
    background: none;
    border: none;
    color: var(--color-text-muted);
    font-size: 1.3rem;
    line-height: 1;
    min-width: 2.75rem;
    min-height: 2.75rem;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .pt-text-btn {
    font-size: 0.8rem;
    font-weight: 600;
  }

  .pt-spin {
    display: inline-block;
    animation: pt-spin 0.8s linear infinite;
  }

  @keyframes pt-spin {
    to {
      transform: rotate(360deg);
    }
  }

  .pt-confirmation {
    margin: 0;
    padding: 0.4rem 1rem;
    font-size: 0.8rem;
    color: var(--color-legs);
    text-align: center;
    animation: pt-fade 1.5s ease forwards;
  }

  @keyframes pt-fade {
    0%,
    60% {
      opacity: 1;
    }
    100% {
      opacity: 0;
    }
  }

  .pt-messages {
    flex: 1;
    overflow-y: auto;
    padding: 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.65rem;
    overscroll-behavior: contain;
  }

  .pt-empty {
    font-size: 0.85rem;
    line-height: 1.5;
  }

  .pt-pull-indicator {
    margin: 0 0 0.4rem;
    text-align: center;
    font-size: 0.75rem;
    color: var(--color-text-muted);
  }

  .pt-bubble-row {
    display: flex;
  }

  .pt-row-user {
    justify-content: flex-end;
  }

  .pt-turn {
    max-width: 85%;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .pt-bubble {
    background: var(--color-surface-raised);
    border-left: 3px solid var(--color-pt);
    border-radius: var(--radius-md);
    padding: 0.6rem 0.75rem;
    font-size: 0.92rem;
    line-height: 1.45;
    white-space: pre-wrap;
    overflow-wrap: break-word;
  }

  /* Tool call confirmation card (spec 8) — visually distinct from a plain
     reply bubble (solid border all round instead of a left accent stripe,
     its own background) so a proposed action never reads as just more
     conversation text. */
  .pt-tool-card {
    background: var(--color-surface);
    border: 1px solid var(--color-pt);
    border-radius: var(--radius-md);
    padding: 0.65rem 0.75rem;
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
  }

  .pt-tool-card.pt-tool-failed {
    border-color: var(--color-push);
  }

  /* Distinct from both a reply bubble and a tool card — this isn't
     something the AI said or a proposed action, it's the app telling the
     user that nothing actually happened despite what the reply implied. */
  .pt-notice {
    margin: 0;
    padding: 0.55rem 0.7rem;
    background: var(--color-surface);
    border: 1px solid var(--color-push);
    border-radius: var(--radius-md);
    font-size: 0.82rem;
    line-height: 1.4;
    color: var(--color-text);
  }

  .pt-tool-description {
    margin: 0;
    font-size: 0.88rem;
    line-height: 1.45;
    white-space: pre-wrap;
    overflow-wrap: break-word;
  }

  .pt-tool-actions {
    display: flex;
    gap: 0.5rem;
  }

  .pt-tool-actions button {
    flex: 1;
    min-height: 2.5rem;
    border: none;
    border-radius: var(--radius-md);
    font-weight: 700;
    font-size: 0.85rem;
  }

  .pt-tool-actions button:disabled {
    opacity: 0.6;
  }

  .pt-tool-cancel {
    background: var(--color-surface-raised);
    color: var(--color-text);
  }

  .pt-tool-confirm {
    background: var(--color-pt);
    color: var(--color-bg);
  }

  .pt-tool-result {
    margin: 0;
    font-size: 0.85rem;
    color: var(--color-text-muted);
  }

  .pt-tool-result-ok {
    color: var(--color-legs);
  }

  .pt-tool-result-error {
    color: var(--color-push);
  }

  /* Markdown rendered from PT replies (renderMarkdown → sanitised HTML via
     {@html}) — :global() since Svelte's scoped styles can't reach into
     injected HTML. Kept tight: no margin collapse surprises, no bullet
     indent that blows past the bubble's own padding. */
  .pt-bubble :global(p) {
    margin: 0 0 0.5em;
  }
  .pt-bubble :global(p:last-child) {
    margin-bottom: 0;
  }
  .pt-bubble :global(ul),
  .pt-bubble :global(ol) {
    margin: 0 0 0.5em;
    padding-left: 1.25em;
  }
  .pt-bubble :global(h1),
  .pt-bubble :global(h2),
  .pt-bubble :global(h3),
  .pt-bubble :global(h4) {
    margin: 0 0 0.35em;
    font-size: 1em;
    font-weight: 800;
  }
  .pt-bubble :global(code) {
    background: var(--color-surface);
    border-radius: 4px;
    padding: 0.1em 0.35em;
    font-size: 0.88em;
  }
  .pt-bubble :global(pre) {
    background: var(--color-surface);
    border-radius: var(--radius-md);
    padding: 0.6em 0.7em;
    margin: 0 0 0.5em;
    overflow-x: auto;
  }
  .pt-bubble :global(pre code) {
    background: none;
    padding: 0;
  }

  .pt-bubble :global(a.pt-exercise-link) {
    color: var(--color-pt);
    font-weight: 700;
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  .pt-bubble-user {
    background: var(--color-surface);
    border-left: none;
    border-right: 3px solid var(--color-text-muted);
  }

  .pt-cursor {
    display: inline-block;
    width: 0.5em;
    height: 1em;
    margin-left: 1px;
    vertical-align: text-bottom;
    background: var(--color-text-muted);
    animation: pt-blink 0.9s step-end infinite;
  }

  @keyframes pt-blink {
    50% {
      opacity: 0;
    }
  }

  /* Inside the chat window, stuck to the bottom of what's visible. */
  .pt-offline-banner {
    position: sticky;
    bottom: 0;
    display: flex;
    align-items: center;
    gap: 0.6rem;
    margin-top: auto;
    padding: 0.6rem 0.8rem;
    background: var(--color-surface-raised);
    border: 1px solid var(--color-push);
    border-radius: var(--radius-md);
    font-size: 0.85rem;
    color: var(--color-text);
  }

  .pt-offline-banner span:nth-child(2) {
    flex: 1;
  }

  .pt-offline-mark {
    flex-shrink: 0;
    width: 1.3rem;
    height: 1.3rem;
    border-radius: 999px;
    background: var(--color-push);
    color: #fff;
    font-weight: 800;
    line-height: 1.3rem;
    text-align: center;
  }

  .pt-offline-banner button {
    background: var(--color-text);
    color: var(--color-bg);
    border: none;
    border-radius: var(--radius-md);
    padding: 0.4rem 0.75rem;
    font-weight: 700;
    font-size: 0.8rem;
    flex-shrink: 0;
  }

  .pt-send-error {
    margin: 0;
    padding: 0.4rem 1rem 0;
    font-size: 0.8rem;
    color: var(--color-push);
  }

  .pt-disclaimer {
    padding: 0 1rem;
  }

  .pt-input-row {
    display: flex;
    align-items: flex-end;
    gap: 0.5rem;
    padding: 0.75rem 1rem calc(0.75rem + env(safe-area-inset-bottom));
    border-top: 1px solid var(--color-surface-raised);
  }

  .pt-input-row textarea {
    flex: 1;
    resize: none;
    max-height: 6rem;
    background: var(--color-surface-raised);
    border: none;
    border-radius: var(--radius-md);
    color: var(--color-text);
    padding: 0.65rem 0.75rem;
    font: inherit;
    font-size: 0.92rem;
  }

  .pt-input-row textarea:disabled {
    opacity: 0.6;
  }

  .pt-send-btn {
    background: var(--color-pt);
    color: var(--color-bg);
    border: none;
    border-radius: var(--radius-md);
    padding: 0.65rem 0.9rem;
    font-weight: 700;
    flex-shrink: 0;
  }

  .pt-send-btn:disabled {
    opacity: 0.5;
  }
</style>
