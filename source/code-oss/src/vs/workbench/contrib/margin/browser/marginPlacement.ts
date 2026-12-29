/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export interface Point { x: number; y: number }
export interface PopupRect extends Point { width: number; height: number }

export function overlaps(a: PopupRect, b: PopupRect): boolean {
	return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

/** Prefer empty space beside the source. Keep the caret, the marked line and nearby text clear, in that order. */
export function placeHint(bounds: PopupRect, width: number, height: number, anchor: PopupRect | undefined, source: PopupRect[], caret?: PopupRect): PopupRect {
	width = Math.min(width, bounds.width); height = Math.min(height, bounds.height);
	const right = bounds.x + bounds.width - width;
	const bottom = bounds.y + bounds.height - height;
	const clamp = (x: number, y: number): PopupRect => ({ x: Math.max(bounds.x, Math.min(right, x)), y: Math.max(bounds.y, Math.min(bottom, y)), width, height });
	const choices = [clamp(right, bottom), clamp(right, bounds.y)];
	const gap = (rect: PopupRect) => anchor ? Math.max(0, rect.y - anchor.y - anchor.height, anchor.y - rect.y - height) : 0;
	if (anchor) {
		const beside = anchor.x + anchor.width + 38;
		const below = anchor.y + anchor.height + 12;
		const above = anchor.y - height - 12;
		const neighbor = source.reduce((x, line) => line.y < anchor.y + height && line.y + line.height > anchor.y
			? Math.max(x, line.x + line.width + 12) : x, beside);
		// Include the closest clear row after a short group of longer lines.
		// A distant corner is a last resort when the target is still in view.
		const adjacent = [clamp(beside, anchor.y), clamp(neighbor, anchor.y), clamp(right, anchor.y),
			clamp(beside, below), clamp(right, below), clamp(beside, above), clamp(right, above)];
		for (const row of source) {
			if (row.x + row.width <= Math.min(right, beside)) { continue; }
			const y = row.y >= anchor.y ? row.y + row.height + 10 : row.y - height - 10;
			adjacent.push(clamp(beside, y), clamp(right, y));
		}
		adjacent.sort((a, b) => gap(a) - gap(b));
		choices.unshift(...adjacent);
	}
	// In a dense split pane there's no free column. Stay beside the line being taught
	// instead of drifting to unmeasured rows at the other end of the viewport.
	const protectedLine = anchor && { ...anchor, width: anchor.width + 32 };
	const score = (rect: PopupRect) => {
		const covered = source.reduce((sum, line) => sum + (overlaps(rect, line) ? 1 : 0), 0);
		const distance = gap(rect);
		// A short detour is worthwhile for completely clear space. When every
		// candidate covers code, keep the explanation next to its pointer.
		const spacing = distance > 120 ? 40 : distance / (covered ? 12 : 160);
		return covered + spacing + (protectedLine && overlaps(rect, protectedLine) ? 100 : 0) + (caret && overlaps(rect, caret) ? 1000 : 0);
	};
	let best = choices[0];
	let cost = Infinity;
	for (const rect of choices) {
		const value = score(rect);
		if (value < cost) { best = rect; cost = value; }
		if (!value) { break; }
	}
	return best;
}

/** Keep the dart outside the text. Long and wrapped lines use the space beside the gutter. */
export function pointAtLine(bounds: PopupRect, line: PopupRect): Point | undefined {
	if (line.y + line.height <= bounds.y || line.y >= bounds.y + bounds.height || bounds.width < 40) { return; }
	const end = line.x + line.width + 10;
	const x = end + 21 <= bounds.x + bounds.width && end >= bounds.x ? end : Math.max(2, bounds.x - 23);
	const y = Math.max(bounds.y, Math.min(line.y + line.height * .36, bounds.y + bounds.height - 20));
	return { x, y };
}

/** A short caption can move below the marked token, or disappear when both sides contain code. */
export function placeMarkLabel(bounds: PopupRect, mark: PopupRect, width: number, height: number, blocked: readonly PopupRect[]): PopupRect | undefined {
	if (width > bounds.width) { return; }
	const right = bounds.x + bounds.width - width;
	const start = mark.x - 6;
	const end = mark.x + mark.width + 6 - width;
	// The dart can extend below the line. Try a slightly lower row and the near edge of
	// its bubble as well, especially for short first-line expressions such as print().
	const positions = [start, end, (start + end) / 2];
	for (const obstacle of blocked) {
		const before = obstacle.x - width - 6;
		const after = obstacle.x + obstacle.width + 6;
		if (before <= mark.x + mark.width && before + width >= mark.x) { positions.push(before); }
		if (after >= mark.x - width && after <= mark.x + mark.width) { positions.push(after); }
	}
	for (const y of [mark.y - height - 5, mark.y + mark.height + 5, mark.y + mark.height + 14]) {
		if (y < bounds.y || y + height > bounds.y + bounds.height) { continue; }
		for (const preferred of positions) {
			const x = Math.max(bounds.x, Math.min(right, preferred));
			const position = { x, y, width, height };
			const padded = { x: x - 3, y: y - 1, width: width + 6, height: height + 2 };
			if (!blocked.some(row => overlaps(padded, row))) { return position; }
		}
	}
	return;
}
