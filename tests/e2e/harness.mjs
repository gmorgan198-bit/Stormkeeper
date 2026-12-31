// Opens the production build in an emulated phone. Needs a Playwright install that can be resolved from here.
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { preview } from 'vite';

function loadPlaywright() {
  const require = createRequire(import.meta.url);
  try { return require('playwright'); } catch { return require(`${execSync('npm root -g').toString().trim()}/playwright`); }
}

export async function open({ width = 844, height = 390, quality = 'low', shots = 'shots' } = {}) {
  mkdirSync(shots, { recursive: true });
  const server = await preview({ preview: { port: 0, host: '127.0.0.1' }, logLevel: 'error' });
  const url = `${server.resolvedUrls.local[0]}?test&quality=${quality}`;
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/GPU stall|swiftshader/i.test(m.text())) problems.push(`${m.type()}: ${m.text().slice(0, 600)}`); });
  await page.goto(url);
  await page.waitForFunction(() => window.game?.playing === false && !document.querySelector('.title .btn')?.disabled, null, { timeout: 120000 });
  const cdp = await context.newCDPSession(page);
  // The browser hands touch moves to the page on the next frame, so wait for one.
  const touch = async (type, points) => {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  };
  /** Advances the simulation without waiting for the slow software renderer. */
  const step = (seconds) => page.evaluate((s) => { for (let t = 0; t < s; t += 1 / 60) window.game.update(1 / 60); }, seconds);
  /** Stops the live loop, so that only step() moves time. */
  const manual = () => page.evaluate(() => window.game.renderer.setAnimationLoop(null));
  const shot = async (name) => {
    await page.evaluate(() => { const g = window.game; g.renderer.render(g.scene, g.camera.camera); });
    await page.screenshot({ path: `${shots}/${name}.png` });
  };
  const close = async () => { await browser.close(); await server.close(); };
  return { page, touch, step, manual, shot, close, problems };
}
