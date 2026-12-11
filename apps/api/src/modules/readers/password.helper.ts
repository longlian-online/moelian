import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const deriveKey = promisify(argon2);
const ARGON_OPTIONS = { memory: 19456, passes: 2, parallelism: 1, tagLength: 32 } as const;
const HASH_PREFIX = `$argon2id$v=19$m=${ARGON_OPTIONS.memory},t=${ARGON_OPTIONS.passes},p=${ARGON_OPTIONS.parallelism}$`;
const SALT_BYTES = 16;
const BASE64_PADDING = /=+$/;
const encode = (bytes: Buffer): string => bytes.toString('base64').replace(BASE64_PADDING, '');

export const hashReaderPassword = async (password: string): Promise<string> => {
  const nonce = randomBytes(SALT_BYTES);
  const hash = await deriveKey('argon2id', { ...ARGON_OPTIONS, message: password, nonce });
  return `${HASH_PREFIX}${encode(nonce)}$${encode(hash)}`;
};

export const verifyReaderPassword = async (password: string, encoded: string): Promise<boolean> => {
  if (!encoded.startsWith(HASH_PREFIX)) return false;
  const [salt, expected] = encoded.slice(HASH_PREFIX.length).split('$');
  if (!salt || !expected) return false;
  const nonce = Buffer.from(salt, 'base64');
  const expectedHash = Buffer.from(expected, 'base64');
  if (nonce.length !== SALT_BYTES || expectedHash.length !== ARGON_OPTIONS.tagLength) return false;
  const hash = await deriveKey('argon2id', { ...ARGON_OPTIONS, message: password, nonce });
  return timingSafeEqual(hash, expectedHash);
};
