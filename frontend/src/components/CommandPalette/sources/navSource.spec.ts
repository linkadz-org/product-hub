import { describe, expect, it } from 'vitest';
import { NAV_AREAS } from '@/layouts/sidebar/menuConfig';
import { Permission } from '@/types/enums';
import { navSource } from './navSource';

/** Không có quyền nào — guest. */
const none = () => false;
/** Có tất cả — admin. */
const all = () => true;

describe('navSource', () => {
  it('KHÔNG trả mục cần quyền cho người không có quyền đó', () => {
    const paths = navSource(none).map((i) => i.run.to);
    expect(paths).not.toContain('/admin/settings');
    expect(paths).not.toContain('/admin/people');
    expect(paths).not.toContain('/design-patterns');
  });

  it('trả mục admin cho admin', () => {
    expect(navSource(all).map((i) => i.run.to)).toContain('/admin/settings');
  });

  it('Settings mở cho apikey.manage, People thì không', () => {
    // Hai hàng cùng nằm trong More nhưng đọc hai quyền khác nhau — đây là
    // chỗ một cờ `adminOnly` duy nhất không diễn tả được.
    const paths = navSource((p) => p === Permission.APIKEY_MANAGE).map((i) => i.run.to);
    expect(paths).toContain('/admin/settings');
    expect(paths).not.toContain('/admin/people');
  });

  it('phủ hết các mục không-admin trong NAV_AREAS', () => {
    const expected = NAV_AREAS
      .filter((a) => !a.permissions)
      .flatMap((a) => a.sections)
      .flatMap((s) => s.items)
      .flatMap((i) => [i, ...(i.children ?? [])])
      // Hàng có `search` là cùng pathname với hàng khác — palette gộp làm một.
      .filter((i) => !i.permissions && !i.search && !i.children);
    const got = new Set(navSource(none).map((i) => i.run.to));
    for (const item of expected) expect(got.has(item.path)).toBe(true);
  });
});
