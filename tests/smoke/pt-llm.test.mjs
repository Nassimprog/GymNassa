// Smoke test: the PT against a mock OpenAI-compatible server (see
// freshPage). Covers the toggle, the Config fields, what's sent, streamed
// tool calls, the fallback for models without tool support, and that the API
// key never shows up.
import { assert, clearAndType, freshPage, openApp, TEST_LLM_URL } from './_shared.mjs';

const KEY = 'sk-smoke-secret-key';

const goTo = (page, path) =>
  page.evaluate(async (p) => {
    const { router } = await import('/src/lib/router.svelte.ts');
    router.navigate(p);
  }, path);

async function ask(page, text) {
  await page.waitForFunction(() => !document.querySelector('.pt-input-row textarea').disabled);
  await page.type('.pt-input-row textarea', text);
  await page.click('.pt-send-btn');
}

export default async function run(browser) {
  const page = await freshPage(browser);
  await openApp(page);
  assert((await page.$('.pt-btn')) === null, 'the PT button shows on a new install');

  await goTo(page, '/config');
  await page.waitForSelector('.unlock-toggle', { timeout: 8000 });
  await page.evaluate(() => {
    const label = [...document.querySelectorAll('.unlock-toggle')].find((l) => l.textContent.includes('AI personal trainer'));
    label.querySelector('input').click();
  });
  await page.waitForSelector('.pt-btn', { timeout: 8000 });

  await page.waitForSelector('input[name="llm-url"]');
  await clearAndType(page, 'input[name="llm-url"]', TEST_LLM_URL);
  await clearAndType(page, 'input[name="llm-key"]', KEY);
  await page.keyboard.press('Tab');
  await page.waitForSelector('select[name="llm-model"]', { timeout: 8000 });
  await page.select('select[name="llm-model"]', 'smoke-model');
  await page.evaluate(() => {
    const card = document.querySelector('input[name="llm-url"]').closest('.card');
    card.querySelector('.save-btn').click();
  });
  await page.waitForFunction(() => document.body.textContent.includes('API key saved'), { timeout: 8000 });

  const stored = await page.evaluate(async (key) => {
    const { getDeviceSettings, getProfileSettings } = await import('/src/lib/db/queries.ts');
    const { buildExportBundle } = await import('/src/lib/exportImport.ts');
    return {
      device: await getDeviceSettings(),
      profile: JSON.stringify(await getProfileSettings()),
      exported: JSON.stringify(await buildExportBundle()).includes(key),
      onScreen: document.body.textContent.includes(key) || [...document.querySelectorAll('input')].some((i) => i.value === key),
    };
  }, KEY);
  assert(stored.device.llmApiKey === KEY && stored.device.llmModel === 'smoke-model', 'settings not stored on the device');
  assert(!stored.profile.includes(KEY) && !stored.profile.includes(TEST_LLM_URL), 'PT settings reached the synced profile');
  assert(!stored.exported, 'the API key is in the JSON export');
  assert(!stored.onScreen, 'the saved API key is on screen');

  // A tool call whose arguments arrive in pieces.
  await page.evaluate(() => {
    window.__smokeLlm.deltas = [
      { content: 'Logging that.' },
      { tool_calls: [{ index: 0, id: 'a', function: { name: 'log_meal', arguments: '{"mealType":"Lunch","name":"Rice",' } }] },
      { tool_calls: [{ index: 0, function: { arguments: '"calories":500,"protein":30,"carbs":60,"fat":10}' } }] },
    ];
  });
  await goTo(page, '/');
  await page.$eval('.pt-btn', (b) => b.click()); // the drawer may still be sliding shut over it
  await ask(page, 'log my lunch');
  await page.waitForSelector('.pt-tool-confirm', { timeout: 8000 });
  await page.click('.pt-tool-confirm');
  await page.waitForSelector('.pt-tool-result-ok', { timeout: 8000 });

  const first = await page.evaluate(async () => {
    const { getMealsForDate } = await import('/src/lib/db/queries.ts');
    const { todayStr } = await import('/src/lib/format.ts');
    return {
      meal: (await getMealsForDate(todayStr())).find((m) => m.name === 'Rice'),
      request: window.__smokeLlmRequests.find((r) => r.url.endsWith('/chat/completions')),
    };
  });
  assert(first.meal?.calories === 500 && first.meal?.protein === 30, 'the confirmed meal was not saved');
  const { auth, body } = first.request;
  assert(auth === `Bearer ${KEY}`, 'the API key was not sent');
  assert(body.model === 'smoke-model' && body.stream === true && !('options' in body), 'unexpected request body');
  assert(body.tools.some((t) => t.type === 'function' && t.function.name === 'log_meal'), 'tools missing');
  const system = body.messages[0].content;
  for (const rule of ['Never indent lists by four or more spaces', 'No emojis', 'actual numbers', '1.6g/kg', '2.2g/kg']) {
    assert(system.includes(rule), `system prompt is missing "${rule}"`);
  }

  // Reopening the drawer rebuilds the context; a model without tools still works.
  await page.click('button[aria-label="Close PT chat"]');
  await page.evaluate(async () => {
    const { saveMetric } = await import('/src/lib/db/queries.ts');
    await saveMetric({ weightKg: 77.7, heightCm: 180, bloodPressure: { sys: null, dia: null } });
    window.__smokeLlm = {
      toolsSupported: false,
      deltas: [{ content: 'Here you go.\nACTION: log_meal ' }, { content: '{"mealType":"Dinner","name":"Soup","calories":200}' }],
    };
    window.__smokeLlmRequests.length = 0;
  });
  await page.$eval('.pt-btn', (b) => b.click()); // the drawer may still be sliding shut over it
  await page.waitForFunction(() => window.__smokeLlmRequests.some((r) => r.url.endsWith('/models')));
  await new Promise((resolve) => setTimeout(resolve, 500));
  await ask(page, 'log soup');
  await page.waitForSelector('.pt-tool-confirm', { timeout: 8000 });
  const retried = await page.evaluate(() => window.__smokeLlmRequests.filter((r) => r.url.endsWith('/chat/completions')));
  assert(retried.length === 2 && retried[0].body.tools && !retried[1].body.tools, 'no retry without tools');
  assert(retried[1].body.messages[0].content.includes('77.7kg'), 'context was not rebuilt when the drawer opened');

  await page.click('button[aria-label="Close PT chat"]');
  await goTo(page, '/config');
  await page.waitForSelector('input[name="llm-url"]', { timeout: 8000 });
  await page.evaluate(() => {
    const label = [...document.querySelectorAll('.unlock-toggle')].find((l) => l.textContent.includes('AI personal trainer'));
    label.querySelector('input').click();
  });
  await page.waitForFunction(() => document.querySelector('.pt-btn') === null, { timeout: 8000 });

  await page.close();
}
