import { debounce } from 'radash';

import type { WorkAdminListReq, WorkAdminListRes, WorkPutReq } from '#shared/dto/admin/work';

export const useAdminWorkStore = defineStore('admin', () => {
  const searchForm = ref<WorkAdminListReq>({
    page: 1,
    limit: 10,
  });
  const { $tip } = useNuxtApp();
  const debouncedQuery = ref({ ...searchForm.value });

  watch(
    () => ({ ...searchForm.value }),
    debounce({ delay: 500 }, (val: WorkAdminListReq) => {
      debouncedQuery.value = val;
    }),
    { deep: true },
  );

  const {
    data: work,
    refresh: refreshList,
    pending: isPending,
  } = useApiFetch<WorkAdminListRes>('/api/admin/work', {
    query: computed(() =>
      Object.fromEntries(
        Object.entries(debouncedQuery.value).filter(
          ([, value]: [string, unknown]) =>
            value !== undefined &&
            value !== null &&
            value !== '' &&
            (!Array.isArray(value) || value.length > 0),
        ),
      ),
    ),
  });

  const deleteWork = async (id: number) => {
    const { data, error } = await useApiFetch(`/api/admin/work/${id}`, {
      method: 'DELETE',
    });
    if (error.value || data.value?.code !== 0) return false;
    $tip('删除成功');
    await refreshList();
    return true;
  };

  const updateWorkStatus = async (id: number, status: 'Enable' | 'Disable') => {
    const { data, error } = await useApiFetch(`/api/admin/work/${id}/status`, {
      method: 'PATCH',
      body: { status },
    });
    if (error.value || data.value?.code !== 0) return false;
    await refreshList();

    $tip(status === 'Enable' ? '发布成功' : '下架成功');
    return true;
  };

  const resetSearch = () => {
    searchForm.value = {
      page: 1,
      limit: 10,
    };
  };

  const updateWork = async (id: number, payload: WorkPutReq) => {
    const { data, error } = await useApiFetch(`/api/admin/work/${id}`, {
      method: 'PUT',
      body: payload,
    });
    if (error.value || data.value?.code !== 0) return false;

    await refreshList();
    return true;
  };

  const updateWorkCover = async (id: number, coverId: number) => {
    const { data, error } = await useApiFetch(`/api/admin/work/${id}/cover`, {
      method: 'PATCH',
      body: { coverId },
    });
    if (error.value || data.value?.code !== 0) return false;

    await refreshList();
    return true;
  };
  const workList = computed(() => work.value?.data?.list ?? []);
  const totalItems = computed(() => work.value?.data?.total ?? 0);
  const pageCount = computed(() => Math.ceil(totalItems.value / searchForm.value.limit));

  const getWorkById = (id: number) => workList.value.find((item) => item.id === id) ?? null;
  return {
    page: searchForm.value.page,
    limit: searchForm.value.limit,
    isPending,
    workList,
    totalItems,
    pageCount,
    searchForm,
    deleteWork,
    refreshList,
    updateWorkStatus,
    resetSearch,
    updateWork,
    updateWorkCover,
    getWorkById,
  };
});
