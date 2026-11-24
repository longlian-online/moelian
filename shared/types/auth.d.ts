// auth.d.ts
declare module "#auth-utils" {
  interface SecureSessionData {
    readerSessionVersion?: number;
  }
  interface User {
    id: number;
    // Optional only for decoding legacy cookies; privileged endpoints reject missing types.
    accountType?: 'admin' | 'reader';
    username?: string;
  }
}

export { };
