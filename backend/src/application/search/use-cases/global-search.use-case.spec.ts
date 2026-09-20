import { Logger } from '@nestjs/common';
import { Permission } from '@core/interfaces';
import { IssueKind } from '@application/issues/domain/enums/issue.enums';
import { GlobalSearchUseCase, issueKindsFor } from './global-search.use-case';
import { SearchType } from '../domain/enums/search-type.enum';
import { ISearchableRepository } from '../repositories/searchable.repository';
import { SearchGroup } from '../domain/search-result.type';

const hit = (title: string, over: Partial<SearchGroup['items'][0]> = {}) => ({
  id: title,
  ref: '',
  title,
  subtitle: '',
  url: '/x',
  icon: 'tasks',
  score: 0,
  updatedAt: new Date('2020-01-01'),
  ...over,
});

const repo = (type: SearchType, items: SearchGroup['items'], delayMs = 0): ISearchableRepository => ({
  type,
  search: () =>
    new Promise((res) => setTimeout(() => res({ type, total: items.length, items }), delayMs)),
});

/** A caller who may read every searchable type — what every pre-existing case
 *  in this file assumed before read filtering landed. */
const ALL_READS: ReadonlySet<Permission> = new Set([
  Permission.ISSUE_READ_TASK,
  Permission.ISSUE_READ_BUG,
  Permission.DOC_READ,
  Permission.ROADMAP_READ,
  Permission.PROJECT_READ,
  Permission.REPORT_READ,
]);

const only = (...perms: Permission[]): ReadonlySet<Permission> => new Set(perms);

describe('GlobalSearchUseCase', () => {
  it('trả rỗng và KHÔNG gọi repository nào khi q ngắn hơn 2 ký tự', async () => {
    const search = jest.fn();
    const uc = new GlobalSearchUseCase([{ type: SearchType.ISSUE, search }]);
    const out = await uc.execute({ permissions: ALL_READS, tenantId: 't1', q: 'a' });
    expect(out.groups).toEqual([]);
    expect(search).not.toHaveBeenCalled();
  });

  it('chuẩn hoá q trước khi đưa xuống repository', async () => {
    const search = jest.fn().mockResolvedValue({ type: SearchType.ISSUE, total: 0, items: [] });
    const uc = new GlobalSearchUseCase([{ type: SearchType.ISSUE, search }]);
    await uc.execute({ permissions: ALL_READS, tenantId: 't1', q: 'Đăng Nhập' });
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ q: 'dang nhap' }));
  });

  it('một repository lỗi không làm hỏng các nhóm khác, và log warn kèm type', async () => {
    const bad: ISearchableRepository = {
      type: SearchType.DOC,
      search: () => Promise.reject(new Error('boom')),
    };
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const uc = new GlobalSearchUseCase([repo(SearchType.ISSUE, [hit('ok')]), bad]);
    const out = await uc.execute({ permissions: ALL_READS, tenantId: 't1', q: 'ok' });
    expect(out.groups.map((g) => g.type)).toEqual([SearchType.ISSUE]);
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining(SearchType.DOC));
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('boom'));
    warnSpy.mockRestore();
  });

  it('một repository throw đồng bộ (không async) cũng bị chặn lại, không làm sập execute()', async () => {
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const syncThrow: ISearchableRepository = {
      type: SearchType.DOC,
      search: () => {
        throw new Error('sync boom');
      },
    };
    const uc = new GlobalSearchUseCase([repo(SearchType.ISSUE, [hit('ok')]), syncThrow]);
    const out = await uc.execute({ permissions: ALL_READS, tenantId: 't1', q: 'ok' });
    expect(out.groups.map((g) => g.type)).toEqual([SearchType.ISSUE]);
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('sync boom'));
    warnSpy.mockRestore();
  });

  it('repository quá chậm bị bỏ qua, phần còn lại vẫn trả về, và log warn kèm type + lý do timeout', async () => {
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const uc = new GlobalSearchUseCase(
      [repo(SearchType.ISSUE, [hit('nhanh')]), repo(SearchType.DOC, [hit('cham')], 3000)],
      50, // timeout ms, rút ngắn cho test
    );
    const out = await uc.execute({ permissions: ALL_READS, tenantId: 't1', q: 'ab' });
    expect(out.groups.map((g) => g.type)).toEqual([SearchType.ISSUE]);
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining(SearchType.DOC));
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('timed out'));
    warnSpy.mockRestore();
  });

  it('không đợi repository chậm — trả về trong khoảng thời gian của timeout, không phải delay của repo', async () => {
    const uc = new GlobalSearchUseCase(
      [repo(SearchType.ISSUE, [hit('nhanh')]), repo(SearchType.DOC, [hit('cham')], 3000)],
      50,
    );
    const start = Date.now();
    await uc.execute({ permissions: ALL_READS, tenantId: 't1', q: 'ab' });
    const elapsed = Date.now() - start;
    expect(elapsed).toBeLessThan(500);
  });

  it('khớp đầu chuỗi xếp trên khớp giữa chuỗi', async () => {
    const uc = new GlobalSearchUseCase([
      repo(SearchType.ISSUE, [hit('sua loi dang nhap'), hit('dang nhap loi')]),
    ]);
    const out = await uc.execute({ permissions: ALL_READS, tenantId: 't1', q: 'dang nhap' });
    expect(out.groups[0].items[0].title).toBe('dang nhap loi');
  });

  it('chỉ hỏi những loại được yêu cầu qua `types`', async () => {
    const docSearch = jest.fn();
    const uc = new GlobalSearchUseCase([
      repo(SearchType.ISSUE, [hit('a')]),
      { type: SearchType.DOC, search: docSearch },
    ]);
    await uc.execute({ permissions: ALL_READS, tenantId: 't1', q: 'ab', types: [SearchType.ISSUE] });
    expect(docSearch).not.toHaveBeenCalled();
  });

  it('hai repository cùng type (doc + doc-page) được gộp thành một nhóm chứa cả hai kết quả', async () => {
    const uc = new GlobalSearchUseCase([
      repo(SearchType.DOC, [hit('tai lieu a')]),
      repo(SearchType.DOC, [hit('trang b')]),
    ]);
    const out = await uc.execute({ permissions: ALL_READS, tenantId: 't1', q: 'ab' });
    expect(out.groups).toHaveLength(1);
    expect(out.groups[0].type).toBe(SearchType.DOC);
    expect(out.groups[0].total).toBe(2);
    expect(out.groups[0].items.map((i) => i.title).sort()).toEqual(['tai lieu a', 'trang b']);
  });

  it('kẹp limit về tối đa 20 sau khi gộp', async () => {
    const items = Array.from({ length: 15 }, (_, i) => hit(`item ${i}`));
    const uc = new GlobalSearchUseCase([
      repo(SearchType.ISSUE, items),
      repo(SearchType.ISSUE, items.map((h) => ({ ...h, id: h.id + '-b' }))),
    ]);
    const out = await uc.execute({ permissions: ALL_READS, tenantId: 't1', q: 'item', limit: 100 });
    expect(out.groups[0].items.length).toBeLessThanOrEqual(20);
  });

  it('luôn truyền tenantId xuống mọi repository', async () => {
    const search = jest.fn().mockResolvedValue({ type: SearchType.ISSUE, total: 0, items: [] });
    const uc = new GlobalSearchUseCase([{ type: SearchType.ISSUE, search }]);
    await uc.execute({ permissions: ALL_READS, tenantId: 'tenant-42', q: 'ab' });
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-42' }));
  });

  // ── Read filtering (Task 11, Item A) ────────────────────────────────────
  //
  // `GET /v1/search` is `@AuthenticatedOnly()` and fans out across every
  // type, so the caller's read permissions are the only thing keeping a
  // group out of the reply. Each expectation names the HTTP endpoint that
  // owns the type and the `@Requires` on it.

  describe('lọc theo quyền đọc của người gọi', () => {
    const everyType = () => [
      repo(SearchType.ISSUE, [hit('an issue')]),
      repo(SearchType.DOC, [hit('a doc')]),
      repo(SearchType.ROADMAP_ITEM, [hit('an item')]),
      repo(SearchType.PROJECT, [hit('a project')]),
      repo(SearchType.REPORT, [hit('a report')]),
      repo(SearchType.TESTCASE, [hit('a test case')]),
    ];

    it('người giữ đủ quyền đọc vẫn thấy cả sáu nhóm', async () => {
      const uc = new GlobalSearchUseCase(everyType());
      const out = await uc.execute({ permissions: ALL_READS, tenantId: 't1', q: 'a' + 'a' });
      expect(out.groups.map((g) => g.type).sort()).toEqual(
        [
          SearchType.DOC,
          SearchType.ISSUE,
          SearchType.PROJECT,
          SearchType.REPORT,
          SearchType.ROADMAP_ITEM,
          SearchType.TESTCASE,
        ].sort(),
      );
    });

    it('không có quyền nào thì không nhóm nào trả về', async () => {
      const uc = new GlobalSearchUseCase(everyType());
      const out = await uc.execute({ permissions: only(), tenantId: 't1', q: 'aa' });
      expect(out.groups).toEqual([]);
    });

    // The brief's named case: docs.controller.ts GET /docs is
    // @Requires(doc.read), so a role without it gets no doc group at all.
    it('thiếu doc.read: không có nhóm Docs và repository docs KHÔNG bị gọi', async () => {
      const docSearch = jest.fn();
      const uc = new GlobalSearchUseCase([
        repo(SearchType.ISSUE, [hit('an issue')]),
        { type: SearchType.DOC, search: docSearch },
      ]);
      const out = await uc.execute({
        permissions: only(Permission.ISSUE_READ_TASK, Permission.ISSUE_READ_BUG),
        tenantId: 't1',
        q: 'aa',
      });
      expect(out.groups.map((g) => g.type)).toEqual([SearchType.ISSUE]);
      expect(docSearch).not.toHaveBeenCalled();
    });

    it.each([
      [SearchType.ROADMAP_ITEM, Permission.ROADMAP_READ],
      [SearchType.PROJECT, Permission.PROJECT_READ],
      [SearchType.REPORT, Permission.REPORT_READ],
      // A test case has no endpoint of its own — reports.controller.ts
      // GET /reports/:id, @Requires(report.read), is the only HTTP way in.
      [SearchType.TESTCASE, Permission.REPORT_READ],
    ])('%s chỉ trả về khi người gọi giữ %s', async (type, permission) => {
      const uc = new GlobalSearchUseCase([repo(type, [hit('x')])]);
      const withOut = await uc.execute({ permissions: only(), tenantId: 't1', q: 'aa' });
      expect(withOut.groups).toEqual([]);
      const withIt = await uc.execute({ permissions: only(permission), tenantId: 't1', q: 'aa' });
      expect(withIt.groups.map((g) => g.type)).toEqual([type]);
    });

    it('report.read mở cả nhóm Reports lẫn nhóm Test cases', async () => {
      const uc = new GlobalSearchUseCase([
        repo(SearchType.REPORT, [hit('a report')]),
        repo(SearchType.TESTCASE, [hit('a case')]),
      ]);
      const out = await uc.execute({
        permissions: only(Permission.REPORT_READ),
        tenantId: 't1',
        q: 'aa',
      });
      expect(out.groups.map((g) => g.type).sort()).toEqual(
        [SearchType.REPORT, SearchType.TESTCASE].sort(),
      );
    });

    it('một `types=` do client chọn KHÔNG vượt qua được bộ lọc quyền', async () => {
      const docSearch = jest.fn();
      const uc = new GlobalSearchUseCase([{ type: SearchType.DOC, search: docSearch }]);
      const out = await uc.execute({
        permissions: only(Permission.PROJECT_READ),
        tenantId: 't1',
        q: 'aa',
        types: [SearchType.DOC],
      });
      expect(out.groups).toEqual([]);
      expect(docSearch).not.toHaveBeenCalled();
    });

    describe('issue: hai quyền theo kind, không phải một', () => {
      it('giữ cả hai kind thì KHÔNG truyền issueKinds (không thu hẹp gì)', async () => {
        const search = jest.fn().mockResolvedValue({ type: SearchType.ISSUE, total: 0, items: [] });
        const uc = new GlobalSearchUseCase([{ type: SearchType.ISSUE, search }]);
        await uc.execute({ permissions: ALL_READS, tenantId: 't1', q: 'aa' });
        expect(search).toHaveBeenCalledWith(expect.objectContaining({ issueKinds: undefined }));
      });

      it.each([
        [Permission.ISSUE_READ_TASK, IssueKind.TASK],
        [Permission.ISSUE_READ_BUG, IssueKind.BUG],
      ])('chỉ giữ %s thì truy vấn bị thu hẹp về %s', async (permission, kind) => {
        const search = jest.fn().mockResolvedValue({ type: SearchType.ISSUE, total: 0, items: [] });
        const uc = new GlobalSearchUseCase([{ type: SearchType.ISSUE, search }]);
        await uc.execute({ permissions: only(permission), tenantId: 't1', q: 'aa' });
        expect(search).toHaveBeenCalledWith(expect.objectContaining({ issueKinds: [kind] }));
      });

      it('không giữ kind nào thì repository issues KHÔNG bị gọi', async () => {
        const search = jest.fn();
        const uc = new GlobalSearchUseCase([{ type: SearchType.ISSUE, search }]);
        const out = await uc.execute({
          permissions: only(Permission.DOC_READ),
          tenantId: 't1',
          q: 'aa',
        });
        expect(out.groups).toEqual([]);
        expect(search).not.toHaveBeenCalled();
      });
    });

    it('issueKindsFor liệt kê đúng các kind đọc được', () => {
      expect(issueKindsFor(new Set())).toEqual([]);
      expect(issueKindsFor(only(Permission.ISSUE_READ_BUG))).toEqual([IssueKind.BUG]);
      expect(issueKindsFor(ALL_READS)).toEqual([IssueKind.TASK, IssueKind.BUG]);
    });
  });
});
