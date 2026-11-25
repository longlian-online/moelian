// auth.d.ts
export type SessionUserId = number;

declare module '#auth-utils' {
  interface User {
    id: SessionUserId;
  }
}
