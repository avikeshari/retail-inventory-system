import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDecimal } from '../src/shared/utils/decimal.js';
import { apiRequest, ApiError } from '../src/shared/api/client.js';

test('formatDecimal unwraps Mongoose Decimal128 JSON objects and preserves primitives', () => {
    assert.equal(formatDecimal({ $numberDecimal: '124.50' }), '124.50');
    assert.equal(formatDecimal({ $numberDecimal: '0' }), '0');
    assert.equal(formatDecimal(42), '42');
    assert.equal(formatDecimal('19.99'), '19.99');
    assert.equal(formatDecimal(null, '—'), '—');
    assert.equal(formatDecimal(undefined, '0'), '0');
});

test('apiRequest attaches Idempotency-Key UUID on mutations and parses API errors', async () => {
    const originalFetch = globalThis.fetch;
    try {
        let captured;
        globalThis.fetch = async (url, init) => {
            captured = { url, init };
            return new Response(JSON.stringify({ success: true, data: { ok: true } }), {
                status: 201,
                headers: { 'Content-Type': 'application/json' }
            });
        };

        const res = await apiRequest('/categories', { method: 'POST', body: { name: 'Snacks' }, mutation: true });
        assert.deepEqual(res, { success: true, data: { ok: true } });
        assert.equal(captured.init.credentials, 'include');
        assert.equal(captured.init.headers.get('Content-Type'), 'application/json');
        assert.match(
            captured.init.headers.get('Idempotency-Key'),
            /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
        );

        // Error envelope maps to ApiError with status & code
        globalThis.fetch = async () =>
            new Response(JSON.stringify({ success: false, error: { code: 'INSUFFICIENT_STOCK', message: 'Not enough stock.' } }), {
                status: 409,
                headers: { 'Content-Type': 'application/json' }
            });

        await assert.rejects(
            () => apiRequest('/sales', { method: 'POST', body: {}, mutation: true }),
            err => err instanceof ApiError && err.status === 409 && err.code === 'INSUFFICIENT_STOCK'
        );
    } finally {
        globalThis.fetch = originalFetch;
    }
});