import { Inject, Injectable, Optional } from '@nestjs/common';

export const USER_SESSION_VERIFIER = Symbol('USER_SESSION_VERIFIER');

export interface AuthUser {
  id: number;
  nickname: string;
  email: string;
  canSubmit?: boolean;
  avatarUrl?: string;
  sessionId: string;
}

export type UserSessionVerificationResult =
  | {
      status: 'valid';
      user: AuthUser;
      renewedMaxAgeSeconds?: number;
    }
  | {
      status: 'invalid';
    };

export interface UserSessionVerifier {
  verifySessionCookie(rawToken: string): Promise<UserSessionVerificationResult>;
}

@Injectable()
export class UserSessionVerifierRegistry implements UserSessionVerifier {
  private verifier: UserSessionVerifier | null;

  constructor(
    @Optional()
    @Inject(USER_SESSION_VERIFIER)
    initialVerifier?: UserSessionVerifier,
  ) {
    this.verifier = initialVerifier ?? null;
  }

  register(verifier: UserSessionVerifier): void {
    this.verifier = verifier;
  }

  async verifySessionCookie(rawToken: string): Promise<UserSessionVerificationResult> {
    if (!this.verifier) {
      throw new Error('用户会话校验器尚未注册');
    }
    return this.verifier.verifySessionCookie(rawToken);
  }
}
