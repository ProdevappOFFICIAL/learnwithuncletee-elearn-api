import jwt from 'jsonwebtoken';
import { describe, expect, it } from 'vitest';
import { AuthUtils, validatePasswordStrength } from './auth.utils';

describe('Elearn AuthUtils', () => {
  it('issues and verifies session-bound access tokens with a scope', () => {
    const token = AuthUtils.generateAccessToken({
      userId: 'user-1',
      email: 'student@example.com',
      role: 'STUDENT',
      scope: 'LEARNER',
      sessionId: 'session-1',
    });
    const payload = AuthUtils.verifyAccessToken(token);
    expect(payload.userId).toBe('user-1');
    expect(payload.scope).toBe('LEARNER');
    expect(payload.sessionId).toBe('session-1');
    expect(payload.tokenType).toBe('access');
  });

  it('rejects a tampered token', () => {
    const token = AuthUtils.generateAccessToken({
      userId: 'user-1',
      email: 'student@example.com',
      role: 'STUDENT',
      scope: 'LEARNER',
      sessionId: 'session-1',
    });
    expect(() => AuthUtils.verifyAccessToken(`${token}x`)).toThrow();
  });

  it('accepts a correctly signed school-admin link token', () => {
    process.env.ELEARN_LINK_SECRET = 'test-shared-link-secret-1234567890';
    const token = jwt.sign(
      {
        purpose: 'elearn_admin_link',
        sub: 'school-admin-1',
        email: 'Admin@School.org',
        name: 'School Admin',
        jti: 'nonce-1',
      },
      process.env.ELEARN_LINK_SECRET,
      {
        expiresIn: '60s',
        issuer: 'learnwithuncletee-api',
        audience: 'learnwithuncletee-elearn',
      },
    );
    const payload = AuthUtils.verifySchoolAdminLinkToken(token);
    expect(payload.sub).toBe('school-admin-1');
    expect(payload.email).toBe('admin@school.org');
    expect(payload.jti).toBe('nonce-1');
  });

  it('rejects link tokens signed with the wrong secret or wrong purpose', () => {
    process.env.ELEARN_LINK_SECRET = 'test-shared-link-secret-1234567890';
    const wrongSecret = jwt.sign(
      { purpose: 'elearn_admin_link', sub: 'a', email: 'a@b.co', name: 'A', jti: 'j' },
      'some-other-secret-value-1234567890',
      { expiresIn: '60s', issuer: 'learnwithuncletee-api', audience: 'learnwithuncletee-elearn' },
    );
    expect(() => AuthUtils.verifySchoolAdminLinkToken(wrongSecret)).toThrow();

    const wrongPurpose = jwt.sign(
      { purpose: 'password_reset', sub: 'a', email: 'a@b.co', name: 'A', jti: 'j' },
      process.env.ELEARN_LINK_SECRET,
      { expiresIn: '60s', issuer: 'learnwithuncletee-api', audience: 'learnwithuncletee-elearn' },
    );
    expect(() => AuthUtils.verifySchoolAdminLinkToken(wrongPurpose)).toThrow();
  });

  it('enforces minimum password length', () => {
    expect(() => validatePasswordStrength('short')).toThrow();
    expect(validatePasswordStrength('longenough')).toBe('longenough');
  });
});
