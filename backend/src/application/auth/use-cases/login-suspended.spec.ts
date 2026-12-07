import { UserEntity } from '@application/users/domain/entities/user.entity';
import { LoginUseCase } from './login.use-case';

/**
 * A suspended account is already refused by every gated route — it resolves to
 * no role key, which is the resolver's deny-all branch. Login is stopped as
 * well for two reasons:
 *
 *  - without it the person signs in successfully and lands in an application
 *    where everything 403s, which reads as the product being broken rather
 *    than as their access having been withdrawn (`/v1/auth/me` is
 *    `@AuthenticatedOnly`, so it answers, with an empty permission set);
 *  - a token that resolves nothing is still a valid token, and not issuing one
 *    is strictly less surface.
 *
 * The message says *why*, like the workspace-suspension message directly
 * above it and unlike the deliberately-vague credentials one: at this point
 * the password has already been verified, so there is nothing left to
 * enumerate.
 */
function user(isActive: boolean | undefined) {
  return UserEntity.create({
    tenantId: 't1',
    email: 'ada@acme.co',
    name: 'Ada',
    passwordHash: 'hashed',
    role: 'admin',
    isActive,
  }).getValue();
}

function harness(isActive: boolean | undefined) {
  const users = { findByEmail: jest.fn(async () => user(isActive)) };
  const password = { compare: jest.fn(async () => true), hash: jest.fn() };
  const tenants = { findById: jest.fn(async () => ({ isSuspended: false })) };
  const jwt = { signAsync: jest.fn(async () => 'token') };
  return new LoginUseCase(
    users as never,
    tenants as never,
    password as never,
    jwt as never,
  );
}

describe('login refuses a suspended account', () => {
  it('refuses when the account is suspended', async () => {
    const result = await harness(false).execute({
      dto: { email: 'ada@acme.co', password: 'pw' } as never,
    });
    expect(result.isFailure).toBe(true);
    expect(result.error).toMatch(/suspended/i);
  });

  it('does not reuse the vague credentials message', async () => {
    const result = await harness(false).execute({
      dto: { email: 'ada@acme.co', password: 'pw' } as never,
    });
    expect(result.error).not.toMatch(/invalid email or password/i);
  });

  it('admits an active account', async () => {
    const result = await harness(true).execute({
      dto: { email: 'ada@acme.co', password: 'pw' } as never,
    });
    expect(result.isSuccess).toBe(true);
  });

  /** A document written before the field existed must not read as suspended. */
  it('admits an account with no isActive field at all', async () => {
    const result = await harness(undefined).execute({
      dto: { email: 'ada@acme.co', password: 'pw' } as never,
    });
    expect(result.isSuccess).toBe(true);
  });
});
