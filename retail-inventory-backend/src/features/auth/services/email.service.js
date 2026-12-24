import { env } from '../../../config/env.js';

export async function sendPasswordResetEmail({ to, resetUrl }) {
  if (!env.EMAIL_DELIVERY_ENABLED) throw new Error('EMAIL_DELIVERY_DISABLED');
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) throw new Error('EMAIL_PROVIDER_NOT_CONFIGURED');

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: [to],
      subject: 'Reset your Retail Inventory Intelligence password',
      text: `We received a request to reset your password. Open this link within 15 minutes: ${resetUrl}\n\nIf you did not request this, you can ignore this email.`,
      html: `<p>We received a request to reset your password.</p><p><a href="${resetUrl}">Reset your password</a></p><p>This link expires in 15 minutes and can only be used once. If you did not request this, you can ignore this email.</p>`
    }),
    signal: AbortSignal.timeout(10000)
  });

  if (!response.ok) {
    const error = new Error(`Email provider returned HTTP ${response.status}.`);
    error.code = `EMAIL_PROVIDER_${response.status}`;
    throw error;
  }
}
