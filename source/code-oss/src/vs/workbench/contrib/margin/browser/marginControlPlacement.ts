/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export interface ControlRect { x: number; y: number; width: number; height: number }
export type ControlSide = 'above' | 'below' | 'right';

/** Chooses nearby empty space, preferring the requested side without covering the control. */
export function placeControlGuide(bounds: ControlRect, target: ControlRect, size: { width: number; height: number }, preferred: ControlSide): ControlRect {
	const gap = 20;
	const width = Math.min(size.width, bounds.width);
	const height = Math.min(size.height, bounds.height);
	const right = { x: target.x + target.width + gap, y: target.y + target.height / 2 - height / 2 };
	const left = { x: target.x - width - gap, y: right.y };
	const above = { x: target.x + target.width / 2 - width / 2, y: target.y - height - gap };
	const below = { x: above.x, y: target.y + target.height + gap };
	const options = preferred === 'above' ? [above, right, left, below] : preferred === 'below' ? [below, right, left, above] : [right, left, below, above];
	const candidates = options.map(point => ({
		x: Math.max(bounds.x, Math.min(bounds.x + bounds.width - width, point.x)),
		y: Math.max(bounds.y, Math.min(bounds.y + bounds.height - height, point.y)), width, height
	}));
	const overlap = (rect: ControlRect) => Math.max(0, Math.min(rect.x + width, target.x + target.width) - Math.max(rect.x, target.x)) * Math.max(0, Math.min(rect.y + height, target.y + target.height) - Math.max(rect.y, target.y));
	return candidates.reduce((best, candidate) => overlap(candidate) < overlap(best) ? candidate : best);
}
