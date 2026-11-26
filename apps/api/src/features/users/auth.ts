import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { HttpError } from '@/lib/http';

const derive = promisify(scrypt);
const ttl = 60 * 60;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
const issuer = 'moomoo';
const audience = 'moomoo-api';

function secret() {
  const value = process.env.JWT_SECRET;
  if (!value || Buffer.byteLength(value) < 32) {
    throw new HttpError(503, 'auth_unavailable', 'Authentication is not configured');
  }
  return value;
}

export const unauthorized = () => new HttpError(401, 'unauthorized', 'Invalid credentials or token');

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  const key = (await derive(password, salt, 64)) as Buffer;
  return `scrypt:${salt}:${key.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string) {
  const match = /^scrypt:([0-9a-f]{32}):([0-9a-f]{128})$/.exec(stored);
  // Unknown users and legacy/invalid hashes still perform one derivation.
  const salt = match?.[1] ?? '00000000000000000000000000000000';
  const key = (await derive(password, salt, 64)) as Buffer;
  return Boolean(match && timingSafeEqual(key, Buffer.from(match[2], 'hex')));
}

export function issueToken(userId: string) {
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({ sub: userId, iss: issuer, aud: audience, iat: now, exp: now + ttl }),
  ).toString('base64url');
  const unsigned = `${header}.${payload}`;
  const signature = createHmac('sha256', secret()).update(unsigned).digest('base64url');
  return { accessToken: `${unsigned}.${signature}`, tokenType: 'Bearer', expiresIn: ttl };
}

export function verifyToken(token: string): string {
  const key = secret();
  if (token.length > 4096) throw unauthorized();
  const parts = token.split('.');
  if (
    parts.length !== 3 ||
    parts[0] !== header ||
    !/^[A-Za-z0-9_-]+$/.test(parts[1]) ||
    !/^[A-Za-z0-9_-]{43}$/.test(parts[2])
  ) {
    throw unauthorized();
  }
  const expected = createHmac('sha256', key).update(`${parts[0]}.${parts[1]}`).digest();
  const actual = Buffer.from(parts[2], 'base64url');
  if (actual.length !== expected.length || !timingSafeEqual(expected, actual)) throw unauthorized();

  let claims: Record<string, unknown>;
  try {
    claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    throw unauthorized();
  }
  const now = Math.floor(Date.now() / 1000);
  if (
    !claims ||
    typeof claims.sub !== 'string' ||
    !uuid.test(claims.sub) ||
    claims.iss !== issuer ||
    claims.aud !== audience ||
    typeof claims.iat !== 'number' ||
    !Number.isSafeInteger(claims.iat) ||
    claims.iat > now ||
    typeof claims.exp !== 'number' ||
    !Number.isSafeInteger(claims.exp) ||
    claims.exp <= now ||
    claims.exp !== claims.iat + ttl
  ) {
    throw unauthorized();
  }
  return claims.sub;
}

export function requireUserId(req: Request) {
  const match = /^Bearer ([^\s]+)$/i.exec(req.headers.get('authorization') ?? '');
  if (!match) throw unauthorized();
  return verifyToken(match[1]);
}
