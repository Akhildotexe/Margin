/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, addDisposableListener, append, clearNode, DisposableResizeObserver, isHTMLElement } from '../../../../base/browser/dom.js';
import { mainWindow } from '../../../../base/browser/window.js';
import { Disposable, DisposableStore, toDisposable } from '../../../../base/common/lifecycle.js';
import { localize } from '../../../../nls.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { IHoverService } from '../../../../platform/hover/browser/hover.js';
import { MarginVitalsReading, ResourceKind, resourceKinds, resourceShares, usageLevel } from './marginActivity.js';
import './marginVitals.css';

export type { MarginVitalsReading } from './marginActivity.js';

const names = { cpu: 'CPU', memory: localize('activity.memory', "Memory"), gpu: 'GPU' };
const percent = (value: number) => Math.round(value * 100) + '%';
const gb = (bytes: number) => Number((bytes / 2 ** 30).toFixed(1));
const activity = localize('activity.title', "System activity");
const historyLength = 20;

export class MarginVitals extends Disposable {
	readonly root = $<HTMLButtonElement>('button.margin-bar-button.margin-bar-vitals', { type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' });
	private readonly meters = new Map<ResourceKind, { node: HTMLElement; fill: HTMLElement; value: HTMLElement; caption: HTMLElement; chart: HTMLElement }>();
	private readonly popup = $('div.margin-activity', { role: 'dialog', 'aria-label': activity, tabindex: -1 });
	private readonly headline = $('strong');
	private readonly summaryLine = $('span');
	private readonly samples: ReturnType<typeof resourceShares>[] = [];
	private readonly showing = this._register(new DisposableStore());
	private summary = '';

	constructor(private readonly host: HTMLElement, commands: ICommandService, hover: IHoverService) {
		super();
		const header = append(this.popup, $('div.margin-activity-header'));
		const badge = append(header, $('span.margin-activity-badge'));
		append(badge, $('span.margin-icon.margin-icon-dart'));
		const copy = append(header, $('div.margin-activity-copy'));
		append(copy, this.headline);
		append(copy, this.summaryLine);
		const close = append(header, $<HTMLButtonElement>('button.margin-activity-close', { type: 'button', 'aria-label': localize('activity.close', "Close system activity") }));
		append(close, $('span.codicon.codicon-close'));
		append(this.root, $('span.codicon.codicon-pulse.margin-vitals-compact'));
		for (const kind of resourceKinds) {
			const node = append(this.root, $('span.margin-vital.off'));
			append(node, $('span.margin-icon.margin-icon-' + kind));
			const fill = append(append(node, $('span.margin-vital-track')), $('span.margin-vital-fill'));
			const row = append(this.popup, $('div.margin-activity-row'));
			append(row, $('span.margin-icon.margin-icon-' + kind));
			const label = append(row, $('div.margin-activity-copy'));
			append(label, $('strong')).textContent = names[kind];
			const caption = append(label, $('span'));
			const chart = append(row, $('div.margin-activity-history', { 'aria-hidden': 'true' }));
			const value = append(row, $('strong.margin-activity-value'));
			this.meters.set(kind, { node, fill, value, caption, chart });
		}
		const open = append(this.popup, $<HTMLButtonElement>('button.margin-activity-explorer', { type: 'button' }));
		append(open, $('span.codicon.codicon-list-tree'));
		append(open, $('span')).textContent = localize('activity.processes', "Open Process Explorer");
		append(open, $('span.codicon.codicon-link-external'));
		this._register(hover.setupDelayedHover(this.root, () => ({ content: this.summary })));
		this._register(addDisposableListener(this.root, 'click', () => {
			hover.hideHover();
			if (this.popup.isConnected) { this.hide(true); }
			else { this.show(); }
		}));
		this._register(addDisposableListener(close, 'click', () => this.hide(true)));
		this._register(addDisposableListener(open, 'click', () => {
			this.hide(true);
			commands.executeCommand('workbench.action.openProcessExplorer').then(undefined, () => undefined);
		}));
		this._register(addDisposableListener(this.popup, 'keydown', e => {
			if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); this.hide(true); }
		}));
		this._register(toDisposable(() => this.popup.remove()));
	}

	setVisible(enabled: boolean): void {
		this.root.style.display = enabled ? '' : 'none';
		if (!enabled) { this.hide(false); }
	}

	private hide(focus: boolean): void {
		this.showing.clear();
		this.popup.remove();
		this.root.setAttribute('aria-expanded', 'false');
		if (focus) { this.root.focus(); }
	}

	private show(): void {
		this.root.setAttribute('aria-expanded', 'true');
		append(this.host, this.popup);
		this.charts();
		const position = () => {
			const anchor = this.root.getBoundingClientRect();
			const container = this.host.getBoundingClientRect();
			const center = anchor.left + anchor.width / 2 - container.left;
			const left = Math.max(8, Math.min(center - this.popup.offsetWidth / 2, container.width - this.popup.offsetWidth - 8));
			this.popup.style.left = Math.round(left) + 'px';
			this.popup.style.top = Math.round(anchor.bottom - container.top) + 9 + 'px';
			this.popup.style.transformOrigin = (center - left) + 'px top';
		};
		position();
		const observer = this.showing.add(new DisposableResizeObserver('MarginVitals', position));
		this.showing.add(observer.observe(this.host));
		this.showing.add(observer.observe(this.root));
		const outside = (e: Event) => {
			if (isHTMLElement(e.target) && !this.root.contains(e.target) && !this.popup.contains(e.target)) { this.hide(false); }
		};
		this.showing.add(addDisposableListener(mainWindow, 'pointerdown', outside, true));
		this.showing.add(addDisposableListener(mainWindow, 'focusin', outside, true));
		this.showing.add(addDisposableListener(mainWindow, 'blur', () => this.hide(false)));
		this.popup.focus({ preventScroll: true });
	}

	private charts(): void {
		for (const [kind, { chart }] of this.meters) {
			clearNode(chart);
			chart.title = localize('activity.samples', "Last {0} readings, oldest on the left", this.samples.length);
			for (const sample of this.samples) {
				const share = sample[kind];
				const bar = append(chart, $('span'));
				if (share !== undefined) {
					bar.style.height = percent(share);
					bar.dataset.level = usageLevel(share);
				}
			}
		}
	}

	set(reading: MarginVitalsReading): void {
		if (!reading || typeof reading !== 'object') { return; }
		const values = resourceShares(reading);
		const parts: string[] = [];
		const total = reading.memoryTotal;
		const hottest = resourceKinds.reduce((a, b) => (values[b] ?? -1) > (values[a] ?? -1) ? b : a);
		for (const [kind, meter] of this.meters) {
			const value = values[kind];
			meter.node.classList.toggle('off', value === undefined);
			if (value === undefined) {
				meter.value.textContent = '—';
				meter.caption.textContent = localize('activity.noSample', "Unavailable");
				delete meter.value.dataset.level;
				continue;
			}
			const label = kind === 'memory' && total ? localize('activity.gb', "{0} of {1} GB", gb(value * total), gb(total)) : percent(value);
			parts.push(names[kind] + ' ' + label);
			meter.fill.style.width = (value * 100) + '%';
			meter.value.dataset.level = meter.fill.dataset.level = usageLevel(value);
			meter.value.textContent = percent(value);
			meter.caption.textContent = kind === 'memory' ? label : kind === 'cpu' ? localize('activity.processor', "Processor") : localize('activity.graphics', "Graphics");
		}
		this.summary = parts.join('  ·  ');
		this.root.setAttribute('aria-label', activity + ' · ' + this.summary);
		this.root.classList.toggle('shown', parts.length > 0);
		if (!parts.length) { this.hide(false); return; }
		this.samples.push(values);
		if (this.samples.length > historyLength) { this.samples.shift(); }
		this.headline.textContent = (values[hottest] ?? 0) >= .85 ? localize('activity.high', "High {0} use", names[hottest])
			: (values.cpu ?? 1) < .5 ? localize('activity.calm', "Your CPU looks good")
			: values.cpu !== undefined ? localize('activity.busy', "Your CPU is busy") : activity;
		this.summaryLine.textContent = localize('activity.system', "Whole system · {0}", this.samples.length === 1 ? localize('activity.first', "First reading") : localize('activity.recent', "Last {0} readings", this.samples.length));
		if (this.popup.isConnected) { this.charts(); }
	}
}
