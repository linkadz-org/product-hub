export interface RoleProps {
  id?: string;
  tenantId: string;
  key: string;
  name: string;
  description: string;
  permissions: string[];
  isSystem: boolean;
  order: number;
}
