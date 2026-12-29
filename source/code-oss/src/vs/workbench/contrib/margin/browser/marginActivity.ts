/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { ProcessItem } from '../../../../base/common/processes.js';

/** One sample of the machine. Shares run from 0 to 1 and memory is in bytes. */
export interface MarginVitalsReading { cpu?: number; cores?: number; gpu?: number; memoryUsed?: number; memoryTotal?: number }
export type ResourceKind = 'cpu' | 'memory' | 'gpu';
export const resourceKinds: readonly ResourceKind[] = ['cpu', 'memory', 'gpu'];

export function usageLevel(share: number): 'high' | 'busy' | 'calm' {
	return share >= .85 ? 'high' : share >= .5 ? 'busy' : 'calm';
}

/** Don't turn a missing GPU or a failed host sample into a reassuring 0%. */
export function resourceShares(reading: MarginVitalsReading): Record<ResourceKind, number | undefined> {
	const share = (value?: number) => typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : undefined;
	const total = reading.memoryTotal;
	return {
		cpu: share(reading.cpu),
		memory: total && Number.isFinite(total) && total > 0 && typeof reading.memoryUsed === 'number' ? share(reading.memoryUsed / total) : undefined,
		gpu: share(reading.gpu),
	};
}

export type ProcessGroup = 'windows' | 'extensions' | 'graphics' | 'terminals' | 'services';
export interface ProcessUse { count: number; bytes: number; cpu: number }

/** Count each local PID once. Don't display command lines, filesystem paths or window titles. */
export function groupProcesses(root: ProcessItem, names: ReadonlyMap<number, string>): Map<ProcessGroup, ProcessUse> {
	const result = new Map<ProcessGroup, ProcessUse>();
	const visited = new Set<number>();
	const collect = (item: ProcessItem, parent: ProcessGroup) => {
		if (visited.has(item.pid)) { return; }
		visited.add(item.pid);
		const name = names.get(item.pid) || item.name;
		const group: ProcessGroup = item === root ? 'services'
			: /^window\b|^renderer\b/i.test(name) ? 'windows'
			: /gpu-process|^gpu\b/i.test(name) ? 'graphics'
			: /extension.?host|language.?server|tsserver/i.test(name) ? 'extensions'
			: /pty.?host|^terminal\b/i.test(name) ? 'terminals' : parent;
		const usage = result.get(group) ?? { count: 0, bytes: 0, cpu: 0 };
		usage.count++;
		if (Number.isFinite(item.load) && item.load > 0) { usage.cpu += item.load; }
		if (Number.isFinite(item.mem) && item.mem > 0) { usage.bytes += item.mem; }
		result.set(group, usage);
		item.children?.forEach(child => collect(child, group));
	};
	collect(root, 'services');
	return result;
}
