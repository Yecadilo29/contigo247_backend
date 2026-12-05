/**
 * Magic-number checks. The browser tells us a MIME type, but anyone can claim "application/pdf"
 * while uploading an executable or an HTML page. After the upload we read the first bytes of the
 * stored object and make sure they really are what was declared. Unknown types fail closed.
 */

type Matcher = (head: Uint8Array) => boolean;

const startsWith =
  (bytes: number[], offset = 0): Matcher =>
  (head) =>
    head.length >= offset + bytes.length && bytes.every((b, i) => head[offset + i] === b);

const ascii = (text: string): number[] => Array.from(text).map((c) => c.charCodeAt(0));

const SIGNATURES: Record<string, Matcher> = {
  'application/pdf': startsWith(ascii('%PDF-')),
  'image/jpeg': startsWith([0xff, 0xd8, 0xff]),
  'image/png': startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  'image/webp': (head) => startsWith(ascii('RIFF'))(head) && startsWith(ascii('WEBP'), 8)(head),
  // Legacy Word (OLE2 compound file)
  'application/msword': startsWith([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
  // .docx is a ZIP container
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': startsWith([0x50, 0x4b, 0x03, 0x04]),
};

/** Number of leading bytes needed to evaluate every supported signature. */
export const SIGNATURE_BYTES = 16;

export function hasSupportedSignature(mimeType: string): boolean {
  return mimeType in SIGNATURES;
}

export function matchesDeclaredType(mimeType: string, head: Uint8Array): boolean {
  const matcher = SIGNATURES[mimeType];
  return matcher ? matcher(head) : false;
}
