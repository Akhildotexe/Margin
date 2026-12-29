import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { projectIdeas } from '../../code-oss/src/vs/workbench/contrib/margin/browser/marginIdeas.ts';
import { planProject, writeProject } from '../../code-oss/extensions/margin-tutor/src/starter.ts';

const browser = await chromium.launch({ channel:'chrome' });
const home = await mkdtemp(join(tmpdir(), 'margin-ideas-'));
try {
  const page = await browser.newPage({viewport: {width:390, height:844}});
  page.setDefaultTimeout(3000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const click = name => page.getByRole('button', {name, exact:true}).first().click();
  const text = selector => page.locator(selector).innerText();
  const ideas = new Set(Array.from({length:6}, (_, i) => projectIdeas(i)).flat());
  for (const {prompt} of ideas) {
    const plan = planProject(prompt, 'build');
    const dir = await writeProject(home, plan.folder, plan);
    await page.goto(pathToFileURL(join(dir, plan.file)).href);
    assert.deepEqual(errors, []);
    switch (plan.folder) {
      case 'interactive-portfolio':
        await page.selectOption('#filter', 'Design');
        assert.equal(await page.locator('article').count(), 2);
        await page.locator('summary').first().click();
        assert.ok(await page.locator('details p').first().isVisible());
        break;
      case 'festival-website': case 'city-explorer':
        await page.selectOption('#filter', { index:2 });
        await click('Add to list');
        const pick = await text('#saved');
        await page.reload();
        assert.equal(await text('#saved'), pick);
        await click('Remove');
        break;
      case 'sneaker-studio':
        await page.fill('#paint', '#123456');
        assert.equal(await page.getAttribute('#upper','fill'), '#123456');
        break;
      case 'arcade-racer': case 'space-survival':
        // Keep the first obstacle in the right lane so the test can't lose before scoring.
        await page.evaluate(() => { Math.random = () => .9; });
        await click('Start');
        await page.keyboard.press('ArrowLeft');
        await page.waitForFunction(() => document.querySelector('#score').textContent.match(/[1-9]/), undefined, {timeout:5500});
        break;
      case 'dungeon-adventure':
        for (const step of 'DDRRRUURRRDDLDDRDDR') await page.keyboard.press('Arrow' + ({D:'Down',U:'Up',R:'Right',L:'Left'})[step]);
        assert.match(await text('#status'), /escaped/);
        break;
      case 'planet-simulator':
        await click('Next day');
        assert.match(await text('#stats'), /Day 2/);
        break;
      case 'color-puzzle':
        await click(await text('#board span:first-child') === '1' ? '2' : '1');
        assert.match(await text('#status'), /15 moves/);
        break;
      case 'habit-tracker':
        await page.locator('#habits button').first().click();
        await page.reload();
        assert.match(await text('#habits'), /1\/7/);
        break;
      case 'project-planner':
        await click('Move on');
        assert.match(await text('#board section:nth-child(2)'), /Sketch/);
        break;
      case 'budget-dashboard':
        await page.fill('#amount','45.52');
        await click('Add expense');
        assert.match(await text('#balance'), /954.48/);
        break;
      case 'workout-timer':
        await page.fill('#work','1');
        await page.fill('#rounds','1');
        // Keep the first obstacle in the right lane so the test can't lose before scoring.
        await page.evaluate(() => { Math.random = () => .9; });
        await click('Start');
        await page.getByText('Workout complete').waitFor();
        break;
      case 'flashcard':
        await click('Reveal answer');
        assert.match(await text('#card'), /layout/);
        await click('Got it');
        assert.match(await text('#progress'), /1 of 1/);
        break;
      case 'palette-generator': {
        const code = await page.locator('input').first().inputValue();
        await click('Lock');
        await click('Generate palette');
        assert.equal(await page.locator('input').first().inputValue(), code);
        break;
      }
      default: throw new Error('Untested project ' + plan.folder);
    }
    assert.deepEqual(errors, []);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), plan.folder);
    console.log('PASS',plan.folder);
  }
} finally {
  await browser.close();
  await rm(home, { recursive:true, force:true });
}
