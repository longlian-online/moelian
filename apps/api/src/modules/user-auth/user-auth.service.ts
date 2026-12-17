import { Injectable } from '@nestjs/common';

import { AppError } from '#infra/errors/app-error.ts';
import { UserSessionsService } from '#modules/sessions/user-sessions.service.ts';
import type { UserSessionClientMeta } from '#modules/sessions/user-sessions.service.ts';
import { UserAvatarService } from '#modules/users/user-avatar.service.ts';
import { UsersService } from '#modules/users/users.service.ts';
import type {
  UserAvatarUpdateOutput,
  UserAvatarUploadOutput,
  UserChangePasswordBody,
  UserCheckRegistrationBody,
  UserDeleteAccountBody,
  UserLoginBody,
  UserProfile,
  UserRegisterBody,
  UserRegistrationConflicts,
  UserResetPasswordBody,
  UserSendCodeBody,
  UserSendCodeResponse,
  UserUpdateProfileBody,
} from '@moelian/contracts/user';

export interface UserLoginOutcome {
  profile: UserProfile;
  rawToken: string;
  maxAgeSeconds: number;
}

@Injectable()
export class UserAuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly userAvatarService: UserAvatarService,
    private readonly userSessionsService: UserSessionsService,
  ) {}

  async checkRegistration(body: UserCheckRegistrationBody): Promise<UserRegistrationConflicts> {
    const conflicts = await this.usersService.checkActiveConflicts(body);
    return {
      email: conflicts.emailTaken,
    };
  }

  sendCode(body: UserSendCodeBody): Promise<UserSendCodeResponse> {
    return this.usersService.sendVerificationCode(body);
  }

  register(body: UserRegisterBody): Promise<UserProfile> {
    return this.usersService.register(body);
  }

  async login(
    body: UserLoginBody,
    clientMeta: UserSessionClientMeta,
    previousRawToken?: string,
  ): Promise<UserLoginOutcome> {
    const profile = await this.usersService.verifyCredentials(body);
    const session = await this.userSessionsService.createSession({
      userId: profile.id,
      user_agent: clientMeta.user_agent,
      ip_address: clientMeta.ip_address,
      previousRawToken,
    });
    return {
      profile,
      rawToken: session.rawToken,
      maxAgeSeconds: session.maxAgeSeconds,
    };
  }

  logout(sessionId: string, userId: number): Promise<void> {
    return this.userSessionsService.revokeById(sessionId, userId);
  }

  resetPassword(body: UserResetPasswordBody): Promise<void> {
    return this.usersService.resetPassword(body);
  }

  changePassword(userId: number, body: UserChangePasswordBody): Promise<void> {
    return this.usersService.changePassword(userId, body);
  }

  updateProfile(userId: number, body: UserUpdateProfileBody): Promise<UserProfile> {
    return this.usersService.updateNickname(userId, body.nickname);
  }

  deleteAccount(userId: number, body: UserDeleteAccountBody): Promise<void> {
    return this.usersService.deleteAccount(userId, body.currentPassword);
  }

  createAvatarUpload(userId: number, size: number): Promise<UserAvatarUploadOutput> {
    return this.userAvatarService.createUpload(userId, size);
  }

  async updateAvatar(
    userId: number,
    sessionId: string,
    resourceId: number,
  ): Promise<UserAvatarUpdateOutput> {
    const avatarUrl = await this.userAvatarService.updateAvatar(userId, sessionId, resourceId);
    if (!avatarUrl) {
      throw new AppError('RESOURCE_INVALID');
    }
    return { avatarUrl };
  }

  async removeAvatar(userId: number, sessionId: string): Promise<void> {
    await this.userAvatarService.updateAvatar(userId, sessionId, null);
  }
}
