/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export interface PopupRect { x: number; y: number; width: number; height: number }

export function overlaps(a: PopupRect, b: PopupRect): boolean {
	return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

/** Prefer empty space beside the source; keep a bounded fallback in small editors. */
export function placeHint(bounds: PopupRect, width: number, height: number, anchor: PopupRect | undefined, source: PopupRect[], caret?: PopupRect): PopupRect {
	width = Math.min(width, bounds.width); height = Math.min(height, bounds.height);
	const right = bounds.x + bounds.width - width;
	const bottom = bounds.y + bounds.height - height;
	const clamp = (x: number, y: number): PopupRect => ({ x: Math.max(bounds.x, Math.min(right, x)), y: Math.max(bounds.y, Math.min(bottom, y)), width, height });
	const choices = anchor ? [clamp(right, anchor.y), clamp(right, anchor.y + anchor.height + 12), clamp(right, anchor.y - height - 12), clamp(right, bottom), clamp(right, bounds.y)] : [clamp(right, bottom), clamp(right, bounds.y)];
	const score = (rect: PopupRect) => source.reduce((sum, line) => sum + (overlaps(rect, line) ? 1 : 0), 0) + (caret && overlaps(rect, caret) ? 1000 : 0);
	return choices.reduce((best, rect) => score(rect) < score(best) ? rect : best);
}
