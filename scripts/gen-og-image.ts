/**
 * Generates public/og-image.png (1200x630, the link-preview card).
 *
 * Drives the built app in demo mode for a real product render, then
 * composites the brand chip and title over it on a 1200x630 page and
 * screenshots that. Run `bun run build` first, then:
 *   bun run scripts/gen-og-image.ts
 */
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const PORT = 4249;
const APP_SHOT = '/tmp/muxxr-og-app.png';

const preview = spawn('bun', ['run', 'preview', '--', '--port', String(PORT), '--strictPort'], {
  stdio: 'ignore',
});
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForServer(): Promise<void> {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}/`);
      if (response.ok) return;
    } catch {
      // not up yet
    }
    await wait(500);
  }
  throw new Error(`preview server never came up on ${PORT}`);
}

async function appScreenshot(browser: import('playwright').Browser): Promise<void> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 } });
  await page.goto(`http://127.0.0.1:${PORT}/?demo=1`, { waitUntil: 'networkidle' });
  // The demo workspace needs a beat to place panes and paint the scene.
  await wait(2500);
  await page.screenshot({ path: APP_SHOT, clip: { x: 0, y: 0, width: 1440, height: 620 } });

  const { readFileSync } = await import('node:fs');
  const dataUrl = `data:image/png;base64,${readFileSync(APP_SHOT).toString('base64')}`;
  await page.setViewportSize({ width: 1200, height: 630 });
  // Composite the card on the same http origin; Chromium declines to
  // screenshot bare file:// pages and a data URL needs no fetch.
  await page.setContent(`
    <html>
      <body style="margin:0;background:#080b10;">
        <div style="position:relative;width:1200px;height:630px;overflow:hidden;">
          <img src="${dataUrl}" alt="" style="position:absolute;left:64px;top:64px;width:1072px;
            border:1px solid #3a5363;border-radius:10px;">
          <div style="position:absolute;left:0;right:0;bottom:0;height:150px;
            background:linear-gradient(180deg, rgba(8,11,16,0) 0%, #080b10 78%);"></div>
          <div style="position:absolute;left:64px;bottom:32px;display:flex;align-items:center;gap:14px;">
            <div style="width:44px;height:44px;border:2px solid #66d5e7;border-radius:11px;display:grid;
              place-items:center;font-family:ui-monospace,monospace;font-size:22px;color:#66d5e7;
              font-weight:700;">M</div>
            <div>
              <div style="font-family:ui-monospace,monospace;font-size:24px;color:#dcebf2;letter-spacing:0.08em;">
                MUX / XR</div>
              <div style="font-family:ui-monospace,monospace;font-size:15px;color:#8ba6b5;">
                Your par-mux terminals on a 3D desk in mixed reality.</div>
            </div>
          </div>
        </div>
      </body>
    </html>
  `);
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: 'public/og-image.png' });
  await page.close();
}

async function main(): Promise<void> {
  const browser = await chromium.launch();
  try {
    await waitForServer();
    await appScreenshot(browser);
    console.log('public/og-image.png written');
  } finally {
    await browser.close();
    preview.kill();
  }
}

await main();
