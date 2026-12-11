import { createHmac, timingSafeEqual } from 'node:crypto';

export const digestReaderCode = (secret: string, email: string, id: string, code: string): string =>
  createHmac('sha256', secret)
    .update(JSON.stringify(['reader-register', email, id, code]))
    .digest('hex');

export const readerCodeMatches = (expected: string, received: string): boolean => {
  const expectedBytes = Buffer.from(expected, 'hex');
  const receivedBytes = Buffer.from(received, 'hex');
  return (
    expectedBytes.length === receivedBytes.length && timingSafeEqual(expectedBytes, receivedBytes)
  );
};

export const readerCodeRedisKeys = (secret: string, email: string) => {
  const hash = createHmac('sha256', secret)
    .update(JSON.stringify(['reader-register-key', email]))
    .digest('hex');
  const key = `moelian:reader:code:{${hash}}`;
  return [key, `${key}:claim`] as const;
};
