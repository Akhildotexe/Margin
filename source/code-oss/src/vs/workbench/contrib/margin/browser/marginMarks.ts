/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, append } from '../../../../base/browser/dom.js';
import { Disposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { IAccessibilityService } from '../../../../platform/accessibility/common/accessibility.js';

/**
 * A mark on the learner's own code. `keep` underlines what already works, `replace` circles the part to
 * change and `insert` rings the spot to type at. Columns are 1-based and `endColumn` is exclusive.
 */
export interface MarginMark {
	/** Stable identity of the issue. A mark with the same id stays put across edits instead of replaying. */
	id?: string;
	kind: 'keep' | 'replace' | 'insert';
	line: number;
	startColumn: number;
	endColumn?: number;
	/** A few words beside the mark, for example "Type here". */
	label?: string;
}

/** A mark resolved to editor-local pixels. */
export interface MarkBox { key: string; kind: MarginMark['kind']; label?: string; x: number; y: number; width: number; height: number }

const settle = 'cubic-bezier(.22, .9, .32, 1)';
const spring = 'cubic-bezier(.3, 1.4, .5, 1)';
/** Marks are drawn one after another in reading order, so the eye follows the pointer. */
const stagger = 190;

/** Draws marks on the code and resolves each one independently when its issue goes away. */
export class MarginMarks extends Disposable {
	readonly root = $('div.margin-marks');
	private readonly live = new Map<string, HTMLElement>();

	constructor(private readonly accessibility: IAccessibilityService) {
		super();
		this.root.setAttribute('aria-hidden', 'true');
		this._register(toDisposable(() => this.root.remove()));
	}

	/** Shows exactly these marks. New ones draw themselves after the pointer arrives, resolved ones fade. */
	place(boxes: readonly MarkBox[], snap = false, arrival = 0): void {
		const still = snap || this.accessibility.isMotionReduced();
		const next = new Set(boxes.map(box => box.key));
		for (const [key, node] of this.live) {
			if (!next.has(key)) { this.live.delete(key); this.retire(node, still); }
		}
		let fresh = 0;
		for (const box of boxes) {
			let node = this.live.get(box.key);
			const created = !node;
			if (!node) {
				node = append(this.root, $('div.margin-mark'));
				node.dataset.kind = box.kind;
				append(node, $('span.margin-mark-stroke'));
				this.live.set(box.key, node);
			}
			node.style.left = `${box.x}px`;
			node.style.top = `${box.y}px`;
			node.style.width = `${box.width}px`;
			node.style.height = `${box.height}px`;
			this.label(node, box.label);
			if (created && !still) { this.draw(node, box.kind, Math.max(0, arrival - 60) + fresh++ * stagger); }
		}
	}

	clear(snap = false): void { this.place([], snap); }

	private label(node: HTMLElement, text: string | undefined): void {
		let label = node.querySelector<HTMLElement>('.margin-mark-label');
		if (!text) { label?.remove(); return; }
		label ??= append(node, $('span.margin-mark-label'));
		if (label.textContent !== text) { label.textContent = text; }
	}

	private draw(node: HTMLElement, kind: MarkBox['kind'], delay: number): void {
		const stroke = node.querySelector<HTMLElement>('.margin-mark-stroke');
		const frames: Record<MarkBox['kind'], Keyframe[]> = {
			keep: [{ transform: 'scaleX(0)', opacity: .5 }, { transform: 'none', opacity: 1 }],
			replace: [{ clipPath: 'inset(-4px 100% -4px -4px round 999px)', opacity: .5 }, { clipPath: 'inset(-4px -4px -4px -4px round 999px)', opacity: 1 }],
			insert: [{ transform: 'scale(.2)', opacity: 0 }, { transform: 'scale(1.3)', opacity: 1, offset: .6 }, { transform: 'none', opacity: 1 }],
		};
		stroke?.animate(frames[kind], { duration: kind === 'insert' ? 320 : 300, delay, easing: settle, fill: 'backwards' });
		node.querySelector('.margin-mark-label')?.animate([{ opacity: 0, transform: 'scale(.5)' }, { opacity: 1, transform: 'none' }], { duration: 240, delay: delay + 150, easing: spring, fill: 'backwards' });
	}

	private retire(node: HTMLElement, still: boolean): void {
		if (still) { node.remove(); return; }
		const leaving = node.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.92)' }], { duration: 150, easing: 'ease-in', fill: 'forwards' });
		leaving.onfinish = leaving.oncancel = () => node.remove();
	}
}
