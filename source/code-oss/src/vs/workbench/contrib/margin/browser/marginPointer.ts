/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, append, getWindow } from '../../../../base/browser/dom.js';
import { Disposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { IAccessibilityService } from '../../../../platform/accessibility/common/accessibility.js';
import { Point } from './marginPlacement.js';

type Mode = 'follow' | 'teach' | 'problem' | 'cleared';

/** The resting dart points up and to the left, like a cursor. Screen degrees, y grows downward. */
const restHeading = -135;
/** While it only keeps the learner company the buddy is a little smaller than when it teaches. */
const followScale = .86;
/** Shorter hops ride the spring. Longer ones take a tossed arc. */
const flightDistance = 28;
let gradients = 0;

interface Flight { from: Point; control: Point; to: Point; began: number; duration: number; ring: boolean }

/**
 * The companion's body: one non-interactive dart. It trails the learner on a spring, and flies
 * to a teaching target along an arc, turning into the direction of travel and landing with a
 * small bounce. Retargeting starts from the painted position, including mid-flight.
 */
export class MarginPointer extends Disposable {
	readonly root = $('.margin-pointer');
	private readonly ring = append(this.root, $('.margin-pointer-ring'));
	/** Entrance and exit effects live here so they never fight the per-frame body transform. */
	private readonly mark = append(this.root, $('.margin-pointer-mark'));
	private readonly body = append(this.mark, $('.margin-pointer-body'));
	private at?: Point;
	private destination?: Point;
	private mode?: Mode;
	private frame?: number;
	private last = 0;
	private fade?: Animation;
	private flight?: Flight;
	private velocity: Point = { x: 0, y: 0 };
	private angle = 0;
	private spin = 0;
	private scale = 1;
	private growth = 0;

	constructor(private readonly accessibility: IAccessibilityService) {
		super();
		this.root.setAttribute('aria-hidden', 'true');
		this.root.hidden = true;
		const doc = this.root.ownerDocument;
		const ns = 'http://www.w3.org/2000/svg';
		const id = 'margin-pointer-fill-' + (++gradients);
		const svg = doc.createElementNS(ns, 'svg');
		svg.setAttribute('viewBox', '0 0 24 24');
		const gradient = doc.createElementNS(ns, 'linearGradient');
		gradient.setAttribute('id', id);
		gradient.setAttribute('gradientUnits', 'userSpaceOnUse');
		for (const [name, value] of [['x1', '4'], ['y1', '3'], ['x2', '15'], ['y2', '19']]) { gradient.setAttribute(name, value); }
		for (const [offset, name] of [['0', 'margin-pointer-stop-light'], ['1', 'margin-pointer-stop-deep']]) {
			const stop = doc.createElementNS(ns, 'stop');
			stop.setAttribute('offset', offset); stop.setAttribute('class', name);
			gradient.append(stop);
		}
		const defs = doc.createElementNS(ns, 'defs');
		defs.append(gradient);
		// A dart with a notched tail. The round joined stroke softens every corner.
		const shape = doc.createElementNS(ns, 'path');
		shape.setAttribute('d', 'M3.6 3.6 20.2 10.1 12.5 12.5 10.1 20.2Z');
		shape.setAttribute('fill', 'url(#' + id + ')');
		shape.setAttribute('stroke', 'url(#' + id + ')');
		svg.append(defs, shape);
		this.body.append(svg);
		append(this.mark, $('.margin-pointer-busy'));
		this._register(accessibility.onDidChangeReducedMotion(() => {
			if (this.mode === 'follow' || this.fade) { this.hide(); }
			else if (this.destination) { this.move(this.destination, this.mode, true); }
		}));
		this._register(toDisposable(() => this.hide()));
	}

	get position(): Point | undefined { return this.at; }

	/**
	 * Moves the tip to a point in the coordinates of the positioned parent.
	 * Returns the milliseconds until it arrives, so a bubble can open as it lands.
	 */
	move(to: Point, mode: Mode = 'teach', snap = false, from?: Point): number {
		const reduced = this.accessibility.isMotionReduced();
		if (reduced && mode === 'follow') { this.hide(); return 0; }
		this.root.classList.remove('resting');
		if (!snap && !this.fade && !this.root.hidden && this.mode === mode && this.destination?.x === to.x && this.destination.y === to.y) {
			return this.flight ? Math.max(0, this.flight.began + this.flight.duration - getWindow(this.root).performance.now()) : 0;
		}
		const entering = !!this.root.hidden || !!this.fade;
		const teaching = mode !== 'follow' && (entering || mode !== this.mode || this.destination?.y !== to.y);
		this.fade?.cancel(); this.fade = undefined;
		this.mode = mode;
		this.destination = to;
		this.root.hidden = false;
		this.root.dataset.mode = mode;
		if (snap || reduced) {
			this.halt();
			this.angle = this.spin = this.growth = 0;
			this.scale = mode === 'follow' ? followScale : 1;
			this.paint(to);
			return 0;
		}
		if (entering) {
			this.flight = undefined;
			this.at = from ?? { x: to.x + 20, y: to.y + 16 };
			this.velocity = { x: 0, y: 0 };
			this.angle = this.spin = 0;
			this.scale = .2; this.growth = 0;
			for (const animation of this.mark.getAnimations()) { animation.cancel(); }
			this.mark.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 130, easing: 'ease-out' });
		}
		const start = this.at ?? to;
		const dx = to.x - start.x;
		const dy = to.y - start.y;
		const distance = Math.hypot(dx, dy);
		let arrival = 0;
		if (mode === 'follow' || distance < flightDistance) {
			this.flight = undefined;
			if (teaching) { this.pulse(Math.min(160, distance * 4)); }
		} else {
			// Toss the arc upward so the buddy never sweeps through the line it is about to explain.
			let nx = dy / distance, ny = -dx / distance;
			if (ny > 0 || (ny === 0 && nx > 0)) { nx = -nx; ny = -ny; }
			const lift = Math.min(72, distance * .22);
			const control = { x: start.x + dx / 2 + nx * lift, y: Math.max(6, start.y + dy / 2 + ny * lift) };
			arrival = Math.max(300, Math.min(680, 250 + distance * .55));
			this.flight = { from: start, control, to, began: getWindow(this.root).performance.now(), duration: arrival, ring: teaching };
			this.velocity = { x: 0, y: 0 };
		}
		this.paint(start);
		this.run();
		return arrival;
	}

	/** Dimmed while the learner reads or thinks. Any movement wakes it. */
	rest(): void {
		if (!this.root.hidden && this.mode === 'follow' && !this.fade) { this.root.classList.add('resting'); }
	}

	/** A real review is in flight: the dart gives way to a small spinner. */
	setBusy(busy: boolean): void { this.root.classList.toggle('busy', busy); }

	hide(soft = false): void {
		if (this.root.hidden) { return; }
		if (soft && this.fade) { return; }
		this.halt();
		this.fade?.cancel(); this.fade = undefined;
		for (const animation of this.root.getAnimations({ subtree: true })) { animation.cancel(); }
		if (soft && !this.accessibility.isMotionReduced()) {
			const fade = this.fade = this.mark.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.4)' }], { duration: 140, easing: 'ease-in', fill: 'forwards' });
			fade.onfinish = () => { if (this.fade === fade) { this.hide(); } };
			return;
		}
		this.root.hidden = true;
		this.root.classList.remove('resting');
		this.at = this.destination = this.mode = undefined;
		this.velocity = { x: 0, y: 0 };
		this.angle = this.spin = this.growth = 0;
	}

	private run(): void {
		if (this.frame !== undefined) { return; }
		const window = getWindow(this.root);
		this.last = window.performance.now();
		const tick = (now: number) => {
			this.frame = undefined;
			if (!this.at || !this.destination || this.root.hidden) { return; }
			const elapsed = Math.max(1, Math.min(48, now - this.last));
			this.last = now;
			let turn = 0;
			let size = this.mode === 'follow' ? followScale : 1;
			let moving = false;
			const flight = this.flight;
			if (flight) {
				const t = Math.max(0, Math.min(1, (now - flight.began) / flight.duration));
				const e = t * t * (3 - 2 * t);
				const u = 1 - e;
				this.at = {
					x: u * u * flight.from.x + 2 * u * e * flight.control.x + e * e * flight.to.x,
					y: u * u * flight.from.y + 2 * u * e * flight.control.y + e * e * flight.to.y,
				};
				const tx = 2 * u * (flight.control.x - flight.from.x) + 2 * e * (flight.to.x - flight.control.x);
				const ty = 2 * u * (flight.control.y - flight.from.y) + 2 * e * (flight.to.y - flight.control.y);
				const heading = Math.atan2(ty, tx) * 180 / Math.PI;
				// Lead with the tip mid-flight and ease back to the resting pose at both ends.
				const lift = Math.sin(Math.PI * t);
				turn = ((heading - restHeading + 540) % 360 - 180) * Math.min(1, lift * 1.7);
				size = 1 + .3 * lift;
				moving = true;
				if (t >= 1) {
					this.flight = undefined;
					this.at = flight.to;
					this.growth = -3.2;
					if (flight.ring) { this.pulse(0); }
				}
			} else {
				// A lightly underdamped spring: quick to catch up, with a small overshoot.
				for (let remaining = elapsed; remaining > 0; remaining -= 8) {
					const dt = Math.min(8, remaining) / 1000;
					this.velocity.x += ((this.destination.x - this.at.x) * 760 - this.velocity.x * 38) * dt;
					this.velocity.y += ((this.destination.y - this.at.y) * 760 - this.velocity.y * 38) * dt;
					this.at = { x: this.at.x + this.velocity.x * dt, y: this.at.y + this.velocity.y * dt };
				}
				turn = Math.max(-16, Math.min(16, this.velocity.x * .014));
				const speed = Math.hypot(this.velocity.x, this.velocity.y);
				if (Math.hypot(this.destination.x - this.at.x, this.destination.y - this.at.y) < .3 && speed < 6) {
					this.at = this.destination; this.velocity = { x: 0, y: 0 }; turn = 0;
				} else { moving = true; }
			}
			for (let remaining = elapsed; remaining > 0; remaining -= 8) {
				const dt = Math.min(8, remaining) / 1000;
				this.spin += ((turn - this.angle) * 420 - this.spin * 30) * dt;
				this.angle += this.spin * dt;
				this.growth += ((size - this.scale) * 520 - this.growth * 26) * dt;
				this.scale += this.growth * dt;
			}
			if (!moving && Math.abs(turn - this.angle) < .2 && Math.abs(this.spin) < 2 && Math.abs(size - this.scale) < .004 && Math.abs(this.growth) < .03) {
				this.angle = turn; this.scale = size; this.spin = this.growth = 0;
				this.paint(this.at);
				return;
			}
			this.paint(this.at);
			this.frame = window.requestAnimationFrame(tick);
		};
		this.frame = window.requestAnimationFrame(tick);
	}

	/** One ring on a new teaching target. Never per character. */
	private pulse(delay: number): void {
		this.ring.animate([{ opacity: .85, transform: 'scale(.3)' }, { opacity: 0, transform: 'scale(2.1)' }], { delay, duration: 520, easing: 'cubic-bezier(.2,.7,.3,1)' });
	}

	private paint(at: Point): void {
		this.at = at;
		this.root.style.transform = 'translate3d(' + (at.x - 2) + 'px,' + (at.y - 2) + 'px,0)';
		this.body.style.transform = 'rotate(' + this.angle.toFixed(2) + 'deg) scale(' + this.scale.toFixed(3) + ')';
	}

	private halt(): void {
		if (this.frame !== undefined) { getWindow(this.root).cancelAnimationFrame(this.frame); this.frame = undefined; }
		this.flight = undefined;
	}
}
