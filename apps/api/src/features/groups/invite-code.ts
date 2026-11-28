// GR-03 invite codes: making, reading and hashing them. No database here.
import { createHash, randomInt } from 'node:crypto';

/** Letters and digits that can't be misread (no 0/O, 1/I/L): 31 symbols. */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 8;
/** A fresh code such as `K7QM2XPD`, shown to people as `K7QM-2XPD`. */
export function newCode() {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

/**
 * What people type or paste back: case, spaces and dashes don't matter, and a whole link works
 * too (`https://…/join/K7QM-2XPD`). Returns null when it can't be a code.
 */
export function normalizeCode(raw: string) {
  const last = raw.trim().split(/[/=]/).pop() ?? '';
  const code = last.replace(/[\s-]/g, '').toUpperCase();
  if (code.length !== CODE_LENGTH || [...code].some((c) => !CODE_ALPHABET.includes(c))) return null;
  return code;
}

export const formatCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;

/** Only the hash is stored, so a database leak does not leak working invites. */
export const hashCode = (code: string) => createHash('sha256').update(code).digest('hex');
