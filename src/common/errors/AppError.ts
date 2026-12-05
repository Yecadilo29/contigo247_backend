// =====================================================
// CONTIGO 24/7 — Custom Error Hierarchy
// User-facing messages are in Spanish (the product language).
// =====================================================

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly isOperational: boolean;

  constructor(message: string, statusCode: number, code: string, isOperational = true) {
    super(message);
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.isOperational = isOperational;
    Error.captureStackTrace(this, this.constructor);
  }
}

export class ValidationError extends AppError {
  public readonly details?: unknown;

  constructor(message = 'Los datos enviados no son válidos', details?: unknown) {
    super(message, 400, 'VALIDATION_ERROR');
    this.details = details;
  }
}

export class AuthenticationError extends AppError {
  constructor(message = 'Debes iniciar sesión para continuar') {
    super(message, 401, 'AUTHENTICATION_ERROR');
  }
}

export class AuthorizationError extends AppError {
  constructor(message = 'No tienes permiso para realizar esta acción') {
    super(message, 403, 'AUTHORIZATION_ERROR');
  }
}

export class NotFoundError extends AppError {
  /**
   * Accepts either a resource name ("Solicitud") or a full sentence
   * ("Solicitud no encontrada"); both produce a Spanish message.
   */
  constructor(resourceOrMessage = 'Recurso') {
    const isSentence = /encontrad[oa]|not found/i.test(resourceOrMessage);
    super(isSentence ? resourceOrMessage : `${resourceOrMessage} no encontrado`, 404, 'NOT_FOUND');
  }
}

export class ConflictError extends AppError {
  constructor(message = 'El recurso ya existe') {
    super(message, 409, 'CONFLICT');
  }
}

export class BusinessRuleError extends AppError {
  constructor(message: string, code = 'BUSINESS_RULE_VIOLATION') {
    super(message, 422, code);
  }
}

export class RateLimitError extends AppError {
  constructor(message = 'Demasiadas solicitudes. Inténtalo de nuevo en unos minutos.') {
    super(message, 429, 'RATE_LIMIT_EXCEEDED');
  }
}

export class DatabaseError extends AppError {
  constructor(message = 'Ocurrió un error en la base de datos') {
    super(message, 500, 'DATABASE_ERROR', false);
  }
}

export class InternalServerError extends AppError {
  constructor(message = 'Ocurrió un error inesperado') {
    super(message, 500, 'INTERNAL_SERVER_ERROR', false);
  }
}

export class ExternalServiceError extends AppError {
  /** `service` is the dependency name ("Almacenamiento", "Correo"); `message` overrides the default text. */
  constructor(service: string, message?: string) {
    super(message ?? `El servicio '${service}' no está disponible en este momento`, 503, 'EXTERNAL_SERVICE_ERROR');
  }
}

/** Thrown when a browser request comes from an origin that is not on the allow-list. */
export class ForbiddenOriginError extends AppError {
  constructor() {
    super('Origen no permitido', 403, 'FORBIDDEN_ORIGIN');
  }
}
