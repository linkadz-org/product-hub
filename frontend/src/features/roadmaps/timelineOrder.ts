import type { RoadmapItem } from '@/types/dto';
import { isEpoch, toEpoch } from '@/components/GanttChart';

/** Earliest `endDate` first, no end date last. Ties compare equal, so the
 *  (stable) sort leaves them in the order they were already in. */
function byEndDate(a: RoadmapItem, b: RoadmapItem): number {
  const ea = toEpoch(a.endDate);
  const eb = toEpoch(b.endDate);
  if (isEpoch(ea) && isEpoch(eb)) return ea - eb;
  return isEpoch(ea) ? -1 : isEpoch(eb) ? 1 : 0;
}

/**
 * The roadmap's items with the **charted** ones rearranged by end date.
 *
 * An item's place is its index in the roadmap's one items array, which the board
 * columns read too. So the charted items only trade places among the slots they
 * already hold: everything the timeline isn't showing (another column, filtered
 * out, another sprint) stays exactly where it was. The full array comes back,
 * because that is what a save writes.
 *
 * Returns `allItems` itself when there is nothing to change.
 */
export function rearrangeByEndDate(
  allItems: RoadmapItem[],
  charted: RoadmapItem[],
): RoadmapItem[] {
  const ids = new Set(charted.map((i) => i.id));
  const sorted = allItems.filter((i) => ids.has(i.id)).sort(byEndDate);
  let slot = 0;
  const next = allItems.map((i) => (ids.has(i.id) ? sorted[slot++] : i));
  return next.some((item, i) => item !== allItems[i]) ? next : allItems;
}
