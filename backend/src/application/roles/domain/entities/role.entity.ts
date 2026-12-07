import { isPermission, Permission } from '@core/interfaces';
import { RoleProps } from './role.props';

const KEY_RE = /^[a-z][a-z0-9-]{1,31}$/;

export class RoleEntity {
  private constructor(private props: RoleProps) {}

  static create(props: RoleProps): RoleEntity {
    if (!KEY_RE.test(props.key)) throw new Error('ROLE_KEY_INVALID');
    const entity = new RoleEntity({ ...props, permissions: [] });
    entity.rename(props.name, props.description);
    entity.setPermissions(props.permissions);
    return entity;
  }

  rename(name: string, description = ''): void {
    const trimmed = (name ?? '').trim();
    if (!trimmed) throw new Error('ROLE_NAME_REQUIRED');
    this.props.name = trimmed;
    this.props.description = (description ?? '').trim();
  }

  setPermissions(permissions: string[]): void {
    for (const p of permissions) {
      if (!isPermission(p)) throw new Error('UNKNOWN_PERMISSION');
    }
    this.props.permissions = [...new Set(permissions)];
  }

  has(p: Permission): boolean {
    return this.props.permissions.includes(p);
  }

  get id() { return this.props.id; }
  get tenantId() { return this.props.tenantId; }
  get key() { return this.props.key; }
  get name() { return this.props.name; }
  get description() { return this.props.description; }
  get permissions(): string[] { return [...this.props.permissions]; }
  get isSystem() { return this.props.isSystem; }
  get order() { return this.props.order; }
}
