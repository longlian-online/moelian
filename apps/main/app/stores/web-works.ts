import type { WorkListReq, WorkListRes } from '#shared/dto/web/work';
import { ContentType } from '@moelian/contracts/common';
// 后端写死的每页限制：24
const HARDCODED_LIMIT = 24;

interface WorkListState {
  page: number;
  type: ContentType;
  data: WorkListRes | null;
  isLoading: boolean;
  error: string | null;
  searchKey: string;
  tags: Array<string>;
  inputKey: string;
}

export const useWebWorkStore = defineStore('web-work', () => {
  const mangaState = reactive<WorkListState>({
    page: 1,
    type: ContentType.Manga,
    data: null,
    isLoading: false,
    error: null,
    searchKey: '',
    inputKey: '',
    tags: [],
  });

  const novelState = reactive<WorkListState>({
    page: 1,
    type: ContentType.Novel,
    data: null,
    isLoading: false,
    error: null,
    searchKey: '',
    inputKey: '',
    tags: [],
  });

  // 控制器属于本 store 实例，避免跨 SSR 请求共享；即使取消未生效也校验身份。
  const requests = new WeakMap<WorkListState, AbortController>();
  const fetchWorkList = async (state: WorkListState) => {
    requests.get(state)?.abort();
    const controller = new AbortController();
    requests.set(state, controller);
    state.isLoading = true;
    state.error = null;
    const query: WorkListReq = {
      page: state.page,
      type: state.type,
      key: state.searchKey,
      sortType: 'UPDATE',
      tags: [...state.tags],
    };
    try {
      const result = await fetchWorkPage(query, controller.signal);
      if (requests.get(state) === controller) state.data = result;
    } catch (error: unknown) {
      if (requests.get(state) === controller && !controller.signal.aborted) {
        state.data = null;
        state.error = error instanceof Error ? error.message : '作品加载失败';
      }
    } finally {
      if (requests.get(state) === controller) {
        requests.delete(state);
        state.isLoading = false;
      }
    }
  };

  const getAllManga = () => fetchWorkList(mangaState);
  const getAllNovel = () => fetchWorkList(novelState);

  const triggerMangaSearch = () => {
    mangaState.searchKey = mangaState.inputKey;

    if (mangaState.page !== 1) {
      mangaState.page = 1;
      return;
    }

    void getAllManga();
  };

  const triggerNovelSearch = () => {
    novelState.searchKey = novelState.inputKey;

    if (novelState.page !== 1) {
      novelState.page = 1;
      return;
    }

    void getAllNovel();
  };

  const mangaList = computed(() => mangaState.data?.list ?? []);
  const mangaTotalItems = computed(() => mangaState.data?.total ?? 0);
  const mangaPageCount = computed(() => Math.ceil(mangaTotalItems.value / HARDCODED_LIMIT) || 1);

  const novelList = computed(() => novelState.data?.list ?? []);
  const novelTotalItems = computed(() => novelState.data?.total ?? 0);
  const novelPageCount = computed(() => Math.ceil(novelTotalItems.value / HARDCODED_LIMIT) || 1);

  const mangaIsLoading = computed(() => mangaState.isLoading);
  const novelIsLoading = computed(() => novelState.isLoading);

  const getMangaRecommendations = (workId: number): WorkListRes['list'] =>
    mangaList.value.filter((work) => work.id !== workId).slice(0, 4);

  const getNovelRecommendations = (workId: number): WorkListRes['list'] =>
    novelList.value.filter((work) => work.id !== workId).slice(0, 4);

  return {
    mangaInputKey: toRef(mangaState, 'inputKey'),
    novelInputKey: toRef(novelState, 'inputKey'),

    novelIsLoading,
    mangaIsLoading,

    mangaState,
    novelState,
    mangaList,
    mangaTotalItems,
    mangaPageCount,

    novelList,
    novelTotalItems,
    novelPageCount,

    fetchWorkList,

    triggerMangaSearch,
    triggerNovelSearch,
    getAllManga,
    getAllNovel,
    getMangaRecommendations,
    getNovelRecommendations,
  };
});
