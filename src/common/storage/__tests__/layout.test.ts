import { describe, expect, it } from 'vitest';
import { DOCUMENT_TYPE_FOLDER, documentFolder, folderChain, userFolderKeys } from '../layout.js';

const U = '0b9c2f7e-1111-4222-8333-444455556666';

describe('storage layout', () => {
  it('creates the user root, process folders and one folder per document type', () => {
    const keys = userFolderKeys(U);
    expect(keys[0]).toBe(`usuarios/${U}/`);
    expect(keys).toContain(`usuarios/${U}/solicitudes/`);
    expect(keys).toContain(`usuarios/${U}/documentos/ordenes-medicas/`);
    expect(keys.every((k) => k.endsWith('/'))).toBe(true);
    expect(new Set(Object.values(DOCUMENT_TYPE_FOLDER)).size).toBe(Object.keys(DOCUMENT_TYPE_FOLDER).length);
  });

  it('routes documents by context', () => {
    expect(documentFolder({ userId: U, type: 'CEDULA' })).toBe(`usuarios/${U}/documentos/identificacion/`);
    expect(documentFolder({ userId: U, type: 'LAB_RESULT', requestId: 'r1' })).toBe(`usuarios/${U}/solicitudes/r1/laboratorio/`);
    expect(documentFolder({ userId: U, type: 'EPS_CARD', beneficiaryId: 'b1' })).toBe(`usuarios/${U}/beneficiarios/b1/carnet-eps/`);
  });

  it('rejects path traversal in ids', () => {
    expect(() => documentFolder({ userId: '../x', type: 'OTHER' })).toThrow();
    expect(() => documentFolder({ userId: U, type: 'OTHER', requestId: 'a/b' })).toThrow();
  });

  it('lists parent folders first', () => {
    expect(folderChain('a/b/c/')).toEqual(['a/', 'a/b/', 'a/b/c/']);
  });
});
