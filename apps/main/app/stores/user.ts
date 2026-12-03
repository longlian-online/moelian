import { debounce } from 'radash';

import type {
  CreateUserRes,
  ResetPasswordRes,
  UserAdminListReq,
  UserAdminListRes,
} from '#shared/dto/admin/user';

const deleteUser = async (id: number) => {
  const { data: deleteRes, error: deleteError } = await useApiFetch(`/api/admin/user/${id}`, {
    method: 'DELETE',
  });
  return { deleteRes, deleteError };
};

const updateUserStatus = async (id: number, newStatus: string) => {
  const { data: updateRes, error: updateError } = await useApiFetch(
    `/api/admin/user/${id}/status`,
    {
      method: 'PATCH',
      body: {
        status: newStatus,
      },
    },
  );
  return { updateRes, updateError };
};

const resetPassword = async (id: number) => {
  const { data: resetRes, error: resetError } = await useApiFetch<ResetPasswordRes>(
    `/api/admin/user/${id}/reset-password`,
    {
      method: 'POST',
    },
  );
  return { resetRes, resetError };
};

export const useUserStore = defineStore('user', () => {
  const newUsername = ref('');
  const newRole = ref('Normal');
  const postPending = ref(false);
  const searchForm = reactive<UserAdminListReq>({
    page: 1,
    limit: 10,
  });
  const debouncedQuery = ref(searchForm);

  watch(
    () => ({ ...searchForm }),
    debounce({ delay: 500 }, (val: UserAdminListReq) => {
      debouncedQuery.value = val;
    }),
    { deep: true },
  );

  const {
    data: resData,
    error: listError,
    refresh: refreshList,
    pending: isPending,
  } = useApiFetch<UserAdminListRes>('/api/admin/user', {
    query: computed(() =>
      Object.fromEntries(
        Object.entries(debouncedQuery.value).filter(
          ([, value]: [string, unknown]) => value !== undefined && value !== null && value !== '',
        ),
      ),
    ),
  });

  const createUser = async () => {
    const {
      data: postData,
      error: postError,
      pending,
    } = await useApiFetch<CreateUserRes>('/api/admin/user', {
      method: 'POST',
      body: {
        username: newUsername.value,
        role: newRole.value,
      },
    });
    postPending.value = pending.value;
    return { postData, postError };
  };

  const listData = computed(() => resData.value?.data?.list ?? []);
  const totalItems = computed(() => resData.value?.data?.total ?? 0);
  const pageCount = computed(() => Math.ceil(totalItems.value / searchForm.limit));
  return {
    searchForm,
    isPending,
    newUsername,
    newRole,
    listData,
    postPending,
    listError,
    pageCount,

    refreshList,
    createUser,
    deleteUser,
    updateUserStatus,
    resetPassword,
  };
});
