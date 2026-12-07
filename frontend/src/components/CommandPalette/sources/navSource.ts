import { NAV_AREAS, navVisible, type NavItem } from '@/layouts/sidebar/menuConfig';
import type { Permission } from '@/types/enums';
import { t } from '@/i18n';
import type { CommandItem } from '../types';

/**
 * Mọi trang trong sidebar, dưới dạng lệnh "Đi tới".
 *
 * Đọc thẳng NAV_AREAS thay vì chép danh sách: thêm một trang vào sidebar là ⌘K
 * biết ngay, không phải nhớ cập nhật hai chỗ.
 *
 * Lọc quyền ở CẢ hai cấp (area và item) qua `navVisible` — bỏ sót là guest gõ
 * ⌘K sẽ thấy mục Settings.
 *
 * Nhận `has` chứ không nhận `role` hay một cờ "admin": Sidebar lọc bằng đúng
 * hàm `navVisible` trên cùng danh sách `permissions` của mỗi hàng, nên palette
 * và sidebar không thể bất đồng ý kiến.
 */
export function navSource(has: (permission: Permission) => boolean): CommandItem[] {
  const out: CommandItem[] = [];

  for (const area of NAV_AREAS) {
    if (!navVisible(area, has)) continue;
    for (const section of area.sections) {
      for (const item of section.items.flatMap((i) => [i, ...(i.children ?? [])])) {
        if (!navVisible(item, has)) continue;
        // Hàng cha chỉ là toggle, không phải đích đến.
        if (item.children?.length) continue;
        // Hàng mang query (`kind=bug`) trùng pathname với hàng khác — một dòng
        // trong palette là đủ.
        if (item.search) continue;
        out.push(toCommand(item));
      }
    }
  }
  return out;
}

function toCommand(item: NavItem): CommandItem {
  return {
    id: `goto:${item.path}`,
    group: 'goto',
    title: t(item.labelKey),
    icon: item.icon,
    run: { to: item.path },
  };
}
