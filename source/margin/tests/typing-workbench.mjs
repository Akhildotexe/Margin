// Keyboard-driven smoke test of the shipped Mac workbench. The default run uses a fresh, signed-out Pi store.
import assert from 'node:assert/strict';
import { packagedApp } from './packaged-app.mjs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from '@playwright/test';

const live = process.argv.includes('--live');
const unresponsive = process.argv.includes('--unresponsive');
const agents = process.argv.includes('--agents');
const fixture = agents || unresponsive || process.argv.includes('--fixture');
assert.ok(!(fixture && live));
const guided = live || fixture;
const layout = process.argv.includes('--layout');
const preferences = process.argv.includes('--settings');
const runName = agents ? 'agents' : unresponsive ? 'recover-signin' : preferences ? 'settings' : live ? 'live' : fixture ? 'guided-fixture' : layout ? 'layout' : 'typing';
const output = resolve(process.env.MARGIN_EVIDENCE_DIR || 'artifacts/live-feedback', runName + (process.env.MARGIN_TEST_THEME ? '-' + process.env.MARGIN_TEST_THEME.replace(/\W+/g, '-') : ''));
await mkdir(output, { recursive: true });
const sandbox = await mkdtemp(join(tmpdir(), 'margin-'));
const userData = join(sandbox, 'data');
const workspace = join(sandbox, 'practice');
const theme = process.env.MARGIN_TEST_THEME || 'Dark Modern';
const reduced = process.env.MARGIN_TEST_REDUCE_MOTION === 'on';
const app = resolve(packagedApp, 'Contents/MacOS/Margin');
await mkdir(join(userData, 'User'), { recursive: true });
await mkdir(workspace);
await writeFile(join(userData, 'User/settings.json'), JSON.stringify({
  'workbench.colorTheme': theme, 'workbench.startupEditor': 'none', 'workbench.tips.enabled': false,
  'workbench.reduceMotion': process.env.MARGIN_TEST_REDUCE_MOTION || 'auto', 'window.restoreWindows': 'none',
  'editor.accessibilitySupport': 'off', 'editor.stickyScroll.enabled': false, 'telemetry.telemetryLevel': 'off',
  ...(agents ? { 'window.dialogStyle': 'custom', 'margin.model': 'retired-model' } : {}),
  ...(layout ? { 'editor.wordWrap': 'on', 'editor.smoothScrolling': false, 'editor.quickSuggestions': false } : {}),
  'extensions.autoUpdate': false, 'extensions.autoCheckUpdates': false, 'files.hotExit': 'onExitAndWindowClose'
}));
const python = join(workspace, 'discount.py');
const ts = join(workspace, 'scores.ts');
await writeFile(python, layout ? 'total = 42\n\n\n' + '# Check a purchase\n'.repeat(100) :
  '# Apply a discount to orders of $40 or more.\nprices = [12, 18, 15]\ntotal = sum(prices)\n\n');
await writeFile(ts, guided ? await readFile('margin/samples/main.ts', 'utf8') : 'const scores = [82, 95, 71, 88];\n\n');
const development = join(sandbox, 'margin-tutor');
const fixtureLog = join(sandbox, 'events.jsonl');
if (fixture) {
  // Override login only in the throwaway extension. The signed bundle and user's profile stay intact.
  const extension = resolve(app, '../../Resources/app/extensions/margin-tutor');
  await mkdir(join(development, 'resources/Harness'), { recursive: true });
  for (const item of ['package.json', 'package.nls.json', 'dist', 'media']) {
    await cp(join(extension, item), join(development, item), { recursive: true });
  }
  const runtime = join(development, 'resources/Runtime');
  if (!agents && !unresponsive) {
    await mkdir(runtime);
    for (const name of ['node', 'MarginSignIn']) {
      await symlink(join(extension, 'resources/Runtime', name), join(runtime, name === 'node' ? name : 'check'));
    }
    // Exercise the signed helper in check-only mode. Never launch a browser for a test account.
    await writeFile(join(runtime, 'MarginSignIn'), `#!/bin/sh
"$(dirname "$0")/check" --check || exit 1
echo checked >> "$HOME/browser-checks"
`, { mode: 0o700 });
  } else {
    await symlink(join(extension, 'resources/Runtime'), runtime);
  }
  if (agents) {
    await cp(join(extension, 'resources/Harness/prompts.cjs'), join(development, 'resources/Harness/prompts.cjs'));
    await cp(join(extension, 'resources/Harness/claude-status.mjs'), join(development, 'resources/Harness/claude-status.mjs'));
    await mkdir(join(sandbox, '.local/bin'), { recursive: true });
    const quote = value => "'" + value.replaceAll("'", "'\\\\''") + "'";
    await writeFile(join(sandbox, '.local/bin/agy'), '#!/bin/sh\nif [ "$1" = login ]; then if [ "$2" = --status ]; then test -f "$HOME/agy-login"; else touch "$HOME/agy-login"; fi; exit $?; fi\necho launched > "$HOME/agy-launched"\nread answer\n', { mode: 0o700 });
    await writeFile(join(sandbox, '.local/bin/copilot'), '#!/bin/sh\n[ "$1" = login ] || exit 1\necho sign-in > "$HOME/copilot-login"\n', { mode: 0o700 });
    const driver = quote(resolve('margin/tests/claude-terminal-fixture.mjs'));
    await writeFile(join(sandbox, '.local/bin/claude'), '#!/bin/sh\nexec ' + quote(process.execPath) + ' ' + driver + ' "$@"\n', { mode: 0o700 });
  }
  await cp(agents ? 'margin/tests/agents-fixture.mjs' : unresponsive ? 'margin/tests/unresponsive-fixture.mjs' : 'margin/tests/guide-fixture.mjs', join(development, 'resources/Harness/bridge.mjs'));
}
const child = spawn(app, ['--user-data-dir', userData, '--extensions-dir', join(sandbox, 'extensions'),
  '--remote-debugging-port=0', '--use-mock-keychain', '--skip-welcome', '--skip-release-notes', '--disable-workspace-trust', '--disable-updates',
  ...(fixture ? ['--extensionDevelopmentPath=' + development] : []), '--new-window', workspace, guided ? ts : python], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, ...(live ? {} : { HOME: sandbox, PI_CODING_AGENT_DIR: join(sandbox, 'empty-pi') }), ...(fixture ? { MARGIN_FIXTURE_LOG: fixtureLog } : {}) },
    stdio: ['ignore', 'pipe', 'pipe']
  });
let socket;
let startup = '';
let browser;
let page;
const result = { theme, live, fixture, reduced };
const findSocket = chunk => {
  if (!page && startup.length < 3000) startup += chunk.toString();
  const found = chunk.toString().match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[a-z\d-]+)/i);
  if (found) socket = found[1];
};
child.stdout.on('data', findSocket);
child.stderr.on('data', findSocket);

async function until(check, name, timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('Margin exited while waiting for ' + name);
    const value = await check();
    if (value) return value;
    await delay(40);
  }
  throw new Error('Timed out waiting for ' + name);
}
async function screenshot(name) {
  if (name !== 'failure') {
    await page.evaluate(() => Promise.allSettled(document.getAnimations().filter(animation =>
      animation.effect?.target?.closest?.('.margin-note,.margin-control-guide,.margin-hint,.margin-pointer') &&
      animation.effect.getComputedTiming().endTime < 1000).map(animation => animation.finished)));
  }
  await page.screenshot({ path: join(output, name + '.png'), scale: 'css' });
}

async function followMouse(captureName = '00-follow') {
  const pointer = page.locator('.margin-pointer[data-mode=follow]:visible');
  const bounds = await page.locator('.monaco-editor.focused').first().boundingBox();
  const x = Math.round(bounds.x + bounds.width * .35);
  const y = Math.round(bounds.y + bounds.height * .62);
  await page.mouse.move(x, y, { steps: 8 });
  if (reduced) {
    await delay(180);
    assert.equal(await pointer.count(), 0, 'Reduce Motion should disable the travelling pointer');
    return;
  }
  await pointer.waitFor({ timeout: 2200 });
  // Measure both endpoints after the spring settles. It can pass the target
  // once while still moving, particularly on high refresh rate displays.
  const settled = (dx,dy) => until(async () => {
    const first = await pointer.boundingBox();
    if (!first || Math.abs(first.x - x - dx - 16) > 2 || Math.abs(first.y - y - dy - 14) > 2) return false;
    await delay(60);
    const second = await pointer.boundingBox();
    return second && first.x === second.x && first.y === second.y && second;
  }, 'pointer settling near mouse', 2000);
  const before = await settled(0,0);
  await page.mouse.move(x + 132, y - 96);
  const samples = await pointer.evaluate(async element => {
    const trace = [];
    for (let i = 0; i < 24; i++) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const rect = element.getBoundingClientRect();
      trace.push([Math.round(rect.x), Math.round(rect.y)]);
    }
    return trace;
  });
  const after = await settled(132,-96);
  assert.ok(samples.some(([left]) => left > before.x && left < after.x - 3), 'the pointer jumped instead of gliding');
  assert.ok(Math.abs(after.x - before.x - 132) <= 2 && Math.abs(after.y - before.y + 96) <= 2, 'pointer failed to follow');
  assert.equal(await pointer.evaluate(node => getComputedStyle(node).pointerEvents), 'none');
  result.movement = { from: [before.x, before.y], to: [after.x, after.y], positions: new Set(samples.map(String)).size };
  // Capturing the window can restore the physical macOS cursor and send
  // mouseleave. Verify the idle transition before taking the screenshot.
  await page.locator('.margin-pointer.resting[data-mode=follow]:visible').waitFor({ timeout: 3200 });
  await screenshot(captureName);
}

// The companion deliberately hides on blur and must follow again when
// the editor gets focus. Repeat with a fresh mouse move on each return.
async function exercisePointer() {
  await page.locator('.margin-pill.offline').first().waitFor({ state: 'attached', timeout: 20000 });
  const tutor = await tutorFrame();
  const lines = page.locator('.monaco-editor .view-lines').first();
  const cursor = page.locator('.margin-pointer[data-mode=follow]:visible');
  for (let i = 0; i < 3; i++) {
    await lines.click({position:{x:30,y:12}});
    await page.locator('.monaco-editor.focused .view-lines').first().waitFor();
    await followMouse('pointer-idle-' + (i + 1));
    await tutor.locator('#ask-input').click();
    await cursor.waitFor({state:'hidden',timeout:1500});
  }
  result.checks = ['three mouse glides, idle transitions, blur and return to editor'];
}
async function focusFile(name) {
  const tab = page.locator('.tab').filter({ hasText: name }).first();
  if (await tab.isVisible()) await tab.click();
  else {
    await page.keyboard.press('Meta+p');
    const picker = page.locator('.quick-input-widget input:visible').first();
    await picker.fill(name);
    await page.locator('.quick-input-widget .monaco-list-row').filter({ hasText: name }).first().click();
  }
  await page.locator('.tab.active').filter({ hasText: name }).first().waitFor();
  await page.locator('.monaco-editor.focused .view-lines').first().waitFor();
}
async function command(name) {
  await page.keyboard.press('Meta+Shift+p');
  const picker = page.locator('.quick-input-widget input:visible').first();
  await picker.fill('>' + name);
  await page.locator('.quick-input-widget .monaco-list-row').filter({ hasText: name }).first().click();
}
async function tutorFrame() {
  return until(async () => {
    for (const frame of page.frames()) {
      if (await frame.locator('#ask-input').count().catch(() => 0)) return frame;
    }
  }, 'the Tutor webview');
}
async function exerciseTyping() {
  const note = page.locator('.margin-note.floating:visible').first();
  await page.locator('.margin-pill.offline').first().waitFor({ state: 'attached', timeout: 20000 });
  const tutor = await tutorFrame();
  await page.locator('.monaco-editor .view-lines').first().click({ position: { x: 30, y: 12 } });
  await followMouse();
  await page.keyboard.press('Meta+ArrowDown');
  await page.keyboard.type('if tot', { delay: 42 });
  if (!reduced) {
    const pointer = page.locator('.margin-pointer[data-mode=follow]:visible');
    await pointer.waitFor({ timeout: 1200 });
    const line = await page.locator('.monaco-editor.focused .view-line').last().boundingBox();
    await until(async () => {
      const rect = await pointer.boundingBox({ timeout: 600 });
      return rect && Math.abs(rect.y - line.y) < 16 && rect.x - line.x < 130;
    }, 'keyboard takes over from mouse', 1200);
  }
  await page.keyboard.type('al >= 40', { delay: 42 });
  const typedAt = performance.now();
  await note.waitFor({ timeout: 3000 });
  result.hintMs = Math.round(performance.now() - typedAt);
  result.popupAnimations = await note.evaluate(el => el.getAnimations({ subtree: true }).map(a => a.effect.getTiming().duration));
  assert.equal(result.popupAnimations.length > 0, !reduced, 'bubble motion ignored preference');
  assert.match(await note.innerText(), /Add a colon/);
  assert.equal(await note.locator('code').innerText(), 'if total >= 40:');
  assert.equal(await note.locator('mark').innerText(), ':');
  assert.equal(await tutor.locator('#typing-example').textContent(), 'if total >= 40:');
  assert.ok(await page.locator('.monaco-editor.focused').count(), 'note stole editor focus');
  const before = await page.locator('.monaco-editor.focused .view-line').last().boundingBox();
  await screenshot('01-python');
  const bubble = await note.boundingBox();
  const tip = await page.locator('.margin-pointer[data-mode=teach]:visible').boundingBox();
  assert.ok(tip.x > before.x + 100 && tip.x < bubble.x && bubble.x - tip.x < 85, 'bubble and pointer should sit near this line');
  assert.ok(Math.abs(before.y - tip.y) < 20);
  await note.locator('.margin-note-why').click();
  assert.match(await note.innerText(), /Indent the lines/);
  assert.ok((await note.boundingBox()).height > bubble.height, 'Why did not reveal the explanation');
  await screenshot('01-why');
  await page.keyboard.press('Escape');
  await page.locator('.monaco-editor.focused .view-lines').first().waitFor();
  assert.equal(await note.locator('.margin-note-detail').isVisible(), false);
  await page.keyboard.type(':');
  await page.locator('.margin-note.floating.cleared:visible').waitFor({ timeout: 1500 });
  assert.match(await note.innerText(), /Colon added/);
  const after = await page.locator('.monaco-editor.focused .view-line').last().boundingBox();
  assert.equal(before.y, after.y, 'feedback shifted the source');
  await screenshot('02-correction');
  await page.keyboard.press('Enter');
  await page.keyboard.type('total *= 0.9', { delay: 30 });
  await page.keyboard.press('Escape');
  await note.waitFor({ state: 'hidden', timeout: 3000 });
  await page.keyboard.press('Meta+s');
  assert.match(await until(async () => (await readFile(python, 'utf8')).includes('*=') && await readFile(python, 'utf8'), 'typed code on disk'), /if total >= 40:\n +total \*= 0\.9/);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Meta+ArrowLeft');
  await page.keyboard.press('Meta+Shift+ArrowRight');
  await page.keyboard.type('for price in prices:');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Enter');
  await until(async () => /price.*next value from prices/.test(await note.innerText({ timeout: 3000 })), 'identifier-aware loop explanation');
  await screenshot('04-loop');
  await page.keyboard.type('print');
  await page.keyboard.press('Escape');
  await note.waitFor({ state: 'hidden' });
  await page.keyboard.press('Enter');
  await page.keyboard.press('Meta+ArrowLeft');
  await page.keyboard.press('Meta+Shift+ArrowRight');
  await page.keyboard.type('for index in range(2, 10, 3):', { delay: 26 });
  await page.keyboard.press('Escape');
  await note.filter({ hasText: '2, 5, 8' }).waitFor({ timeout: 3000 });
  assert.match(await note.innerText(), /index/);
  await screenshot('04-range');
  await page.keyboard.press('Enter');
  await page.keyboard.type('total += index');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Enter');
  await note.filter({ hasText: 'previous value' }).waitFor({ timeout: 2500 });
  await page.keyboard.type('total += index');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Enter');
  await delay(380);
  assert.doesNotMatch((await page.locator('.margin-note.floating:visible').allInnerTexts()).join(' '), /previous value/, 'repeated a lesson on a familiar operator');
  await focusFile('scores.ts');
  await page.keyboard.press('Meta+ArrowDown');
  await page.keyboard.type('const average: number = "84";', { delay: 35 });
  await page.keyboard.press('Escape');
  await page.locator('.margin-note.floating.problem:visible').waitFor({ timeout: 15000 });
  assert.match(await note.innerText(), /number.*string/i);
  assert.equal(await note.locator('code').innerText(), 'const average: number = 84;');
  assert.match(await tutor.locator('#typing-message').innerText(), /Quotes turn digits into text/);
  await screenshot('03-diagnostic');
  await page.keyboard.press('Meta+ArrowLeft');
  await page.keyboard.press('Meta+Shift+ArrowRight');
  await page.keyboard.type('const average: number = 84;', { delay: 22 });
  await page.keyboard.press('Escape');
  // Replacing the whole line now earns a brief confirmation. The error must
  // disappear immediately and the confirmation must also go away on its own.
  const corrected = page.locator('.margin-note.floating.cleared:visible');
  await corrected.filter({ hasText: 'That value is now a number.' }).waitFor({ timeout: 2200 });
  assert.equal(await page.locator('.margin-note.floating.problem:visible').count(), 0, 'resolved diagnostic stayed visible');
  await screenshot('03-corrected');
  await note.waitFor({ state: 'hidden', timeout: 2600 });
  assert.equal(await note.count(), 0, 'confirmation stayed visible');
  await page.keyboard.press('Enter');
  await page.keyboard.type('const total =');
  await note.waitFor({ timeout: 3000 });
  assert.match(await note.innerText(), /value or expression/);
  await focusFile('discount.py');
  assert.equal(await note.count(), 0, 'feedback crossed files');
  await command('Margin: Pause or Resume Live Guidance');
  await page.locator('.margin-pill.paused').first().waitFor({ state: 'attached' });
  await page.keyboard.press('Meta+ArrowDown');
  await page.keyboard.press('Enter');
  await page.keyboard.type('if total');
  await delay(900);
  assert.equal(await note.count(), 0, 'pause did not suppress local feedback');
  assert.equal(await page.locator('.margin-pointer:visible').count(), 0);
  assert.equal(await tutor.locator('#typing-note').isVisible(), false);
  await command('Margin: Pause or Resume Live Guidance');
  await page.locator('.margin-pill.offline').first().waitFor({ state: 'attached' });
  await page.keyboard.type(' > 0');
  await note.waitFor({ timeout: 3000 });
  await note.locator('.margin-note-close').click();
  await note.waitFor({ state: 'hidden' });
  await page.keyboard.type('0');
  await delay(600);
  assert.equal(await note.count(), 0, 'dismissed notes returned early');
  await page.locator('.margin-pill.offline').first().click();
  await page.locator('.quick-input-widget .monaco-list-row').filter({ hasText: 'Codex' }).first().click();
  await page.locator('dialog.margin-signin').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('dialog.margin-signin').waitFor({ state: 'hidden' });
  await command('Margin: Tutor Settings');
  await tutor.locator('#settings').waitFor();
  assert.equal(await tutor.locator('#review-delay').inputValue(), '1.2');
  assert.equal(await tutor.locator('#follow-cursor').isChecked(), true);
  await tutor.locator('#follow-cursor').uncheck();
  await tutor.locator('#typing-hints').uncheck();
  await tutor.locator('#review-delay').fill('0.7');
  await screenshot('05-settings');
  await tutor.locator('#save-settings').click();
  await tutor.locator('#settings').waitFor({ state: 'hidden' });
  await until(async () => {
    const settings = await readFile(join(userData, 'User/settings.json'), 'utf8');
    return /"margin.typingHints":\s*false/.test(settings) && /"margin.pauseSeconds":\s*0\.7/.test(settings) && /"margin.followCursor":\s*false/.test(settings);
  }, 'saved feedback settings');
  await focusFile('scores.ts');
  await page.keyboard.press('Meta+ArrowDown');
  await page.keyboard.press('Enter');
  await page.keyboard.type('const count =');
  await delay(800);
  assert.equal(await note.count(), 0, 'disabled typing hints returned');
  assert.equal(await page.locator('.margin-pointer:visible').count(), 0, 'disabled follower returned');
  await exerciseTour();
  result.checks = [reduced ? 'reduced motion' : 'mouse and keyboard follow', 'anchored popup', 'Why and Escape', 'signed-out local tips', 'corrected colon', 'source kept focus and position', 'loop explanation on Enter', 'literal range preview', 'one-time accumulator explanation', 'TypeScript diagnostic and preview', 'repair', 'file switch', 'pause/resume', 'dismissal', 'saved settings', 'workbench tour'];
}
async function exerciseTour() {
  await command('Margin: Show Me Around the Workbench');
  const guide = page.locator('.margin-control-guide:visible');
  await guide.waitFor({ timeout: 10000 });
  await guide.locator('.margin-control-pointer:visible').waitFor();
  assert.match(await guide.innerText(), /Your project files/);
  await screenshot('06-tour');
  await guide.getByRole('button', { name: 'Collapse' }).click();
  assert.equal(await guide.locator('.margin-control-pointer:visible').count(), 0);
  await guide.getByRole('button', { name: /Resume Guide/ }).click();
  await guide.locator('.margin-control-pointer:visible').waitFor();
  assert.equal(await page.locator('.margin-pointer:visible').count(), 1);
  if (layout) {
    for (const expected of ['Understand an error', 'Run and inspect', 'Make it your workspace']) {
      const pointer = guide.locator('.margin-control-pointer:visible');
      // Long hops between controls fly an arc for up to 680 ms.
      await delay(900);
      const target = await pointer.boundingBox();
      // A click passes through the dart and lets the real workbench control act.
      await page.mouse.click(target.x + 2, target.y + 2);
      await guide.locator('.margin-control-title').filter({ hasText: expected }).waitFor({ timeout: 8500 });
      await screenshot('tour-' + expected.split(' ')[0]);
    }
  }
  await page.keyboard.press('Escape');
  await guide.locator('.margin-control-resume:visible').waitFor();
  await page.keyboard.press('Escape');
  await guide.waitFor({ state: 'hidden' });
}

async function exerciseLayout() {
  await page.locator('.margin-pill.offline').first().waitFor({ state: 'attached' });
  const editor = page.locator('.monaco-editor.focused').first();
  const note = page.locator('.margin-note.floating:visible');
  const pointer = page.locator('.margin-pointer:visible');
  await page.locator('.monaco-editor .view-lines').first().click({ position: { x: 12, y: 12 } });
  await page.keyboard.press('Meta+ArrowUp');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.type('if total > 20', { delay: 28 });
  await note.waitFor();
  const inBounds = async () => {
    // Measure the bubble at rest, after its pop from the pointer has settled.
    await delay(450);
    const [area, bubble] = await Promise.all([editor.boundingBox(), note.boundingBox()]);
    assert.ok(area && bubble && bubble.x >= area.x && bubble.x + bubble.width <= area.x + area.width &&
      bubble.y >= area.y && bubble.y + bubble.height <= area.y + area.height, 'bubble escaped its own editor');
    assert.equal(await pointer.count(), 1, 'only one pointer should be visible');
    assert.equal(await note.count(), 1, 'only one bubble should be visible');
    await delay(380);
    const tip = await pointer.boundingBox();
    assert.ok(Math.max(0, bubble.y - tip.y, tip.y - bubble.y - bubble.height) < 76, 'hint drifted away from the pointer');
    return bubble;
  };
  const before = await inBounds();
  const area = await editor.boundingBox();
  await page.mouse.move(area.x + 125, area.y + 370);
  await page.mouse.wheel(0, 960);
  await note.waitFor({ state: 'hidden', timeout: 2500 });
  assert.equal(await pointer.count(), 0, 'offscreen hint left a stale pointer');
  await page.mouse.wheel(0, -1800);
  await note.waitFor({ timeout: 2500 });
  assert.equal((await inBounds()).y, before.y);
  await page.keyboard.type(' and total < 100 and total % 2 == 0 and total != 80 and total != 22 and total != 24');
  await page.keyboard.press('Escape');
  await note.locator('code').filter({ hasText: 'total != 24:' }).waitFor();
  await inBounds();
  await screenshot('01-wrap');
  await page.keyboard.press('Meta+\\');
  await until(async () => await page.locator('.monaco-editor .view-lines:visible').count() >= 2, 'editor split', 4000);
  await page.keyboard.press('Meta+ArrowRight');
  await page.keyboard.type('0');
  await note.locator('code').filter({ hasText: 'total != 240:' }).waitFor({ timeout: 4000 });
  await inBounds();
  await screenshot('02-split');
  await page.keyboard.press('Meta+1');
  await note.waitFor({ state: 'hidden', timeout: 2000 });
  await page.keyboard.press('Meta+ArrowDown');
  await page.keyboard.type('if total < 50');
  await note.locator('code').filter({ hasText: 'total < 50:' }).waitFor();
  await inBounds();
  await screenshot('03-bottom');
  await page.keyboard.press('Meta+Shift+ArrowLeft');
  await note.waitFor({ state: 'hidden', timeout: 2000 });
  await exerciseTour();
  result.checks = ['scroll out and back', 'wrapped line', 'split editors', 'bottom of file', 'selection', 'real tour targets', 'Escape'];
}
try {
  browser = await chromium.connectOverCDP(await until(() => socket, 'Margin debugging endpoint', 30000));
  page = await until(() => browser.contexts().flatMap(context => context.pages()).find(p => p.url().includes('workbench.html')), 'native workbench', 30000);
  page.setDefaultTimeout(12000);
  await page.bringToFront();
  await page.locator('.margin-pill').first().waitFor({ state: 'attached', timeout: 30000 });
  if (agents) {
    const { exerciseAgents } = await import('./agents-workbench.mjs');
    result.checks = await exerciseAgents({ page, tutorFrame, fixtureLog, sandbox, until, screenshot, command });
  } else if (unresponsive) await exerciseReconnect();
  else if (preferences) await exerciseSettings();
  else if (guided) await exerciseGuide();
  else if (layout) await exerciseLayout();
  else if (process.argv.includes('--pointer')) await exercisePointer();
  else await exerciseTyping();
  await writeFile(join(output, 'results.json'), JSON.stringify(result, null, 2));
  console.log('MARGIN_TYPING_PASS', JSON.stringify(result));
} catch (error) {
  if (!page) console.error(startup.replace(/(?:https?|ws):\/\/\S+/g, '[link omitted]'));
  if (page) {
    await screenshot('failure').catch(() => {});
    console.error('Workbench:', await page.locator('.margin-note:visible, .margin-hint:visible, .margin-pill:visible').allInnerTexts().catch(() => []));
    console.error('Focus and pointer', await page.evaluate(() => ({
      window: document.hasFocus(), editor: !!document.querySelector('.monaco-editor.focused'),
      pointers: Array.from(document.querySelectorAll('.margin-pointer'), e => ({ hidden: e.hidden, mode: e.dataset.mode, resting: e.classList.contains('resting') }))
    })).catch(() => undefined));
  }
  throw error;
} finally {
  await browser?.close().catch(() => {});
  if (child.exitCode === null) {
    const closed = once(child, 'exit');
    child.kill('SIGTERM');
    await Promise.race([closed, delay(5000, undefined, { ref: false })]);
    if (child.exitCode === null && !child.signalCode) { child.kill('SIGKILL'); await closed; }
  }
  await rm(sandbox, { recursive: true, force: true, maxRetries: 3 });
}

async function exerciseReconnect() {
  const tutor = await tutorFrame();
  await tutor.locator('#model-label[data-command="chooseTutor"]').click();
  await page.locator('.quick-input-widget .monaco-list-row').filter({hasText:'Codex'}).first().click();
  const signin = page.locator('dialog.margin-signin');
  const reconnect = signin.getByRole('button', { name: 'Reconnect tutor', exact: true });
  const login = signin.getByRole('button', { name: 'Continue with ChatGPT', exact: true });
  for (const stage of ['startup', 'preparing-browser']) {
    await reconnect.waitFor({ timeout: 23000 });
    await tutor.locator('#model-label').filter({ hasText: 'Choose model' }).waitFor();
    await screenshot('reconnect-' + stage);
    assert.ok(await reconnect.isEnabled());
    await reconnect.click();
    await login.waitFor();
    await login.click();
  }
  await signin.locator('summary').waitFor();
  await signin.getByRole('button', { name: 'Cancel sign-in' }).click();
  await signin.waitFor({ state: 'hidden' });
  assert.equal((await readFile(fixtureLog, 'utf8')).trim().split('\n').length, 3);
  result.checks = ['tutor startup timeout', 'sign-in timeout', 'manual fallback after reconnect', 'cancel'];
}

async function exerciseSettings() {
  const dialog = page.locator('dialog.margin-settings');
  const search = dialog.locator('input[type=search]');
  const control = key => dialog.locator(`[data-key="${key}"]:visible`);
  const click = name => dialog.getByRole('button', { name, exact: true }).click();
  await page.locator('.margin-bar-settings').click();
  await dialog.waitFor();
  await click('Margin Day');
  await page.locator('.monaco-workbench.vs').first().waitFor();
  await click('Margin Night');
  await page.locator('.monaco-workbench.vs-dark').first().waitFor();
  await screenshot('appearance');
  await click('Tutor');
  await control('margin.followCursor').getByRole('switch').click();
  await control('margin.followCursor').locator('[aria-checked=false]').waitFor();
  await search.fill('font size');
  await control('terminal.integrated.fontSize').waitFor();
  const size = control('editor.fontSize');
  await size.locator('input').fill('14');
  await size.locator('input').press('Enter');
  await size.locator('button[aria-label^="Reset"]').waitFor();
  await search.fill('no-such-setting');
  await dialog.locator('.margin-settings-empty').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await search.inputValue(), '');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await page.keyboard.press('Meta+,');
  await dialog.waitFor();
  await click('Editor');
  assert.equal(await control('editor.fontSize').locator('output').innerText(), '14');
  const saved = JSON.parse(await readFile(join(userData, 'User/settings.json'), 'utf8'));
  assert.equal(saved['margin.followCursor'], false);
  assert.equal(saved['editor.fontSize'], 14);
  await click('All settings');
  const count = await dialog.locator('.margin-catalog-count').textContent();
  assert.ok(Number(count.replace(/\D/g, '')) > 500, 'full settings registry');
  await search.fill('@id:editor.tabSize');
  await click('Workspace');
  const tab = control('editor.tabSize');
  await tab.locator('input').fill('3');
  await tab.locator('input').press('Enter');
  const reset = tab.locator('button[aria-label^="Reset"]');
  await reset.waitFor();
  const projectSettings = JSON.parse(await readFile(join(workspace, '.vscode/settings.json'), 'utf8'));
  assert.equal(projectSettings['editor.tabSize'], 3);
  await reset.click();
  await reset.waitFor({ state: 'detached' });
  await click('User');
  await search.fill('@id:margin.thinkingEffort');
  await control('margin.thinkingEffort').locator('select').waitFor();
  await search.fill('');
  await click('Advanced editor');
  await page.locator('.settings-editor').first().waitFor();
  result.checks = ['gear', 'theme switching', 'tutor', 'search', 'empty state', 'Escape', 'keyboard shortcut', 'profile persistence', 'full catalog', 'workspace setting and reset', 'extension setting', 'advanced editor'];
}

async function exerciseTutorScroll(tutor) {
  const frame = await tutor.frameElement();
  const previous = await frame.evaluate(node => node.style.cssText);
  const area = tutor.locator('#scroll-area');
  const measure = () => area.evaluate(node => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect();
    const card = rect('#walkthrough');
    return {
      width: innerWidth, top: node.scrollTop, gap: [card.left, innerWidth - card.right],
      controls: [rect('#live').top, rect('#ask-form').bottom],
      inset: [rect('#live').left, rect('#ask-form').left],
      overflow: node.scrollWidth - node.clientWidth, pageScroll: window.scrollY,
    };
  });
  try {
    for (const width of [298, 256]) {
      await frame.evaluate((node, width) => {
        node.style.width = width + 'px';
        node.style.height = '405px';
      }, width);
      await until(() => tutor.evaluate(w => innerWidth === w && innerHeight === 405, width), 'compact Tutor');
      await area.evaluate(node => { node.scrollTop = 0; });
      await delay(300);
      const before = await measure();
      await area.hover();
      await page.mouse.wheel(0, 84);
      await until(async () => (await measure()).top > 0, 'Tutor wheel scroll', 2000);
      const after = await measure();
      assert.deepEqual(after.controls, before.controls);
      assert.deepEqual(after.gap, before.gap);
      assert.equal(after.pageScroll, 0);
      assert.ok(after.overflow <= 1 && after.gap.concat(after.inset).every(n => Math.abs(n - after.gap[0]) <= 1), JSON.stringify(after));
      console.log('Tutor scroll', after);
      await screenshot('scroll-' + width);
    }
  } finally {
    await frame.evaluate((node, css) => { node.style.cssText = css; }, previous);
    await area.evaluate(node => { node.scrollTop = 0; });
  }
}
async function exerciseGuide() {
  const tutor = await tutorFrame();
  const card = page.locator('.margin-hint:visible').first();
  await until(async () => (await tutor.locator('#connection-message').textContent()).includes('Codex'), 'Pi connection');
  if (fixture) {
    await tutor.locator('#chat-mode').click();
    await tutor.locator('#ask-input').fill('How do I calculate an average?');
    await tutor.locator('#ask-input').press('Shift+Enter');
    assert.match(await tutor.locator('#ask-input').inputValue(), /\n$/);
    await tutor.locator('#ask-send').click();
    await tutor.locator('#conversation').getByText('Divide the sum by the number of scores.').waitFor();
    assert.equal(await tutor.locator('#walkthrough').isVisible(), false);
    await tutor.locator('#clear').click();
    await tutor.locator('#welcome').waitFor();
    await tutor.locator('#guide-mode').click();
  }
  await tutor.locator('#ask-input').fill('Fix line 8 by adding each score to total using +=, then run to check that the average is 84.');
  await tutor.locator('#ask-input').press('Enter');
  await card.waitFor({ timeout: 60000 });
  const code = await card.locator('.margin-hint-code pre').innerText();
  assert.equal(code, 'total += score;');
  const editor = page.locator('.monaco-editor').filter({ has: card }).first();
  if (fixture) {
    await card.getByRole('button', { name: 'Why?' }).click();
    assert.match(await card.locator('.margin-hint-explanation').innerText(), /one score/);
    await screenshot('00-guided-why');
    await exerciseTutorScroll(tutor);
    await page.keyboard.press('Escape');
    await card.locator('.margin-hint-pill:visible').waitFor();
    await card.locator('.margin-hint-pill').click();
    await card.locator('.margin-hint-body:visible').waitFor();
    await card.getByRole('button', { name: 'Less' }).click();
  }
  await card.locator('.margin-hint-location').click();
  await page.keyboard.press('Meta+Shift+ArrowRight');
  await page.keyboard.type('    tot', { delay: 35 });
  const typedAt = performance.now();
  await until(async () => await card.locator('.margin-example-prefix').textContent() === 'tot', 'live example prefix', 1500);
  result.prefixMs = Math.round(performance.now() - typedAt);
  assert.equal(await card.locator('.margin-hint-checking').isVisible(), false);
  assert.equal(await tutor.locator('.step.active .typed').textContent(), 'tot');
  assert.equal(await page.locator('.margin-pointer:visible').count(), 0, 'pointer overlaps ghost text');
  await screenshot('01-typing');
  const line = await page.locator('.margin-teaching-line:visible').first().boundingBox();
  const bounds = await card.boundingBox();
  assert.ok(Math.abs(line.y - bounds.y) < 185, 'lesson card drifted too far from its target');
  if (fixture) {
    await focusFile('discount.py');
    assert.equal(await card.count(), 0, 'guided hint crossed files');
    await focusFile('scores.ts');
    await until(async () => await card.locator('.margin-example-prefix').textContent({ timeout: 3000 }) === 'tot', 'restored prefix');
  }
  await page.keyboard.type('al += ', { delay: 35 });
  await page.locator('.ghost-text-decoration:visible').first().waitFor({ timeout: 1800 });
  await page.keyboard.press('Tab');
  const completedAt = performance.now();
  await card.locator('.margin-hint-code.matched').waitFor({ timeout: 1000 });
  assert.match(await card.innerText(), /Step 1/);
  assert.equal(await card.locator('.margin-hint-checking').isVisible(), false);
  await screenshot('02-matched');
  await card.locator('.margin-hint-checking').waitFor({ timeout: 5000 });
  result.reviewStartMs = Math.round(performance.now() - completedAt);
  if (fixture) {
    await page.keyboard.press('Backspace');
    await card.locator('.margin-hint-checking').waitFor({ state: 'hidden', timeout: 1000 });
    await delay(800);
    assert.match(await card.innerText(), /Step 1/, 'a cancelled result advanced the lesson');
    await page.keyboard.type(';');
  }
  await until(async () => (await card.innerText()).includes('Step 2'), 'checked lesson step', 60000);
  await screenshot('03-reviewed');
  assert.equal(await editor.evaluate(element => element.classList.contains('focused')), true, 'guide stole keyboard focus');
  if (fixture) {
    const requests = (await readFile(fixtureLog, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    assert.equal(requests.filter(item => item.kind === 'check' && item.automatic && item.editedLine === 8).length, 2);
    assert.equal(requests.filter(item => item.kind === 'complete').length, 0);
    assert.ok(requests.some(item => item.type === 'abort'));
    assert.ok(result.reviewStartMs >= 1000 && result.reviewStartMs < 2400);
    await tutor.locator('[data-command=end]').click();
    await card.waitFor({ state: 'hidden' });
    await focusFile('scores.ts');
    await page.keyboard.press('Meta+ArrowDown');
    await page.keyboard.type('const rounded =', { delay: 34 });
    await page.keyboard.press('Escape');
    const note = page.locator('.margin-note.floating:visible');
    await note.filter({ hasText: 'value or expression' }).waitFor({ timeout: 3000 });
    const caretLine = page.locator('.monaco-editor.focused .view-line').last();
    const before = await caretLine.boundingBox();
    await card.filter({ hasText: 'Round the average' }).waitFor({ timeout: 14000 });
    assert.equal(await note.count(), 0, 'automatic review left a second local bubble');
    assert.equal(await card.locator('.margin-hint-location').textContent(), 'Line 13');
    assert.equal(await card.locator('.margin-hint-code pre').innerText(), 'const rounded = Math.round(average);');
    await until(async () => await card.locator('.margin-example-prefix').textContent() === 'const rounded =', 'matching prefix on the first automatic review');
    assert.equal((await caretLine.boundingBox()).y, before.y, 'automatic review moved the code');
    await until(async () => await tutor.locator('#observation-code .typed').textContent() === 'const rounded =', 'matching prefix in Tutor');
    assert.equal(await page.locator('.margin-pointer:visible').count(), 1);
    await screenshot('04-automatic');
    await tutor.locator('#tools-toggle').click();
    await tutor.locator('[data-command=review]').click();
    await tutor.locator('#model-label').filter({ hasText: 'Choose model' }).waitFor();
    assert.match(await tutor.locator('#error').innerText(), /Sign in again/);
    assert.doesNotMatch(await tutor.locator('body').innerText(), /invalid_refresh_token/);
    await screenshot('05-auth-recovery');
    const feed = page.locator('.margin-inbox');
    const signin = page.locator('dialog.margin-signin');
    const bell = page.locator('.margin-bar-bell');
    await bell.click();
    await feed.getByText('Your ChatGPT session ended').waitFor();
    await feed.getByRole('button', { name: 'Sign in', exact: true }).click();
    await signin.getByText('Sign in again', { exact: true }).waitFor();
    const browserChecks = async () => (await readFile(join(sandbox, 'browser-checks'), 'utf8').catch(() => '')).split('checked').length - 1;
    const connect = async () => {
      const before = await browserChecks();
      await signin.getByRole('button', { name: 'Continue with ChatGPT' }).click();
      await until(async () => await browserChecks() === before + 1, 'automatic default browser handoff');
      if (!before) {
        await signin.getByRole('button', { name: 'Open browser again' }).click();
        await until(async () => await browserChecks() === 2, 'retry default browser handoff');
      }
      await signin.locator('summary').click();
      assert.equal(await signin.locator('input').getAttribute('type'), 'password');
      assert.equal(await signin.locator('input').inputValue(), '');
    };
    await connect();
    await signin.locator('input').fill('example-cancel');
    await signin.getByRole('button', { name: 'Cancel sign-in' }).click();
    await signin.waitFor({ state: 'hidden' });
    await delay(260);
    await tutor.locator('#model-label').filter({ hasText: 'Choose model' }).click();
    await page.locator('.quick-input-widget .monaco-list-row').filter({hasText:'Codex'}).first().click();
    await connect();
    await signin.locator('input').fill('example-failure');
    await signin.locator('input').press('Enter');
    await signin.getByText('Let’s try that again').waitFor();
    assert.doesNotMatch(await signin.innerText(), /simulated-private-error|example-failure/);
    await connect();
    await signin.locator('input').fill('example-success');
    await signin.getByRole('button', { name: 'Finish sign-in' }).click();
    await signin.getByText('ChatGPT is connected').waitFor();
    assert.equal(await browserChecks(), 4);
    await screenshot('06-connected');
    await signin.getByRole('button', { name: 'Back to Margin' }).click();
    await tutor.locator('#connection-message').filter({ hasText: 'Codex' }).waitFor({state:'attached'});
    await bell.click();
    assert.doesNotMatch(await feed.innerText(), /sign in|session ended/i);
    await page.keyboard.press('Escape');
    await command('Margin: Review');
    await until(() => bell.evaluate(el => el.classList.contains('urgent')), 'plan limit alert');
    await bell.click();
    await feed.getByText(/Check your ChatGPT plan or usage limit/).waitFor();
    assert.doesNotMatch(await feed.innerText(), /simulated-private-error/);
    await screenshot('07-limit');
    await page.keyboard.press('Escape');
  }
  result.checks = ['guided text match', 'Tab accepts ghost text', 'pending only during review', 'step transition', 'retained keyboard focus'];
  if (fixture) result.checks.push('chat, line break, clear and switch to guide', 'Why, fold and reopen', 'restored partial step across files', 'no completion requests during local match', 'aborted stale response', 'local hint to goal review', 'expired sign-in', 'direct default browser sign-in and reopen', 'cancel and ignore a late reply', 'recover from a failed sign-in', 'successful simulated reconnect', 'plan limit notification');
}
