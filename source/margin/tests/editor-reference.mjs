// Inspect the same local workspace in the installed VS Code or packaged Margin.
// Both applications use disposable profiles, with no user files or extensions.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { packagedApp } from './packaged-app.mjs';
import assert from 'node:assert/strict';

const reference = process.argv[2] === 'vscode';
const exe = reference ? '/Applications/Visual Studio Code.app/Contents/MacOS/Code' : join(packagedApp, 'Contents/MacOS/Margin');
const dir = await mkdtemp(join(tmpdir(), 'editor-reference-'));
const out = resolve(process.env.MARGIN_EVIDENCE_DIR || 'artifacts/reference', process.argv[2] || 'margin');
const project = join(dir, 'Practice');
const profile = join(dir, 'profile');
await mkdir(project);
await mkdir(out, { recursive: true });
await mkdir(join(profile, 'User'), { recursive: true });
await writeFile(join(profile, 'User/settings.json'), JSON.stringify({
  'workbench.startupEditor': 'none', 'workbench.tips.enabled': false, 'telemetry.telemetryLevel': 'off',
  'update.mode': 'none', 'extensions.autoUpdate': false, 'extensions.autoCheckUpdates': false,
  ...(!reference ? { 'workbench.colorTheme': process.env.MARGIN_TEST_THEME || 'Margin Night' } : {})
}));
const short = 'message = input("What would you like to say? ")\nif message == "hello":\n    print("Hello!")\nelse:\n    print("Tell me more.")\n';
await writeFile(join(project, 'main.py'), short);
await writeFile(join(project, 'examples.py'), Array.from({ length: 200 }, (_, i) =>
  '# Example ' + (i + 1) + '\ndef greet_' + i + '(name: str) -> str:\n    if name:\n        return "Hello " + name\n    return "Hello!"\n\n').join(''));
const child = spawn(exe, ['--user-data-dir', profile, '--extensions-dir', join(dir, 'ext'), '--remote-debugging-port=0',
  '--use-mock-keychain', '--skip-welcome', '--skip-release-notes', '--disable-workspace-trust', '--disable-updates', '--new-window', project, join(project, 'main.py')],
  { env: { ...process.env, HOME: dir, ELECTRON_RUN_AS_NODE: undefined, PI_CODING_AGENT_DIR: join(dir, 'test-pi') }, stdio: ['ignore', 'pipe', 'pipe'] });
let browser, socket;
const read = chunk => { socket ??= chunk.toString().match(/DevTools listening on (ws:\/\/127.0.0.1:\d+\/[^\s]+)/)?.[1]; };
child.stdout.on('data', read);
child.stderr.on('data', read);
try {
  for (let i = 0; !socket && i < 200 && child.exitCode === null; i++) await wait(100);
  assert.ok(socket, 'Desktop app did not start');
  browser = await chromium.connectOverCDP(socket);
  let page;
  for (let i = 0; !page && i < 180; i++) {
    page = browser.contexts().flatMap(c => c.pages()).find(p => p.url().includes('workbench.html'));
    if (!page) await wait(100);
  }
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  const editor = page.locator('.part.editor .monaco-editor:visible').first();
  const map = editor.locator('.minimap:visible').first();
  await map.waitFor({timeout:18000});
  await wait(1800);
  async function measure(name) {
    await wait(900);
    await page.screenshot({path: join(out, name + '.png')});
    const info = await editor.evaluate(el => {
      const data = {};
      for (const sel of ['.minimap', '.minimap-slider', '.minimap-slider-horizontal', '.editor-scrollable > .scrollbar.vertical', '.editor-scrollable > .scrollbar.vertical > .slider']) {
        const n = el.querySelector(sel);
        if (!n) continue;
        const c = getComputedStyle(n);
        data[sel] = [n.offsetWidth, n.offsetHeight, c.opacity, c.backgroundColor, c.borderRadius];
      }
      for (const cls of ['sidebar','editor','auxiliarybar']) {
        const part = document.querySelector('.part.'+cls);
        if (part) {
          const c = getComputedStyle(part);
          const r = part.getBoundingClientRect();
          data[cls] = { left: r.left, right: r.right, top: r.top, bottom: r.bottom, radius: c.borderRadius, clip: c.clipPath };
        }
      }
      return data;
    });
    console.log(name, JSON.stringify(info));
    return info;
  }
  await page.mouse.move(100, 130);
  await measure('short');
  await page.locator('.explorer-folders-view .monaco-list-row').filter({hasText:'examples.py'}).first().click({timeout:9000});
  await page.locator('.tab.active').filter({hasText:'examples.py'}).waitFor({timeout:6000});
  const idle = await measure('long');
  await map.hover();
  const hover = await measure('hover');
  if (process.argv[2] === 'margin') {
    assert.equal(idle['.minimap-slider'][2], '0');
    assert.equal(hover['.minimap-slider'][2], '1');
    assert.equal(idle['.editor-scrollable > .scrollbar.vertical'][0], 14);
    for (const key of ['sidebar','editor','auxiliarybar']) {
      assert.equal(idle[key].clip, 'none');
      assert.equal(idle[key].radius, '18px');
      assert.equal(idle[key].top, idle.editor.top);
      assert.equal(idle[key].bottom, idle.editor.bottom);
    }
    assert.equal(idle.editor.left - idle.sidebar.right, 8);
    assert.equal(idle.auxiliarybar.left - idle.editor.right, 8);
    const tutor = page.locator('.webview-overlay-content[data-view-type="margin.tutor"]:visible').first();
    assert.equal(await tutor.evaluate(el => getComputedStyle(el).borderBottomRightRadius), '18px');
    const thumb = await editor.locator('.editor-scrollable > .scrollbar.vertical > .slider').boundingBox();
    assert.ok(thumb.x + thumb.width <= idle.editor.right);
  }
} finally {
  await browser?.close();
  if (child.exitCode === null) {
    const done = once(child, 'exit');
    child.kill();
    await Promise.race([done, wait(4000, undefined, {ref:false})]);
    if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL');
  }
  await rm(dir, { recursive:true, force:true, maxRetries:4 });
}
