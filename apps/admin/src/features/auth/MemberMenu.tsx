import { Avatar, Dropdown, Label, Separator } from '@heroui/react';
import { ChevronUp, KeyRound, LogOut, UserRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Key } from 'react';

import { logoutSession } from '@/features/auth/auth-refresh';
import { useAuthStore } from '@/features/auth/auth.store';
import { ChangePasswordDialog } from '@/features/auth/ChangePasswordDialog';
import { ProfileDialog } from '@/features/auth/ProfileDialog';
import { cn } from '@/lib/tv';
import { resolveAdminAvatarInitial } from '@/lib/ui-hooks';
import { useUiStore } from '@/stores/ui.store';

export interface MemberMenuProps {
  readonly collapsed?: boolean;
  readonly onOpenProfile?: () => void;
  readonly onOpenPassword?: () => void;
}

export const MemberMenu = ({ collapsed, onOpenProfile, onOpenPassword }: MemberMenuProps) => {
  const admin = useAuthStore((state) => state.admin);
  const storeCollapsed = useUiStore((state) => state.sidebarCollapsed);
  const [menuOpen, setMenuOpen] = useState(false);
  const [localProfileOpen, setLocalProfileOpen] = useState(false);
  const [localPasswordOpen, setLocalPasswordOpen] = useState(false);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const media = window.matchMedia('(min-width: 1024px)');
    const handleChange = () => setMenuOpen(false);
    media.addEventListener('change', handleChange);
    return () => media.removeEventListener('change', handleChange);
  }, []);

  if (admin === null) {
    return null;
  }

  const isCollapsed = collapsed ?? storeCollapsed;
  const usesExternalDialogs = onOpenProfile !== undefined && onOpenPassword !== undefined;

  const handleAction = (key: Key): void => {
    if (key === 'profile') {
      if (onOpenProfile !== undefined) {
        onOpenProfile();
      } else {
        setLocalProfileOpen(true);
      }
      return;
    }
    if (key === 'password') {
      if (onOpenPassword !== undefined) {
        onOpenPassword();
      } else {
        setLocalPasswordOpen(true);
      }
      return;
    }
    if (key === 'logout') {
      void logoutSession();
    }
  };

  return (
    <>
      <Dropdown isOpen={menuOpen} onOpenChange={setMenuOpen}>
        <Dropdown.Trigger
          aria-label="当前站务成员菜单"
          className={cn(
            `
              flex w-full studio-press items-center gap-2.5 rounded-xl p-1.5 text-left
              transition-colors
              hover:bg-surface-secondary
            `,
            isCollapsed && 'justify-center',
          )}
        >
          <Avatar className="shrink-0" color="accent" size="sm" variant="soft">
            {admin.avatarUrl !== null ? (
              <Avatar.Image alt={admin.nickname} src={admin.avatarUrl} />
            ) : null}
            <Avatar.Fallback>
              {resolveAdminAvatarInitial(admin.nickname, admin.username)}
            </Avatar.Fallback>
          </Avatar>
          {isCollapsed ? null : (
            <>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">{admin.nickname}</p>
                <p className="truncate text-xs text-muted">@{admin.username}</p>
              </div>
              <ChevronUp
                aria-hidden="true"
                className="size-4 shrink-0 text-muted"
                strokeWidth={1.75}
              />
            </>
          )}
        </Dropdown.Trigger>

        <Dropdown.Popover className="min-w-55" placement="top start">
          <div className="px-3 pt-2.5 pb-1.5">
            <p className="truncate text-sm font-medium text-foreground">{admin.nickname}</p>
            <p className="truncate text-xs text-muted">@{admin.username}</p>
          </div>
          <Separator className="my-1" />
          <Dropdown.Menu aria-label="成员操作" onAction={handleAction}>
            <Dropdown.Item id="profile" textValue="个人资料">
              <UserRound
                aria-hidden="true"
                className="size-4 shrink-0 text-muted"
                strokeWidth={1.75}
              />
              <Label>个人资料</Label>
            </Dropdown.Item>
            <Dropdown.Item id="password" textValue="修改密码">
              <KeyRound
                aria-hidden="true"
                className="size-4 shrink-0 text-muted"
                strokeWidth={1.75}
              />
              <Label>修改密码</Label>
            </Dropdown.Item>
            <Separator />
            <Dropdown.Item id="logout" textValue="退出登录" variant="danger">
              <LogOut
                aria-hidden="true"
                className="size-4 shrink-0 text-danger"
                strokeWidth={1.75}
              />
              <Label>退出登录</Label>
            </Dropdown.Item>
          </Dropdown.Menu>
        </Dropdown.Popover>
      </Dropdown>

      {usesExternalDialogs ? null : (
        <>
          <ProfileDialog isOpen={localProfileOpen} onOpenChange={setLocalProfileOpen} />
          <ChangePasswordDialog isOpen={localPasswordOpen} onOpenChange={setLocalPasswordOpen} />
        </>
      )}
    </>
  );
};
