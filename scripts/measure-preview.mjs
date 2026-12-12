import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const samples = 5;
const budgetMs = 1000;
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const origin = server.resolvedUrls.local[0];

async function measure(page) {
  const external = new Set();
  page.on('request', (request) => {
    const href = request.url();
    if (/^https?:/.test(href) && !href.startsWith(origin)) external.add(href);
  });
  await page.addInitScript(() => {
    const { self, top, document, MutationObserver } = globalThis;
    if (self !== top) return;
    const watch = new MutationObserver(() => {
      const tab = document.getElementById('preview-tab');
      if (!tab) return;
      watch.disconnect();
      tab.click();
    });
    watch.observe(document, { subtree: true, childList: true });
  });
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  const painted = await page.waitForFunction(() => {
    const { document, requestAnimationFrame } = globalThis;
    const frame = document.querySelector('#preview-panel iframe');
    const heading = frame?.contentDocument?.querySelector('.dashboard h1');
    if (
      !document.querySelector('.workbench-status .status-dot--ready') ||
      !frame?.offsetWidth || !heading?.offsetWidth ||
      globalThis.getComputedStyle(frame).opacity !== '1'
    ) return false;
    // Cover a paint opportunity after the actual dashboard becomes visible.
    return new Promise(resolve => requestAnimationFrame(() => resolve(performance.now())));
  }, null, { timeout: 10000 });
  assert.deepEqual([...external], [], 'The default preview must be self-contained');
  return Math.round(await painted.jsonValue());
}

async function measureInteraction(page) {
  await page.locator('.monaco-editor').first().waitFor({ state: 'attached' });
  const frames = await page.evaluate(async () => {
    const { document, requestAnimationFrame } = globalThis;
    const frame = document.querySelector('#preview-panel iframe');
    const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const intervals = [];
    let last = await nextFrame();
    for (const label of ['手机', '平板', '响应式', 'Ink', 'Paper']) {
      document.querySelector(`.workbench-toolbar button[aria-label="${label}"]`).click();
      for (let i = 0; i < 12; i++) {
        const now = await nextFrame();
        intervals.push(now - last);
        last = now;
      }
    }
    if (frame !== document.querySelector('#preview-panel iframe')) {
      throw new Error('Presentation changes reloaded the preview');
    }
    return intervals;
  });
  frames.sort((a, b) => a - b);
  console.log(`Viewport and theme switches, frame interval p95 ${frames[Math.ceil(frames.length * 0.95) - 1].toFixed(1)} ms`);
}

let browser;
try {
  browser = await chromium.launch(process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH }
    : { channel: 'chrome' });
  const timings = [];
  for (let i = 0; i < samples; i++) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    timings.push(await measure(page));
    if (i === samples - 1) await measureInteraction(page);
    await page.close();
  }
  const median = timings.toSorted((a, b) => a - b)[Math.floor(samples / 2)];
  console.log(`Cold navigation to visible preview (ms): ${timings.join(', ')}. Median: ${median} ms.`);
  assert.ok(median < budgetMs, `Median preview time must be below ${budgetMs} ms`);
} finally {
  await browser?.close();
  await server.close();
}
