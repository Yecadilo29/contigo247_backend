import { env, appUrl } from '../../config/env.js';
import { escapeHtml } from '../../common/utils/html.js';
import type { MailMessage } from '../../config/mailer.js';

const BRAND = 'CONTIGO 24/7';

function layout(title: string, bodyHtml: string): string {
  return `<!doctype html>
<html lang="es"><body style="margin:0;padding:24px;background:#f4f7fb;font-family:Arial,Helvetica,sans-serif;color:#1f2937">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;padding:32px">
    <tr><td>
      <h1 style="margin:0 0 16px;font-size:20px;color:#0f4c81">${escapeHtml(BRAND)}</h1>
      <h2 style="margin:0 0 16px;font-size:18px">${escapeHtml(title)}</h2>
      ${bodyHtml}
      <p style="margin:24px 0 0;font-size:12px;color:#6b7280">Si no solicitaste este mensaje, puedes ignorarlo con tranquilidad.</p>
    </td></tr>
  </table>
</body></html>`;
}

function button(url: string, label: string): string {
  const safeUrl = escapeHtml(url);
  return `<p style="margin:24px 0"><a href="${safeUrl}" style="background:#0f4c81;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;display:inline-block">${escapeHtml(label)}</a></p>
<p style="font-size:12px;color:#6b7280;word-break:break-all">Si el botón no funciona, copia este enlace en tu navegador:<br>${safeUrl}</p>`;
}

export function verificationUrl(token: string): string {
  return `${appUrl}/verify-email?token=${encodeURIComponent(token)}`;
}

export function passwordResetUrl(token: string): string {
  return `${appUrl}/reset-password?token=${encodeURIComponent(token)}`;
}

export function verifyEmailMessage(to: string, firstName: string, token: string): MailMessage {
  const url = verificationUrl(token);
  const hours = env.EMAIL_VERIFY_EXPIRES_HOURS;
  return {
    to,
    subject: `Confirma tu correo en ${BRAND}`,
    html: layout(
      'Confirma tu correo electrónico',
      `<p>Hola ${escapeHtml(firstName)}, gracias por registrarte. Confirma tu correo para activar tu cuenta.</p>
${button(url, 'Confirmar mi correo')}
<p style="font-size:13px">El enlace vence en ${hours} horas.</p>`,
    ),
    text: `Hola ${firstName}, confirma tu correo para activar tu cuenta: ${url} (vence en ${hours} horas).`,
  };
}

export function passwordResetMessage(to: string, firstName: string, token: string): MailMessage {
  const url = passwordResetUrl(token);
  const minutes = env.PASSWORD_RESET_EXPIRES_MINUTES;
  return {
    to,
    subject: `Restablece tu contraseña de ${BRAND}`,
    html: layout(
      'Restablece tu contraseña',
      `<p>Hola ${escapeHtml(firstName)}, recibimos una solicitud para restablecer tu contraseña.</p>
${button(url, 'Crear una nueva contraseña')}
<p style="font-size:13px">El enlace vence en ${minutes} minutos y solo puede usarse una vez.</p>`,
    ),
    text: `Hola ${firstName}, restablece tu contraseña aquí: ${url} (vence en ${minutes} minutos).`,
  };
}

export function accountAlreadyExistsMessage(to: string, firstName: string): MailMessage {
  const url = `${appUrl}/login`;
  return {
    to,
    subject: `Ya tienes una cuenta en ${BRAND}`,
    html: layout(
      'Ya tienes una cuenta',
      `<p>Hola ${escapeHtml(firstName)}, alguien intentó registrarse con este correo, pero ya existe una cuenta.</p>
${button(url, 'Iniciar sesión')}
<p style="font-size:13px">Si olvidaste tu contraseña puedes restablecerla desde la pantalla de inicio de sesión.</p>`,
    ),
    text: `Hola ${firstName}, ya existe una cuenta con este correo. Inicia sesión en ${url}.`,
  };
}
