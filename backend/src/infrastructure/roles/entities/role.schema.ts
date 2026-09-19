import { Schema } from 'mongoose';
import { v4 as uuid } from 'uuid';

export interface RoleDoc {
  _id: string;
  tenantId: string;
  key: string;
  name: string;
  description: string;
  permissions: string[];
  isSystem: boolean;
  order: number;
  createdAt: Date;
  updatedAt: Date;
}

export const RoleSchema = new Schema<RoleDoc>(
  {
    _id: { type: String, default: () => uuid() },
    tenantId: { type: String, required: true, index: true },
    key: { type: String, required: true },
    name: { type: String, required: true },
    description: { type: String, default: '' },
    // Plain [String], not an enum — adding a catalogue value needs no migration.
    permissions: { type: [String], default: [] },
    isSystem: { type: Boolean, default: false },
    order: { type: Number, default: 0 },
  },
  { collection: 'roles', timestamps: true },
);

RoleSchema.index({ tenantId: 1, key: 1 }, { unique: true });
