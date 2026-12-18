// Smoke test: an unreachable PT server is shown on the PT button (a red "!") and
// inside the chat window ("Unable to connect to PT"), not in the header's
// centre chip, which is only for the main database connection.
import { assert, freshPage, openApp, TEST_LLM_URL } from './_shared.mjs';

export default async function run(browser) {
  const page = await freshPage(browser);
  await openApp(page);

  await page.evaluate(
    async (url) => {
      const { updateDeviceSettings } = await import('/src/lib/db/queries.ts');
      const { ptChat } = await import('/src/lib/pt/chat.svelte.ts');
      await updateDeviceSettings({ llmBaseUrl: url, llmModel: 'smoke-model' });
      window.__smokeLlm.down = true;
      await ptChat.setEnabled(true);
    },
    TEST_LLM_URL,
  );

  await page.waitForSelector('.pt-btn .pt-alert', { timeout: 8000 });
  assert((await page.$('.sync-chip')) === null, 'the PT problem showed up in the main connection chip');

  await page.$eval('.pt-btn', (b) => b.click());
  await page.waitForSelector('.pt-messages .pt-offline-banner', { timeout: 8000 });
  const text = await page.$eval('.pt-offline-banner', (e) => e.textContent);
  assert(text.includes('Unable to connect to PT'), `unexpected message: ${text}`);

  // Back up: Retry clears both.
  await page.evaluate(() => {
    window.__smokeLlm.down = false;
  });
  await page.$eval('.pt-offline-banner button', (b) => b.click());
  await page.waitForFunction(() => !document.querySelector('.pt-offline-banner') && !document.querySelector('.pt-alert'), { timeout: 8000 });

  await page.close();
}
