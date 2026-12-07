import { t } from '@/i18n';
import type { CommandItem } from '../types';

/** Lệnh tạo mới. Mỗi lệnh có gate riêng (`issue.write` + quyền đọc đúng loại):
 *  hiện ra rồi báo lỗi khi bấm là tệ hơn không hiện. */
export function actionSource(gates: { canCreateTask: boolean; canCreateBug: boolean }): CommandItem[] {
  const items: CommandItem[] = [];
  if (gates.canCreateTask) {
    items.push({ id: 'create:task', group: 'create', title: t('palette.createTask'), icon: 'tasks', run: { to: '/tasks/new' } });
  }
  if (gates.canCreateBug) {
    items.push({ id: 'create:bug', group: 'create', title: t('palette.createBug'), icon: 'bug', run: { to: '/bugs/new' } });
  }
  return items;
}
