import test from 'node:test';
import assert from 'node:assert/strict';

process.env.EMAIL_OUTBOX_ENCRYPTION_KEY = 'b'.repeat(64);
process.env.JWT_SECRET = 'test-jwt-secret-key-at-least-32-characters-long';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/unit_test_unused';

const { toCsv } = await import('../src/features/reports/services/reports.service.js');
const { encryptPayload, decryptPayload } = await import('../src/shared/security/encrypted-payload.js');

test('toCsv escapes formula-leading cells and embedded quotes', () => {
    const csv = toCsv([
        { name: 'Normal "Item"', formulaEq: '=1+1', formulaPlus: '+CMD', formulaMinus: '-2+3', formulaAt: '@SUM(A1)', spaced: '  =HYPERLINK()' }
    ]);
    const lines = csv.split('\r\n');
    assert.equal(lines.length, 2);
    assert.ok(lines[1].includes('"Normal ""Item"""'));
    assert.ok(lines[1].includes('"\'=1+1"'));
    assert.ok(lines[1].includes('"\'+CMD"'));
    assert.ok(lines[1].includes('"\'-2+3"'));
    assert.ok(lines[1].includes('"\'@SUM(A1)"'));
    assert.ok(lines[1].includes('"\'  =HYPERLINK()"'));
});

test('toCsv returns empty string for empty array', () => {
    assert.equal(toCsv([]), '');
});

test('encryptPayload / decryptPayload round-trips JSON and rejects tampered ciphertext', () => {
    const original = { to: 'owner@shop.test', resetUrl: 'http://localhost:5173/reset-password#token=abc' };
    const encrypted = encryptPayload(original);
    assert.notEqual(encrypted, JSON.stringify(original));
    assert.deepEqual(decryptPayload(encrypted), original);

    const parts = encrypted.split('.');
    const tampered = `${parts[0]}.${parts[1]}.${parts[2].slice(0, -2)}AA`;
    assert.throws(() => decryptPayload(tampered));
});