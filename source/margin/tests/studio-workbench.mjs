// Desktop smoke tests use their own profile, extension directory, project, local MCP server and signed-out tutor.
import assert from 'node:assert/strict';
import { packagedApp } from './packaged-app.mjs';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium } from '@playwright/test';

const mode = process.argv[2] || 'market';
const output = resolve(process.env.MARGIN_EVIDENCE_DIR || 'artifacts/margin-studio');
const tmp = await mkdtemp(join(tmpdir(), 'margin-studio-'));
const project = join(tmp, mode === 'responsive' ? 'Northstar — a project with a deliberately long folder name' : 'Practice');
const env = join(tmp, 'profile');
const folderTest = mode.startsWith('open-folder');
const home = folderTest || ['home', 'lesson', 'clean', 'home-before'].includes(mode);
const trust = ['trust', 'trusted', 'trust-before', 'trusted-before'].includes(mode);
const restricted = ['restricted', 'lesson'].includes(mode);
const file = join(project, mode === 'notices' ? 'practice.js' : mode === 'icons' ? 'main.py' : 'discount.py');
const config = join(project, '.vscode/mcp.json');
const log = join(project, 'calls.jsonl');
const app = resolve(packagedApp, 'Contents/MacOS/Margin');
const theme = process.env.MARGIN_TEST_THEME || 'Margin Night';
const calls = async () => (await readFile(log, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
const inputs = '"inputs": [{"id":"sample","type":"promptString","description":"Practice input"}]';
await mkdir(output, { recursive: true });
await mkdir(join(project, '.vscode'), { recursive: true });
await mkdir(join(env, 'User'), { recursive: true });
await writeFile(file, mode === 'notices' ? 'throw new Error("Sample run failed");\n' : '# Apply a discount to large orders.\nprices = [12, 18, 15]\ntotal = sum(prices)\n\n');
await writeFile(join(project, 'scores.ts'), 'const scores = [82, 95, 71, 88];\n\n');
const iconSamples = {
  'main.py': 'python', 'scores.ts': 'typescript', 'client.js': 'javascript',
  'index.html': 'html', 'styles.css': 'css', 'App.swift': 'swift', 'Main.java': 'java',
  'hello.go': 'go', 'math.cpp': 'cpp', 'server.rs': 'rust', 'Game.cs': 'csharp',
  'Profile.tsx': 'react_ts', 'logic.rb': 'ruby', 'screen.kt': 'kotlin', 'plot.ipynb': 'jupyter',
};
if (mode === 'icons') {
  for (const name of Object.keys(iconSamples)) await writeFile(join(project, name), '', { flag: 'a' });
}
if (mode.startsWith('editor-focus')) {
  await writeFile(file, '# Build a Python chatbot that can answer a greeting, ask someone about their day, and handle unfamiliar messages.\nmessage = input("Say something: ")\nif message == "hello":\n    print("Hello!")\nelse:\n    print("How are you?")\n');
}
if (mode === 'codemap') {
  await writeFile(file, Array.from({ length: 400 }, (_, i) =>
    `def discount_${i}(total: float) -> float:\n    if total >= ${i + 10}:\n        return total * 0.9\n    return total\n\n`).join(''));
}
await copyFile('margin/tests/mcp-fixture.mjs', join(project, 'calculator.mjs'));
await writeFile(join(env, 'User/settings.json'), JSON.stringify(mode === 'clean' ? {} : {
  'workbench.colorTheme': theme, ...(home ? {} : { 'workbench.startupEditor': 'none' }), 'workbench.tips.enabled': false,
  'workbench.reduceMotion': process.env.MARGIN_TEST_REDUCE_MOTION || 'auto', 'window.restoreWindows': 'none',
  'editor.accessibilitySupport': 'off', 'editor.stickyScroll.enabled': false, 'telemetry.telemetryLevel': 'off',
  'extensions.autoUpdate': false, 'extensions.autoCheckUpdates': false, 'editor.quickSuggestions': false,
  ...(mode === 'open-folder-window' ? { 'window.openFoldersInNewWindow': 'on' } : {}),
  ...(mode === 'lesson' || folderTest ? { 'files.simpleDialog.enable': true } : {}),
  ...(restricted || trust ? { 'security.workspace.trust.startupPrompt': 'never', 'security.workspace.trust.banner': 'never' } : {}),
  ...(mode === 'managed' ? { 'chat.mcp.access': 'none' } : {}),
  'editor.parameterHints.enabled': false, 'files.hotExit': 'onExitAndWindowClose',
}));
if (mode === 'responsive' || mode === 'navigation') {
  const git = args => execFileSync('git', args, { cwd: project, env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' } });
  git(['init', '--quiet', '--initial-branch=' + (mode === 'navigation' ? 'main' : 'feature/teaching-notes-on-the-invoice-editor')]);
  git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--allow-empty', '--quiet', '-m', 'New practice exercise']);
}
const workspaceFile = join(tmp, 'Class.code-workspace');
const second = join(tmp, 'Lab');
if (mode === 'discovery') {
  const url = 'https://example.org/api/mcp/mcp';
  await mkdir(join(tmp, '.codex'));
  await mkdir(join(project, '.cursor'));
  await mkdir(join(project, '.codex'));
  await mkdir(join(project, 'Studio'));
  await writeFile(join(project, 'CLAUDE.md'), 'Review videos with the Flask MCP.');
  await writeFile(join(project, 'Studio', '.mcp.json'), JSON.stringify({mcpServers:{nested:{command:'do-not-launch'}}}));
  await writeFile(join(project, '.cursor/mcp.json'), JSON.stringify({mcpServers:{design:{url:'https://example.net/mcp'}}}));
  await writeFile(join(project, '.codex/config.toml'), '[mcp_servers.photos]\nurl = "https://example.org/mcp"');
  await writeFile(join(tmp, '.claude.json'), JSON.stringify({mcpServers:{flask:{type:'http',url}}}));
  await writeFile(join(tmp, '.codex/config.toml'), '[mcp_servers.flask]\nurl="' + url + '"\n[mcp_servers.private]\ncommand="node"\nargs=["fixture-not-for-display"]');
}
if (mode === 'folders') {
  await mkdir(second);
  await writeFile(join(project, '.mcp.json'), JSON.stringify({ mcpServers: { standalone: { url: 'https://example.org/mcp' } } }));
  await writeFile(workspaceFile, JSON.stringify({ folders: [{ path: 'Practice' }, { path: 'Lab' }], settings: {
    'editor.fontSize': 15, mcp: { servers: { shared: { type: 'http', url: 'https://example.net/mcp' } } },
  } }));
}
if (mode === 'restricted') {
  await writeFile(config, JSON.stringify({ servers: { practice: { type: 'stdio', command: 'node', args: ['calculator.mjs', 'calls.jsonl'] } } }));
}
if (mode === 'connections') {
  const server = id => ({ command: 'node', args: [join(project, 'calculator.mjs'), join(tmp, id + '.jsonl')] });
  await mkdir(join(second, '.vscode'), { recursive: true });
  await writeFile(join(second, '.vscode/mcp.json'), JSON.stringify({ servers: { science: { type: 'stdio', ...server('science') } } }));
  await writeFile(join(project, '.mcp.json'), JSON.stringify({ mcpServers: { homework: server('homework') } }));
  await writeFile(workspaceFile, JSON.stringify({ folders: [{ path: 'Practice' }, { path: 'Lab' }], settings: {
    mcp: { servers: { shared: { type: 'stdio', ...server('shared') } } },
  } }));
}
if (mode === 'market') {
  await writeFile(config, '{\n  // Keep this note\n  ' + inputs + ',\n  "servers": {\n    "figma": {"type":"http","url":"https://mcp.figma.com/mcp"},\n  }\n}\n');
}
const child = spawn(app, ['--user-data-dir', env, '--extensions-dir', join(tmp, 'ext'), '--remote-debugging-port=0', '--use-mock-keychain', ...(home ? [] : ['--skip-welcome']),
  '--skip-release-notes', ...(restricted || trust || folderTest || mode === 'clean' ? [] : ['--disable-workspace-trust']), '--disable-updates', '--new-window',
  ...(mode === 'empty' || trust || home ? [] : [['folders', 'connections'].includes(mode) ? workspaceFile : project]), ...(home || mode.startsWith('trusted') ? [] : [file])],
  { env: { ...process.env, HOME: tmp, ELECTRON_RUN_AS_NODE: undefined, PI_CODING_AGENT_DIR: join(tmp, 'empty-pi') }, stdio: ['ignore', 'pipe', 'pipe'] });
let browser, p, socket;
const outputText = [];
const read = c => {
  socket ??= c.toString().match(/DevTools listening on (ws:\/\/127.0.0.1:\S+)/)?.[1];
  if (/error|exception/i.test(c)) outputText.push(c.toString().slice(0, 600));
};
child.stdout.on('data', read); child.stderr.on('data', read);
async function until(fn, title = String(fn), ms = 18000) {
  const deadline = Date.now() + ms;
  do {
    const value = await fn();
    if (value) return value;
    await wait(80);
  } while (Date.now() < deadline);
  throw Error('Timed out waiting for ' + title);
}
try {
  browser = await chromium.connectOverCDP(await until(() => socket));
  p = await until(() => browser.contexts().flatMap(c => c.pages()).find(x => x.url().includes('workbench.html')));
  p.setDefaultTimeout(7200);
  p.on('pageerror', error => outputText.push(error.message.slice(0, 480)));
  p.on('console', msg => { if (['error', 'warning'].includes(msg.type())) outputText.push(msg.text().slice(0, 600)); });
  await p.locator('.margin-bar-settings').waitFor({ state: 'attached', timeout: 25000 });
  if (!home && !trust && mode !== 'restricted') await p.locator('.margin-pill').first().waitFor({ state: 'attached' });
  const cdp = await p.context().newCDPSession(p);
  const size = async (width, height) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await wait(440);
  };
  const snap = async (name, selector, delay = 420) => {
    await wait(delay);
    await p.screenshot({ path: join(output, name + '.png') });
    if (['compare', 'subtract', 'type-here', 'cleared', 'first-line'].includes(name)) {
      const bubble = await p.locator('.margin-note.floating:visible').first().boundingBox();
      await p.screenshot({ path: join(output, name + '-detail.png'), clip: { x: 303, y: 48, width: 796, height: 345 } });
      if (bubble) await p.screenshot({ path: join(output, name + '-tip.png'), clip: { x: 305, y: Math.max(47, Math.round(bubble.y) - 46), width: 734, height: 163 } });
    }
    if (selector) {
      const surface = p.locator(selector).first();
      await surface.screenshot({ path: join(output, name + '-window.png') });
      if (process.env.MARGIN_EXPORT_UI) {
        const html = await surface.evaluate(element => {
          const copy = element.cloneNode(true);
          copy.removeAttribute('style');
          const source = element.querySelectorAll('input, select, textarea');
          [...copy.querySelectorAll('input, select, textarea')].forEach((el, index) => {
            if (el.tagName === 'SELECT') el.options[source[index].selectedIndex]?.setAttribute('selected', '');
            else if (el.tagName === 'TEXTAREA') el.textContent = source[index].value;
            else if (el.type !== 'password') el.setAttribute('value', source[index].value);
          });
          return copy.outerHTML;
        });
        await writeFile(join(output, name + '.fragment'), html);
      }
    }
  };
  await size(1440, 900);
  await wait(1600);
  const market = p.locator('.margin-mcp');
  const launch = async () => {
    await p.locator('.margin-bar-mcp').click();
    await market.waitFor();
    await wait(500);
  };
  const button = name => market.getByRole('button', { name, exact: true });
  const click = async name => { await button(name).click(); };
  const fill = async (name, text) => market.getByLabel(name, { exact: true }).fill(text);
  const row = name => market.locator('.mm-server').filter({ has: p.getByRole('button', { name: 'About ' + name, exact: true }) });
  const press = key => p.keyboard.press(key);
  if (mode.startsWith('editor-focus')) {
    const panel = p.locator('.part.editor').first();
    const editor = panel.locator('.monaco-editor:visible').first();
    const pill = p.locator('.margin-pill').first();
    const glimpse = p.locator('.margin-glance:visible').first();
    const measure = async width => {
      await size(width, 780);
      await snap('editor-' + width);
      const box = await editor.boundingBox();
      const badge = await pill.boundingBox();
      const status = await glimpse.boundingBox();
      const area = await panel.boundingBox();
      const explorer = await p.locator('.part.sidebar').boundingBox();
      const tutor = await p.locator('.part.auxiliarybar').boundingBox();
      console.log({ width, code: box.width, explorer: explorer.width, tutor: tutor.width, bottom: box.y + box.height, badge: badge?.y });
      if (mode.endsWith('-before')) return;
      assert.ok(box.width >= width * (width < 1100 ? .55 : .59), 'editor needs the majority of the window');
      assert.ok(badge.y >= box.y + box.height && status.y >= box.y + box.height);
      assert.ok(badge.x + badge.width < status.x && status.x + status.width <= area.x + area.width);
      assert.ok(badge.y + badge.height <= area.y + area.height - 4);
      assert.equal(await editor.locator('.scrollbar.horizontal.visible').count(), 0);
      assert.equal(await editor.locator('.scrollbar.vertical.visible').count(), 0, 'short files should fit without a scroll thumb');
      if (width <= 1200) {
        const lines = editor.locator('.view-line');
        assert.ok((await lines.allTextContents()).findIndex(line => line.includes('messages.')) > 0, 'long first line should wrap');
      }
    };
    for (const width of [1440, 1200, 1000, 1440]) await measure(width);
    if (!mode.endsWith('-before')) {
      const sidebar = p.locator('.part.sidebar');
      const before = await sidebar.boundingBox();
      const divider = (before.x + before.width + (await panel.boundingBox()).x) / 2;
      await p.mouse.move(divider, 350);
      await p.mouse.down();
      await p.mouse.move(divider + 55, 350, { steps: 8 });
      await p.mouse.up();
      await wait(350);
      assert.ok((await sidebar.boundingBox()).width > before.width + 40, 'sash remains adjustable');
      await p.getByRole('button', { name: 'Show or hide the tutor' }).click();
      await wait(500);
      assert.ok((await editor.boundingBox()).width > 1090);
      await p.getByRole('button', { name: 'Show or hide the tutor' }).click();
      await wait(500);
      await snap('restored-tutor');
      await pill.click();
      await until(async () => p.locator('dialog.margin-signin:visible,.quick-input-widget:visible').count(), 'Ask Margo action');
      console.log('PASS editor-first sizing, wrapping, status dock, sash, Tutor toggle and Ask Margo');
    }
  } else if (mode === 'icons') {
    const check = async (label, name) => {
      await label.waitFor({ state: 'visible' });
      const src = await label.evaluate(node => getComputedStyle(node, '::before').backgroundImage);
      assert.ok(src.includes('/logos/' + name + '.svg'), name + ' got ' + src);
    };
    const files = p.locator('.explorer-folders-view .monaco-list-row');
    for (const appearance of ['Night', 'Day']) {
      if (appearance === 'Day') {
        await p.locator('.margin-bar-settings').click();
        await p.locator('dialog.margin-settings').getByRole('button', { name: 'Margin Day', exact: true }).click();
        await p.locator('.monaco-workbench.vs').first().waitFor();
        await press('Escape');
      }
      await snap('icons-' + appearance);
      for (const [name, logo] of Object.entries(iconSamples)) {
        await check(files.filter({ hasText: name }).locator('.file-icon').first(), logo);
      }
      await check(p.locator('.tab.active .file-icon').first(), 'python');
    }
    console.log('PASS colored main.py tab and', Object.keys(iconSamples).length, 'Explorer icons across both themes');
  } else if (mode === 'codemap') {
    const editor = p.locator('.part.editor .monaco-editor:visible').first();
    const map = editor.locator('.minimap:visible').first();
    const thumb = editor.locator('.editor-scrollable > .scrollbar.vertical > .slider').first();
    const top = () => editor.locator('.line-numbers').evaluateAll(nodes =>
      Math.min(...nodes.map(n => Number(n.textContent)).filter(n => n > 0)));
    const drag = async (locator, dy) => {
      const box = await locator.boundingBox();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await p.mouse.move(x, y);
      await p.mouse.down();
      try {
        await p.mouse.move(x, y + dy, { steps: 15 });
      } finally { await p.mouse.up(); }
      await wait(320);
      return top();
    };
    await map.waitFor();
    const bounds = await map.boundingBox();
    assert.ok(bounds.width > 20 && bounds.width <= 132, JSON.stringify(bounds));
    assert.equal((await thumb.boundingBox()).width, 14);
    assert.equal(await thumb.evaluate(n => getComputedStyle(n).borderRadius), '4px');
    await snap('map-start');
    const scrolled = await drag(thumb, bounds.height * .32);
    assert.ok(scrolled > 450 && scrolled < 840, String(scrolled));
    await map.hover();
    const follow = await drag(map.locator('.minimap-slider'), bounds.height * .15);
    assert.ok(follow > scrolled + 100 && Number.isFinite(follow), 'proportional minimap drag');
    await p.locator('.margin-bar-settings').click();
    const settings = p.locator('dialog.margin-settings');
    const scale = settings.getByRole('combobox', { name: 'Minimap scale' });
    assert.equal(await scale.inputValue(), 'proportional');
    await scale.selectOption('fit');
    await wait(350);
    await press('Escape');
    await settings.waitFor({ state: 'hidden' });
    await map.hover();
    const fitBounds = await map.boundingBox();
    await map.click({ position: { x: fitBounds.width / 2, y: fitBounds.height * .9 } });
    await wait(360);
    const jumped = await top();
    assert.ok(jumped > 1600 && jumped < 1950, String(jumped));
    const dragged = await drag(map.locator('.minimap-slider'), -bounds.height * .65);
    assert.ok(dragged > 240 && dragged < 800, String(dragged));
    await size(1050, 710);
    await snap('map-compact');
    const small = await map.boundingBox();
    assert.ok(small.width >= 20 && small.width <= bounds.width);
    const status = await p.locator('.margin-glance:visible').first().boundingBox();
    assert.ok(status.y >= small.y + small.height || status.x + status.width <= small.x, 'status overlaps the bottom of the minimap');
    await map.click({ position: { x: small.width / 2, y: small.height - 24 } });
    await wait(350);
    const end = await top();
    assert.ok(end > 1850 && Number.isFinite(end), String(end));
    await p.locator('.margin-bar-settings').click();
    await settings.getByRole('button', { name: 'Increase Scrollbar width' }).click();
    await until(async () => (await thumb.boundingBox()).width === 15, 'live scrollbar resizing', 2500);
    const toggle = settings.getByRole('switch', { name: 'Code minimap' });
    await toggle.click();
    await map.waitFor({ state: 'hidden' });
    await toggle.click();
    await map.waitFor();
    console.log('PASS scrollbar drag, minimap click and drag, resize, file end, appearance controls', { scrolled, jumped, dragged, end });
  } else if (mode === 'fullscreen') {
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    const bar = p.locator('.margin-bar:not(.margin-bottom-bar)');
    const checkBar = async () => {
      await bar.waitFor({ state: 'visible', timeout: 5000 });
      const box = await bar.boundingBox();
      assert.ok(box.y >= 0 && box.y < 10 && box.height >= 30, JSON.stringify(box));
      await bar.locator('.margin-bar-search').click();
      await p.locator('.quick-input-widget input:visible').first().waitFor();
      await press('Escape');
      await p.locator('.quick-input-widget input:visible').first().waitFor({state:'hidden'});
    };
    await checkBar();
    for (const fullscreen of [true, false]) {
      await press('Meta+Shift+p');
      await p.locator('.quick-input-widget input:visible').first().fill('>Toggle Full Screen');
      await p.locator('.quick-input-widget .monaco-list-row').filter({ hasText: 'Toggle Full Screen' }).first().click();
      await p.locator('.monaco-workbench.fullscreen').first().waitFor({ state: fullscreen ? 'attached' : 'detached' });
      await snap(fullscreen ? 'fullscreen' : 'windowed', undefined, 900);
      await checkBar();
      assert.equal(await p.locator('.monaco-workbench.fullscreen').count(),Number(fullscreen),'Escape should close search without changing the full-screen state');
    }
    assert.doesNotMatch(outputText.join('\n'), /lock\(\) request could not be registered/i);
    console.log('PASS toolbar is visible and search works before, during and after full screen');
  } else if (folderTest) {
    const { exerciseFolder } = await import('./open-folder-workbench.mjs');
    await exerciseFolder({ browser, p, mode, output, until, snap, size, press, tmp, project, file, theme });
  } else if (home || trust || ['layout', 'notices', 'desktop'].includes(mode)) {
    const { exerciseHome } = await import('./home-workbench.mjs');
    await exerciseHome({ p, mode, until, snap, size, press, tmp, file, theme });
  } else if (mode === 'navigation') {
    const { exerciseNavigation } = await import('./sidebars.mjs');
    await exerciseNavigation({ p, snap, press });
  } else if (mode === 'sides' || mode === 'sides-before') {
    const { exerciseSidebars } = await import('./sidebars.mjs');
    await exerciseSidebars({ p, mode, until, snap, size });
  } else if (['activity', 'slide', 'responsive', 'marks', 'history'].includes(mode)) {
    const { exerciseUI } = await import('./studio-ui.mjs');
    await exerciseUI({ p, browser, output, mode, until, snap, size, launch, market, click, press, theme });
  } else if (mode === 'auth' || mode === 'recovery') {
    const { exerciseHttp } = await import('./studio-http.mjs');
    await exerciseHttp({ recovery: mode === 'recovery', config, p, market, launch, click, fill, row, press, until, snap });
  } else if (mode === 'before') {
    await snap('before-shell');
    await p.locator('.margin-bar-settings').click();
    await snap('before-settings', '.margin-settings');
  } else if (mode === 'discovery') {
    await launch();
    await button('Review flask').waitFor({ timeout:18000 });
    assert.equal(await button('Review flask').count(), 1);
    assert.equal(await market.locator('.mm-count').innerText(), '2');
    assert.ok(await button('Review design').isVisible());
    assert.ok(await button('Review photos').isVisible());
    assert.equal(await row('nested').count(), 0);
    assert.match(await market.locator('.mm-child').innerText(), /Studio.*nested/s);
    assert.doesNotMatch(await market.innerText(), /fixture-not-for-display/);
    await snap('discovery', '.margin-mcp');
    await click('Review private');
    assert.equal(await market.getByLabel('Command', {exact:true}).inputValue(), '');
    assert.doesNotMatch(await market.innerHTML(), /fixture-not-for-display/);
    await click('Cancel');
    await click('Review flask');
    assert.equal(await market.getByLabel('Server URL', {exact:true}).inputValue(), 'https://example.org/api/mcp/mcp');
    assert.equal(await readFile(config, 'utf8').catch(() => null), null);
    await click('Add to project');
    await row('flask').waitFor();
    assert.equal(await button('Review flask').count(), 0);
    assert.equal(await market.locator('.mm-count').innerText(), '3');
    const saved = JSON.parse(await readFile(config, 'utf8'));
    assert.deepEqual(saved.servers, {flask:{type:'http',url:'https://example.org/api/mcp/mcp'}});
    await writeFile(join(project, '.codex/config.toml'), '[mcp_servers.replacement]\nurl="https://other.example/mcp"');
    await button('Review replacement').waitFor();
    assert.equal(await button('Review photos').count(),0);
    await click('Scan again');
    await button('Scan again').waitFor();
    assert.equal((await calls()).length, 0);
    console.log('PASS mixed MCP discovery, separate nested folder, private setup, deduplication, reviewed import and live updates');
  } else if (mode === 'market') {
    await launch();
    await row('figma').waitFor();
    console.log('Initial MCP count', await market.locator('.mm-count').innerText());
    await click('About figma');
    assert.match(await market.innerText(), /design tokens/);
    await snap('figma-details', '.margin-mcp');
    await click('Back');
    await click('Featured');
    await snap('market', '.margin-mcp');
    await click('Review GitHub');
    await snap('review', '.margin-mcp');
    await click('Add to project');
    await row('github').waitFor();
    await click('About github');
    await snap('github-details', '.margin-mcp');
    await click('Back');
    await click('Add server');
    await fill('Server name', 'github');
    await fill('Server URL', 'https://example.com/mcp');
    await click('Add to project');
    assert.match(await market.locator('.mm-notice').innerText(), /already/);
    await fill('Server name', 'calculator');
    await fill('Server URL', 'https://example.com/?api_key=example');
    await click('Add to project');
    assert.match(await market.locator('.mm-notice').innerText(), /credentials/);
    await click('Local command');
    await fill('Command', 'node');
    await fill('Arguments · one per line', 'calculator.mjs\ncalls.jsonl');
    await snap('custom', '.margin-mcp');
    await click('Add to project');
    await row('calculator').waitFor();
    assert.equal((await calls()).length, 0, 'a server was started merely by adding it');
    assert.match(await readFile(config, 'utf8'), /Keep this note/);
    console.log('Saved servers', await market.locator('.mm-server').count());
    await row('calculator').getByText('Start', { exact: true }).click();
    await click('Start server');
    await wait(1200);
    console.log('Handshake', (await calls()).map(call => call.method));
    await row('calculator').getByText('3 tools').waitFor();
    await snap('project', '.margin-mcp');
    await click('About calculator');
    await snap('about', '.margin-mcp');
    await click('Reconnect');
    await snap('reconnect', '.margin-mcp');
    await click('Reconnect now');
    await until(async () => (await calls()).filter(e => e.method === 'initialize').length === 2, 'second MCP handshake');
    await row('calculator').getByText('3 tools').waitFor();
    await click('About calculator');
    await click('subtract');
    await fill('left', '50');
    await click('All tools');
    await snap('tools', '.margin-mcp');
    await market.locator('.mm-tool').filter({ hasText: 'Add two numbers' }).click();
    await click('Review call');
    assert.match(await market.locator('.mm-error').innerText(), /left/);
    await fill('left', '24');
    await fill('right', '18');
    assert.equal(await market.locator('.mm-error').textContent(), '');
    await snap('arguments', '.margin-mcp');
    await click('JSON');
    const values = market.locator('textarea');
    assert.deepEqual(JSON.parse(await values.inputValue()), { left: 24, right: 18 });
    await values.fill('{}');
    await click('Review call');
    assert.match(await market.locator('.mm-error').innerText(), /required arguments/);
    await values.fill('{"left":24,"right":18}');
    await click('Fields');
    await click('Review call');
    await snap('tool-review', '.margin-mcp');
    assert.equal((await calls()).some(e => e.method === 'tools/call'), false);
    await click('Run once');
    await market.getByText('24 + 18 = 42', { exact: true }).waitFor();
    await snap('result', '.margin-mcp');
    await click('Attach to Tutor…');
    await snap('attach', '.margin-mcp');
    await click('Attach reference');
    await market.waitFor({ state: 'hidden' });
    await until(() => p.frames().some(frame => frame.url().includes('webview')), 'Tutor webview');
    await until(async () => {
      for (const f of p.frames()) if (await f.getByText(/MCP · calculator · add/).count().catch(() => 0)) return true;
    }, 'shared tool result');
    await launch();
    await row('calculator').getByText('Stop', { exact: true }).click();
    await row('calculator').getByText('Stopped', { exact: true }).waitFor();
    await click('About calculator');
    await click('Disable');
    await market.getByText('Disabled', { exact: true }).waitFor();
    await click('Enable');
    await market.getByText('Stopped', { exact: true }).waitFor();
    await click('Edit');
    await fill('Arguments · one per line', 'calculator.mjs\nrevised.jsonl');
    await click('Save changes');
    await row('calculator').waitFor();
    assert.match(await readFile(config, 'utf8'), /revised.jsonl/);
    await click('About calculator');
    await click('Uninstall');
    await snap('uninstall', '.margin-mcp');
    await click('Cancel');
    await row('calculator').waitFor();
    assert.match(await readFile(config, 'utf8'), /revised.jsonl/);
    await click('About calculator');
    await click('Uninstall');
    await click('Remove from project');
    await market.getByText('calculator removed.', { exact: true }).waitFor();
    await row('calculator').waitFor({ state: 'hidden' });
    await snap('removed', '.margin-mcp');
    const contents = await readFile(config, 'utf8');
    assert.match(contents, /Keep this note/);
    assert.match(contents, /Practice input/);
    assert.match(contents, /"github"/);
    assert.match(contents, /"figma"/);
    assert.doesNotMatch(contents, /calculator/);
    assert.equal((await calls()).filter(e => e.method === 'tools/call').length, 1);
    console.log('PASS local MCP, reconnect, manual tool, Tutor, controls, JSONC preservation');
  } else if (mode === 'registry') {
    await launch();
    await click('GitHub registry');
    await market.locator('.mm-card').first().waitFor({ timeout: 16000 });
    await snap('registry', '.margin-mcp');
    const first = await market.locator('.mm-card').count();
    await click('Load more');
    await until(async () => (await market.locator('.mm-card').count()) > first, 'pagination');
    const results = market.locator('.mm-card');
    const total = await results.count();
    await results.last().scrollIntoViewIfNeeded();
    const originalOffset = await market.locator('.mm-body').evaluate(el => el.scrollTop);
    await results.last().click();
    await click('Back');
    assert.equal(await results.count(), total);
    const restored = await market.locator('.mm-body').evaluate(el => el.scrollTop);
    assert.ok(Math.abs(originalOffset - restored) < 80, 'registry lost its scroll position');
    await fill('Find MCP servers', 'context7');
    await market.locator('.mm-card').filter({ hasText: /context7/i }).first().waitFor({ timeout: 15000 });
    await snap('registry-search', '.margin-mcp');
    console.log('PASS public search', first, 'results on first page');
  } else if (mode === 'connections') {
    await launch();
    const switchFolder = label => market.locator('.mm-folder').selectOption({ label });
    const check = text => market.locator('.mm-summary').getByText(text, { exact: true }).waitFor();
    const start = async name => {
      await row(name).getByText('Start', { exact: true }).click();
      await click('Start server');
      // The built-in trust dialog can also appear for pre-existing files.
      // Accept only the test server we just wrote into this disposable workspace.
      const ready = row(name).getByText('3 tools');
      const trust = p.locator('.monaco-dialog-box').filter({ hasText: 'Trust and run MCP server ' + name + '?' });
      await trust.or(ready).first().waitFor();
      if (await trust.isVisible()) await trust.getByRole('button', { name: 'Trust', exact: true }).click();
      await ready.waitFor();
    };
    await check('0 of 2 connected');
    await start('homework');
    await start('shared');
    await check('2 of 2 connected');
    await switchFolder('Lab');
    await check('1 of 2 connected');
    assert.equal(await row('homework').count(), 0);
    await start('science');
    await check('2 of 2 connected');
    await snap('live-folders', '.margin-mcp');
    await switchFolder('Practice');
    await row('homework').getByText('Connected', { exact: true }).waitFor();
    await check('2 of 2 connected');
    assert.equal(await row('science').count(), 0);
    await row('shared').getByText('Stop', { exact: true }).click();
    await check('1 of 2 connected');
    await switchFolder('Lab');
    await row('science').getByText('Connected', { exact: true }).waitFor();
    await check('1 of 2 connected');
    for (const name of ['science', 'homework', 'shared']) {
      const lines = (await readFile(join(tmp, name + '.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
      assert.equal(lines.filter(call => call.method === 'initialize').length, 1);
      assert.equal(lines.filter(call => call.method === 'tools/call').length, 0);
    }
    console.log('PASS project and shared live states across three connections, switching folders and stopping');
  } else if (mode === 'folders') {
    await launch();
    await row('standalone').waitFor();
    await row('shared').waitFor();
    await snap('folders', '.margin-mcp');
    await market.locator('.mm-folder').selectOption({ label: 'Lab' });
    await row('shared').waitFor();
    await row('standalone').waitFor({ state: 'hidden' });
    await click('Featured');
    await click('Review Figma');
    await click('Add to project');
    await row('figma').waitFor();
    const other = join(second, '.vscode/mcp.json');
    assert.equal(JSON.parse(await readFile(other, 'utf8')).servers.figma.url, 'https://mcp.figma.com/mcp');
    assert.equal(await readFile(config, 'utf8').catch(() => null), null);
    await market.locator('.mm-folder').selectOption({ label: 'Practice' });
    await row('standalone').waitFor();
    assert.equal(await row('figma').count(), 0);
    await click('Add server');
    await fill('Server name', 'figma');
    await fill('Server URL', 'https://example.org/anothertool');
    await click('Add to project');
    await market.getByText(/another folder already uses/).waitFor();
    assert.equal(await readFile(config, 'utf8').catch(() => null), null);
    await click('Cancel');
    await click('About standalone');
    await click('Uninstall');
    await click('Remove from project');
    await market.getByText('standalone removed.', { exact: true }).waitFor();
    assert.deepEqual(JSON.parse(await readFile(join(project, '.mcp.json'), 'utf8')), { mcpServers: {} });
    await click('About shared');
    await click('Uninstall');
    await click('Remove from project');
    await market.getByText('shared removed.', { exact: true }).waitFor();
    const data = JSON.parse(await readFile(workspaceFile, 'utf8'));
    assert.equal(data.settings['editor.fontSize'], 15);
    assert.deepEqual(data.settings.mcp.servers, {});
    assert.equal(data.folders.length, 2);
    console.log('PASS scoped configuration across folders, workspace and .mcp.json');
  } else if (mode === 'guards') {
    await writeFile(config, '{ "servers": { "original": { "type": "http", "url": "https://example.org/mcp" } } }');
    await launch();
    await click('About original');
    await click('Edit');
    await fill('Server URL', 'https://example.com/other');
    const replaced = '{ "servers": { "original": { "type": "http", "url": "https://example.org/changed" } } }';
    await writeFile(config, replaced);
    await click('Save changes');
    await market.getByText(/entry has changed/).waitFor();
    assert.equal(await readFile(config, 'utf8'), replaced);
    await click('Cancel');
    await writeFile(config, '{ "servers": { "broken": { }');
    await market.getByText(/syntax errors/).waitFor();
    await click('Add server');
    await market.getByText(/syntax errors/).waitFor();
    assert.equal(await market.locator('.mm-field').count(), 0);
    assert.equal(await readFile(config, 'utf8'), '{ "servers": { "broken": { }');
    console.log('PASS conflicting edits and malformed files stay intact');
  } else if (mode === 'restricted') {
    const initial = await readFile(config, 'utf8');
    await launch();
    await row('practice').waitFor();
    await market.getByText(/Trust this workspace/).waitFor();
    assert.equal(await row('practice').locator('button[aria-label="Start"]:enabled').count(), 0);
    await click('Add server');
    await market.getByText(/Trust this workspace/).waitFor();
    assert.equal(await market.locator('.mm-field').count(), 0);
    assert.equal(await readFile(config, 'utf8'), initial);
    assert.deepEqual(await calls(), []);
    console.log('PASS restricted workspace shows configuration and blocks adding or starting servers');
  } else if (mode === 'empty') {
    await launch();
    await click('Add server');
    await market.getByText('Open a project first', { exact: true }).waitFor();
    assert.ok(await button('Open folder').isEnabled());
    assert.equal(await market.locator('.mm-field').count(), 0);
    await click('Back');
    await click('Review GitHub');
    await market.getByText('Open a project first', { exact: true }).waitFor();
    assert.equal(await readFile(config, 'utf8').catch(() => null), null);
    await press('Escape');
    await market.locator('.mm-card').first().waitFor();
    await press('Escape');
    await market.waitFor({ state: 'hidden' });
    console.log('PASS single file offers folder selection and never writes into a parent by default');
  } else if (mode === 'managed') {
    await launch();
    await click('Add server');
    await market.getByText('MCP access is disabled in settings.').waitFor();
    assert.equal(await market.locator('.mm-field').count(), 0);
    await click('Back');
    await click('GitHub registry');
    await market.getByText('Registry unavailable').waitFor();
    assert.equal(await readFile(config, 'utf8').catch(() => null), null);
    console.log('PASS managed workspace honors disabled MCP access');
  } else { throw Error('Unknown mode ' + mode); }
  if (process.env.MARGIN_CAPTURE_LOG) await writeFile(join(output, mode + '-console.log'), outputText.join('\n'));
} catch (e) {
  await p?.screenshot({ path: join(output, mode + '-failed.png'), timeout: 4000 }).catch(err => console.error(err.message.slice(0, 110)));
  console.error((await p?.locator('.margin-mcp').innerText({ timeout: 200 }).catch(() => ''))?.slice(0, 600));
  console.error(outputText.slice(-6).join('\n').slice(-1100));
  await writeFile(join(output, mode + '-errors.log'), outputText.join('\n'));
  throw e;
} finally {
  await browser?.close();
  if (child.exitCode === null) {
    const closed = once(child, 'exit');
    child.kill();
    await Promise.race([closed, wait(4000, undefined, { ref: false })]);
    if (!child.signalCode && child.exitCode === null) child.kill('SIGKILL');
  }
  await rm(tmp, { recursive: true, force: true, maxRetries: 4 });
}
