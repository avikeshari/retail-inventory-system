import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { env } from '../../../config/env.js';
import { AppError } from '../../../shared/utils/app-error.js';
import { Shop } from '../models/shop.model.js';
import { User } from '../models/user.model.js';
import { AuditLog } from '../models/audit-log.model.js';

function issueToken(user) {
  return jwt.sign({ shopId: user.shopId.toString(), role: user.role, ver: user.tokenVersion || 0 }, env.JWT_SECRET, {
    subject: user._id.toString(), expiresIn: env.JWT_EXPIRES_IN, algorithm: 'HS256', issuer: 'retail-inventory-api', audience: 'retail-inventory-client'
  });
}

export async function registerShop({ shopName, name, email, password }, requestId) {
  const session = await mongoose.startSession();
  let result;
  try {
    await session.withTransaction(async () => {
      if (await User.exists({ email }).session(session)) throw new AppError(409, 'EMAIL_ALREADY_REGISTERED', 'An account with this email already exists.');
      const [shop] = await Shop.create([{ name: shopName }], { session });
      const passwordHash = await bcrypt.hash(password, env.BCRYPT_ROUNDS);
      const [user] = await User.create([{ shopId: shop._id, name, email, passwordHash, role: 'OWNER' }], { session });
      await AuditLog.create([{ shopId: shop._id, operatorId: user._id, action: 'SHOP_REGISTERED', resourceType: 'Shop', resourceId: shop._id, requestId }], { session });
      result = { user, shop };
    });
  } finally { await session.endSession(); }
  return { token: issueToken(result.user), user: { id: result.user._id, name: result.user.name, email: result.user.email, role: result.user.role }, shop: { id: result.shop._id, name: result.shop.name, timezone: result.shop.timezone, currency: result.shop.currency } };
}

export async function login({ email, password }, requestId) {
  const user = await User.findOne({ email }).select('+passwordHash');
  const valid = user && user.status === 'ACTIVE' && await bcrypt.compare(password, user.passwordHash);
  if (!valid) throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
  const shop = await Shop.findOne({ _id: user.shopId, status: 'ACTIVE' });
  if (!shop) throw new AppError(403, 'SHOP_UNAVAILABLE', 'This shop account is unavailable.');
  await AuditLog.create({ shopId: shop._id, operatorId: user._id, action: 'USER_LOGIN', resourceType: 'User', resourceId: user._id, requestId });
  return { token: issueToken(user), user: { id: user._id, name: user.name, email: user.email, role: user.role }, shop: { id: shop._id, name: shop.name, timezone: shop.timezone, currency: shop.currency } };
}
