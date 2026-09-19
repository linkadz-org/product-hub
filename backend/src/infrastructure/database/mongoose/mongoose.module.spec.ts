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

function fakeRoleSeedConnection(exec: jest.Mock): Connection {
  return {
    models: {
      Tenant: { aggregate: () => ({ option: () => ({ exec }) }) },
      Role: {},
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
});
