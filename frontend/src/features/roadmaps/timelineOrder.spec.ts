import { describe, expect, it } from 'vitest';
import type { RoadmapItem } from '@/types/dto';
import { rearrangeByEndDate } from './timelineOrder';

const item = (id: string, endDate = '', startDate = ''): RoadmapItem =>
  ({ id, endDate, startDate }) as unknown as RoadmapItem;
const ids = (items: RoadmapItem[]) => items.map((i) => i.id).join(' ');

describe('rearrangeByEndDate', () => {
  it('orders by end date, not start date', () => {
    const all = [
      item('long', '2026-12-20', '2026-10-01'),
      item('short', '2026-11-05', '2026-11-01'),
      item('mid', '2026-11-30', '2026-10-15'),
    ];
    expect(ids(rearrangeByEndDate(all, all))).toBe('short mid long');
  });

  it('puts items with no end date last and keeps ties in their current order', () => {
    const all = [
      item('none1'),
      item('b', '2026-11-05'),
      item('none2'),
      item('a', '2026-11-05'),
      item('first', '2026-11-01'),
    ];
    expect(ids(rearrangeByEndDate(all, all))).toBe('first b a none1 none2');
  });

  it('keeps every uncharted item in its exact slot', () => {
    const c = item('c', '2026-12-03');
    const a = item('a', '2026-12-01');
    const b = item('b', '2026-12-02');
    const all = [item('x', '2026-12-31'), c, item('y'), a, b, item('z', '2026-01-01')];
    expect(ids(rearrangeByEndDate(all, [c, a, b]))).toBe('x a y b c z');
  });

  it('returns the same array when already in order, and never mutates its input', () => {
    const sorted = [item('a', '2026-11-01'), item('b', '2026-11-02'), item('n')];
    expect(rearrangeByEndDate(sorted, sorted)).toBe(sorted);

    const unsorted = [item('b', '2026-11-02'), item('a', '2026-11-01')];
    rearrangeByEndDate(unsorted, unsorted);
    expect(ids(unsorted)).toBe('b a');
  });
});
