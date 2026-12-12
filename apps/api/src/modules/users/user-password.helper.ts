import bcrypt from 'bcrypt';

import { isLegacyReaderHash, verifyLegacyReaderHash } from './legacy-reader-hash.helper.ts';

export const hashPassword = async (value: string): Promise<string> =>
  bcrypt.hash(value, await bcrypt.genSalt());

export const matchesPassword = (value: string, digest: string) =>
  isLegacyReaderHash(digest)
    ? verifyLegacyReaderHash(value, digest)
    : bcrypt.compare(value, digest);
