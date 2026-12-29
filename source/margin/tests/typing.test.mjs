import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineTip, inMultilineText, nearestProblem, conciseProblem, numericExample } from '../../code-oss/extensions/margin-tutor/src/typing.ts';

test('Python block hints use the actual line and ignore comments and string punctuation', () => {
  for (const code of ['for item in values', 'if score >= 70', 'def greet(name)', 'while more', 'else', 'with open("a:b") as file', 'if value == "#"', 'if sorted(scores)[0] == min(scores)']) {
    assert.deepEqual(lineTip('python', '    ' + code + '  # note'), { id: 'colon', example: code + ':  # note' });
    assert.equal(lineTip('python', code + ':').id, code.startsWith('for ') ? 'loop' : 'indent');
    assert.equal(lineTip('python', code + ':', '    pass'), undefined);
  }
});
test('literal ranges preview only bounded values in the right direction, including empty ranges', () => {
  const preview = args => lineTip('python', 'for i in range(' + args + '):');
  assert.deepEqual(preview('3'), { id: 'range', item: 'i', step: 1, stop: 3, values: [0, 1, 2], more: false });
  assert.deepEqual(preview('-2, 8, 3').values, [-2, 1, 4, 7]);
  assert.deepEqual(preview('9, 0, -2').values, [9, 7, 5, 3, 1]);
  assert.deepEqual(preview('7, 2').values, []);
  assert.deepEqual(preview('1, 9, 0').values, []);
  assert.equal(preview('1, 9, 0').step, 0);
  assert.equal(preview('900000000').more, true);
  assert.equal(preview('900000000').values.length, 5);
  assert.equal(preview('len(scores)').id, 'indent');
  assert.equal(preview('1, 2, 0.5').id, 'indent');
  assert.equal(lineTip('python', 'for i in range(3):', '    print(i)'), undefined);
});
test('count and running total explanations wait for a finished statement', () => {
  for (const [language, source] of [['python', 'count = len(scores)'], ['typescript', 'const count = scores.length;']]) {
    assert.equal(lineTip(language, source), undefined);
    assert.deepEqual(lineTip(language, source, '', true), { id: 'length', name: 'count', value: 'scores' });
    assert.deepEqual(lineTip(language, '    total += score', '', true), { id: 'update', name: 'total', value: 'score' });
    assert.equal(lineTip(language, 'total += score * 5', '', true), undefined);
  }
  assert.equal(lineTip('python', 'if score = 100:  # all correct').example, 'if score == 100:  # all correct');
});
test('loop hints explain the variables in the actual code, including JavaScript keys versus values', () => {
  for (const [language, text] of [['python', 'for score in scores:'], ['typescript', 'for (const score of scores) {']]) {
    assert.deepEqual(lineTip(language, text), { id: 'loop', item: 'score', collection: 'scores' });
    assert.equal(lineTip(language, text, '    total += score'), undefined);
  }
  assert.deepEqual(lineTip('javascript', 'for (let key in user) {', '}'), { id: 'keys', item: 'key', collection: 'user' });
  assert.equal(lineTip('python', 'for char in "hello":').id, 'indent');
});
test('local prompts change as an expression is written', () => {
  assert.equal(lineTip('python', 'for entry in').id, 'iterable');
  assert.deepEqual(lineTip('python', 'if score = 80:'), { id: 'compare', example: 'if score == 80:' });
  assert.equal(lineTip('python', 'print()').id, 'print');
  for (const lang of ['javascript', 'typescript', 'typescriptreact', 'javascriptreact']) {
    assert.equal(lineTip(lang, 'const points').id, 'initializer');
    assert.equal(lineTip(lang, 'const points =').id, 'value');
    assert.equal(lineTip(lang, 'console.log();').id, 'log');
    assert.equal(lineTip(lang, 'const points = [80, 90];'), undefined);
  }
  assert.equal(lineTip('typescript', 'const points: number[] =').id, 'value');
  assert.equal(lineTip('python', 'total +=').id, 'value');
});
test('no guessed repairs in comments, incomplete or multi-line expressions, unsupported languages or long lines', () => {
  for (const code of ['# if x', 'print("if x")', 'if a ==', 'if score >', 'if ready and', 'if (ready', 'if text == "ab', 'if x: pass', 'if x == 2: # hi', 'if ' + 'x'.repeat(350)]) {
    assert.equal(lineTip('python', code, '    print(x)'), undefined, code);
  }
  for (const code of ['// const x =', 'const title = "const x ="', 'const text = 1;', 'if x']) {
    assert.equal(lineTip('typescript', code), undefined, code);
  }
  assert.equal(lineTip('markdown', 'if x'), undefined);
  assert.equal(lineTip('plaintext', 'const points ='), undefined);
});
test('prefer an error at the edit, ignoring distant lines, hints and information', () => {
  const issue = (line, character, severity, message = 'problem') => ({ range: { start: { line, character }, end: { line } }, severity, message });
  const warning = issue(3, 4, 1);
  const error = issue(3, 6, 0);
  const others = [issue(1, 4, 0), issue(4, 4, 0), issue(3, 4, 2), issue(3, 4, 3), issue(3, 5, 0, '  ')];
  assert.equal(nearestProblem(others, 3, 4), undefined);
  assert.equal(nearestProblem([...others, warning], 3, 4), warning);
  assert.equal(nearestProblem([...others, issue(3, 14, 0), warning, error], 3, 4), error);
});
test('diagnostic notes are compact and plain text', () => {
  assert.equal(conciseProblem("  Cannot find   name 'scroe'.\n  See declaration."), "Cannot find name 'scroe'.");
  assert.ok(conciseProblem('x'.repeat(1000)).length <= 140);
});

test('ignore prompts inside Python docstrings, block comments and multi-line templates', () => {
  const cases = [
    ['python', ['def example():', '    """Examples:', '    if total', '    """']],
    ['python', ["text = '''", "if score = 0:", "'''"]],
    ['typescript', ['/*', 'const points', '*/']],
    ['javascript', ['const example = \x60', 'const points', '\x60;']]
  ];
  for (const [language, file] of cases) {
    assert.equal(inMultilineText(language, file.length - 2, n => file[n]), true);
    assert.equal(inMultilineText(language, file.length, n => file[n]), false);
  }
  assert.equal(inMultilineText('typescript', 1, () => '// /*'), false);
  assert.equal(inMultilineText('python', 1, () => '# """'), false);
});

test('numeric previews require both a matching diagnostic and an unambiguous number literal', () => {
  const mismatch = "Type 'string' is not assignable to type 'number'.";
  assert.equal(numericExample(mismatch, 'const total: number = "84";'), 'const total: number = 84;');
  assert.equal(numericExample(mismatch, "  let f: number = '-2.25'"), 'let f: number = -2.25');
  for (const value of ['hello', '0023', '1e8', '12345678901234567890', '', 'NaN', 'Infinity']) {
    assert.equal(numericExample(mismatch, 'const n: number = "' + value + '";'), undefined);
  }
  assert.equal(numericExample('Other error', 'const total: number = "84";'), undefined);
});
