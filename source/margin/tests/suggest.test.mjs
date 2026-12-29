import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchStep, stepCompletion, cleanCompletion } from '../../code-oss/extensions/margin-tutor/src/suggest.ts';

test('an empty line beside the step offers the whole answer with the line’s own indentation', () => {
  assert.equal(stepCompletion('total += score;', 7, 7, '    ', 4), 'total += score;');
  assert.equal(stepCompletion('if x:\n    print(x)', 3, 4, '  ', 2), 'if x:\n      print(x)');
});
test('a partly typed answer is completed, a finished or different line is left alone', () => {
  assert.equal(stepCompletion('total += score;', 7, 7, '    tot', 7), 'al += score;');
  assert.equal(stepCompletion('total += score;', 7, 7, '    total += score;', 19), undefined);
  assert.equal(stepCompletion('total += score;', 7, 7, '    console.log(score);', 23), undefined);
});
test('once the step’s line holds the answer, neighbouring lines get no ghost text', () => {
  assert.equal(stepCompletion('total += score;', 7, 8, '    ', 4, '    total += score;'), undefined);
  assert.equal(stepCompletion('total += score;', 7, 8, '    ', 4, '    console.log(score);'), 'total += score;');
  assert.equal(stepCompletion('total += score;', 7, 7, '    ', 4, '    '), 'total += score;');
});
test('ghost text never appears far from the step, mid-line, or without code', () => {
  assert.equal(stepCompletion('total += score;', 7, 10, '', 0), undefined);
  assert.equal(stepCompletion('total += score;', 7, 7, '    tot);', 7), undefined);
  assert.equal(stepCompletion('   ', 7, 7, '', 0), undefined);
});
test('model completions are plain, bounded, and do not repeat the typed prefix', () => {
  assert.equal(cleanCompletion('```python\nresult = userinput + " nice"\n```\n', ''), 'result = userinput + " nice"');
  assert.equal(cleanCompletion('result = userinput + " nice"', 'result = user'), 'input + " nice"');
  assert.equal(cleanCompletion('    result = userinput', '    result = '), 'userinput');
  assert.equal(cleanCompletion('a\nb\nc\nd\ne', ''), 'a\nb\nc');
  assert.equal(cleanCompletion('   \n', 'x'), '');
  assert.equal(cleanCompletion('y'.repeat(500), ''), '');
});

test('the matched prefix and the ghost text stay in sync across an indented multi-line step', () => {
  const example = 'if score:\n    total += score';
  const lines = ['    if score:', '        tot'];
  assert.deepEqual(matchStep(example, 0, 1, 11, n => lines[n]), {
    matched: 'if score:\n    tot'.length, total: example.length, remaining: 'al += score'
  });
  lines[1] += 'al += score';
  assert.deepEqual(matchStep(example, 0, 1, lines[1].length, n => lines[n]), {
    matched: example.length, total: example.length, remaining: ''
  });
  assert.equal(matchStep(example, 0, 0, 13, n => lines[n]).remaining, '');
  lines[1] = '    total += score';
  assert.equal(matchStep(example, 0, 1, lines[1].length, n => lines[n]), undefined);
});
test('a closing delimiter inserted by the editor stays in place and ordinary suffixes are preserved', () => {
  assert.equal(stepCompletion('print("hello")', 2, 2, 'print("")', 7), 'hello');
  assert.equal(stepCompletion('print(user)', 2, 2, 'print()', 6), 'user');
  assert.equal(stepCompletion('console.log(score);', 2, 2, 'console.log()', 12), 'score');
  assert.equal(stepCompletion('print(user)', 2, 2, 'print(other)', 6), undefined);
  assert.equal(stepCompletion('print(user)', 2, 2, 'print(]', 6), undefined);
});
test('multi-line matches respect base indentation, CRLF and adding a line just below the anchor', () => {
  const code = '   if x:\r\n       print(x)';
  const file = ['# replace here', '  if x:', '      pr'];
  const progress = matchStep(code, 0, 2, file[2].length, n => file[n]);
  assert.deepEqual(progress, { matched: 'if x:\n       pr'.length, total: 'if x:\n       print(x)'.length, remaining: 'int(x)' });
});
