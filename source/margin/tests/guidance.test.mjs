import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contextFor, promptFor } from '../harness/prompts.cjs';
import { parseGuidance, anchorStep, quoteShell, codeText } from '../../code-oss/extensions/margin-tutor/src/guidance.ts';
const step = { title: 'Count each line', explanation: 'A file iterator yields lines.', action: 'Add to the counter inside the loop.', target: 'code', line: 2, endLine: 2, quote: 'for line in file:', check: 'edit' };
test('Margo is the helper across tutor modes without rewriting provider names in user content', () => {
  for (const format of ['chat', 'guidance', 'complete']) {
    assert.match(promptFor({ format }), /^You are Margo,/);
  }
  const question = 'What is the difference between Claude and ChatGPT?';
  assert.equal(contextFor({ kind: 'chat', question }).question, question);
});
test('chat without an editor does not invent a source line or lose the question', () => {
  const message = contextFor({kind:'chat', question:'How does an else branch work?'});
  assert.equal(message.codeWithLineNumbers, '');
  assert.equal(message.activeFile, undefined);
  assert.equal(message.question, 'How does an else branch work?');
  assert.equal(contextFor({kind:'chat',code:''}).codeWithLineNumbers, '1: ');
});
test('an excerpt preserves its original line numbers, column and cursor', () => {
  const excerpt = {startLine:11998, startColumn:45, cursorLine:12000};
  const data = contextFor({kind:'chat', filename:'big.py', code:'partial line\nelse:\n    print(42)', excerpt});
  assert.equal(data.codeWithLineNumbers, '11998: partial line\n11999: else:\n12000:     print(42)');
  assert.deepEqual(data.excerpt, excerpt);
  assert.equal(data.activeFile, 'big.py');
});
test('accepts fenced model JSON and preserves a grounded line', () => {
  const parsed = parseGuidance('```json\n' + JSON.stringify({ steps: [step] }) + '\n```');
  assert.equal(anchorStep(parsed.steps[0], 'with open(path) as file:\n    for line in file:\n        pass').line, 2);
});
test('relocates a unique quote after lines are inserted', () => {
  assert.equal(anchorStep(step, '# A new comment\nwith open(path) as file:\n    for line in file:\n        pass').line, 3);
});
test('refuses missing and ambiguous targets instead of pointing at invented code', () => {
  assert.equal(anchorStep(step, 'print("hello")'), undefined);
  assert.equal(anchorStep({ ...step, line: 99 }, 'for line in file:\n    pass\nfor line in file:\n    pass'), undefined);
  assert.equal(anchorStep({ ...step, quote: '' }, 'anything'), undefined);
});
test('rejects tool commands and unsupported targets from model data', () => {
  assert.throws(() => parseGuidance(JSON.stringify({ steps: [{ ...step, target: 'shell' }] })));
  assert.throws(() => parseGuidance('{"steps":[null]}'));
  assert.throws(() => parseGuidance('[]'));
});
test('does not coerce truthy strings into a passed check; bounds content and number of steps', () => {
  const result = parseGuidance(JSON.stringify({ completed: 'true', steps: Array.from({ length: 10 }, () => ({ ...step, title: 'x'.repeat(400) })) }));
  assert.equal(result.completed, false); assert.equal(result.steps.length, 6); assert.equal(result.steps[0].title.length, 120);
});
test('shell escaping keeps metacharacters and quotes literal', () => {
  assert.equal(quoteShell("a'b$(secret).ts"), "'a'\\''b$(secret).ts'");
});
test('the answer travels as bounded plain code: fences stripped, never executed, at most six lines', () => {
  const parsed = parseGuidance(JSON.stringify({ steps: [{ ...step, code: '```python\nresult = userinput + "nice "\nprint(result)\n```' }] }));
  assert.equal(parsed.steps[0].code, 'result = userinput + "nice "\nprint(result)');
  const long = parseGuidance(JSON.stringify({ steps: [{ ...step, code: Array.from({ length: 12 }, (_, i) => 'line ' + i).join('\n') }] }));
  assert.equal(long.steps[0].code.split('\n').length, 6);
  assert.equal(parseGuidance(JSON.stringify({ steps: [{ ...step, code: 42 }] })).steps[0].code, '');
  assert.equal(codeText('x'.repeat(900)).length, 400);
});
test('editor-task steps point at real controls by id or visible name and never carry code', () => {
  const parsed = parseGuidance(JSON.stringify({ steps: [
    { ...step, target: 'manage', line: 0, endLine: 0, quote: '', code: '' },
    { ...step, target: 'ui', label: '  Files: Auto Save ', line: 0, endLine: 0, quote: '' },
    { ...step, target: 'commandCenter', line: 0, endLine: 0, quote: '' }
  ] }));
  assert.deepEqual(parsed.steps.map(s => [s.target, s.check, s.label]), [['manage', 'click', ''], ['ui', 'click', 'Files: Auto Save'], ['commandCenter', 'click', '']]);
  assert.equal(anchorStep(parsed.steps[1], 'anything').target, 'ui');
  assert.throws(() => parseGuidance(JSON.stringify({ steps: [{ ...step, target: 'menuBar' }] })));
});
