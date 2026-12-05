import type { SendNotificationPayload } from '../notifications.dto.js';

// ─── In-App Provider ─────────────────────────────────
//
// In-app notifications are stored directly in the DB (handled by the
// notifications service) and surfaced via the REST API. This provider
// is a no-op — it exists to satisfy the uniform provider interface so
// the dispatcher code needs no special-casing for IN_APP.

export interface InAppResult {
  success: boolean;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function sendInApp(_payload: SendNotificationPayload): Promise<InAppResult> {
  // Nothing to do — the notification record already exists in the DB
  // and will be returned by GET /notifications for the user.
  return { success: true };
}
