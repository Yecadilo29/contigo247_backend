import { describe, expect, it } from 'vitest';
import { commonPasswordProblem, passwordProblem } from '../base-data.js';

describe('administrator password policy', () => {
  it('uses the same rule as the sign-up form', () => {
    expect(passwordProblem('Corta1*')).toMatch(/10 caracteres/);
    expect(passwordProblem('sinmayuscula12*')).toMatch(/mayúscula/);
    expect(passwordProblem('Valida12345*')).toBeNull();
  });

  it('accepts passwords with a number sequence in development (they used to be rejected silently)', () => {
    expect(passwordProblem('123456789Di*')).toBeNull();
  });

  it('still flags common words and sequences for production', () => {
    expect(commonPasswordProblem('123456789Di*')).not.toBeNull();
    expect(commonPasswordProblem('MiContigo2026*')).not.toBeNull();
    expect(commonPasswordProblem('zT7#pQ9vLk2m')).toBeNull();
  });
});
