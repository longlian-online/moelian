// stores/admin.ts
import { defineStore } from 'pinia';
import { debounce } from 'radash';

import { useApiFetch } from '#imports';
import type { WorkAdminListReq, WorkAdminListRes, WorkPutReq } from '~/shared/dto/admin/work';

export const useAdminWorkStore = defineStore('admin', () => {
  const searchForm = ref<WorkAdminListReq>({
    page: 1,
    limit: 10,
  });
  const { $tip } = useNuxtApp();
  // 这个 ref 保存防抖后的参数
  const debouncedQuery = ref({ ...searchForm.value });
  // Actions

  // watch searchForm，添加调试日志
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
    query: computed(() => {
      return Object.fromEntries(
        Object.entries(debouncedQuery.value).filter(([, value]: [string, unknown]) => {
          return (
            value !== undefined &&
            value !== null &&
            value !== '' &&
            (!Array.isArray(value) || value.length > 0)
          );
        }),
      );
    }),
  });

  //删除
  const deleteWork = async (id: number) => {
    const { data, error } = await useApiFetch(`/api/admin/work/${id}`, {
      method: 'DELETE',
    });
    if (error.value || data.value?.code !== 0) return false;
    // 仅在业务成功后提示并刷新列表。
    $tip('删除成功');
    await refreshList();
    return true;
  };

  //修改状态设置
  const updateWorkStatus = async (id: number, status: 'Enable' | 'Disable') => {
    const { data, error } = await useApiFetch(`/api/admin/work/${id}/status`, {
      method: 'PATCH',
      body: { status },
    });
    if (error.value || data.value?.code !== 0) return false;
    // 异步刷新列表，不阻塞 UI
    await refreshList();

    $tip(status === 'Enable' ? '发布成功' : '下架成功');
    return true;
  };

  //重置所有状态
  /** 替换整个查询表单，让分页和所有筛选项一起重置。 */
  function resetSearch() {
    searchForm.value = {
      page: 1,
      limit: 10,
    };
  }

  // 修改作品
  const updateWork = async (id: number, payload: WorkPutReq) => {
    const { data, error } = await useApiFetch(`/api/admin/work/${id}`, {
      method: 'PUT',
      body: payload,
    });
    if (error.value || data.value?.code !== 0) return false;

    await refreshList();
    return true;
  };

  // 修改作品封面
  const updateWorkCover = async (id: number, coverId: number) => {
    const { data, error } = await useApiFetch(`/api/admin/work/${id}/cover`, {
      method: 'PATCH',
      body: { coverId },
    });
    if (error.value || data.value?.code !== 0) return false;

    await refreshList();
    return true;
  };
  //  Getter
  const workList = computed(() => work.value?.data?.list ?? []);
  const totalItems = computed(() => work.value?.data?.total ?? 0);
  const pageCount = computed(() => Math.ceil(totalItems.value / searchForm.value.limit));

  // 根据 id 从 workList 中获取作品
  const getWorkById = (id: number) => {
    return workList.value.find((item) => item.id === id) ?? null;
  };
  return {
    page: searchForm.value.page,
    limit: searchForm.value.limit,
    isPending,
    workList,
    totalItems,
    pageCount,
    searchForm,
    //方法
    deleteWork,
    refreshList,
    updateWorkStatus,
    resetSearch,
    updateWork,
    updateWorkCover,
    getWorkById,
  };
});
