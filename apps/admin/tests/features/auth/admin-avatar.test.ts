import { describe, expect, it } from 'vitest';

import { resolveAdminAvatarInitial } from '@/features/auth/admin-avatar';

describe('resolveAdminAvatarInitial', () => {
  it('优先提取昵称首字形并转大写，昵称为空时回退用户名首字母与默认 M', () => {
    expect(resolveAdminAvatarInitial('  编辑小莲  ', 'studio_admin')).toBe('编');
    expect(resolveAdminAvatarInitial('alice', 'bob')).toBe('A');
    expect(resolveAdminAvatarInitial('🌸花间', 'alice')).toBe('🌸');
    expect(resolveAdminAvatarInitial('   ', 'studio_admin')).toBe('S');
    expect(resolveAdminAvatarInitial('', '')).toBe('M');
  });
});
