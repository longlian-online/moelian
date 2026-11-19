import { expect, test, vi, describe } from "vitest";
import { login } from "~/server/service/session";
import {
  USERNAME_OR_PASSWORD_ERROR,
  USER_DISABLE
} from "~/server/types/business_exception";
import bcrypt from "bcrypt";
import { Status, Role } from "_db";
import { findUserByUsernameWithAvatar } from "~/server/repository/user";
import { ResourceType } from "~/server/lib/prisma";
import { getPresignedReadUrl } from "~/server/service/cos";

vi.mock("~/server/repository/user");
vi.mock("~/server/service/cos");

describe("session service", () => {
  describe("createSession", () => {
    const mockUser = {
      id: 1,
      created_at: new Date(),
      updated_at: new Date(),
      nickname: "Test User",
      role: Role.SuperAdmin,
      password: bcrypt.hashSync("hashed_password", bcrypt.genSaltSync()),
      status: Status.Enable,
      username: "testuser",
      email: null,
      deleted_at: null,
      avatar_id: 1,
      Avatar: {
        name: "1",
        id: 1,
        created_at: new Date(),
        updated_at: new Date(),
        status: Status.Enable,
        type: ResourceType.Avatar,
        key: "123",
        ext: "jpg",
        size: 1,
        cleanup_claimed_at: null,
      }
    };

    test("用户名不存在时抛出USERNAME_OR_PASSWORD_ERROR", async () => {
      vi.mocked(findUserByUsernameWithAvatar).mockResolvedValue(null);

      await expect(
        login({ username: "invalid", password: "password", cosBaseUrl: "xxx" })
      ).rejects.toThrow(USERNAME_OR_PASSWORD_ERROR);
    });

    test("密码不匹配时抛出USERNAME_OR_PASSWORD_ERROR", async () => {
      vi.mocked(findUserByUsernameWithAvatar).mockResolvedValue(mockUser);
      await expect(
        login({ username: "testuser", password: "wrongpassword", cosBaseUrl: "xxx" })
      ).rejects.toThrow(USERNAME_OR_PASSWORD_ERROR);
    });

    test("用户状态为禁用时抛出USER_DISABLE", async () => {
      const disabledUser = { ...mockUser, status: Status.Disable };
      vi.mocked(findUserByUsernameWithAvatar).mockResolvedValue(disabledUser);

      await expect(
        login({
          username: mockUser.username,
          password: "hashed_password",
          cosBaseUrl: "xxx"
        })
      ).rejects.toThrow(USER_DISABLE);
    });

    test.each([
      { role: Role.Normal, deleted_at: null },
      { role: Role.SuperAdmin, deleted_at: new Date() },
    ])("非超级管理员或已删除账号不得后台登录", async (state) => {
      vi.mocked(findUserByUsernameWithAvatar).mockResolvedValue({ ...mockUser, ...state });
      await expect(login({ username: mockUser.username, password: 'hashed_password', cosBaseUrl: 'xxx' }))
        .rejects.toThrow(USERNAME_OR_PASSWORD_ERROR);
    });

    test("登录成功时返回UserSession", async () => {
      vi.mocked(findUserByUsernameWithAvatar).mockResolvedValue(mockUser);
      vi.mocked(getPresignedReadUrl).mockReturnValue("https://cos.example.com/123");

      const result = await login({
        username: mockUser.username,
        password: "hashed_password",
        cosBaseUrl: "xx"
      });

      expect(result).toMatchObject({
        id: 1,
        nickname: "Test User",
        accountType: 'admin',
        avatar: "https://cos.example.com/123",
        role: Role.SuperAdmin,
      });
    });
  });
});
