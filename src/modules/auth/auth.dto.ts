import { z } from 'zod';

// ─── Password strength rule (shared) ─────────────────
export const passwordSchema = z
  .string({ required_error: 'La contraseña es obligatoria' })
  .min(10, 'La contraseña debe tener al menos 10 caracteres')
  .max(128, 'La contraseña no puede superar 128 caracteres')
  .regex(/[A-Z]/, 'La contraseña debe incluir al menos una mayúscula')
  .regex(/[a-z]/, 'La contraseña debe incluir al menos una minúscula')
  .regex(/[0-9]/, 'La contraseña debe incluir al menos un número')
  .regex(/[^A-Za-z0-9]/, 'La contraseña debe incluir al menos un carácter especial');

const emailSchema = z
  .string({ required_error: 'El correo es obligatorio' })
  .trim()
  .toLowerCase()
  .email('Correo electrónico inválido')
  .max(254, 'El correo es demasiado largo');

// ─── Register ─────────────────────────────────────────
export const RegisterDto = z
  .object({
    email: emailSchema,
    password: passwordSchema,
    passwordConfirm: z.string({ required_error: 'Confirma tu contraseña' }),
    firstName: z.string().trim().min(2, 'El nombre debe tener al menos 2 caracteres').max(100),
    lastName: z.string().trim().min(2, 'El apellido debe tener al menos 2 caracteres').max(100),
    phone: z
      .string()
      .regex(/^\+?[0-9]{7,15}$/, 'Número de teléfono inválido')
      .optional(),
    acceptTerms: z.literal(true, {
      errorMap: () => ({ message: 'Debes aceptar los términos y condiciones' }),
    }),
  })
  .refine((data) => data.password === data.passwordConfirm, {
    message: 'Las contraseñas no coinciden',
    path: ['passwordConfirm'],
  });

export type RegisterDtoType = z.infer<typeof RegisterDto>;

// ─── Login ────────────────────────────────────────────
export const LoginDto = z.object({
  email: emailSchema,
  password: z.string({ required_error: 'La contraseña es obligatoria' }).min(1, 'La contraseña es obligatoria').max(128),
});

export type LoginDtoType = z.infer<typeof LoginDto>;

// ─── Forgot Password ──────────────────────────────────
export const ForgotPasswordDto = z.object({
  email: emailSchema,
});

export type ForgotPasswordDtoType = z.infer<typeof ForgotPasswordDto>;

// ─── Reset Password ───────────────────────────────────
export const ResetPasswordDto = z
  .object({
    token: z.string().min(1, 'El token es obligatorio').max(256),
    password: passwordSchema,
    passwordConfirm: z.string(),
  })
  .refine((data) => data.password === data.passwordConfirm, {
    message: 'Las contraseñas no coinciden',
    path: ['passwordConfirm'],
  });

export type ResetPasswordDtoType = z.infer<typeof ResetPasswordDto>;

// ─── Change Password (authenticated) ─────────────────
export const ChangePasswordDto = z
  .object({
    currentPassword: z.string().min(1, 'La contraseña actual es obligatoria').max(128),
    newPassword: passwordSchema,
    newPasswordConfirm: z.string(),
  })
  .refine((data) => data.newPassword === data.newPasswordConfirm, {
    message: 'Las contraseñas no coinciden',
    path: ['newPasswordConfirm'],
  })
  .refine((data) => data.currentPassword !== data.newPassword, {
    message: 'La nueva contraseña debe ser distinta a la actual',
    path: ['newPassword'],
  });

export type ChangePasswordDtoType = z.infer<typeof ChangePasswordDto>;

// ─── Verify Email / resend ────────────────────────────
export const VerifyEmailDto = z.object({
  token: z.string().min(1, 'El token es obligatorio').max(256),
});

export type VerifyEmailDtoType = z.infer<typeof VerifyEmailDto>;

export const ResendVerificationDto = z.object({
  email: emailSchema,
});

export type ResendVerificationDtoType = z.infer<typeof ResendVerificationDto>;

// ─── Auth Response types ──────────────────────────────
export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number; // seconds
}

export interface AuthUserResponse {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  status: string;
  roles: string[];
  emailVerifiedAt: string | null;
  createdAt: string;
}

/** Result of /register: tokens are only present when e-mail verification is not required. */
export interface RegisterResult {
  requiresVerification: boolean;
  user?: AuthUserResponse;
  tokens?: TokenPair;
}

export interface LoginResponse {
  user: AuthUserResponse;
  tokens: TokenPair;
}
