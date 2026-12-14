export function decodeJwtPayload(token: string | undefined): Record<string, unknown> | undefined {
  if (!token) {
    return;
  }

  try {
    const parts = token.split('.');
    if (parts.length < 2 || !parts[1]) {
      return;
    }

    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as unknown;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return;
    }

    return payload as Record<string, unknown>;
  } catch {
    return;
  }
}

export function getJwtExpiration(token: string | undefined): Date | undefined {
  const exp = decodeJwtPayload(token)?.exp;
  if (typeof exp !== 'number') {
    return;
  }

  return new Date(exp * 1000);
}

export function isJwtExpired(token: string | undefined, skewSeconds = 30): boolean | undefined {
  const payload = decodeJwtPayload(token);
  const exp = payload?.exp;
  if (typeof exp !== 'number') {
    return;
  }

  const now = Date.now() / 1000;
  return now + skewSeconds >= exp;
}
