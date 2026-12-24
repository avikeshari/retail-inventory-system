import mongoose from 'mongoose';
const { Schema } = mongoose;
const auditLogSchema = new Schema({
  shopId: { type: Schema.Types.ObjectId, required: true, index: true },
  operatorId: { type: Schema.Types.ObjectId, required: true, index: true },
  action: { type: String, required: true, maxlength: 120 },
  resourceType: { type: String, required: true, maxlength: 80 },
  resourceId: { type: Schema.Types.ObjectId },
  metadata: { type: Schema.Types.Mixed, default: {} },
  requestId: { type: String },
  createdAt: { type: Date, default: Date.now, immutable: true }
}, { versionKey: false });
auditLogSchema.index({ shopId: 1, createdAt: -1 });
auditLogSchema.index({ shopId: 1, resourceType: 1, resourceId: 1 });
export const AuditLog = mongoose.model('AuditLog', auditLogSchema);
