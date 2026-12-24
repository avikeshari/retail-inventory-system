import mongoose from 'mongoose';
const { Schema } = mongoose;
const schema = new Schema({ shopId: { type: Schema.Types.ObjectId, required: true, index: true }, name: { type: String, required: true, trim: true, maxlength: 80 }, source: { type: String, enum: ['TALLY','MARG','VYAPAR','CUSTOM'], default: 'CUSTOM' }, importType: { type: String, enum: ['SALES','OPENING_STOCK'], required: true }, columns: { code: { type: String, required: true }, qty: { type: String, required: true }, unitPrice: String, externalTxId: String, soldAt: String, vendorId: String, unitPurchaseCost: String, batchCode: String, expiryDate: String, mrp: String }, operatorId: { type: Schema.Types.ObjectId, required: true } }, { timestamps: true, versionKey: false });
schema.index({ shopId: 1, name: 1 }, { unique: true });
export const ImportMappingProfile = mongoose.model('ImportMappingProfile', schema);
