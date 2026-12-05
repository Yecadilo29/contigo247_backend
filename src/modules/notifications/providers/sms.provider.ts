import type { SendNotificationPayload } from '../notifications.dto.js';

export interface SmsResult {
  success: boolean;
  sid?: string;
  error?: string;
}

/**
 * SMS needs an external provider account (Twilio, AWS SNS, MessageBird…), which is not part of
 * this project. Instead of pretending to deliver, the channel reports "not configured" so the
 * notification/reminder is recorded as FAILED and nobody believes an SMS was sent.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function sendSms(_payload: SendNotificationPayload): Promise<SmsResult> {
  return { success: false, error: 'El canal SMS no está configurado' };
}
