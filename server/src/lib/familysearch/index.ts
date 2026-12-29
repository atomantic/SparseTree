/**
 * FamilySearch API integration modules
 */

export { fsc } from './client.ts';
export { fscget } from './fetcher.ts';
export type { FetchError } from './fetcher.ts';
// @ts-expect-error - Legacy JS module kept as JS due to complexity
export { json2person } from './transformer.js';
