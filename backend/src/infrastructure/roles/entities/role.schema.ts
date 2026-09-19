import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

@Schema({ collection: 'roles', timestamps: true })
export class RoleDoc extends Document {
  @Prop({ required: true, index: true }) tenantId: string;
  @Prop({ required: true }) key: string;
  @Prop({ required: true }) name: string;
  @Prop({ default: '' }) description: string;
  @Prop({ type: [String], default: [] }) permissions: string[];
  @Prop({ default: false }) isSystem: boolean;
  @Prop({ default: 0 }) order: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export const RoleSchema = SchemaFactory.createForClass(RoleDoc);
RoleSchema.index({ tenantId: 1, key: 1 }, { unique: true });
