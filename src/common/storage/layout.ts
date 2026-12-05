import type { DocumentType } from '@prisma/client';

// ─── Object-storage layout ────────────────────────────
//
// Every user owns one "folder" (key prefix) in the bucket and, inside it, one sub-folder per process
// that accepts documents or images:
//
//   usuarios/{userId}/
//     perfil/                         avatar and profile images
//     documentos/{tipo}/              documents not tied to a request or beneficiary
//     solicitudes/{requestId}/{tipo}/ documents attached to a request
//     beneficiarios/{id}/{tipo}/      documents of a beneficiary (cédula, EPS card...)
//     citas/                          appointment attachments (orders, authorizations)
//     imagenes/                       loose photos
//
// S3/MinIO has no real folders: a "folder" is a zero-byte object whose key ends in "/". We create those
// markers so the structure is visible in the MinIO console from the first day.

export const USER_ROOT = 'usuarios';

/** One sub-folder name per document type (Spanish, lowercase, URL-safe). */
export const DOCUMENT_TYPE_FOLDER: Record<DocumentType, string> = {
  CEDULA: 'identificacion',
  EPS_CARD: 'carnet-eps',
  MEDICAL_ORDER: 'ordenes-medicas',
  AUTHORIZATION: 'autorizaciones',
  LAB_RESULT: 'laboratorio',
  PRESCRIPTION: 'formulas',
  DISCHARGE_SUMMARY: 'epicrisis',
  CONSENT_FORM: 'consentimientos',
  INVOICE: 'facturas',
  REPORT: 'informes',
  OTHER: 'otros',
};

/** Fixed sub-folders created for every user. */
export const USER_PROCESS_FOLDERS = ['perfil', 'solicitudes', 'beneficiarios', 'citas', 'imagenes'] as const;

const SAFE_SEGMENT = /^[A-Za-z0-9_-]{1,64}$/;

function segment(value: string, label: string): string {
  if (!SAFE_SEGMENT.test(value)) throw new Error(`Invalid ${label} for storage key`);
  return value;
}

export function userPrefix(userId: string): string {
  return `${USER_ROOT}/${segment(userId, 'userId')}/`;
}

/** Every folder marker that must exist for a user (each ends with "/"). */
export function userFolderKeys(userId: string): string[] {
  const root = userPrefix(userId);
  return [
    root,
    ...USER_PROCESS_FOLDERS.map((f) => `${root}${f}/`),
    ...Object.values(DOCUMENT_TYPE_FOLDER).map((f) => `${root}documentos/${f}/`),
  ];
}

/** Folder (with trailing "/") where a document of this type and context must be stored. */
export function documentFolder(params: {
  userId: string;
  type: DocumentType;
  requestId?: string | null;
  beneficiaryId?: string | null;
}): string {
  const root = userPrefix(params.userId);
  const type = DOCUMENT_TYPE_FOLDER[params.type] ?? DOCUMENT_TYPE_FOLDER.OTHER;
  if (params.requestId) return `${root}solicitudes/${segment(params.requestId, 'requestId')}/${type}/`;
  if (params.beneficiaryId) return `${root}beneficiarios/${segment(params.beneficiaryId, 'beneficiaryId')}/${type}/`;
  return `${root}documentos/${type}/`;
}

/** Folder chain that must exist before uploading into `folder` (parents first). */
export function folderChain(folder: string): string[] {
  const parts = folder.split('/').filter(Boolean);
  return parts.map((_, i) => `${parts.slice(0, i + 1).join('/')}/`);
}
