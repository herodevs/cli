import { describe, expect, it } from 'vitest';
import { decodeJwtPayload, getJwtExpiration, isJwtExpired } from '../../src/service/jwt.svc.ts';

function createJwtToken(payload: unknown): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${encodedPayload}.signature`;
}

describe('jwt.svc', () => {
  describe('decodeJwtPayload', () => {
    it('returns decoded payload for a valid JWT', () => {
      const token = createJwtToken({
        sub: 'user-1',
        email: 'dev@herodevs.com',
      });

      expect(decodeJwtPayload(token)).toEqual({
        sub: 'user-1',
        email: 'dev@herodevs.com',
      });
    });

    it('returns undefined when token is missing', () => {
      expect(decodeJwtPayload(undefined)).toBeUndefined();
    });

    it('returns undefined when token format is invalid', () => {
      expect(decodeJwtPayload('not-a-jwt')).toBeUndefined();
      expect(decodeJwtPayload('header..signature')).toBeUndefined();
    });

    it('returns undefined when payload is not valid JSON', () => {
      const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
      const invalidJsonPayload = Buffer.from('not-json').toString('base64url');

      expect(decodeJwtPayload(`${header}.${invalidJsonPayload}.signature`)).toBeUndefined();
    });

    it('returns undefined when payload is not an object', () => {
      expect(decodeJwtPayload(createJwtToken('string-payload'))).toBeUndefined();
      expect(decodeJwtPayload(createJwtToken(['array-payload']))).toBeUndefined();
      expect(decodeJwtPayload(createJwtToken(123))).toBeUndefined();
      expect(decodeJwtPayload(createJwtToken(null))).toBeUndefined();
    });
  });

  describe('isJwtExpired', () => {
    it('returns true when the token exp is in the past', () => {
      const token = createJwtToken({ exp: Math.floor(Date.now() / 1000) - 60 });

      expect(isJwtExpired(token)).toBe(true);
    });

    it('returns false when the token exp is in the future beyond skew', () => {
      const token = createJwtToken({ exp: Math.floor(Date.now() / 1000) + 120 });

      expect(isJwtExpired(token)).toBe(false);
    });

    it('returns undefined when expiration cannot be determined', () => {
      expect(isJwtExpired(createJwtToken({ sub: 'user-1' }))).toBeUndefined();
      expect(isJwtExpired('not-a-jwt')).toBeUndefined();
      expect(isJwtExpired(undefined)).toBeUndefined();
    });
  });

  describe('getJwtExpiration', () => {
    it('returns the exp claim as a Date', () => {
      expect(getJwtExpiration(createJwtToken({ exp: 1804705116 }))).toEqual(new Date('2027-03-10T18:58:36.000Z'));
    });

    it('returns undefined when the token has no numeric exp claim', () => {
      expect(getJwtExpiration(createJwtToken({ sub: 'user-1' }))).toBeUndefined();
      expect(getJwtExpiration('not-a-jwt')).toBeUndefined();
      expect(getJwtExpiration(undefined)).toBeUndefined();
    });
  });
});
