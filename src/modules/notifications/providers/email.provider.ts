import { prisma } from '../../../config/database.js';
import { sendMail } from '../../../config/mailer.js';
import { escapeHtml } from '../../../common/utils/html.js';
import { appUrl } from '../../../config/env.js';
import type { SendNotificationPayload } from '../notifications.dto.js';

export interface EmailResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

/** Sends a notification as an e-mail to the address on the user's account. */
export async function sendEmail(payload: SendNotificationPayload): Promise<EmailResult> {
  const user = await prisma.user.findFirst({
    where: { id: payload.userId, deletedAt: null, status: 'ACTIVE' },
    select: { email: true, firstName: true },
  });
  if (!user) return { success: false, error: 'Usuario sin correo disponible' };

  const result = await sendMail({
    to: user.email,
    subject: payload.title,
    html: `<div style="font-family:Arial,sans-serif;color:#1f2937;max-width:560px">
<h2 style="color:#0f4c81">${escapeHtml(payload.title)}</h2>
<p>Hola ${escapeHtml(user.firstName)},</p>
<p>${escapeHtml(payload.body)}</p>
<p><a href="${escapeHtml(appUrl)}/dashboard">Abrir CONTIGO 24/7</a></p>
</div>`,
    text: `Hola ${user.firstName},\n\n${payload.body}\n\n${appUrl}/dashboard`,
  });

  return result.ok
    ? { success: true, messageId: result.messageId }
    : { success: false, error: result.error ?? 'No se pudo enviar el correo' };
}
