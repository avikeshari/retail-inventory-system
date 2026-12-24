export function formatDecimal(value, fallback = '') {
    if (value == null) return fallback;
    if (typeof value === 'object' && '$numberDecimal' in value) {
        return String(value.$numberDecimal);
    }
    return String(value);
}