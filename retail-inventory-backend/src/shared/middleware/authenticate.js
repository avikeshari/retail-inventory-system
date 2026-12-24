import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import { AppError } from '../utils/app-error.js';
import { User } from '../../features/auth/models/user.model.js';
import { Shop } from '../../features/auth/models/shop.model.js';
import { asyncHandler } from '../utils/async-handler.js';

export const authenticate = asyncHandler(async (req, res, next) => {
  const cookieToken = req.cookies?.[env.COOKIE_NAME];
  const header = req.get('authorization');
  const bearer = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
  const token = cookieToken || bearer;
  if (!token) throw new AppError(401, 'AUTHENTICATION_REQUIRED', 'Authentication is required.');

  let claims;
  try { claims = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'], issuer: 'retail-inventory-api', audience: 'retail-inventory-client' }); }
  catch { throw new AppError(401, 'INVALID_TOKEN', 'Session is invalid or expired.'); }

  const user = await User.findOne({ _id: claims.sub, shopId: claims.shopId, status: 'ACTIVE' })
    .select('_id shopId email name role status tokenVersion');
  if (!user || claims.ver !== (user.tokenVersion || 0)) throw new AppError(401, 'INVALID_SESSION', 'The account associated with this session is unavailable.');
  const shop = await Shop.findOne({ _id: user.shopId, status: 'ACTIVE' }).select('_id name timezone currency');
  if (!shop) throw new AppError(403, 'SHOP_UNAVAILABLE', 'This shop account is unavailable.');

  req.auth = { operatorId: user._id, shopId: user.shopId, role: user.role, user, shop };
  next();
});
