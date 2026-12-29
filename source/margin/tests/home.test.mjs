import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, readdir, rm, symlink } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { planProject, writeProject, invalidWindowsName } from '../../code-oss/extensions/margin-tutor/src/starter.ts';
import { toolbarItems, toolbarState, placeTool } from '../../code-oss/src/vs/workbench/contrib/margin/browser/marginToolbarState.ts';
import { groupProcesses } from '../../code-oss/src/vs/workbench/contrib/margin/browser/marginActivity.ts';

test('an invalid or older layout is repaired without losing or repeating a control', () => {
  assert.deepEqual(toolbarState({ top: 'activity', bottom: null }), { top: [...toolbarItems], bottom: [] });
  const restored = toolbarState({ top: ['search', 'search', 'unknown'], bottom: ['activity', 'notifications', 'search', null] });
  assert.deepEqual(restored.bottom, ['activity', 'notifications']);
  assert.equal(restored.top[0], 'search');
  assert.deepEqual([...restored.top, ...restored.bottom].sort(), [...toolbarItems].sort());
  assert.deepEqual(toolbarState(restored), restored);
});

test('moving all controls to the bottom, reordering and cancelling preserve independent drafts', () => {
  const before = toolbarState();
  let draft = before;
  for (const item of toolbarItems) draft = placeTool(draft, item, 'bottom', 100);
  assert.deepEqual(draft, { top: [], bottom: [...toolbarItems] });
  draft = placeTool(draft, 'notifications', 'bottom', -1);
  assert.equal(draft.bottom[0], 'notifications');
  draft = placeTool(draft, 'search', 'top', 0);
  assert.deepEqual(draft.top, ['search']);
  assert.deepEqual(toolbarState(draft), draft);
  assert.deepEqual(before, toolbarState());
});

test('process groups use friendly service names, count each PID once and include child usage', () => {
  const root = { pid: 1, name: 'Margin', mem: 32, load: 2, children: [
    { pid: 2, name: 'unknown', mem: 22, load: 3, children: [{ pid: 3, name: 'node', mem: 28, load: 5 }] },
    { pid: 4, name: 'gpu-process', mem: 15, load: 5 },
    { pid: 5, name: 'ptyHost', mem: Number.NaN, load: -7 },
    { pid: 6, name: 'renderer', mem: 350, load: 1 },
    { pid: 3, name: 'node', mem: 28, load: 5 },
  ] };
  root.children[0].children[0].children = [root];
  const result = groupProcesses(root, new Map([[2, 'extensionHost [1]']]));
  assert.deepEqual(result.get('extensions'), { count: 2, bytes: 50, cpu: 8 });
  assert.deepEqual(result.get('terminals'), { count: 1, bytes: 0, cpu: 0 });
  assert.equal(result.get('services').count, 1);
  assert.equal(result.get('graphics').bytes, 15);
  assert.equal(result.get('windows').cpu, 1);
  assert.equal([...result.values()].reduce((a, b) => a + b.count, 0), 6);
});

test('plain language maps to specific starter files with an explicit language override', () => {
  for (const [idea, name] of [['I want to learn Python', 'main.py'], ['Build a simple website', 'index.html'],
    ['try Javascript', 'main.js'], ['Node.js', 'main.js'], ['TypeScript', 'main.ts'], ['C++', 'main.cpp'], ['Learn C', 'main.c'],
    ['using Go', 'main.go'], ['Go', 'main.go'], ['C', 'main.c'], ['Java', 'Main.java'], ['Swift', 'main.swift'], ['Ruby', 'main.rb'], ['rust', 'main.rs']]) {
    assert.equal(planProject(idea, 'tutor').file, name);
  }
  assert.equal(planProject('tic tac toe', 'build').folder, 'tic-tac-toe');
  assert.doesNotMatch(planProject('TypeScript', 'tutor').code, /const name\b/);
  for (const language of ['python', 'javascript', 'typescript']) {
    assert.doesNotMatch(planProject('tic tac toe', 'build', language).code, /[^\x00-\x7F]/);
  }
  assert.equal(planProject('I want to learn with a game', 'tutor').folder, 'guess-the-number');
  assert.equal(planProject('a website', 'build', 'typescript').file, 'main.ts');
  assert.equal(planProject('a website', 'build', '__proto__').file, 'index.html');
  assert.throws(() => planProject(' ', 'build'));
  assert.throws(() => planProject('hello', 'invalid'));
});

test('tutor mode supplies a smaller first exercise and keeps arbitrary text out of the starter', () => {
  const goal = 'Make tic-tac-toe in Python. Print "secret test input".';
  const tutor = planProject(goal, 'tutor');
  assert.equal(tutor.goal, goal);
  assert.doesNotMatch(tutor.code, /secret test input|input\(/);
  assert.match(tutor.next, /cells\[4\]/);
  assert.match(planProject(goal, 'build').code, /input\(/);
  assert.match(planProject('build a website', 'build').code, /Switch theme/);
  assert.doesNotMatch(planProject('learn HTML', 'tutor').code, /<script>/);
});

test('project creation refuses traversal, symlinks and collisions, including two simultaneous requests', async t => {
  const root = await mkdtemp(join(tmpdir(), 'margin-starter-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const plan = planProject('learn Python', 'tutor');
  for (const name of [' ', '.', '..', '.hidden', 'a:b', 'one/two', 'one\\two', '../other', 'bad\nname', 'x'.repeat(81)]) {
    await assert.rejects(writeProject(root, name, plan), /folder name/);
  }
  assert.deepEqual(await readdir(root), []);
  const attempts = await Promise.allSettled([writeProject(root, 'Hello there', plan), writeProject(root, 'Hello there', plan)]);
  assert.equal(attempts.filter(x => x.status === 'fulfilled').length, 1);
  const existing = join(root, 'Hello there');
  await symlink(existing, join(root, 'alias'), 'dir');
  await assert.rejects(writeProject(root, 'alias', planProject('website', 'build')), /already exists/);
  await assert.rejects(writeProject(root, 'Hello there', planProject('game', 'build')), /already exists/);
  assert.deepEqual(await readdir(existing), ['main.py']);
  assert.equal(await readFile(join(existing, 'main.py'), 'utf8'), plan.code);
});

for (const language of ['python', 'javascript', 'typescript']) {
  test(language + ' starter runs, accepts corrections, wins in either direction and recognizes a draw', async t => {
    const root = await mkdtemp(join(tmpdir(), 'margin-game-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const plan = planProject('tic-tac-toe', 'build', language);
    const folder = await writeProject(root, 'Play here', plan);
    const run = input => {
      const runner = language === 'python' ? (process.platform === 'win32' ? 'python' : 'python3') : process.execPath;
      const args = language === 'typescript' ? ['--experimental-strip-types', plan.file] : [plan.file];
      const child = spawnSync(runner, args, { cwd: folder, encoding: 'utf8', input, timeout: 5000 });
      assert.equal(child.status, 0, child.stderr);
      return child.stdout.trim().split('\n').at(-1);
    };
    assert.equal(run('q\n1\n1\n4\n2\n5\n3\n'), 'X wins!');
    assert.equal(run('2\n1\n3\n5\n4\n9\n'), 'O wins!');
    assert.equal(run('1\n2\n3\n5\n4\n6\n8\n7\n9\n'), "It's a draw!");
  });
}

test('Windows rejects device aliases and unsupported folder characters', () => {
  for (const name of ['CON', 'nul.txt', 'COM1', 'LPT2.txt', 'notes.', 'game?', 'my*file', 'a<b']) assert.ok(invalidWindowsName(name), name);
  for (const name of ['COM10', 'Café', "James’ app", 'My app & friends']) assert.ok(!invalidWindowsName(name), name);
});
