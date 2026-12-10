import { findVndAmounts } from './blog-check';
import { getPublicCatalog } from './public-catalog';
import { getContentItems } from './site-content';

/*
 * The money amounts that are true on this site, for rule R18 ("is this amount real?"): the prices of room types and rooms
 * and their deposits from the live catalog, and the amounts the FAQ states (electricity per kWh, service fee...).
 * An amount a post works out by itself (for example 2 x 120,000) is not in this list, so the reviewer is asked to check it.
 */

type CatalogBuilding = { types: Array<{ priceFrom: number; depositVnd?: number | null; rooms: Array<{ monthlyPrice: number }> }>; rooms: Array<{ monthlyPrice: number; depositVnd?: number | null }> };

export function catalogPrices(buildings: CatalogBuilding[]): number[] {
  const prices = new Set<number>();
  const add = (value: number | null | undefined) => { if (value && value > 0) prices.add(value); };
  for (const building of buildings) {
    for (const type of building.types) { add(type.priceFrom); add(type.depositVnd); type.rooms.forEach(room => add(room.monthlyPrice)); }
    for (const room of building.rooms) { add(room.monthlyPrice); add(room.depositVnd); }
  }
  return [...prices];
}

/** Every VND amount written in the English FAQ answers and questions. */
export async function faqPrices(): Promise<number[]> {
  const items = await getContentItems('faq').catch(() => []);
  const amounts = new Set<number>();
  for (const item of items) for (const found of findVndAmounts(`${item.title_en}\n${item.body_en}`)) amounts.add(found.value);
  return [...amounts];
}

/** Catalog prices and FAQ amounts together. Never throws: when a source is down the list is just shorter. */
export async function getKnownPrices(): Promise<number[]> {
  const [catalog, faq] = await Promise.all([getPublicCatalog(undefined, undefined, 'en').catch(() => null), faqPrices()]);
  return [...new Set([...catalogPrices(catalog?.buildings || []), ...faq])];
}
