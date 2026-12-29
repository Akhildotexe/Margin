import assert from 'node:assert/strict';
import { test } from 'node:test';
import { projectIdeas } from '../../code-oss/src/vs/workbench/contrib/margin/browser/marginIdeas.ts';
import { planProject } from '../../code-oss/extensions/margin-tutor/src/starter.ts';

test('three new ideas per visit, including across the cycle boundary', () => {
  const rows = Array.from({ length:61 }, (_, i) => projectIdeas(i).map(item => item.label));
  assert.deepEqual(rows[60], rows[0]);
  assert.equal(new Set(rows.map(row => row.join('|'))).size, 60);
  assert.equal(new Set(rows.flat()).size, 15);
  for (let i = 1; i < rows.length; i++) assert.equal(new Set([...rows[i-1], ...rows[i]]).size, 6);
});

test('each prompt has its own runnable web starter, safe tutor exercise and language override', () => {
  const ideas = new Set(Array.from({length:6}, (_, i) => projectIdeas(i)).flat());
  const folders = new Set();
  for (const {prompt} of ideas) {
    const plan = planProject(prompt + ' <script>unsafe()</script>', 'build');
    assert.equal(plan.file, 'index.html');
    assert.doesNotMatch(plan.code, /unsafe|Hello, world|My corner of the web/);
    assert.match(plan.code, /<script>[\s\S]+<\/script>/);
    folders.add(plan.folder);
    const exercise = planProject(prompt, 'tutor');
    assert.equal(exercise.folder, plan.folder);
    assert.ok(exercise.code.length < plan.code.length);
    assert.equal(planProject(prompt, 'build', 'python').file, 'main.py');
  }
  assert.equal(folders.size, 15);
});
