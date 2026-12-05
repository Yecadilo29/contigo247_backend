import type { SendNotificationPayload } from '../notifications.dto.js';

export interface PushResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

/**
 * Push needs a provider project (Firebase/OneSignal) and device tokens, which are not part of this
 * project. The channel reports "not configured" instead of faking a delivery.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function sendPush(_payload: SendNotificationPayload): Promise<PushResult> {
  return { success: false, error: 'El canal Push no está configurado' };
}
