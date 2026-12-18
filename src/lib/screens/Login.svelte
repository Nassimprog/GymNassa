<script lang="ts">
  import { auth } from '../auth.svelte';

  let password = $state('');
  let checking = $state(false);
  let errorMessage = $state('');

  async function handleSubmit(e: Event): Promise<void> {
    e.preventDefault();
    if (!password) return;
    checking = true;
    errorMessage = '';
    try {
      if (!(await auth.unlock(password))) errorMessage = 'Incorrect password.';
      password = '';
    } finally {
      checking = false;
    }
  }
</script>

<main class="login-screen">
  <div class="login-card">
    <h1>GymNassa</h1>
    <p class="muted">Enter your sync password to unlock.</p>

    <form onsubmit={handleSubmit}>
      <label class="field">
        <span class="field-label">Password</span>
        <input type="password" autocomplete="current-password" bind:value={password} />
      </label>

      {#if errorMessage}
        <p class="error">{errorMessage}</p>
      {/if}

      <button type="submit" class="login-btn" disabled={checking || !password}>
        {checking ? 'Checking…' : 'Unlock'}
      </button>
    </form>
  </div>
</main>

<style>
  .login-screen {
    min-height: 100dvh;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 1.5rem;
  }

  .login-card {
    width: 100%;
    max-width: 380px;
  }

  h1 {
    font-size: 1.8rem;
    margin: 0 0 0.25rem;
  }

  form {
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
    margin-top: 1.5rem;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }

  .field-label {
    color: var(--color-text-muted);
    font-size: 0.85rem;
  }

  .field input {
    width: 100%;
    background: var(--color-surface-raised);
    border: none;
    border-radius: var(--radius-md);
    color: var(--color-text);
    padding: 0.85rem 0.8rem;
    font-size: 1.05rem;
  }

  .login-btn {
    width: 100%;
    min-height: 3.5rem;
    margin-top: 0.5rem;
    background: var(--color-other);
    color: var(--color-bg);
    border: none;
    border-radius: var(--radius-lg);
    font-family: var(--font-display);
    font-weight: 800;
    font-size: 1.1rem;
  }

  .login-btn:disabled {
    opacity: 0.6;
  }
</style>
