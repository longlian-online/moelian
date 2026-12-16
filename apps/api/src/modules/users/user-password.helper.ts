import bcrypt from 'bcrypt';

const USER_BCRYPT_ROUNDS = 10;
let cachedDummyHash: string | null = null;

const getDummyHash = (): string => {
  cachedDummyHash ??= bcrypt.hashSync('moelian-user-timing-dummy', USER_BCRYPT_ROUNDS);
  return cachedDummyHash;
};

const DEFAULT_NICKNAME_MAX_LENGTH = 24;

export const normalizeEmail = (raw: string): string => raw.trim().toLowerCase();

export const normalizeNickname = (raw: string): string => raw.trim();

export const normalizeLoginAccount = (raw: string): string => raw.trim().toLowerCase();

// 从邮箱本地部分安全派生默认昵称（截断至 ≤ 24 字符，避免暴露完整邮箱或越界）
export const deriveDefaultNickname = (email: string): string => {
  const atIndex = email.indexOf('@');
  const localPart = (atIndex > 0 ? email.slice(0, atIndex) : email).trim();
  const truncated = localPart.slice(0, DEFAULT_NICKNAME_MAX_LENGTH).trim();
  return truncated.length > 0 ? truncated : '新读者';
};

export const hashUserPassword = (password: string): Promise<string> =>
  bcrypt.hash(password, USER_BCRYPT_ROUNDS);

export const verifyUserPassword = (password: string, passwordHash: string): Promise<boolean> =>
  bcrypt.compare(password, passwordHash);

export const verifyDummyUserPassword = async (password: string): Promise<void> => {
  await bcrypt.compare(password, getDummyHash());
};
