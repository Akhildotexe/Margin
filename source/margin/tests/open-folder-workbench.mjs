import assert from 'node:assert/strict';
import { basename, join } from 'node:path';
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';

export async function exerciseFolder({ browser, p, mode, output, until, snap, size, press, tmp, project }) {
  const page = p.locator('.margin-start');
  const picker = p.locator('.quick-input-widget input:visible').first();
  const newWindow = async () => until(() => browser.contexts().flatMap(context => context.pages())
    .find(other => other !== p && other.url().includes('workbench.html')), 'a new workbench window', 23000);
  if (mode === 'open-folder-recovery') {
    const cdp = await p.context().newCDPSession(p);
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Network.setBlockedURLs', { urls: ['*workbench.desktop.main.js*'] });
    await p.reload();
    const recovery = p.locator('#margin-startup-recovery');
    await recovery.waitFor({ timeout: 17000 });
    await snap('startup-recovery');
    await cdp.send('Network.setBlockedURLs', { urls: [] });
    await recovery.getByText('New window').click();
    const another = await newWindow();
    await another.locator('.margin-start').waitFor({ timeout: 22000 });
    assert.ok(await recovery.isVisible());
    await p.bringToFront();
    await Promise.all([p.waitForEvent('load'), recovery.getByText('Reload window').click()]);
    await page.waitFor({ timeout: 22000 });
    await recovery.waitFor({ state: 'detached' });
    console.log('PASS blocked workbench script, visible recovery, second window and successful retry');
    return;
  }
  const open = page.getByRole('button', { name: 'Open folder', exact: true });
  await page.waitFor();
  await open.click();
  await picker.waitFor();
  await press('Escape');
  await picker.waitFor({ state: 'hidden' });
  await page.waitFor();
  if (mode === 'open-folder-stall') {
    // Hold the real module request during a folder switch. A late success
    // must remove the recovery card without a second navigation or reload.
    await open.click();
    await picker.fill(project + '/');
    await wait(440);
    const cdp = await p.context().newCDPSession(p);
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    const pending = [];
    cdp.on('Fetch.requestPaused', e => pending.push(e.requestId));
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*workbench.desktop.main.js*' }] });
    try {
      await picker.press('Enter');
      await until(() => pending.length, 'delayed workbench module', 9000);
      const recovery = p.locator('#margin-startup-recovery');
      await recovery.getByText(/taking a while/).waitFor({timeout:18000});
      await snap('startup-slow');
      await cdp.send('Fetch.disable');
      await p.locator('.margin-bar-home').waitFor({timeout:22000});
      await p.locator('.margin-folder:visible').first().getByText('discount.py').waitFor();
      await recovery.waitFor({state:'detached'});
      await snap('startup-resumed');
    } finally {
      await cdp.detach().catch(() => {});
    }
    console.log('PASS slow folder opening shows recovery, resumes and clears without a reload');
    return;
  }
  if (mode === 'open-folder-window') {
    await page.locator('.ms-agents').click();
    await p.locator('.margin-agents [data-action="use-chatgpt"]').waitFor({ timeout: 18000 });
    await snap('start-usage');
    await press('Escape');
    await p.locator('.margin-agents').waitFor({ state: 'hidden' });
    await page.waitFor();
    const dir = join(tmp, 'Café #1 — A project with spaces (2026)');
    await mkdir(dir);
    await writeFile(join(dir, 'README.md'), '# Getting started\nWelcome.');
    await writeFile(join(dir, 'index.js'), 'console.log("Test");\n');
    await writeFile(join(dir, '.private.txt'), 'Do not list');
    await open.click();
    await picker.fill(dir + '/');
    await wait(600);
    await picker.press('Enter');
    const other = await newWindow();
    const landing = other.locator('.margin-folder:visible').first();
    await landing.waitFor({ timeout: 25000 });
    assert.equal((await landing.locator('h2').textContent()).normalize(), basename(dir));
    await landing.getByText('index.js').waitFor();
    await landing.getByText('README.md').waitFor();
    assert.doesNotMatch(await landing.innerText(), /private/);
    await landing.getByText('index.js').click();
    const editor = other.locator('.part.editor .monaco-editor:visible').first();
    await editor.waitFor();
    await until(async () => (await editor.innerText()).includes('console'), 'file in second window');
    assert.ok(await page.isVisible(), 'original window must remain available');
    // Use the workbench action so editor state is flushed in the normal shutdown lifecycle.
    await other.bringToFront();
    await other.locator('.margin-pill').first().waitFor({ state: 'attached', timeout: 21000 });
    await wait(900);
    await other.screenshot({ path: join(output, 'second-project.png') });
    const commands = other.locator('.quick-input-widget input:visible').first();
    for (let attempt = 0; attempt < 3; attempt++) {
      await editor.locator('.view-lines').first().click({ position: { x: 30, y: 10 } });
      await other.keyboard.press('Meta+Shift+p');
      await wait(320);
      if (!await commands.isVisible()) continue;
      await commands.fill('>Developer: Reload Window', {timeout:3000});
      break;
    }
    const reload = other.locator('.quick-input-widget .monaco-list-row').filter({ hasText: 'Developer: Reload Window' }).first();
    await reload.waitFor({ timeout: 5000 }).catch(async error => {
      console.error('Command palette:', (await other.locator('.monaco-workbench').first().innerText()).slice(0, 520));
      throw error;
    });
    await Promise.all([other.waitForEvent('load', { timeout: 25000 }), reload.click()]);
    await other.locator('.margin-bar-home').waitFor({timeout: 22000});
    await editor.waitFor({ timeout: 15000 }).catch(async error => {
      console.error('After reload:', (await other.locator('.monaco-workbench').first().innerText()).slice(0,380));
      throw error;
    });
    await until(async () => (await editor.innerText()).includes('console'), 'file restored after reload');
    console.log('PASS agents on start page, separate folder window, Unicode paths, entry files and restore');
    return;
  }
  const empty = join(tmp, 'My empty folder');
  await mkdir(empty);
  const folder = mode.includes('empty') ? empty : project;
  await open.click();
  await picker.waitFor();
  await picker.fill(folder + '/');
  await wait(440);
  const load = p.waitForEvent('load', {timeout:22000});
  await picker.press('Enter');
  await load;
  await p.locator('.margin-bar-home').waitFor({timeout:18000});
  const center = p.locator('.margin-folder:visible').first();
  await center.waitFor();
  assert.equal(await center.locator('h2').textContent(), basename(folder));
  assert.equal(await page.isVisible(), false);
  assert.equal(await p.locator('#margin-startup-recovery').count(), 0);
  const isEmpty = folder === empty;
  const fileName = isEmpty ? 'main.py' : 'discount.py';
  const shortcut = center.locator('.mf-list button').filter({ hasText: fileName });
  if (isEmpty) await center.getByText(/No visible files/).waitFor();
  else await shortcut.waitFor();
  await snap('opened-' + basename(folder).split(' ')[0]);
  if (!isEmpty) {
    const list = center.locator('.mf-list');
    await writeFile(join(folder, '.hidden.py'), '# hidden\n');
    await symlink(join(folder, '.hidden.py'), join(folder, 'linked.py'));
    await writeFile(join(folder, 'README.md'), '# New document\n');
    await list.getByText('README.md', { exact: true }).waitFor({ timeout: 11000 });
    assert.doesNotMatch(await list.innerText(), /hidden\.py|linked\.py/);
    await Promise.all(['README.md', 'linked.py', '.hidden.py'].map(name => rm(join(folder, name))));
    await list.getByText('README.md', { exact: true }).waitFor({ state: 'detached', timeout: 11000 });
  }
  await center.getByText('Find a file').click();
  await picker.waitFor();
  await press('Escape');
  await picker.waitFor({ state: 'hidden' });
  await center.getByText('New file').click();
  await picker.fill(isEmpty ? '../bad.py' : fileName);
  await p.getByText(isEmpty ? /without a slash/ : /name is taken/).first().waitFor();
  if (!isEmpty) {
    await press('Escape');
    await shortcut.click();
  } else {
    await picker.fill(fileName);
    await picker.press('Enter');
  }
  const editor = p.locator('.part.editor .monaco-editor:visible').first();
  await editor.waitFor();
  if (isEmpty) {
    await p.keyboard.insertText('print("hello")');
    await press('Meta+s');
    await until(async () => (await readFile(join(folder, fileName), 'utf8')).includes('hello'), 'file saved');
  } else {
    await until(async () => (await editor.innerText()).includes('discount'), 'file content');
    assert.match(await readFile(join(folder, fileName), 'utf8'), /Apply a discount/);
  }
  await snap('editing-' + fileName);
  await press('Meta+w');
  await shortcut.waitFor();
  await size(960, 600);
  await snap('narrow-' + fileName);
  await center.locator('.mf-switch').click();
  await picker.waitFor();
  const other = isEmpty ? project : empty;
  await picker.fill(other + '/');
  await wait(500);
  await Promise.all([p.waitForEvent('load', {timeout:22000}), picker.press('Enter')]);
  await center.waitFor({ timeout: 20000 });
  assert.equal(await center.locator('h2').textContent(), basename(other));
  if (isEmpty) await center.getByText('discount.py').waitFor();
  else await center.getByText(/No visible files/).waitFor();
  console.log('PASS picker, cancel, open, file search, safe creation, editing, close, resize and folder switch');
}
