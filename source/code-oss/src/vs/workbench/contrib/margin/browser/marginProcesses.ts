/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, addDisposableListener, append } from '../../../../base/browser/dom.js';
import { Disposable } from '../../../../base/common/lifecycle.js';
import { ProcessItem } from '../../../../base/common/processes.js';
import { localize } from '../../../../nls.js';
import { groupProcesses, MarginVitalsReading, ProcessGroup, ResourceKind, resourceKinds, resourceShares, usageLevel } from './marginActivity.js';
import './marginProcesses.css';

const resources = {
	cpu: { label: 'CPU', help: localize('process.cpu', "How hard your processor is working.") },
	memory: { label: localize('process.mem', "Memory"), help: localize('process.memory', "Space in use by your running apps and system.") },
	gpu: { label: 'GPU', help: localize('process.gpu', "How busy your graphics processor is.") }
};
const groups: [ProcessGroup, string, string][] = [
	['windows', 'window', localize('process.windows', "Editor windows")],
	['extensions', 'extensions', localize('process.extensions', "Extensions and language tools")],
	['terminals', 'terminal', localize('process.terms', "Terminals and tasks")],
	['graphics', 'device-desktop', localize('process.graphics', "Graphics")],
	['services', 'server-process', localize('process.background', "Margin and background services")]
];
const size = (bytes: number) => bytes >= 2 ** 30 ? (bytes / 2 ** 30).toFixed(1) + ' GB' : Math.round(bytes / 2 ** 20) + ' MB';

/** Process Explorer opens on the overview, with the original interactive tree available on demand. */
export class MarginProcesses extends Disposable {
	readonly toolbar = $('div.margin-process-toolbar');
	readonly summary = $('div.margin-process-summary');
	readonly details = $('div.margin-process-tree');
	private readonly overview = $<HTMLButtonElement>('button', { type: 'button' });
	private readonly full = $<HTMLButtonElement>('button', { type: 'button' });
	private readonly status = $('strong');
	private readonly totals = new Map<ResourceKind, { value: HTMLElement; fill: HTMLElement; detail: HTMLElement }>();
	private readonly rows = new Map<ProcessGroup, { row: HTMLElement; memory: HTMLElement; cpu: HTMLElement }>();
	private readonly fallback = $('p.margin-process-fallback');

	constructor(container: HTMLElement, layout: () => void) {
		super();
		container.classList.add('margin-process');
		append(container, this.toolbar);
		const heading = append(this.toolbar, $('span.margin-process-title'));
		append(heading, $('span.codicon.codicon-pulse'));
		append(heading, $('span')).textContent = localize('process.title', "Process Explorer");
		const tabs = append(this.toolbar, $('div.margin-process-modes', { role: 'group', 'aria-label': localize('process.mode', "Detail level") }));
		append(tabs, this.overview).textContent = localize('process.overview', "Overview");
		append(tabs, this.full).textContent = localize('process.full', "All processes");
		append(container, this.summary);
		append(container, this.details);
		const switchTo = (advanced: boolean) => {
			this.overview.setAttribute('aria-pressed', String(!advanced));
			this.full.setAttribute('aria-pressed', String(advanced));
			this.summary.hidden = advanced;
			this.details.hidden = !advanced;
			layout();
		};
		this._register(addDisposableListener(this.overview, 'click', () => switchTo(false)));
		this._register(addDisposableListener(this.full, 'click', () => switchTo(true)));
		switchTo(false);
		const main = append(this.summary, $('div.margin-process-main'));
		const headline = append(main, $('h2'));
		append(headline, this.status).textContent = localize('process.system', "System activity");
		append(headline, $('span')).textContent = localize('process.allApps', "All apps on this computer");
		const gauges = append(main, $('div.margin-process-gauges'));
		for (const kind of resourceKinds) {
			const meter = append(gauges, $('div.margin-process-gauge'));
			const top = append(meter, $('div'));
			append(top, $('span')).textContent = resources[kind].label;
			top.title = resources[kind].help;
			const value = append(top, $('strong'));
			const fill = append(append(meter, $('div.margin-process-track')), $('span'));
			const detail = append(meter, $('span'));
			this.totals.set(kind, { value, fill, detail });
		}
		const labels = append(main, $('div.margin-process-line.labels'));
		append(labels, $('strong')).textContent = localize('process.inside', "Inside Margin");
		append(labels, $('span')).textContent = resources.cpu.label;
		append(labels, $('span')).textContent = resources.memory.label;
		for (const [group, icon, text] of groups) {
			const row = append(main, $('div.margin-process-line'));
			const title = append(row, $('div'));
			append(title, $('span.codicon.codicon-' + icon));
			append(title, $('span')).textContent = text;
			this.rows.set(group, { row, cpu: append(row, $('span')), memory: append(row, $('span')) });
		}
		append(main, this.fallback);
		this.update(undefined, undefined, new Map());
	}

	focus(): void { this.overview.focus(); }

	update(reading: MarginVitalsReading | undefined, local: ProcessItem | undefined, names: ReadonlyMap<number, string>): void {
		const values = resourceShares(reading || {});
		const high = resourceKinds.filter(key => (values[key] ?? 0) >= .85);
		this.status.textContent = high.length ? localize('process.high', "High {0} use", high.map(k => resources[k].label).join(' · ')) : localize('process.system', "System activity");
		for (const [kind, gauge] of this.totals) {
			const value = values[kind];
			const percent = value === undefined ? '—' : Math.round(value * 100) + '%';
			gauge.value.textContent = percent;
			gauge.fill.style.width = value === undefined ? '0' : percent;
			gauge.fill.dataset.level = value === undefined ? '' : usageLevel(value);
			gauge.detail.textContent = value === undefined ? localize('process.unavailable', "No reading")
				: kind === 'memory' && reading?.memoryTotal ? localize('process.total', "{0} of {1}", size(value * reading.memoryTotal), size(reading.memoryTotal))
				: value >= .85 ? localize('process.busy', "High use") : value >= .5 ? localize('process.medium', "Moderate use") : localize('process.low', "Light use");
		}
		const usage = local ? groupProcesses(local, names) : undefined;
		this.fallback.hidden = !!usage;
		this.fallback.textContent = localize('process.error', "Waiting for local app activity…");
		for (const [key, { row, cpu, memory }] of this.rows) {
			const use = usage?.get(key);
			row.hidden = !use;
			if (!use) { continue; }
			const cores = reading?.cores;
			const share = cores && cores > 0 ? use.cpu / cores : undefined;
			cpu.textContent = share === undefined ? '—' : share > 0 && share < .1 ? '<0.1%' : Math.min(100, share).toFixed(1) + '%';
			memory.textContent = size(use.bytes);
		}
	}
}
