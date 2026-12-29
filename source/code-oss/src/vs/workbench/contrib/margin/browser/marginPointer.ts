/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, append, getWindow } from '../../../../base/browser/dom.js';
import { Disposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { IAccessibilityService } from '../../../../platform/accessibility/common/accessibility.js';
import { Point } from './marginPlacement.js';

type Mode = 'follow' | 'teach' | 'problem' | 'cleared';

/** A single non-interactive dart. Retarget from its painted position, including mid-flight. */
export class MarginPointer extends Disposable {
	readonly root = $('.margin-pointer');
	private readonly ring = append(this.root, $('.margin-pointer-ring'));
	private readonly mark = append(this.root, $('.margin-pointer-mark'));
	private at?: Point;
	private destination?: Point;
	private mode?: Mode;
	private frame?: number;
	private fade?: Animation;

	constructor(private readonly accessibility: IAccessibilityService) {
		super();
		this.root.setAttribute('aria-hidden', 'true');
		this.root.hidden = true;
		const doc = this.root.ownerDocument;
		const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
		svg.setAttribute('viewBox', '0 0 22 22');
		const shape = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
		shape.setAttribute('d', 'M2.4 3.8Q1.9 1.7 4 2.4L19 9.2Q21.1 10.3 18.8 11.1L12.8 13Q12.1 13.2 11.8 13.9L9.2 19.1Q8.1 21 7.3 18.8Z');
		svg.append(shape); this.mark.append(svg);
		this._register(accessibility.onDidChangeReducedMotion(() => {
			if (this.mode === 'follow' || this.fade) { this.hide(); }
			else if (this.destination) { this.move(this.destination, this.mode, true); }
		}));
		this._register(toDisposable(() => this.hide()));
	}

	get position(): Point | undefined { return this.at; }

	move(to: Point, mode: Mode = 'teach', snap = false, from?: Point): void {
		const reduced = this.accessibility.isMotionReduced();
		if (reduced && mode === 'follow') { this.hide(); return; }
		if (!snap && !this.fade && this.mode === mode && this.destination?.x === to.x && this.destination.y === to.y) { return; }
		// Coalesce high-frequency mouse moves. Repeatedly cancelling the pending frame
		// would leave the pointer frozen until a high-polling-rate mouse stops.
		if (!snap && mode === 'follow' && this.mode === mode && this.frame !== undefined) {
			this.destination = to; return;
		}
		const entering = this.root.hidden;
		const teaching = mode !== 'follow' && (entering || mode !== this.mode || this.destination?.y !== to.y);
		this.stop(snap || reduced || this.mode !== mode);
		this.mode = mode;
		this.destination = to;
		this.root.hidden = false;
		this.root.dataset.mode = mode;
		if (snap || reduced) { this.paint(to); return; }

		const start = this.at ?? from ?? { x: to.x + 15, y: to.y + 10 };
		const dx = to.x - start.x;
		const dy = to.y - start.y;
		const distance = Math.hypot(dx, dy);
		const duration = Math.min(360, 140 + distance * .55);
		if (entering) {
			this.mark.animate([{ opacity: 0, transform: 'scale(.4) rotate(14deg)' }, { opacity: 1, transform: 'none' }],
				{ duration: 170, easing: 'cubic-bezier(.2,.8,.25,1)' });
		}
		if (teaching) {
			this.ring.animate([{ opacity: .72, transform: 'scale(.25)' }, { opacity: 0, transform: 'scale(1.55)' }],
				{ delay: Math.round(duration * .55), duration: 380, easing: 'ease-out' });
		}
		if (distance < 1) { this.paint(to); return; }
		this.paint(start);
		if (mode === 'follow') { this.track(); return; }
		// Small edits track the text directly. Longer jumps take a shallow curve.
		const arc = Math.min(32, Math.abs(dy) * .15, Math.max(0, Math.min(start.y, to.y) - 4));
		const window = getWindow(this.root);
		const began = window.performance.now();
		const tick = (now: number) => {
			this.frame = undefined;
			const t = Math.max(0, Math.min(1, (now - began) / duration));
			const p = 1 - Math.pow(1 - t, 3);
			this.paint({ x: start.x + dx * p, y: start.y + dy * p - 4 * arc * p * (1 - p) });
			if (t < 1) { this.frame = window.requestAnimationFrame(tick); }
		};
		this.frame = window.requestAnimationFrame(tick);
	}

	private track(): void {
		const window = getWindow(this.root);
		let last = window.performance.now();
		const tick = (now: number) => {
			this.frame = undefined;
			if (!this.at || !this.destination) { return; }
			const dx = this.destination.x - this.at.x;
			const dy = this.destination.y - this.at.y;
			if (Math.hypot(dx, dy) < .6) { this.paint(this.destination); return; }
			const p = 1 - Math.exp(-Math.max(1, now - last) / 34);
			last = now;
			this.paint({ x: this.at.x + dx * p, y: this.at.y + dy * p });
			this.frame = window.requestAnimationFrame(tick);
		};
		this.frame = window.requestAnimationFrame(tick);
	}

	hide(soft = false): void {
		if (this.root.hidden) { return; }
		if (soft && this.fade) { return; }
		this.stop();
		if (soft && !this.accessibility.isMotionReduced()) {
			const fade = this.fade = this.mark.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.5)' }], { duration: 120, easing: 'ease-in' });
			fade.onfinish = () => { if (this.fade === fade) { this.hide(); } };
			return;
		}
		this.root.hidden = true;
		this.at = this.destination = this.mode = undefined;
	}

	private paint(at: Point): void {
		this.at = at;
		this.root.style.transform = 'translate3d(' + (at.x - 2) + 'px,' + (at.y - 2) + 'px,0)';
	}

	private stop(cancelAppearance = true): void {
		if (this.frame !== undefined) { getWindow(this.root).cancelAnimationFrame(this.frame); this.frame = undefined; }
		this.fade?.cancel(); this.fade = undefined;
		if (cancelAppearance) { for (const animation of this.root.getAnimations({ subtree: true })) { animation.cancel(); } }
	}
}
