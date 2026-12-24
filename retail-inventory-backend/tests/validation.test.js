import test from 'node:test';
import assert from 'node:assert/strict';
import { registerSchema, loginSchema } from '../src/features/auth/validation/auth.schemas.js';
import { productCreate, vendorProductCreate } from '../src/features/catalogue/validation/catalogue.schemas.js';

test('registration normalizes email and rejects weak passwords', () => {
  const base = { shopName: 'Corner Store', name: 'Store Owner', email: 'OWNER@EXAMPLE.COM', password: 'StrongPass123' };
  const parsed = registerSchema.parse({ body: base, params: {}, query: {} });
  assert.equal(parsed.body.email, 'owner@example.com');
  assert.equal(registerSchema.safeParse({ body: { ...base, password: 'weak' }, params: {}, query: {} }).success, false);
});

test('product validation requires immutable base unit and validates optional par quantity', () => {
  const body = { name: 'Milk 500ml', baseUom: 'ML', manufacturerBarcode: '8901234567890', parLevelQty: '2500' };
  assert.equal(productCreate.safeParse({ body, params: {}, query: {} }).success, true);
  assert.equal(productCreate.safeParse({ body: { ...body, baseUom: 'L' }, params: {}, query: {} }).success, false);
  assert.equal(productCreate.safeParse({ body: { ...body, parLevelQty: '-5' }, params: {}, query: {} }).success, false);
});

test('vendor-product pack multiplier must be positive', () => {
  const body = { vendorId: '507f1f77bcf86cd799439011', productId: '507f1f77bcf86cd799439012', packUom: 'CARTON', packToBaseFactor: '24' };
  assert.equal(vendorProductCreate.safeParse({ body, params: {}, query: {} }).success, true);
  assert.equal(vendorProductCreate.safeParse({ body: { ...body, packToBaseFactor: '0' }, params: {}, query: {} }).success, false);
});

test('login validation rejects malformed email', () => {
  assert.equal(loginSchema.safeParse({ body: { email: 'not-email', password: 'anything' }, params: {}, query: {} }).success, false);
});

import { forgotPasswordSchema, resetPasswordSchema } from '../src/features/auth/validation/auth.schemas.js';

test('forgot-password validation normalizes email', () => {
  const parsed = forgotPasswordSchema.parse({
    body: { email: 'KESHARI.AVINASH7@GMAIL.COM' }, params: {}, query: {}
  });
  assert.equal(parsed.body.email, 'keshari.avinash7@gmail.com');
});

test('reset-password requires a 64-character token and matching strong passwords', () => {
  const body = {
    token: 'a'.repeat(64),
    password: 'SecurePassword123',
    confirmPassword: 'SecurePassword123'
  };
  assert.equal(resetPasswordSchema.safeParse({ body, params: {}, query: {} }).success, true);
  assert.equal(resetPasswordSchema.safeParse({ body: { ...body, token: 'bad' }, params: {}, query: {} }).success, false);
  assert.equal(resetPasswordSchema.safeParse({ body: { ...body, confirmPassword: 'DifferentPassword123' }, params: {}, query: {} }).success, false);
});
