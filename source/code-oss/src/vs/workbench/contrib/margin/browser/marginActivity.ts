/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/** One sample of the machine. Shares run from 0 to 1 and memory is in bytes. */
export interface MarginVitalsReading { cpu?: number; gpu?: number; memoryUsed?: number; memoryTotal?: number }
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
