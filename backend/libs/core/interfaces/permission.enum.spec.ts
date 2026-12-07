import { readFileSync } from 'fs';
import { join } from 'path';
import { ALL_PERMISSIONS, Permission, isPermission } from './permission.enum';

describe('Permission catalogue', () => {
  it('has exactly 44 permissions', () => {
    expect(ALL_PERMISSIONS).toHaveLength(44);
  });

  it('has no duplicates', () => {
    expect(new Set(ALL_PERMISSIONS).size).toBe(ALL_PERMISSIONS.length);
  });

  it('every value is <area>.<action> in lower kebab-free dot form', () => {
    for (const p of ALL_PERMISSIONS) {
      expect(p).toMatch(/^[a-z]+(\.[a-z]+){1,2}$/);
    }
  });

  it('isPermission accepts catalogue values and rejects others', () => {
    expect(isPermission(Permission.ISSUE_WRITE)).toBe(true);
    expect(isPermission('issue.destroy')).toBe(false);
    expect(isPermission('')).toBe(false);
  });

  // Drift guard: frontend enums are hand-mirrored, nothing generates them.
  // NOTE: this reads across the app boundary into the frontend tree. That
  // couples this backend-only suite to the frontend tree's presence — a
  // backend-only Docker build or CI context without frontend/ checked out
  // will fail this test with a bare ENOENT from readFileSync, not a helpful
  // message. If you see ENOENT here, that's why — it isn't a permission
  // drift.
  it('frontend mirror lists the same 44 values', () => {
    const src = readFileSync(
      join(__dirname, '../../../../frontend/src/types/enums.ts'),
      'utf8',
    );
    const block = src.match(/export enum Permission \{([\s\S]*?)\n\}/);
    expect(block).not.toBeNull();
    const mirrored = [...block![1].matchAll(/=\s*'([^']+)'/g)].map((m) => m[1]);
    expect(mirrored.sort()).toEqual([...ALL_PERMISSIONS].sort());
  });
});
