import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { STARTER, EXAMPLE, guidance, localReply } from '../src/tutor.js';
const analyzer = readFileSync('public/analyzer.py', 'utf8');
function analyze(code) {
  const result = spawnSync('python3', ['-c', analyzer + '\nimport sys\nprint(analyze_source(sys.stdin.read()))'], { input: code, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}
test('original incomplete loop points to the missing body, not the later valid for statement', () => {
  const result = analyze(STARTER); assert.equal(result.diagnostics[0].kind, 'indentation'); assert.equal(result.diagnostics[0].line, 5);
});
test('a valid loop named chars is not mislabeled a syntax error', () => {
  const result = analyze('with open("story.txt") as file:\n    for chars in file:\n        print(chars)');
  assert.equal(result.diagnostics[0].kind, 'lines'); assert.equal(result.diagnostics[0].severity, 'info');
});
test('a loop outside with receives a closed-file explanation', () => {
  const result = analyze('with open("story.txt") as file:\n    for line in file:\n        print(line)\nfor chars in file:\n    print(chars)');
  assert.equal(result.diagnostics[0].kind, 'closed-file');
});
test('a second pass inside with receives an exhausted-file explanation', () => {
  const result = analyze('with open("story.txt") as file:\n    for line in file:\n        print(line)\n    for line in file:\n        print(line)');
  assert.equal(result.diagnostics[0].kind, 'exhausted-file');
});
test('the worked example has no diagnostics and all structural checkpoints', () => {
  const result = analyze(EXAMPLE); assert.deepEqual(result.diagnostics, []); assert.deepEqual(result.checks, [true, true, true, true]);
  assert.match(guidance(result).message, /do not prove/);
});
test('the actual story produces correct totals in a single pass', () => {
  const story = readFileSync('public/ch08_textFile.txt', 'utf8');
  const result = spawnSync('python3', ['-c', EXAMPLE], { cwd: 'public', encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr); assert.match(result.stdout, /Total lines: 8/);
  assert.match(result.stdout, new RegExp(`Total words: ${story.trim().split(/\s+/).length}`));
});
test('an empty file produces zero instead of dividing by zero', () => {
  const code = EXAMPLE.replace('with open(filename, encoding="utf-8") as file:', 'from io import StringIO\nwith StringIO("") as file:');
  const result = spawnSync('python3', ['-c', code], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr); assert.match(result.stdout, /Average words per line: 0.00/);
});
test('sentence coaching calls out decimals and heuristic limitations', () => {
  assert.match(localReply('average words per sentence', analyze(EXAMPLE)), /78.8F/);
  assert.match(localReply('average words per sentence', analyze(EXAMPLE)), /heuristic/);
});
test('custom assignment does not get a falsely claimed lab assessment', () => {
  assert.match(guidance(analyze('x = 2'), false).message, /custom|this assignment/);
});
test('missing function bodies are not described as loops', () => {
  const result = analyze('def add(a, b):\n    # todo');
  assert.equal(result.diagnostics[0].title, 'This block needs a body');
});
test('unexpected indentation receives an alignment explanation', () => {
  const result = analyze('    print("hello")');
  assert.equal(result.diagnostics[0].title, 'Bring this indentation back into line');
});
