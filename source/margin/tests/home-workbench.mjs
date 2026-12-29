import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

export async function exerciseHome({ p, mode, until, snap, size, press, tmp, file }) {
  const command = async name => {
    await press('Meta+Shift+p');
    await p.locator('.quick-input-widget input:visible').first().fill('>' + name);
    await p.locator('.quick-input-widget .monaco-list-row').filter({ hasText: name }).first().click();
  };
  const button = (el, name) => el.getByRole('button', { name, exact: true });
  const tutor = () => until(async () => {
    for (const frame of p.frames()) {
      if (await frame.locator('#ask-input').count().catch(() => 0)) return frame;
    }
  }, 'Tutor');
  const noOverflow = (scope, name) => scope.evaluate(el => el.scrollWidth <= el.clientWidth + 1)
    .then(value => assert.ok(value, name + ' must fit horizontally'));
  const centered = async scope => {
    const d = await scope.evaluate(el => {
      const b = el.getBoundingClientRect();
      return { x: Math.abs(b.x + b.width / 2 - innerWidth / 2), y: Math.abs(b.y + b.height / 2 - innerHeight / 2) };
    });
    assert.ok(d.x <= 2 && d.y <= 2, 'centered dialog ' + JSON.stringify(d));
  };
  if (mode.startsWith('trust')) {
    await size(1000, 635);
    // The title bar can paint before the editor accepts shortcuts on a cold launch.
    await p.bringToFront();
    if (!mode.startsWith('trusted')) {
      await p.locator('.margin-pill').first().waitFor({ state: 'attached', timeout: 22000 });
      await p.locator('.part.editor .monaco-editor:visible .view-lines').first().click({ position: { x: 25, y: 9 } });
    }
    await command('Manage Workspace Trust');
    const trust = p.locator('.workspace-trust-editor');
    const card = trust.locator('.workspace-trust-limitations.trusted');
    await card.locator('li').first().waitFor();
    if (mode.startsWith('trusted')) await p.locator('.workspace-trust-editor.trusted').waitFor();
    await snap(mode.startsWith('trusted') ? 'trusted' : 'trust', '.monaco-modal-editor-block .modal-editor-part');
    if (mode.endsWith('-before')) return;
    assert.equal(await card.evaluate(el => getComputedStyle(el).borderRadius), '22px');
    assert.equal(await trust.locator('.workspace-trust-current').count(), 1);
    const body = trust.locator('.workspace-trust-editor-body');
    const locations = trust.locator('summary.workspace-trusted-folders-title');
    assert.ok(await body.evaluate(el => el.querySelector('summary').getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom + 1), 'all trust sections visible');
    assert.ok((await locations.boundingBox()).height >= 40, 'trusted folders row is a comfortable click target');
    await locations.click();
    for (const [w, h] of [[1000, 635], [720, 545], [540, 470], [1250, 780]]) {
      await size(w, h);
      await noOverflow(body, 'Trust options at ' + w);
      await body.evaluate(el => el.scrollTop = el.scrollHeight);
      await wait(120);
      assert.ok(await body.evaluate(el => el.querySelector('.trusted-uris-button-bar').getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom + 1));
      if (w === 540) await snap('trust-scrolled');
      await body.evaluate(el => el.scrollTop = 0);
    }
    await locations.click();
    await snap('trust-wide');
    console.log('PASS workspace trust options and trusted locations reachable at four sizes');
    return;
  }
  if (mode === 'home-before') { await snap('start'); return; }
  if (mode === 'clean') {
    const page = p.locator('.margin-start');
    await page.waitFor();
    assert.equal(await page.evaluate(el => el.contains(document.elementFromPoint(10, innerHeight / 2))), true);
    await snap('fresh');
    const first = await page.locator('.ms-example').allTextContents();
    assert.ok(await page.locator('textarea').evaluate(el => el.ownerDocument.activeElement === el), 'start ready to type');
    await p.keyboard.type('My new Python project');
    assert.equal(await page.locator('textarea').inputValue(), 'My new Python project');
    await button(page, 'Open editor').click();
    await page.waitFor({ state: 'hidden' });
    assert.equal(await p.locator('.tab.active').count(), 0);
    await command('Margin: New Project');
    await page.waitFor();
    const second = await page.locator('.ms-example').allTextContents();
    assert.equal(new Set([...first, ...second]).size, 6);
    await page.locator('textarea').fill('I want to learn Python from scratch.');
    await button(page, 'Continue').click();
    const destination = page.locator('.ms-path');
    await destination.waitFor();
    const parent = await destination.getAttribute('title');
    assert.equal(parent.replace(/^\/private/, ''), join(tmp, 'Margin Projects').replace(/^\/private/, ''));
    assert.equal(await page.locator('#ms-name').inputValue(), 'python-practice');
    await button(page, 'Create project').click();
    await until(async () => p.locator('.tab.active').filter({ hasText: 'main.py' }).first().isVisible().catch(() => false), 'the first Python file', 25000);
    const coach = await tutor();
    await coach.locator('#first-step').waitFor();
    const programFile = join(parent, 'python-practice', 'main.py');
    assert.equal(await readFile(programFile, 'utf8'), 'name = "world"\nprint(f"Hello, {name}!")\n');
    await button(coach, 'Review folder').click();
    const restricted = p.locator('.workspace-trust-editor.untrusted');
    await restricted.waitFor();
    assert.equal(await p.locator('.part.panel .xterm:visible').count(), 0);
    await restricted.locator('.workspace-trust-limitations.trusted .monaco-button').getByText('Trust', { exact: true }).or(
      restricted.getByRole('button', { name: 'Trust', exact: true })
    ).first().click();
    await p.locator('.workspace-trust-editor.trusted').waitFor();
    await p.locator('.modal-editor-header .codicon-close:visible').first().click();
    await p.locator('.workspace-trust-editor').waitFor({ state: 'hidden' });
    const connected = await tutor();
    await button(connected, 'Run main.py').click();
    await connected.getByText('Run complete.').waitFor({ timeout: 15000 });
    await p.locator('.part.panel .xterm:visible').first().waitFor();
    await snap('first-run');
    await p.locator('.margin-bar-bell').click();
    await p.locator('.margin-inbox').waitFor();
    assert.equal(await p.locator('.margin-inbox').getByText('Running code is off').count(), 0);
    console.log('PASS factory first launch, project prompt, trusted local Python example and successful run');
    return;
  }
  if (mode === 'home' || mode === 'lesson') {
    const page = p.locator('.margin-start');
    const idea = page.locator('textarea');
    const entry = page.locator('#ms-name');
    const program = 'main.py';
    await page.waitFor();
    assert.equal(await page.evaluate(el => el.contains(document.elementFromPoint(10, innerHeight / 2))), true);
    await snap('start');
    assert.ok(await button(page, 'Continue').isDisabled());
    await button(page, 'Choose model').click();
    await p.locator('.quick-input-widget .monaco-list-row').filter({hasText:'Codex'}).first().click();
    const login = p.locator('dialog.margin-signin');
    await login.getByText('Continue with ChatGPT').waitFor();
    await snap('start-account', 'dialog.margin-signin');
    await centered(login);
    await press('Escape');
    await login.waitFor({ state: 'hidden' });
    await button(page, 'Recent projects').click();
    await p.locator('.quick-input-widget:visible').waitFor();
    await press('Escape');
    await page.waitFor();
    if (mode === 'home') {
      const chips = page.locator('.ms-example');
      const first = await chips.allTextContents();
      assert.equal(first.length, 3);
      await idea.fill('Save this draft');
      await button(page, 'More ideas').click();
      const second = await chips.allTextContents();
      assert.equal(new Set([...first, ...second]).size, 6);
      assert.equal(await idea.inputValue(), 'Save this draft');
      await chips.first().click();
      const website = (await chips.first().innerText()).trim().toLowerCase().replaceAll(' ', '-');
      await press('Enter');
      await entry.waitFor();
      assert.equal(await entry.inputValue(), website);
      assert.equal(await page.locator('#ms-language').inputValue(), 'html');
      assert.equal(await page.locator('.ms-file').innerText(), 'Starts with index.html');
      await button(page, 'Back').click();
      assert.match(await idea.inputValue(), /website/);
      assert.deepEqual(await chips.allTextContents(), second);
      await chips.nth(1).click();
      assert.match(await idea.inputValue(), /browser/);
      await button(page, 'Continue').click();
      await entry.waitFor();
      assert.equal(await page.locator('#ms-language').inputValue(), 'html');
      await button(page, 'Back').click();
      await chips.last().click();
      assert.match(await idea.inputValue(), /web app/);
      await snap('rotated-app');
      await idea.fill('Build a two-player tic-tac-toe game in Python.');
      assert.equal(await button(page, 'Build').getAttribute('aria-pressed'), 'true');
      await snap('idea');
    } else {
      await idea.fill('I want to learn Python from scratch.');
      assert.equal(await button(page, 'Tutor').getAttribute('aria-pressed'), 'true');
    }
    const goal = await idea.inputValue();
    for (const [w, h] of [[960, 620], [540, 490], [1440, 900]]) {
      await size(w, h);
      await noOverflow(page, 'Start at ' + w);
      if (w === 540) await snap('start-compact');
    }
    await idea.press('Enter');
    await entry.waitFor();
    await snap('choose');
    const folder = mode === 'home' ? 'tic-tac-toe' : 'python-practice';
    assert.equal(await entry.inputValue(), folder);
    let parent = await page.locator('.ms-path').getAttribute('title');
    assert.equal(parent.replace(/^\/private/, ''), join(tmp, 'Margin Projects').replace(/^\/private/, ''), 'write only in isolated test HOME');
    if (mode === 'lesson') {
      const picker = p.locator('.quick-input-widget input:visible').first();
      await button(page, 'Change…').click();
      await picker.waitFor();
      await press('Escape');
      await picker.waitFor({ state: 'hidden' });
      assert.equal(await page.locator('.ms-path').getAttribute('title'), parent);
      await button(page, 'Change…').click();
      await picker.fill(join(tmp, 'Practice') + '/');
      await wait(450);
      await picker.press('Enter');
      await picker.waitFor({ state: 'hidden' });
      await until(async () => (await page.locator('.ms-path').getAttribute('title')).endsWith('/Practice'), 'new parent folder');
      parent = await page.locator('.ms-path').getAttribute('title');
      assert.equal(parent.replace(/^\/private/, ''), join(tmp, 'Practice').replace(/^\/private/, ''));
    }
    await entry.fill('My new project');
    await page.locator('#ms-language').selectOption('javascript');
    await page.locator('.ms-file').getByText('Starts with main.js').waitFor();
    assert.equal(await entry.inputValue(), 'My new project');
    await page.locator('#ms-language').selectOption('python');
    await page.locator('.ms-file').getByText('Starts with main.py').waitFor();
    await size(540, 490);
    await noOverflow(page, 'Small project dialog');
    await snap('choose-compact');
    await size(1300, 785);
    await mkdir(join(parent, 'Already here'), { recursive: true });
    await writeFile(join(parent, 'Already here', program), 'keep me');
    await entry.fill('Already here');
    await button(page, 'Create project').click();
    await page.getByText(/already exists/).waitFor();
    assert.equal(await readFile(join(parent, 'Already here', program), 'utf8'), 'keep me');
    await entry.fill('../outside');
    await entry.press('Enter');
    await page.getByText(/leading dot/).waitFor();
    await entry.fill(folder);
    await button(page, 'Create project').click();
    await until(async () => p.locator('.tab.active').filter({ hasText: program }).first().isVisible().catch(() => false), 'new project file', 25000);
    const coach = await tutor();
    await coach.locator('#first-step').waitFor();
    assert.equal(await coach.locator('#starter-goal').innerText(), goal);
    assert.equal(await coach.locator(mode === 'home' ? '#chat-mode' : '#guide-mode').getAttribute('aria-pressed'), 'true');
    const sample = await readFile(join(parent, folder, program), 'utf8');
    assert.match(sample, mode === 'home' ? /player = "X"/ : /Hello/);
    const overlay = p.locator('.webview-overlay-content[data-view-type="margin.tutor"]:visible').first();
    await overlay.waitFor();
    const corners = await overlay.evaluate(el => {
      const style = getComputedStyle(el);
      const pane = getComputedStyle(document.querySelector('.part.auxiliarybar'));
      return [style.borderBottomLeftRadius, style.borderBottomRightRadius, pane.borderBottomLeftRadius];
    });
    assert.ok(parseFloat(corners[0]) > 0 && new Set(corners).size === 1, 'Tutor follows the rounded lower edge of its pane');
    await snap('opened');
    if (mode === 'lesson') {
      await button(coach, 'Review folder').click();
      await p.locator('.workspace-trust-editor.untrusted').waitFor();
      assert.equal(await p.locator('.part.panel .xterm:visible').count(), 0);
      await snap('restricted-run');
      await press('Escape');
      const close = p.locator('.modal-editor-header .codicon-close:visible').first();
      if (await close.isVisible()) await close.click();
      await p.locator('.workspace-trust-editor').waitFor({ state: 'hidden' });
      await p.locator('.margin-bar-bell').click();
      await p.locator('.margin-inbox').getByText('Running code is off').waitFor();
      await snap('restricted-alert', '.margin-inbox');
      await press('Escape');
    } else {
      await coach.locator('#starter-run').click();
      await p.locator('.part.panel .xterm:visible').first().waitFor();
      await coach.locator('#starter-run').filter({ hasText: 'Stop' }).waitFor();
      await snap('game-terminal');
      await coach.locator('#starter-run').click();
      await coach.getByText('Run stopped.').waitFor();
    }
    if (mode === 'lesson') {
      const lines = p.locator('.part.editor .monaco-editor .view-lines:visible').first();
      await lines.click({ position: { x: 30, y: 12 } });
      await press('Meta+ArrowRight');
      await p.keyboard.type('  # first edit');
      await press('Meta+s');
      await until(async () => (await readFile(join(parent, folder, program), 'utf8')).includes('# first edit'), 'first edit saved');
      await coach.locator('#first-step').waitFor();
      assert.equal(await coach.locator('#starter-goal').innerText(), goal);
    }
    await coach.locator('[data-command=dismissStarter]').first().click();
    await coach.locator('#first-step').waitFor({ state: 'hidden' });
    await p.locator('.margin-bar-home').click();
    await page.waitFor();
    await press('Escape');
    await page.waitFor({ state: 'hidden' });
    await p.locator('.tab.active').filter({ hasText: program }).waitFor();
    console.log('PASS new ' + mode + ' project, account dialog, template, collision handling, goal and first step');
    return;
  }
  await exerciseTools({ p, mode, until, snap, size, press, button, file, command, noOverflow, centered });
}

async function exerciseTools({ p, mode, until, snap, size, press, button, file, command, noOverflow, centered }) {
  const navbar = p.locator('.margin-bar-nav');
  const bell = p.locator('.margin-bar-bell');
  const feed = p.locator('.margin-inbox');
  const meters = p.locator('.margin-bar-vitals.shown');
  const bar = p.locator('.margin-bottom-bar');
  const timeline = async () => {
    const label = p.locator('.part.sidebar .pane-header').filter({ hasText: /timeline/i }).first();
    const outline = p.locator('.part.sidebar .pane-header').filter({ hasText: /outline/i }).first();
    await label.waitFor();
    await outline.waitFor();
    const side = await p.locator('.part.sidebar').boundingBox();
    const last = await label.boundingBox();
    const first = await outline.boundingBox();
    assert.ok(last.height >= 22 && first.height >= 22 && first.y + first.height <= last.y + 1, 'headers usable');
    assert.ok(last.y + last.height <= side.y + side.height - 4, 'Timeline above the clipped edge ' + JSON.stringify({ side, last }));
    await label.click();
    await label.click();
  };
  if (mode === 'notices') {
    const signin = p.locator('dialog.margin-signin');
    await p.locator('.margin-pill.offline').first().waitFor();
    await bell.click();
    await feed.getByText('ChatGPT is signed out').waitFor();
    await button(feed, 'Mark all read').click();
    assert.equal(await bell.locator('.margin-inbox-count').isVisible(), false);
    await button(feed, 'Sign in').click();
    await signin.waitFor();
    await centered(signin);
    await press('Escape');
    await signin.waitFor({ state: 'hidden' });
    await command('Margin: Run Current File');
    await until(async () => bell.evaluate(el => el.classList.contains('urgent')), 'new run alert', 22000);
    await bell.click();
    await feed.getByText(/practice.js couldn’t run/).waitFor();
    await feed.getByText(/Exit code 1/).waitFor();
    assert.equal(await feed.locator('.margin-inbox-row.unread').count(), 1);
    await snap('notices', '.margin-inbox');
    await button(feed, 'Show terminal').click();
    await p.locator('.part.panel .xterm:visible').first().waitFor();
    await writeFile(file, 'console.log("Now it works");\n');
    await until(() => p.locator('.part.editor .view-lines').first().innerText().then(text => text.includes('Now')), 'file refreshed');
    await command('Margin: Run Current File');
    await until(async () => !(await bell.evaluate(el => el.classList.contains('urgent'))), 'clear previous failure');
    await wait(1400);
    await bell.click();
    assert.doesNotMatch(await feed.innerText(), /couldn’t run/);
    await press('Escape');
    const row = p.locator('.explorer-folders-view .monaco-list-row').filter({ hasText: 'scores.ts' }).first();
    await row.click();
    await p.locator('.tab.active').filter({ hasText: 'scores.ts' }).waitFor();
    await writeFile(join(file, '..', 'scores.ts'), 'const score: number = ;\n');
    await until(async () => bell.evaluate(el => el.classList.contains('urgent')), 'TypeScript diagnostic', 26000);
    await bell.click();
    await feed.getByText('Code needs attention').waitFor();
    await snap('diagnostic', '.margin-inbox');
    await button(feed, 'Show problems').click();
    await p.locator('.markers-panel:visible').first().waitFor();
    await writeFile(join(file, '..', 'scores.ts'), 'const score: number = 42;\n');
    await until(async () => !(await bell.evaluate(el => el.classList.contains('urgent'))), 'diagnostic resolved');
    console.log('PASS sign-in route, mark read, real task failure, successful rerun, diagnostics and actions');
    return;
  }
  await meters.waitFor();
  await timeline();
  assert.deepEqual(await navbar.locator('button').evaluateAll(nodes => nodes.map(n => n.getAttribute('aria-label'))), ['Files','Find','Git','Run','Extensions','MCP']);
  await snap('editor');
  await button(navbar, 'MCP').click();
  await p.locator('.margin-mcp').waitFor();
  await snap('mcp', '.margin-mcp');
  await press('Escape');
  await p.locator('.margin-mcp').waitFor({ state: 'hidden' });
  if (mode === 'desktop') return;
  const edit = p.locator('dialog.margin-layout');
  const top = edit.locator('[data-edge=top]');
  const bottom = edit.locator('[data-edge=bottom]');
  const drag = async (tool, track) => {
    const a = await tool.boundingBox(), b = await track.boundingBox();
    await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await p.mouse.down();
    await p.mouse.move(b.x + b.width * .8, b.y + b.height / 2, { steps: 16 });
    await p.mouse.up();
  };
  await p.locator('.margin-bar-settings').click();
  await button(p.locator('.margin-settings'), 'Edit layout').click();
  await edit.waitFor();
  await wait(350);
  await centered(edit);
  await noOverflow(edit, 'Edit layout');
  await drag(top.locator('[data-tool=activity]'), bottom);
  await bottom.locator('[data-tool=activity]').waitFor();
  await top.locator('[data-tool=search]').click();
  await press('ArrowDown');
  await bottom.locator('[data-tool=search]').waitFor();
  await press('ArrowLeft');
  await snap('layout', 'dialog.margin-layout');
  await button(edit, 'Cancel').click();
  assert.equal(await bar.locator('button').count(), 0);
  await p.locator('.margin-bar-settings').click({ button: 'right' });
  await edit.waitFor();
  await wait(350);
  await drag(top.locator('[data-tool=search]'), bottom);
  await drag(top.locator('[data-tool=activity]'), bottom);
  await drag(top.locator('[data-tool=notifications]'), bottom);
  assert.equal(await bottom.locator('button').count(), 3);
  await button(edit, 'Done').click();
  await bar.locator('.margin-bar-search').waitFor();
  assert.ok(await bar.locator('.margin-bar-vitals').isVisible());
  for (const [w, h] of [[1440, 900], [900, 635], [540, 495]]) {
    await size(w, h);
    await timeline();
    const bb = await bar.boundingBox();
    const sb = await p.locator('.part.statusbar').boundingBox();
    assert.ok(Math.abs(bb.y + bb.height - h) < 2, 'bottom of dock');
    if (sb) assert.ok(sb.y + sb.height <= bb.y + 1, 'status bar remains above the dock');
    await noOverflow(bar, 'Bottom bar');
    await meters.click();
    const panel = p.locator('.margin-activity');
    await panel.waitFor();
    const activity = await panel.boundingBox();
    assert.ok(activity.y >= 0 && activity.y + activity.height <= bb.y + 10);
    if (w === 1440) await snap('bottom');
    await press('Escape');
    await bell.click();
    const inbox = await feed.boundingBox();
    assert.ok(inbox.y >= 0 && inbox.y + inbox.height <= bb.y + 10);
    await press('Escape');
  }
  await size(1220, 765);
  await bar.locator('.margin-bar-search').click();
  await p.locator('.quick-input-widget:visible').waitFor();
  await press('Escape');
  const loaded = p.waitForEvent('load', { timeout: 20000 });
  await command('Developer: Reload Window');
  await loaded;
  await until(async () => (await p.locator('.margin-bottom-bar .margin-bar-search').isVisible().catch(() => false)) &&
    (await p.locator('.margin-bottom-bar .margin-bar-vitals.shown').isVisible().catch(() => false)), 'restore custom layout', 24000);
  await wait(500);
  await bar.locator('.margin-bar-search').click({ button: 'right' });
  await edit.waitFor();
  for (const id of ['navigation', 'branch', 'terminal', 'tutor']) {
    await top.locator('[data-tool=' + id + ']').focus();
    await press('ArrowDown');
    await bottom.locator('[data-tool=' + id + ']').waitFor();
  }
  await button(edit, 'Done').click();
  await bar.locator('.margin-bar-nav').waitFor();
  for (const [w, h] of [[540, 495], [920, 700], [1440, 900]]) {
    await size(w, h);
    await noOverflow(bar, 'All toolbar controls docked at ' + w);
    const controls = await bar.locator('button:visible').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().toJSON()));
    assert.ok(controls.every(r => r.left >= 0 && r.right <= w + 1 && r.top >= h - 47 && r.bottom <= h + 1));
  }
  const git = await button(navbar, 'Git').boundingBox();
  const mcp = await button(navbar, 'MCP').boundingBox();
  await p.mouse.move(git.x + git.width / 2, git.y + git.height / 2);
  await p.mouse.down();
  await p.mouse.move(mcp.x + mcp.width / 2, mcp.y + mcp.height / 2, { steps: 12 });
  const preview = p.locator('.margin-bar-preview');
  await preview.getByText('Release for MCP').waitFor();
  const tip = await preview.boundingBox();
  assert.ok(tip.y + tip.height <= mcp.y, 'the bottom navigation hint should open above the bar');
  await p.mouse.up();
  await p.locator('.margin-mcp').waitFor();
  await press('Escape');
  await p.locator('.margin-mcp').waitFor({ state: 'hidden' });
  await snap('all-bottom');
  await bar.locator('.margin-bar-search').click({ button: 'right' });
  await edit.waitFor();
  await button(edit, 'Reset layout').click();
  await button(edit, 'Done').click();
  await bar.waitFor({ state: 'hidden' });
  await p.locator('.part.titlebar .margin-bar-search').waitFor();
  await timeline();
  console.log('PASS MCP navigation, Timeline, drag, keyboard, cancel, resize, real bottom bar, restore and reset');
}
