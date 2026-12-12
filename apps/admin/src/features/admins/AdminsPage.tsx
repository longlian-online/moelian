import { Avatar, Button, SearchField, Tabs, toast } from '@heroui/react';
import { safe } from '@orpc/client';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { KeyRound, Pencil, Power, Trash2, UserPlus, UserRound } from 'lucide-react';
import { useState } from 'react';

import { createDataTableColumnHelper, DataTable } from '@/components/DataTable';
import type { DataTableColumnDef } from '@/components/DataTable';
import { StatusBadge } from '@/components/StatusBadge';
import {
  TableRowActionMenu,
  TableRowActions,
  TableRowIconButton,
} from '@/components/TableRowActions';
import type { TableRowActionMenuItem } from '@/components/TableRowActions';
import { TruncatedText } from '@/components/TruncatedText';
import { WorkspaceShell } from '@/components/WorkspaceShell';
import { resolveAdminAvatarInitial } from '@/features/auth/admin-avatar';
import { useAuthStore } from '@/features/auth/auth.store';
import { ChangePasswordDialog } from '@/features/auth/ChangePasswordDialog';
import { ProfileDialog } from '@/features/auth/ProfileDialog';
import { useDebouncedSearchValue } from '@/hooks/useDebouncedSearchValue';
import { isSessionInvalidatedError, orpc, orpcClient } from '@/lib/orpc/client';
import { extractOrpcErrorCode, resolveOrpcErrorMessage } from '@/lib/orpc/error';
import { confirm } from '@/stores/confirm.store';
import type { AdminListItem } from '@moelian/contracts/admin';
import type { AccountStatus } from '@moelian/contracts/common';
import { formatSiteDateTime } from '@moelian/contracts/common';
import { APP_ERRORS } from '@moelian/contracts/errors';
import type { AppErrorCode } from '@moelian/contracts/errors';

import { CreateAdminDialog } from './CreateAdminDialog';
import { EditAdminNicknameDialog } from './EditAdminNicknameDialog';
import { OneTimePasswordDialog } from './OneTimePasswordDialog';
import type { OneTimePasswordPayload } from './OneTimePasswordDialog';
import {
  ADMIN_SEARCH_MAX_LENGTH,
  buildActiveAdminsCountQueryOptions,
  buildAdminsListQueryOptions,
  isAdminStatusFilter,
} from './search';
import type { AdminsSearchInput } from './search';

const SELF_ACTION_FORBIDDEN_CODE: AppErrorCode = 'ADMIN_SELF_ACTION_FORBIDDEN';
const LAST_ACTIVE_REQUIRED_CODE: AppErrorCode = 'LAST_ACTIVE_ADMIN_REQUIRED';
const LAST_ACTIVE_TOOLTIP = APP_ERRORS.LAST_ACTIVE_ADMIN_REQUIRED.message;

const columnHelper = createDataTableColumnHelper<AdminListItem>();

interface AdminColumnsContext {
  currentAdminId: number | null;
  siteActiveAdminCount: number;
  onEditNickname: (admin: AdminListItem) => void;
  onOpenSelfProfile: () => void;
  onOpenSelfPassword: () => void;
  onToggleStatus: (admin: AdminListItem) => void;
  onResetPassword: (admin: AdminListItem) => void;
  onDelete: (admin: AdminListItem) => void;
}

const createAdminColumns = (ctx: AdminColumnsContext): Array<DataTableColumnDef<AdminListItem>> =>
  columnHelper.columns([
    columnHelper.accessor('nickname', {
      header: '成员',
      meta: { skeleton: 'avatar-title' },
      cell: ({ row }) => {
        const item = row.original;
        const isSelf = ctx.currentAdminId !== null && item.id === ctx.currentAdminId;
        return (
          <div className="flex min-w-0 items-center gap-3">
            <Avatar className="size-9 shrink-0 text-xs" color="accent" size="sm" variant="soft">
              {item.avatarUrl !== null ? (
                <Avatar.Image alt={item.nickname} src={item.avatarUrl} />
              ) : null}
              <Avatar.Fallback>
                {resolveAdminAvatarInitial(item.nickname, item.username)}
              </Avatar.Fallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <TruncatedText
                  className="font-medium text-foreground"
                  text={item.nickname}
                  wrapperClassName="min-w-0"
                />
                {isSelf ? (
                  <StatusBadge className="shrink-0 whitespace-nowrap" tone="accent">
                    当前账号
                  </StatusBadge>
                ) : null}
              </div>
              <TruncatedText className="text-xs text-muted" text={`@${item.username}`} />
            </div>
          </div>
        );
      },
    }),
    columnHelper.accessor('status', {
      header: '状态',
      meta: { width: '104px', skeleton: 'badge' },
      cell: ({ row }) => {
        const isActive = row.original.status === 'Active';
        return (
          <StatusBadge
            className="shrink-0 whitespace-nowrap"
            dot
            tone={isActive ? 'success' : 'neutral'}
          >
            {isActive ? '启用中' : '已停用'}
          </StatusBadge>
        );
      },
    }),
    columnHelper.accessor('createdAt', {
      header: '加入时间',
      meta: { width: '156px', skeleton: 'text' },
      cell: (info) => (
        <time className="text-xs whitespace-nowrap text-muted">
          {formatSiteDateTime(info.getValue(), 'minute')}
        </time>
      ),
    }),
    columnHelper.display({
      id: 'actions',
      header: '操作',
      meta: { align: 'right', width: '104px', skeleton: 'actions' },
      cell: ({ row }) => {
        const item = row.original;
        const isSelf = ctx.currentAdminId !== null && item.id === ctx.currentAdminId;
        const isActive = item.status === 'Active';
        const isLastActive = isActive && ctx.siteActiveAdminCount <= 1;

        const menuItems: Array<TableRowActionMenuItem> = isSelf
          ? [
              {
                id: 'profile',
                label: '个人资料',
                icon: <UserRound strokeWidth={1.75} />,
                onAction: ctx.onOpenSelfProfile,
              },
              {
                id: 'password',
                label: '修改密码',
                icon: <KeyRound strokeWidth={1.75} />,
                onAction: ctx.onOpenSelfPassword,
              },
            ]
          : [
              {
                id: 'toggle-status',
                label: isActive ? '停用账号' : '启用账号',
                description: isLastActive ? LAST_ACTIVE_TOOLTIP : undefined,
                icon: <Power strokeWidth={1.75} />,
                isDisabled: isLastActive,
                onAction: () => ctx.onToggleStatus(item),
              },
              {
                id: 'reset-password',
                label: '重置密码',
                icon: <KeyRound strokeWidth={1.75} />,
                onAction: () => ctx.onResetPassword(item),
              },
              {
                id: 'delete',
                label: '删除成员',
                description: isLastActive ? LAST_ACTIVE_TOOLTIP : undefined,
                icon: <Trash2 strokeWidth={1.75} />,
                tone: 'danger',
                isDisabled: isLastActive,
                separatorBefore: true,
                onAction: () => ctx.onDelete(item),
              },
            ];

        return (
          <TableRowActions>
            <TableRowIconButton
              icon={<Pencil strokeWidth={1.75} />}
              label={`编辑成员 ${item.nickname} 昵称`}
              tooltip="编辑昵称"
              onPress={() => ctx.onEditNickname(item)}
            />
            <TableRowActionMenu
              ariaLabel={`成员 ${item.nickname} 更多操作`}
              items={menuItems}
              popoverClassName={isSelf ? 'min-w-40' : 'min-w-52'}
            />
          </TableRowActions>
        );
      },
    }),
  ]);

const handleAdminMutationError = (
  queryClient: QueryClient,
  error: unknown,
  fallbackMessage: string,
): void => {
  if (isSessionInvalidatedError(error)) {
    return;
  }
  const code = extractOrpcErrorCode(error);
  const message = resolveOrpcErrorMessage(error, fallbackMessage);
  if (code === SELF_ACTION_FORBIDDEN_CODE || code === LAST_ACTIVE_REQUIRED_CODE) {
    toast.warning(message);
    void queryClient.invalidateQueries({ queryKey: orpc.admin.admins.key() });
    return;
  }
  toast.danger(message);
};

const handleToggleAdminStatus = async (
  queryClient: QueryClient,
  target: AdminListItem,
): Promise<void> => {
  const nextStatus: AccountStatus = target.status === 'Active' ? 'Disabled' : 'Active';
  const isDisabling = nextStatus === 'Disabled';
  const agreed = await confirm({
    title: isDisabling ? '停用管理员账号' : '启用管理员账号',
    description: isDisabling
      ? `确认停用「${target.nickname}（@${target.username}）」吗？停用后该成员的全部登录会话将立即失效。`
      : `确认重新启用「${target.nickname}（@${target.username}）」吗？`,
    tone: isDisabling ? 'warning' : 'accent',
    confirmLabel: isDisabling ? '确认停用' : '确认启用',
  });
  if (!agreed) {
    return;
  }

  const { error } = await safe(
    orpcClient.admin.admins.updateStatus({
      params: { id: target.id },
      body: { status: nextStatus },
    }),
  );
  if (error !== null) {
    handleAdminMutationError(queryClient, error, '更新成员状态失败，请稍后重试');
    return;
  }

  toast.success(isDisabling ? `已停用「${target.nickname}」` : `已启用「${target.nickname}」`);
  void queryClient.invalidateQueries({ queryKey: orpc.admin.admins.key() });
};

const handleDeleteAdmin = async (
  queryClient: QueryClient,
  target: AdminListItem,
): Promise<void> => {
  const agreed = await confirm({
    title: '删除管理员账号',
    description: `确认删除「${target.nickname}（@${target.username}）」吗？删除后将释放头像并立即吊销全部登录会话。`,
    tone: 'danger',
    confirmLabel: '确认删除',
  });
  if (!agreed) {
    return;
  }

  const { error } = await safe(orpcClient.admin.admins.delete({ params: { id: target.id } }));
  if (error !== null) {
    handleAdminMutationError(queryClient, error, '删除成员失败，请稍后重试');
    return;
  }

  toast.success(`已删除成员「${target.nickname}」`);
  void queryClient.invalidateQueries({ queryKey: orpc.admin.admins.key() });
};

export const AdminsPage = () => {
  const queryClient = useQueryClient();
  const search = useSearch({ from: '/_authenticated/admins' });
  const navigate = useNavigate({ from: '/admins' });

  const onSearchChange = (next: AdminsSearchInput, options?: { replace?: boolean }): void => {
    void navigate({ search: next, replace: options?.replace });
  };

  const currentAdminId = useAuthStore((state) => state.admin?.id ?? null);

  const [draftQ, setDraftQ] = useDebouncedSearchValue(search.q, (nextQ) => {
    onSearchChange(
      {
        ...search,
        q: nextQ,
      },
      { replace: true },
    );
  });

  const [createOpen, setCreateOpen] = useState(false);
  const [editNicknameOpen, setEditNicknameOpen] = useState(false);
  const [editingAdmin, setEditingAdmin] = useState<AdminListItem | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [oneTimeOpen, setOneTimeOpen] = useState(false);
  const [oneTimePayload, setOneTimePayload] = useState<OneTimePasswordPayload | null>(null);

  const listQuery = useQuery({
    ...buildAdminsListQueryOptions(search),
    placeholderData: keepPreviousData,
  });

  // 独立订阅全站 Active 总数，避免搜索或状态筛选后将局部唯一行误判为全站末位。
  const activeCountQuery = useQuery({
    ...buildActiveAdminsCountQueryOptions(),
    placeholderData: keepPreviousData,
  });

  const items = listQuery.data?.items ?? [];
  const total = listQuery.data?.total ?? 0;
  const hasFilters = search.status !== 'all' || (search.q?.length ?? 0) > 0;
  const siteActiveAdminCount =
    activeCountQuery.data?.total ??
    (hasFilters ? 1 : items.filter((item) => item.status === 'Active').length);

  const handleResetPassword = async (target: AdminListItem): Promise<void> => {
    const agreed = await confirm({
      title: '重置成员密码',
      description: `确认重置「${target.nickname}（@${target.username}）」的密码吗？系统将生成新的 12 位随机密码并吊销其全部登录会话。`,
      tone: 'warning',
      confirmLabel: '确认重置',
    });
    if (!agreed) {
      return;
    }

    const { data, error } = await safe(
      orpcClient.admin.admins.resetPassword({
        params: { id: target.id },
      }),
    );
    if (error !== null) {
      handleAdminMutationError(queryClient, error, '重置密码失败，请稍后重试');
      return;
    }

    void queryClient.invalidateQueries({ queryKey: orpc.admin.admins.key() });
    setOneTimePayload({
      mode: 'reset',
      username: target.username,
      nickname: target.nickname,
      password: data.newPassword,
    });
    setOneTimeOpen(true);
  };

  const columns = createAdminColumns({
    currentAdminId,
    siteActiveAdminCount,
    onEditNickname: (admin) => {
      setEditingAdmin(admin);
      setEditNicknameOpen(true);
    },
    onOpenSelfProfile: () => setProfileOpen(true),
    onOpenSelfPassword: () => setPasswordOpen(true),
    onToggleStatus: (admin) => {
      void handleToggleAdminStatus(queryClient, admin);
    },
    onResetPassword: (admin) => {
      void handleResetPassword(admin);
    },
    onDelete: (admin) => {
      void handleDeleteAdmin(queryClient, admin);
    },
  });

  return (
    <WorkspaceShell
      contained
      maxWidth="6xl"
      toolbar={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <Tabs
              className="w-fit"
              selectedKey={search.status}
              onSelectionChange={(nextKey) => {
                if (isAdminStatusFilter(nextKey) && nextKey !== search.status) {
                  onSearchChange({
                    ...search,
                    status: nextKey,
                    q: draftQ.trim() || undefined,
                  });
                }
              }}
            >
              <Tabs.ListContainer>
                <Tabs.List aria-label="按成员状态筛选" className="w-fit">
                  <Tabs.Tab className="px-3.5 whitespace-nowrap" id="all">
                    全部
                    <Tabs.Indicator />
                  </Tabs.Tab>
                  <Tabs.Tab className="px-3.5 whitespace-nowrap" id="Active">
                    启用中
                    <Tabs.Indicator />
                  </Tabs.Tab>
                  <Tabs.Tab className="px-3.5 whitespace-nowrap" id="Disabled">
                    已停用
                    <Tabs.Indicator />
                  </Tabs.Tab>
                </Tabs.List>
              </Tabs.ListContainer>
            </Tabs>

            <SearchField
              aria-label="搜索成员"
              className="
                w-full
                sm:w-64
              "
              name="admins-search"
              value={draftQ}
              variant="secondary"
              onChange={setDraftQ}
            >
              <SearchField.Group className="h-8 min-h-8">
                <SearchField.SearchIcon />
                <SearchField.Input
                  className="text-xs"
                  maxLength={ADMIN_SEARCH_MAX_LENGTH}
                  placeholder="按用户名或昵称搜索…"
                />
                <SearchField.ClearButton />
              </SearchField.Group>
            </SearchField>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            <StatusBadge
              className="min-w-14 justify-center whitespace-nowrap tabular-nums"
              tone="neutral"
            >
              {listQuery.data === undefined ? '—' : `共 ${total} 人`}
            </StatusBadge>
            <Button size="sm" type="button" variant="primary" onPress={() => setCreateOpen(true)}>
              <UserPlus aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              新增成员
            </Button>
          </div>
        </div>
      }
    >
      <DataTable
        ariaLabel="站务成员名册"
        columns={columns}
        data={items}
        emptyAction={
          hasFilters ? (
            <Button size="sm" type="button" variant="secondary" onPress={() => onSearchChange({})}>
              清空筛选
            </Button>
          ) : undefined
        }
        emptyDescription={hasFilters ? '当前筛选条件下未找到匹配成员' : '点击右上角新增站务成员'}
        emptyTitle={hasFilters ? '暂无匹配成员' : '还没有成员记录'}
        error={listQuery.error}
        fillHeight
        getRowId={(row) => String(row.id)}
        loading={listQuery.isPending || listQuery.isFetching}
        skeletonRows={5}
        tableClassName="min-w-160"
        onRetry={() => void listQuery.refetch()}
      />

      <CreateAdminDialog
        open={createOpen}
        onCreated={(created) => {
          setOneTimePayload({
            mode: 'create',
            username: created.username,
            nickname: created.nickname,
            password: created.password,
          });
          setOneTimeOpen(true);
        }}
        onOpenChange={setCreateOpen}
      />

      <EditAdminNicknameDialog
        admin={editingAdmin}
        isOpen={editNicknameOpen}
        onOpenChange={setEditNicknameOpen}
      />

      <ProfileDialog isOpen={profileOpen} onOpenChange={setProfileOpen} />

      <ChangePasswordDialog isOpen={passwordOpen} onOpenChange={setPasswordOpen} />

      <OneTimePasswordDialog
        isOpen={oneTimeOpen}
        payload={oneTimePayload}
        onOpenChange={setOneTimeOpen}
      />
    </WorkspaceShell>
  );
};
