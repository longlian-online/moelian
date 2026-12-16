import bcrypt from 'bcrypt';

const USER_BCRYPT_ROUNDS = 10;
let cachedDummyHash: string | null = null;

const getDummyHash = (): string => {
  cachedDummyHash ??= bcrypt.hashSync('moelian-user-timing-dummy', USER_BCRYPT_ROUNDS);
  return cachedDummyHash;
};

export const normalizeUsername = (raw: string): string => raw.trim().toLowerCase();

export const normalizeEmail = (raw: string): string => raw.trim().toLowerCase();

export const normalizeNickname = (raw: string): string => raw.trim();

export const normalizeLoginAccount = (raw: string): string => raw.trim().toLowerCase();

export const hashUserPassword = (password: string): Promise<string> =>
  bcrypt.hash(password, USER_BCRYPT_ROUNDS);

export const verifyUserPassword = (password: string, passwordHash: string): Promise<boolean> =>
  bcrypt.compare(password, passwordHash);

export const verifyDummyUserPassword = async (password: string): Promise<void> => {
  await bcrypt.compare(password, getDummyHash());
};
