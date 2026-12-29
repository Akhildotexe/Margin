import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveAction, liveKey, liveDelay } from '../../code-oss/extensions/margin-tutor/src/live.ts';
const context = { live: true, focused: true, connected: true, goal: 'Learn loops', busy: false, uri: 'file:///main.ts', version: 2, code: 'total += score', diagnostics: '' };
const lesson = { uri: context.uri, code: 'console.log(score)', index: 0, target: 'code', check: 'edit' };
test('a goal starts live review without a chat or a lesson button', () => assert.equal(liveAction(context), 'review'));
test('only genuine source changes trigger an automatic guided-step check', () => {
  assert.equal(liveAction({ ...context, lesson }), 'check');
  assert.equal(liveAction({ ...context, lesson: { ...lesson, code: context.code } }), undefined);
});
test('pause, lost focus, no subscription, no goal and active requests suppress automatic work', () => {
  for (const override of [{ live: false }, { focused: false }, { connected: false }, { goal: ' ' }, { busy: true }, { uri: '' }]) {
    assert.equal(liveAction({ ...context, ...override }), undefined);
  }
});
test('another file and editor tours never auto-check or auto-click', () => {
  assert.equal(liveAction({ ...context, lesson: { ...lesson, uri: 'file:///other.ts' } }), undefined);
  assert.equal(liveAction({ ...context, lesson: { ...lesson, target: 'terminal', check: 'click' } }), undefined);
});
test('run steps require finished evidence from exactly this file and version', () => {
  const runLesson = { ...lesson, check: 'run' };
  for (const run of [undefined, { uri: context.uri, documentVersion: 2 }, { uri: context.uri, documentVersion: 1, finishedAt: 'now' }, { uri: 'file:///other.ts', documentVersion: 2, finishedAt: 'now' }]) {
    assert.equal(liveAction({ ...context, lesson: runLesson, run }), undefined);
  }
  assert.equal(liveAction({ ...context, lesson: runLesson, run: { uri: context.uri, documentVersion: 2, finishedAt: 'now' } }), 'check');
});
test('deduplication changes only with meaningful source, diagnostic, goal, step or run context', () => {
  assert.equal(liveKey(context), liveKey({ ...context, busy: true, focused: false }));
  for (const override of [{ version: 3 }, { diagnostics: 'Error' }, { goal: 'Learn files' }, { lesson }, { run: { finishedAt: 'new' } }]) {
    assert.notEqual(liveKey(context), liveKey({ ...context, ...override }));
  }
});
test('typing pauses and the request cooldown are both respected', () => {
  assert.equal(liveDelay(4, 10000, 11000), 7000);
  assert.equal(liveDelay(4, 10000, 20000), 4000);
  assert.equal(liveDelay(0, 0, 10000), 400);
  assert.equal(liveDelay(1.2, 0, 10000), 1200);
  assert.equal(liveDelay(1.2, 10000, 11000, true), 2000);
  assert.equal(liveDelay(1.2, 0, 10000, true, true), 2500);
  assert.equal(liveDelay(12, 10000, 11000, true, true), 12000);
});
test('empty files and sources beyond the snapshot limit are never sent automatically', () => {
  for (const code of ['', '  \n', 'a'.repeat(90001)]) assert.equal(liveAction({ ...context, code }), undefined);
});
