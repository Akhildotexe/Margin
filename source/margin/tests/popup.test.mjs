import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeHint, pointAtLine, overlaps } from '../../code-oss/src/vs/workbench/contrib/margin/browser/marginPlacement.ts';
const bounds = { x: 72, y: 12, width: 700, height: 600 };
const anchor = { x: 72, y: 100, width: 10, height: 20 };
test('a bubble uses empty space beside its source without shifting source lines', () => {
  const source = { ...anchor, width: 220 };
  assert.deepEqual(placeHint(bounds, 352, 180, source, [source]), { x: 330, y: 100, width: 352, height: 180 });
});
test('a wider line below the active one still has room to be read', () => {
  const next = { ...anchor, width: 300, y: 120 };
  assert.equal(placeHint(bounds, 240, 100, anchor, [anchor, next]).x, 384);
});
test('a short group of long lines does not send the lesson to a distant corner', () => {
  const target = { ...anchor, y: 155, width: 180 };
  const text = [215, 236].map(y => ({ ...target, y, width: 350 }));
  const rect = placeHint({ ...bounds, width: 615, height: 770 }, 360, 220, target, text);
  assert.equal(rect.y, 266);
  assert.ok(!text.some(row => overlaps(row, rect)));
});
test('even in a dense split pane, the note stays near its line at either end of the viewport', () => {
  const bounds = { x: 66, y: 4, width: 254, height: 758 };
  for (const y of [26, 739]) {
    const target = { ...anchor, y, width: 200 };
    const text = Array.from({ length: 11 }, (_, i) => ({ ...target, y: y + (y < 100 ? 1 : -1) * 21 * (i + 1) }));
    const rect = placeHint(bounds, 225, 110, target, text);
    assert.ok(!overlaps(rect, target));
    assert.ok(Math.min(Math.abs(rect.y - y), Math.abs(rect.y + rect.height - y)) < 55);
  }
});
test('the pointer follows the source end and stays out of long, wrapped and offscreen text', () => {
  assert.equal(pointAtLine(bounds, anchor).x, 92);
  assert.equal(pointAtLine(bounds, { ...anchor, width: 105 }).x, 187);
  assert.ok(pointAtLine(bounds, { ...anchor, width: 680 }).x < bounds.x);
  assert.equal(pointAtLine(bounds, { ...anchor, y: -500 }), undefined);
  assert.equal(pointAtLine(bounds, { ...anchor, y: 650 }), undefined);
});
test('placement avoids a caret inside the first candidate', () => {
  const caret = { x: 500, y: 180, width: 20, height: 20 };
  assert.equal(overlaps(placeHint(bounds, 352, 180, anchor, [], caret), caret), false);
});
test('a long source line moves the bubble into available space below it', () => {
  const source = [{ x: 72, y: 100, width: 690, height: 20 }];
  assert.equal(overlaps(placeHint(bounds, 352, 180, anchor, source), source[0]), false);
});
test('offscreen guidance docks inside the editor', () => {
  assert.deepEqual(placeHint(bounds, 150, 36, undefined, []), { x: 622, y: 576, width: 150, height: 36 });
});
test('docked guidance also avoids a caret in the bottom corner', () => {
  const caret = { x: 700, y: 590, width: 20, height: 20 };
  assert.equal(overlaps(placeHint(bounds, 150, 36, undefined, [], caret), caret), false);
});
test('narrow and short bounds clamp the surface instead of placing it offscreen', () => {
  const small = { x: 60, y: 12, width: 140, height: 90 };
  assert.deepEqual(placeHint(small, 352, 180, anchor, []), small);
});
test('a note stays on screen and clear of the active row across pane sizes, wraps and scroll positions', () => {
  for (const width of [196, 267, 360, 481, 628, 1100]) {
    for (const height of [280, 520, 840]) {
      const area = { x: 65, y: 4, width, height };
      for (const rows of [1, 2, 4]) {
        for (const offset of [0, 0.15, 0.45, 0.8, 1]) {
          const target = { x: area.x, y: area.y + (height - 21 * rows) * offset, width: rows > 1 ? width : width * 0.6, height: 21 * rows };
          const caret = { x: target.x + target.width - 12, y: target.y + target.height - 25, width: 32, height: 29 };
          const note = placeHint(area, 260, 96, target, [target], caret);
          assert.ok(note.x >= area.x && note.x + note.width <= area.x + width);
          assert.ok(note.y >= area.y && note.y + note.height <= area.y + height);
          if (target.y - area.y >= 108 || area.y + height - target.y - target.height >= 108) {
            assert.equal(overlaps(note, target) || overlaps(note, caret), false);
          }
        }
      }
    }
  }
});
