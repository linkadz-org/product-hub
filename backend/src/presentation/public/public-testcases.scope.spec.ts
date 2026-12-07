import { ForbiddenException } from '@nestjs/common';
import { Permission } from '@core/interfaces';
import { ApiKeyScope } from '@application/api-keys/domain/api-key.enums';
import { Result } from '@shared/logic/result';
import { PublicTestcasesController } from './public-testcases.controller';

/**
 * `PATCH /v1/public/testcases/:projectId/:shortId` is the only route outside
 * `/mcp` that authenticates with `x-api-key`. `ApiKeyGuard` *authenticates* and
 * nothing more — its own comment says the scope ceiling is "gated at the MCP
 * tool boundary" — so this route, which is not an MCP tool, enforced neither
 * half of the two ceilings an API-key write has to clear:
 *
 *   1. the key's own `scope` — a `read-only` key could write a result
 *   2. the key owner's `report.write` — never consulted at all
 *
 * No seeded role reaches the second one (nobody holds `apikey.manage` without
 * `report.write`), but a custom role does: switch on `apikey.manage`, set the
 * Reports area to "View", and that role mints a key which writes what the role
 * itself cannot write over REST.
 */
describe('PublicTestcasesController — API-key write gates', () => {
  const REPORT = { id: 'r1', title: 'Checkout' };

  function controller(opts: { holdsWrite: boolean }) {
    const setResult = { execute: jest.fn().mockResolvedValue(Result.ok(REPORT)) };
    const permissions = {
      can: jest.fn().mockResolvedValue(opts.holdsWrite),
      // An active owner on a role that simply lacks report.write.
      permissionsFor: jest.fn().mockResolvedValue(new Set(['report.read'])),
    };
    return {
      subject: new PublicTestcasesController(setResult as any, permissions as any),
      setResult,
      permissions,
    };
  }

  const req = (scope: ApiKeyScope) =>
    ({
      apiAuth: { tenantId: 't1', userId: 'u1', keyId: 'k1', name: 'CI', scope },
    }) as any;

  const body = { result: 'pass' } as any;

  it('refuses a read-only key even when the owner holds report.write', async () => {
    const { subject, setResult } = controller({ holdsWrite: true });
    await expect(subject.set(req(ApiKeyScope.READ_ONLY), 'p1', 'TC-1', body)).rejects.toThrow(
      ForbiddenException,
    );
    expect(setResult.execute).not.toHaveBeenCalled();
  });

  it("refuses a write key whose owner lacks report.write", async () => {
    const { subject, setResult, permissions } = controller({ holdsWrite: false });
    await expect(subject.set(req(ApiKeyScope.READ_WRITE), 'p1', 'TC-1', body)).rejects.toThrow(
      ForbiddenException,
    );
    expect(permissions.can).toHaveBeenCalledWith('t1', 'u1', Permission.REPORT_WRITE);
    expect(setResult.execute).not.toHaveBeenCalled();
  });

  it('allows a read-write key whose owner holds report.write', async () => {
    const { subject, setResult } = controller({ holdsWrite: true });
    await expect(
      subject.set(req(ApiKeyScope.READ_WRITE), 'p1', 'TC-1', body),
    ).resolves.toBeDefined();
    expect(setResult.execute).toHaveBeenCalledTimes(1);
  });

  it('allows a read-write-delete key — the delete tier may also write', async () => {
    const { subject, setResult } = controller({ holdsWrite: true });
    await expect(
      subject.set(req(ApiKeyScope.READ_WRITE_DELETE), 'p1', 'TC-1', body),
    ).resolves.toBeDefined();
    expect(setResult.execute).toHaveBeenCalledTimes(1);
  });

  it('checks the scope before the owner permission, so a read-only key never hits the DB', async () => {
    const { subject, permissions } = controller({ holdsWrite: true });
    await expect(subject.set(req(ApiKeyScope.READ_ONLY), 'p1', 'TC-1', body)).rejects.toThrow();
    expect(permissions.can).not.toHaveBeenCalled();
  });
});
