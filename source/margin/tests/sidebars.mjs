import assert from 'node:assert/strict';

export async function exerciseSidebars({ p, mode, until, snap, size }) {
  const tutor = await until(async () => {
    for (const frame of p.frames()) {
      if (await frame.locator('#ask-input').count().catch(() => 0)) return frame;
    }
  }, 'Tutor');
  const el = selector => tutor.locator(selector);
  await el('#model-label').filter({ hasText: 'Choose model' }).waitFor();
  await snap('tutor', '.part.auxiliarybar');
  await snap('files', '.part.sidebar');
  if (mode === 'sides-before') return;
  const file = p.locator('.explorer-folders-view .monaco-list-row').filter({ hasText: 'scores.ts' }).first();
  assert.equal((await file.boundingBox()).height, 30);
  await file.click();
  await p.locator('.tab.active').filter({ hasText: 'scores.ts' }).waitFor();
  assert.equal(await el('#goal-form').isVisible(), false);
  assert.equal(await el('#scroll-area').evaluate(e => e.scrollHeight > e.clientHeight + 1), false);
  const draft = 'How do I average the scores?';
  await el('#ask-input').fill(draft);
  await el('#chat-mode').click();
  assert.equal(await el('#ask-input').inputValue(), draft);
  await el('#ask-input').press('Enter');
  const choices = p.locator('.quick-input-widget .monaco-list-row');
  await choices.filter({ hasText: 'Claude Code' }).first().waitFor();
  assert.match(await choices.first().innerText(), /Codex[\s\S]*Sign in with ChatGPT/);
  assert.equal(await choices.filter({ hasText: 'Selected ·' }).count(), 0);
  await choices.filter({ hasText: 'Codex' }).first().click();
  const account = p.locator('dialog.margin-signin');
  await account.getByRole('button', { name: 'Continue with ChatGPT' }).waitFor();
  await snap('signin', 'dialog.margin-signin');
  await p.keyboard.press('Escape');
  await account.waitFor({ state: 'hidden' });
  assert.equal(await el('#settings').isVisible(), false);
  assert.equal(await el('#ask-input').inputValue(), draft);
  await el('#guide-mode').click();
  assert.equal(await el('#ask-input').inputValue(), draft);
  await el('#live').click();
  await el('#live[aria-pressed=false]').waitFor();
  await el('#live').click();
  await el('#live[aria-pressed=true]').waitFor();
  await el('#edit-goal').click();
  await el('#goal-input').fill('Learn how to calculate an average.');
  await el('#goal-form button[type=submit]').click();
  await el('#goal-text').filter({ hasText: 'Learn how' }).waitFor();
  await el('#edit-goal').click();
  await el('#goal-input').fill('Uncommitted change');
  await el('#cancel-goal').click();
  assert.equal(await el('#goal-text').innerText(), 'Learn how to calculate an average.');
  await el('#more summary').click();
  await el('[data-command=tour]').waitFor();
  await snap('tools', '.part.auxiliarybar');
  // Element screenshots can restore the physical device scale on Retina displays.
  // Settle on the test viewport before measuring and dragging the actual divider.
  await p.bringToFront();
  await size(1440, 900);
  const right = await p.locator('.part.auxiliarybar').boundingBox();
  const editor = await p.locator('.part.editor').first().boundingBox();
  const edge = { ...right, x: (editor.x + editor.width + right.x) / 2 };
  assert.ok(await p.evaluate(({x,y}) => document.elementFromPoint(x, y + 180)?.matches('.monaco-sash.vertical'), edge));
  await p.mouse.move(edge.x, edge.y + 180);
  await p.mouse.down();
  await p.mouse.move(edge.x + 82, edge.y + 180, { steps: 10 });
  await p.mouse.up();
  await until(async () => (await p.locator('.part.auxiliarybar').boundingBox()).width < edge.width - 20, 'narrow Tutor');
  await snap('narrow', '.part.auxiliarybar');
  await size(1024, 520);
  await el('[data-command=openFolder]').scrollIntoViewIfNeeded();
  await snap('short', '.part.auxiliarybar');
  assert.equal(await el('body').evaluate(e => e.scrollWidth > e.clientWidth + 1), false);
  console.log('PASS sidebar row hit area, draft, settings, live toggle, goal, overflow and tools');
}

export async function exerciseNavigation({ p, snap, press }) {
  const tab = name => p.locator('.margin-bar-tab[aria-label="' + name + '"]').click();
  const row = (scope, text) => p.locator('.part.sidebar ' + scope + ' .monaco-list-row').filter({ hasText: text }).first();
  const check = async item => {
    await item.waitFor();
    assert.equal((await item.boundingBox()).height, 30);
  };
  await tab('Find');
  const input = p.locator('.search-view .search-widget textarea.input:visible').first();
  await input.fill('discount');
  await input.press('Enter');
  const match = row('.search-view', 'Apply a discount');
  await check(match);
  await snap('find', '.part.sidebar');
  await match.click();
  await tab('Git');
  await check(row('.scm-view', 'discount.py'));
  await snap('git', '.part.sidebar');
  await tab('Files');
  await row('.explorer-folders-view', 'scores.ts').click();
  await p.locator('.tab.active').filter({ hasText: 'scores.ts' }).waitFor();
  await p.locator('.part.editor .monaco-editor .view-line:visible').first().click();
  await press('F9');
  await tab('Run');
  const breakpoint = row('.debug-pane', 'scores.ts');
  await check(breakpoint);
  const checkbox = await breakpoint.locator('.monaco-checkbox').boundingBox();
  const name = await breakpoint.locator('.name').boundingBox();
  assert.ok(name.width > 40 && name.x >= checkbox.x + checkbox.width, 'breakpoint has a readable filename');
  assert.ok(Math.abs((name.y + name.height / 2) - (checkbox.y + checkbox.height / 2)) < 3, 'checkbox and file share a row');
  await snap('run', '.part.sidebar');
  console.log('PASS search results, Git resources and breakpoints use full navigation rows');
}
