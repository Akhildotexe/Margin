import assert from 'node:assert/strict';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

export async function exerciseUI({ p, browser, output, mode, until, snap, size, launch, market, click, press, theme }) {
  const center = async el => { const b = await el.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const meters = p.locator('.margin-bar-vitals.shown');
  const popup = p.locator('.margin-activity');
  const tab = name => p.locator('.margin-bar-tab[aria-label="' + name + '"]');
  const day = theme === 'Margin Day';
  const prefix = day ? 'day-' : '';
  if (mode === 'history') {
    await meters.waitFor();
    await meters.click();
    await until(async () => await popup.locator('.margin-activity-history').first().locator('span').count() === 20, '20 active samples', 93000);
    await snap('readings', '.margin-activity');
    assert.equal(await popup.locator('.margin-activity-history').count(), 3);
    await wait(3400);
    assert.equal(await popup.locator('.margin-activity-history').first().locator('span').count(), 20);
    console.log('PASS latest 20 actual readings and rolling history cap');
    return;
  }
  if (mode === 'activity' || mode === 'slide') {
    await meters.waitFor();
    await snap(prefix + 'after-shell');
    await meters.click();
    await popup.waitFor();
    assert.match(await meters.getAttribute('aria-label'), /CPU \d+%.*Memory/);
    assert.equal(await popup.locator('.margin-activity-row').count(), 3);
    assert.match(await popup.innerText(), /GPU/);
    await until(() => popup.locator('.margin-activity-header').innerText().then(t => t.includes('readings')), 'history');
    await snap(prefix + 'activity', '.margin-activity');
    await press('Escape');
    await popup.waitFor({ state: 'hidden' });
    assert.ok(await meters.evaluate(el => el === el.ownerDocument.activeElement));
    await press('Space');
    await popup.waitFor();
    await p.mouse.click(245, 170);
    await popup.waitFor({ state: 'hidden' });
    if (mode === 'activity') {
      await meters.click();
      await popup.getByText('Open Process Explorer').click();
      await popup.waitFor({ state: 'hidden' });
      const other = await until(() => browser.contexts().flatMap(c => c.pages()).find(x => x !== p && !x.isClosed()), 'Process Explorer window');
      await until(async () => /Process Explorer|Process Name|CPU/i.test(await other.locator('body').innerText().catch(() => '')), 'Process Explorer content');
      const groups = other.locator('.margin-process-main');
      if (!process.env.MARGIN_BEFORE) {
        await groups.waitFor({ timeout: 6000 });
        await until(async () => (await groups.locator('.margin-process-gauge strong').first().innerText()).includes('%'), 'CPU sample');
        await until(async () => await groups.locator('.margin-process-line:not(.labels):visible').count() > 1, 'grouped processes');
        assert.equal(await groups.locator('.margin-process-gauge').count(), 3);
        assert.equal(await other.locator('.margin-process-tree').isVisible(), false);
      }
      await wait(400);
      await other.screenshot({ path: join(output, 'process.png') });
      if (!process.env.MARGIN_BEFORE) {
        await other.getByRole('button', { name: 'All processes' }).click();
        await other.locator('.margin-process-tree .monaco-list-row').first().waitFor({ timeout: 5000 });
        await other.screenshot({ path: join(output, 'process-detail.png') });
        await other.getByRole('button', { name: 'Overview' }).click();
        await groups.waitFor();
      }
      console.log('PASS live meters, history, keyboard, click away and Process Explorer');
      return;
    }
    await tab('Git').click();
    await until(async () => (await tab('Git').getAttribute('aria-pressed')) === 'true', 'Git selected');
    // macOS can drop native title bar capture mid-gesture. Force that path
    // even on machines where capture would otherwise survive until release.
    await tab('Git').evaluate(el => el.addEventListener('pointerdown', event => {
      el.addEventListener('pointermove', () => {
        if (el.hasPointerCapture(event.pointerId)) el.releasePointerCapture(event.pointerId);
      }, { once: true });
    }, { once: true }));
    await p.mouse.move(...await center(tab('Git')));
    await p.mouse.down();
    await wait(250);
    await p.mouse.move(...await center(tab('Run')), { steps: 10 });
    await tab('Run').and(p.locator('.preview')).waitFor();
    assert.equal(await tab('Git').getAttribute('aria-pressed'), 'true', 'the pane switched before release');
    await snap(prefix + 'slide');
    await p.mouse.up();
    await until(async () => (await tab('Run').getAttribute('aria-pressed')) === 'true', 'Run selected');
    await p.locator('.margin-bar-preview').waitFor({ state: 'hidden' });
    await p.mouse.move(...await center(tab('Run')));
    await p.mouse.down();
    await p.mouse.move(...await center(tab('Files')), { steps: 16 });
    await tab('Files').and(p.locator('.preview')).waitFor();
    await press('Escape');
    await p.mouse.up();
    assert.equal(await tab('Run').getAttribute('aria-pressed'), 'true', 'cancelling changed pane');
    await p.mouse.move(...await center(tab('Run')));
    await p.mouse.down();
    await p.mouse.move(400, 135);
    await p.mouse.up();
    assert.equal(await tab('Run').getAttribute('aria-pressed'), 'true', 'dragging out changed pane');
    // Also exercise the normal path with pointer capture. The next click should
    // still be independent after a fast slide and a hold on the active pane.
    for (const [from, to] of [['Run', 'Git'], ['Git', 'Run'], ['Run', 'Run']]) {
      await p.mouse.move(...await center(tab(from)));
      await p.mouse.down();
      if (from === to) await wait(245);
      await p.mouse.move(...await center(tab(to)), { steps: 6 });
      await tab(to).and(p.locator('.preview')).waitFor();
      await p.mouse.up();
      await until(async () => (await tab(to).getAttribute('aria-pressed')) === 'true', to + ' selected on release');
      await p.locator('.margin-bar-preview').waitFor({ state: 'hidden' });
    }
    await tab('Run').focus();
    await press('ArrowLeft');
    assert.ok(await tab('Git').evaluate(el => el === document.activeElement));
    await press('Home');
    await press('Enter');
    await until(async () => (await tab('Files').getAttribute('aria-pressed')) === 'true', 'Files selected via keyboard');
    await tab('Files').click();
    await until(async () => (await tab('Files').getAttribute('aria-pressed')) === 'false', 'fold active view');
    await tab('Files').click();
    await until(async () => (await tab('Files').getAttribute('aria-pressed')) === 'true', 'unfold active view');
    await p.locator('.margin-bar-settings').click();
    const settings = p.locator('.margin-settings');
    await settings.waitFor();
    await snap(prefix + 'after-settings', '.margin-settings');
    await settings.getByText('MCP servers', { exact: true }).click();
    await market.waitFor();
    await market.locator('.mm-card').first().waitFor();
    await snap(prefix + 'featured', '.margin-mcp');
    await click('Close MCP servers');
    await market.waitFor({ state: 'hidden' });
    console.log('PASS press, slide, release, Escape, drag out, keyboard, click to fold and Settings to MCP');
    return;
  }
  if (mode === 'responsive') {
    await until(async () => (await p.locator('.margin-bar-branch').textContent()).includes('teaching-notes'), 'long Git branch');
    const sizes = [[1600, 1000], [1440, 900], [1470, 900], [1360, 900], [1300, 810], [1295, 810], [1210, 800], [1190, 760], [1150, 745], [1110, 740], [1010, 720], [950, 700], [920, 680], [850, 660], [780, 650], [712, 550], [630, 500], [540, 490]];
    await meters.waitFor();
    for (const [w, h] of sizes) {
      await size(w, h);
      const data = await p.locator('.part.titlebar .margin-bar').evaluate(root => {
        const boxes = [...root.querySelectorAll('button')].filter(el => el.offsetWidth).map(el => {
          const { left, right } = el.getBoundingClientRect();
          return { label: el.getAttribute('aria-label'), left, right };
        });
        const bounds = root.getBoundingClientRect();
        return { width: bounds.width, collisions: boxes.filter(({ left, right }, i) => right > bounds.right + .5 || left < (boxes[i - 1]?.right ?? bounds.left) - .5) };
      });
      console.log('Bar', w, JSON.stringify(data));
      assert.deepEqual(data.collisions, [], 'overlapping or overflowing bar at ' + w);
      if (![1440, 950, 712, 630, 540].includes(w)) continue;
      assert.ok(await meters.isVisible());
      await meters.click();
      await popup.waitFor();
      const bounds = await popup.boundingBox();
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= w && bounds.y + bounds.height <= h);
      await press('Escape');
      await launch();
      await market.locator('.mm-card').first().waitFor();
      assert.ok(await market.evaluate(el => el.scrollWidth <= el.clientWidth && el.querySelector('.mm-body').scrollWidth <= el.querySelector('.mm-body').clientWidth));
      await snap(prefix + 'market-' + w, '.margin-mcp');
      await click('Add server');
      await click('Local command');
      assert.ok(await market.evaluate(el => el.scrollWidth <= el.clientWidth && el.querySelector('.mm-body').scrollWidth <= el.querySelector('.mm-body').clientWidth));
      await press('Escape');
      await press('Escape');
      await market.waitFor({ state: 'hidden' });
    }
    console.log('PASS toolbar, activity and marketplace widths');
    return;
  }
  if (mode === 'marks') {
    const note = p.locator('.margin-note.floating:visible').first();
    const cue = p.locator('.margin-mark-label:visible').first();
    const editor = p.locator('.monaco-editor .view-lines').first();
    await p.locator('.margin-pill.offline').first().waitFor({ state: 'attached', timeout: 18000 });
    await editor.click({ position: { x: 30, y: 12 } });
    await press('Meta+ArrowDown');
    const mark = async (name, kind, label) => {
      await note.waitFor();
      await p.locator('.margin-mark[data-kind="' + kind + '"]').first().waitFor({ state: 'attached' });
      await cue.waitFor();
      assert.equal(await cue.textContent(), label);
      assert.ok(await p.locator('.monaco-editor.focused').count(), 'cue stole editor focus');
      await wait(1000);
      const issue = await cue.evaluate(labelEl => {
        const rect = labelEl.getBoundingClientRect();
        const hits = [...labelEl.closest('.monaco-editor').querySelectorAll('.view-line > span > span,.margin-note-surface,.cursor')].some(el => {
          const other = el.getBoundingClientRect();
          return other.width && rect.left < other.right && rect.right > other.left && rect.top < other.bottom && rect.bottom > other.top;
        });
        return hits || !rect.width || rect.top < 0;
      });
      assert.equal(issue, false, 'cue hid text, caret or note');
      await snap(prefix + name, undefined, 0);
    };
    await p.keyboard.insertText('print()');
    await mark('type-here', 'insert', 'Type here');
    await press('ArrowLeft');
    await p.keyboard.insertText('total');
    await p.locator('.margin-mark').first().waitFor({ state: 'detached' });
    await press('Meta+ArrowRight');
    await press('Enter'); await press('Enter');
    await p.keyboard.insertText('if total = 45:');
    await mark('compare', 'replace', 'Use ==');
    assert.equal(await p.locator('.margin-mark[data-kind="keep"]').count(), 1);
    await press('Meta+Shift+ArrowLeft');
    await p.keyboard.insertText('if total == 45:');
    await p.locator('.margin-note.cleared:visible').waitFor();
    await until(async () => await p.locator('.margin-mark[data-kind="keep"]').count() === 1 && !await p.locator('.margin-mark[data-kind="replace"]').count(), 'old ring faded');
    await snap(prefix + 'cleared', undefined, 500);
    await press('Enter');
    await p.keyboard.insertText('total -= 10');
    await press('Enter');
    await mark('subtract', 'keep', 'Takes 10 off');
    await p.keyboard.insertText('total -= 5');
    await press('Enter');
    await wait(550);
    assert.equal(await p.locator('.margin-mark-label:visible').count(), 0, 'repeat concept should stay quiet');
    await press('Meta+a');
    await p.keyboard.insertText('print()');
    await mark('first-line', 'insert', 'Type here');
    await press('Meta+a'); await p.keyboard.insertText('# cleared');
    await p.locator('.margin-mark').first().waitFor({ state: 'detached' });
    await p.locator('.margin-bar-settings').click();
    const settings = p.locator('.margin-settings');
    await settings.getByRole('button', { name: 'Tutor', exact: true }).click();
    const toggle = settings.getByRole('switch', { name: 'Code marks', exact: true });
    await snap(prefix + 'marks-setting', '.margin-settings');
    await toggle.click();
    await until(() => toggle.getAttribute('aria-checked').then(value => value === 'false'), 'mark toggle');
    await press('Escape');
    await settings.waitFor({ state: 'hidden' });
    await editor.click({ position: { x: 30, y: 12 } });
    await press('Meta+a');
    await p.keyboard.insertText('print()');
    await note.waitFor();
    assert.equal(await p.locator('.margin-mark').count(), 0);
    console.log('PASS Python spot, circle, confirmation, subtraction cue, first line, no repeated nag and optional marks');
  }
}
