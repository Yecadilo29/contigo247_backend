import { describe, it, expect } from 'vitest';
import { parseDurationSeconds } from '../duration.js';
import { hasSupportedSignature, matchesDeclaredType } from '../file-signature.js';
import { escapeHtml } from '../html.js';
import { uuidParam } from '../params.js';

describe('parseDurationSeconds', () => {
  it.each([
    ['900', 900],
    ['15m', 900],
    ['12h', 43200],
    ['7d', 604800],
    [' 30s ', 30],
  ])('parses %s', (input, expected) => {
    expect(parseDurationSeconds(input as string)).toBe(expected);
  });

  it.each(['', '0', '0m', '-5m', '15 minutes', '1e3', 'abc', '1.5h', '15M'])('rejects %j (a typo must not create immortal tokens)', (input) => {
    expect(() => parseDurationSeconds(input)).toThrow();
  });
});

describe('file signatures (magic bytes)', () => {
  const bytes = (...b: number[]) => Uint8Array.from(b);
  const ascii = (s: string) => Uint8Array.from(Array.from(s).map((c) => c.charCodeAt(0)));

  it('accepts real PDF / PNG / JPEG / WEBP / DOCX / DOC headers', () => {
    expect(matchesDeclaredType('application/pdf', ascii('%PDF-1.7'))).toBe(true);
    expect(matchesDeclaredType('image/png', bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe(true);
    expect(matchesDeclaredType('image/jpeg', bytes(0xff, 0xd8, 0xff, 0xe0))).toBe(true);
    expect(matchesDeclaredType('image/webp', ascii('RIFF\0\0\0\0WEBPVP8 '))).toBe(true);
    expect(matchesDeclaredType('application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes(0x50, 0x4b, 0x03, 0x04))).toBe(true);
    expect(matchesDeclaredType('application/msword', bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1))).toBe(true);
  });

  it('rejects an HTML page / script / executable disguised as a PDF or image', () => {
    expect(matchesDeclaredType('application/pdf', ascii('<html><script>alert(1)</script>'))).toBe(false);
    expect(matchesDeclaredType('image/png', ascii('MZ\x90\0'))).toBe(false); // Windows executable
    expect(matchesDeclaredType('image/jpeg', ascii('#!/bin/sh\n'))).toBe(false);
    expect(matchesDeclaredType('image/webp', ascii('RIFF\0\0\0\0WAVEfmt '))).toBe(false); // RIFF but not WEBP
  });

  it('fails closed on empty / truncated content and unknown types', () => {
    expect(matchesDeclaredType('application/pdf', new Uint8Array())).toBe(false);
    expect(matchesDeclaredType('image/png', bytes(0x89, 0x50))).toBe(false);
    expect(matchesDeclaredType('text/html', ascii('<html>'))).toBe(false);
    expect(hasSupportedSignature('text/html')).toBe(false);
    expect(hasSupportedSignature('application/pdf')).toBe(true);
  });
});

describe('escapeHtml (e-mail templates)', () => {
  it('neutralises markup and attribute injection', () => {
    expect(escapeHtml('<script>alert("x")</script>')).toBe('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
    expect(escapeHtml(`" onmouseover='x'`)).toBe('&quot; onmouseover=&#39;x&#39;');
    expect(escapeHtml('a & b')).toBe('a &amp; b');
  });
  it('does not double-escape plain text', () => {
    expect(escapeHtml('María García')).toBe('María García');
  });
});

describe('uuidParam (IDOR / injection guard on :id)', () => {
  function run(value: string): unknown {
    let received: unknown = 'not-called';
    uuidParam({} as never, {} as never, (err?: unknown) => { received = err; }, value);
    return received;
  }
  it('lets valid UUIDs through', () => {
    expect(run('3f2c1d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f')).toBeUndefined();
  });
  it.each(['1', 'me', 'admin', "1' OR '1'='1", '../../etc/passwd', '3f2c1d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5fX', '<script>', ''])('rejects %j', (value) => {
    const err = run(value) as { statusCode?: number } | undefined;
    expect(err).toBeDefined();
    expect(err?.statusCode).toBe(400);
  });
});
