import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeControlGuide } from '../../code-oss/src/vs/workbench/contrib/margin/browser/marginControlPlacement.ts';
const bounds = { x: 8, y: 8, width: 1200, height: 750 };
const card = { width: 288, height: 160 };
const intersects = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

test('activity bar guide stays next to the icon and leaves it clickable', () => {
  const target = { x: 0, y: 700, width: 48, height: 48 };
  const actual = placeControlGuide(bounds, target, card, 'right');
  assert.deepEqual({ actual, covers: intersects(actual, target) }, { actual: { x: 68, y: 598, ...card }, covers: false });
});
test('right-edge target flips the guide to available left space', () => {
  const target = { x: 1150, y: 250, width: 40, height: 40 };
  assert.deepEqual(placeControlGuide(bounds, target, card, 'right'), { x: 842, y: 190, ...card });
});
test('top command center guide appears below and avoids the field', () => {
  const target = { x: 450, y: 8, width: 400, height: 32 };
  const actual = placeControlGuide(bounds, target, card, 'below');
  assert.deepEqual({ actual, covers: intersects(actual, target) }, { actual: { x: 506, y: 60, ...card }, covers: false });
});
test('bottom panel control uses space above it', () => {
  const target = { x: 600, y: 700, width: 100, height: 24 };
  assert.deepEqual(placeControlGuide(bounds, target, card, 'above'), { x: 506, y: 520, ...card });
});
test('small windows keep every surface edge inside the workbench', () => {
  const small = { x: 8, y: 8, width: 100, height: 60 };
  assert.deepEqual(placeControlGuide(small, { x: 10, y: 10, width: 10, height: 10 }, card, 'right'), small);
});
test('resizing and expanding Why recomputes positions without covering the control when space exists', () => {
  const target = { x: 20, y: 280, width: 32, height: 32 };
  for (const width of [400, 700, 1200]) {
    for (const height of [100, 240, 360]) {
      const area = { x: 8, y: 8, width, height: 600 };
      const actual = placeControlGuide(area, target, { width: 288, height }, 'right');
      assert.equal(intersects(actual, target) || actual.x < area.x || actual.y < area.y || actual.x + actual.width > area.x + area.width || actual.y + actual.height > area.y + area.height, false);
    }
  }
});
