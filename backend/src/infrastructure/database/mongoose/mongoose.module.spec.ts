import { Logger } from '@nestjs/common';
import type { Connection } from 'mongoose';
import { reportSearchTextBackfillHazard, reportTenantsWithoutRoles } from './mongoose.module';

function fakeConnection(exec: jest.Mock): Connection {
  return {
    models: {
      Issue: { countDocuments: () => ({ maxTimeMS: () => ({ exec }) }) },
    },
  } as unknown as Connection;
}

/**
 * `reportTenantsWithoutRoles` runs two independent aggregates: one over
 * `Tenant` for tenants missing a system-role *document*, one over `Role` for a
 * stored system role whose permissions are a strict subset of its
 * `DEFAULT_ROLES` set ("out of date"). They are separate remedies, so they are
 * separate execs here.
 */
function fakeRoleSeedConnection(exec: jest.Mock, staleExec?: jest.Mock): Connection {
  return {
    models: {
      Tenant: { aggregate: () => ({ option: () => ({ exec }) }) },
      Role: {
        aggregate: () => ({
          option: () => ({ exec: staleExec ?? jest.fn().mockResolvedValue([]) }),
        }),
      },
    },
  } as unknown as Connection;
}

describe('reportSearchTextBackfillHazard', () => {
  it('không log error khi không có issue nào thiếu searchText', async () => {
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    await reportSearchTextBackfillHazard(fakeConnection(jest.fn().mockResolvedValue(0)));
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('log error kèm số lượng và tên script backfill khi có issue thiếu searchText', async () => {
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    await reportSearchTextBackfillHazard(fakeConnection(jest.fn().mockResolvedValue(42)));
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('42'));
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('backfill-search-text'));
    errorSpy.mockRestore();
  });

  it('bỏ qua an toàn khi connection không có model Issue đăng ký (vd. process khác)', async () => {
    const conn = { models: {} } as unknown as Connection;
    await expect(reportSearchTextBackfillHazard(conn)).resolves.toBeUndefined();
  });

  /**
   * Ca quan trọng nhất: đây chính là regression bản re-review bắt được. Query
   * lỗi (mất kết nối, replica-set election, collection bị khoá — đúng lúc
   * đang deploy) KHÔNG được phép làm hỏng boot. `main.ts` gọi `bootstrap()`
   * trần, không `.catch()`, nên một promise reject ở đây từng chặn
   * `app.listen()` không bao giờ chạy tới.
   */
  it('KHÔNG throw khi countDocuments reject — chỉ log lỗi rồi trả về, không chặn boot', async () => {
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const exec = jest.fn().mockRejectedValue(new Error('connection lost'));
    await expect(reportSearchTextBackfillHazard(fakeConnection(exec))).resolves.toBeUndefined();
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('failed to run'),
      expect.stringContaining('connection lost'),
    );
    errorSpy.mockRestore();
  });
});

describe('reportTenantsWithoutRoles', () => {
  it('logs nothing (just an info line) when every tenant has a roles document', async () => {
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    await reportTenantsWithoutRoles(fakeRoleSeedConnection(jest.fn().mockResolvedValue([])));
    expect(warnSpy).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it('warns with the tenant count and the migrate command when tenants are missing roles', async () => {
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    await reportTenantsWithoutRoles(
      fakeRoleSeedConnection(jest.fn().mockResolvedValue([{ count: 3 }])),
    );
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('3 tenant'));
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('migrate:default-roles:apply'));
    warnSpy.mockRestore();
  });

  it('skips safely when the connection has no Tenant/Role model registered (e.g. another process)', async () => {
    const conn = { models: {} } as unknown as Connection;
    await expect(reportTenantsWithoutRoles(conn)).resolves.toBeUndefined();
  });

  /**
   * Same rule as `reportSearchTextBackfillHazard`: `main.ts` calls
   * `bootstrap()` with no `.catch()`, so a rejected aggregate here must never
   * escape — it can only ever log and return.
   */
  it('does NOT throw when the aggregate rejects — logs and returns, never blocks boot', async () => {
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const exec = jest.fn().mockRejectedValue(new Error('connection lost'));
    await expect(reportTenantsWithoutRoles(fakeRoleSeedConnection(exec))).resolves.toBeUndefined();
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('failed to run'),
      expect.stringContaining('connection lost'),
    );
    errorSpy.mockRestore();
  });

  it('warns "out of date" — distinct from "missing" — when a stored system role lacks default permissions', async () => {
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    await reportTenantsWithoutRoles(
      fakeRoleSeedConnection(
        jest.fn().mockResolvedValue([]),
        jest.fn().mockResolvedValue([{ tenants: 3, roles: 3 }]),
      ),
    );

    const messages = warnSpy.mock.calls.map((c) => String(c[0]));
    const stale = messages.find((m) => m.includes('out of date'));
    expect(stale).toBeDefined();
    expect(stale).toContain('3 tenant');
    expect(stale).toContain('migrate:default-roles:apply');
    // The two hazards must never read as the same thing.
    expect(stale).not.toContain('missing one or more system roles');
    warnSpy.mockRestore();
  });

  it('reports missing and out-of-date as two separate warnings', async () => {
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    await reportTenantsWithoutRoles(
      fakeRoleSeedConnection(
        jest.fn().mockResolvedValue([{ count: 1 }]),
        jest.fn().mockResolvedValue([{ tenants: 2, roles: 2 }]),
      ),
    );

    expect(warnSpy).toHaveBeenCalledTimes(2);
    expect(warnSpy.mock.calls.some((c) => String(c[0]).includes('missing'))).toBe(true);
    expect(warnSpy.mock.calls.some((c) => String(c[0]).includes('out of date'))).toBe(true);
    warnSpy.mockRestore();
  });

  it('does NOT throw when the out-of-date aggregate rejects — logs and returns', async () => {
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    await expect(
      reportTenantsWithoutRoles(
        fakeRoleSeedConnection(
          jest.fn().mockResolvedValue([]),
          jest.fn().mockRejectedValue(new Error('stale check lost')),
        ),
      ),
    ).resolves.toBeUndefined();
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('failed to run'),
      expect.stringContaining('stale check lost'),
    );
    errorSpy.mockRestore();
  });
});
