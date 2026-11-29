<script setup lang="ts">
import dayjs from 'dayjs';

defineOptions({
  name: 'AdminChapterListPage',
});

definePageMeta({
  layout: 'admin',
});
const route = useRoute();
const workId = Number(route.params.id);
const { copyText } = useClipboard();
const { $tip } = useNuxtApp();

const adminChapterStore = useAdminChapterStore();
const { searchForm, isPending } = storeToRefs(adminChapterStore);

const adminStore = useAdminWorkStore();
const work = computed(() => adminStore.getWorkById(workId));
const workTitle = computed(() => {
  const title = work.value?.title ?? '';
  return title !== '' ? title : '未找到作品';
});

onMounted(() => {
  void adminChapterStore.fetchChapters(workId);
});

// 监听分页变化，触发刷新
watch(
  () => searchForm.value.page,
  () => {
    void adminChapterStore.refreshList();
  },
);

const currentChapters = computed(() => adminChapterStore.chapterList);
const pageCount = computed(() => adminChapterStore.pageCount);

const handleDeleteAction = async (id: number) => {
  showConfirm({
    title: '确认删除',
    message: '你确认要删除这部作品吗？',
    icon: 'mdi-delete-empty',
    confirmText: '确认删除',
    onConfirm: async () => {
      try {
        const succeeded = await adminChapterStore.deleteChapter(id);
        if (!succeeded) return;
        // 检查删除后的页码是否超出范围
        const newPageCount = adminChapterStore.pageCount;
        if (searchForm.value.page > newPageCount && searchForm.value.page > 1) {
          // 如果当前页大于新的总页数，则回退一页
          searchForm.value.page = newPageCount;
        }

        $tip('章节已删除', { color: 'success' });
      } catch (error) {
        if (error) {
          $tip('删除失败，请稍后再试。', { color: 'error' });
        }
      }
    },
  });
};

const handleStatusAction = async (id: number, status: 'Enable' | 'Disable') => {
  const isEnable = status === 'Enable';
  showConfirm({
    title: isEnable ? '确认发布' : '确认下架',
    message: isEnable ? '你确认要发布这部作品吗？' : '你确认要下架这部作品吗？',
    icon: isEnable ? 'mdi-publish' : 'mdi-eye-off',
    confirmText: isEnable ? '确认发布' : '确认下架',
    onConfirm: async () => {
      try {
        const succeeded = await adminChapterStore.updateChapterStatus(id, status);
        if (!succeeded) return;
        $tip(`${isEnable ? '发布' : '下架'}成功!`, { color: 'success' });
      } catch {
        $tip(`${isEnable ? '发布' : '下架'}失败，请稍后再试。`, {
          color: 'error',
        });
      }
    },
  });
};

const publishingAll = ref(false);

const handlePublishAll = () => {
  if (publishingAll.value) return;
  showConfirm({
    title: '确认全部发布',
    message: '发布当前作品全部已就绪的未发布章节？未就绪章节会跳过。',
    icon: 'mdi-publish',
    confirmText: '全部发布',
    onConfirm: async () => {
      if (publishingAll.value) return;
      publishingAll.value = true;
      try {
        const result = await $fetch<{
          code: number;
          message: string;
          data?: { published: number; skipped: number };
        }>(`/api/admin/work/${workId}/publish-all`, { method: 'POST' });
        if (result.code !== 0 || !result.data) {
          $tip(result.message || '全部发布失败', { color: 'error' });
          return;
        }
        $tip(`发布 ${result.data.published} 章，跳过 ${result.data.skipped} 章（已发布或未就绪）`, {
          color: 'success',
        });
        await adminChapterStore.refreshList();
      } catch {
        $tip('全部发布失败，请稍后重试。', { color: 'error' });
      } finally {
        publishingAll.value = false;
      }
    },
  });
};

const search = ref('');
const headers = ref([
  { nowrap: true, title: '章节访问量', value: 'viewCount', sortable: false },
  { nowrap: true, title: 'id', value: 'id' },

  {
    nowrap: true,
    title: '章节标题',
    value: 'title',
    width: '150px',
  },

  {
    nowrap: true,
    title: '类型',
    value: 'contentType',
  },

  {
    nowrap: true,
    title: '创建时间',
    value: 'createdAt',
  },
  {
    nowrap: true,
    title: '状态',
    value: 'status',
  },
  {
    nowrap: true,
    title: '资源状态',
    value: 'productReady',
  },
  {
    nowrap: true,
    title: '顺序',
    value: 'priority',
  },
  { nowrap: true, title: '操作', key: 'actions', sortable: false, align: 'center' },
] as const);

useHead({
  title: computed(() => `章节管理 - ${workTitle.value}`),
});
</script>

<template>
  <div>
    <v-container>
      <div class="d-flex align-center ga-2 mb-2">
        <v-btn variant="text" to="/admin/works" prepend-icon="mdi-arrow-left">返回</v-btn>
        <v-card-title class="pa-0"> {{ workTitle }} </v-card-title>
      </div>
      <v-card elevation="0">
        <template #text>
          <div class="d-flex flex-wrap justify-center align-center ga-4">
            <v-text-field
              v-model="search"
              label="搜索"
              prepend-inner-icon="mdi-magnify"
              variant="outlined"
              hide-details
              single-line
              color="primary"
            />
            <v-btn
              prepend-icon="mdi-upload"
              variant="outlined"
              color="primary"
              :to="{
                name: 'admin-chapter-id-upload-chapter',
                params: { id: workId },
              }"
              height="56"
              >上传章节</v-btn
            >
            <v-btn
              prepend-icon="mdi-publish"
              color="success"
              variant="outlined"
              height="56"
              :loading="publishingAll"
              :disabled="publishingAll || !Number.isSafeInteger(workId) || workId < 1"
              @click="handlePublishAll"
              >全部发布</v-btn
            >
            <v-btn
              prepend-icon="mdi-refresh"
              variant="outlined"
              color="primary"
              height="56"
              @click="adminChapterStore.refreshList()"
              >刷新</v-btn
            >
          </div>
        </template>
        <v-data-table
          :items="currentChapters"
          :loading="isPending"
          :search
          :headers
          :items-per-page="-1"
          loading-text="加载中... 请稍等"
        >
          <template #[`item.viewCount`]="{ item }">
            <span class="text-no-wrap" :title="`${item.viewCount ?? 0} 次`">
              {{ formatVisitCount(item.viewCount) }} 次
            </span>
          </template>
          <template #[`item.title`]="{ item }">
            <div
              role="button"
              tabindex="0"
              style="
                max-width: 300px;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
              "
              :title="item.title"
              @contextmenu.prevent="copyText(item.title)"
              @keydown.enter="copyText(item.title)"
            >
              {{ item.title }}
            </div>
          </template>

          <template #[`item.contentType`]="{ item }">
            <span v-if="item.contentType === 'Manga'">漫画</span>
            <span v-if="item.contentType === 'Novel'">小说</span>
          </template>

          <template #[`item.createdAt`]="{ item }">
            <span>{{ dayjs(item.createdAt).format('YYYY-MM-DD HH:mm:ss') }}</span>
          </template>

          <template #[`item.status`]="{ item }">
            <div class="d-flex align-center">
              <template v-if="item.status === 'Enable'">
                <v-icon color="success" class="mr-1" size="x-small">mdi-circle</v-icon>
                <span>已发布</span>
              </template>

              <template v-else>
                <v-icon color="red" class="mr-1" size="x-small">mdi-circle</v-icon>
                <span>未发布</span>
              </template>
            </div>
          </template>

          <template #[`item.productReady`]="{ item }">
            <v-tooltip location="top">
              <template #activator="{ props: activatorProps }">
                <span v-bind="activatorProps" class="d-flex align-center">
                  <v-icon
                    :color="item.productReady ? 'success' : 'blue'"
                    class="mr-1"
                    size="small"
                    icon="mdi-information-outline"
                  />
                  <span>{{ item.productReady ? '可发布' : '资源准备中' }}</span>
                </span>
              </template>
              <span>{{
                item.productReady
                  ? '资源已就绪，「全部发布」会包含该章节'
                  : '资源未就绪，「全部发布」会跳过该章节；超过 5 分钟仍未就绪请联系开发排查'
              }}</span>
            </v-tooltip>
          </template>

          <template #[`item.actions`]="{ item }">
            <div class="d-flex justify-center align-center">
              <EditChapterMetaDialog
                :id="item.id"
                :refresh="adminChapterStore.refreshList"
                :priority="item.priority"
                :title="item.title"
              />
              <!-- 发布 / 下架按钮 -->
              <v-btn
                v-if="item.status === 'Disable'"
                prepend-icon="mdi-publish"
                stacked
                size="x-small"
                color="success"
                variant="text"
                text="发布"
                @click="handleStatusAction(item.id, 'Enable')"
              />
              <v-btn
                v-else
                prepend-icon="mdi-eye-off"
                stacked
                size="x-small"
                color="warning"
                variant="text"
                text="下架"
                @click="handleStatusAction(item.id, 'Disable')"
              />

              <!-- 传入item-data -->
              <EditChapterDialog :item-data="item" />

              <v-btn
                stacked
                prepend-icon="mdi-delete"
                size="x-small"
                variant="text"
                text="删除"
                color="red"
                @click="handleDeleteAction(item.id)"
              />
            </div>
          </template>

          <template #[`item.priority`]="{ item }">
            <div>
              {{ item.priority / 10 }}
            </div>
          </template>

          <template #bottom>
            <div class="text-center pt-2">
              <v-pagination v-model="searchForm.page" :length="pageCount" />
            </div>
          </template>
        </v-data-table>
      </v-card>
    </v-container>
  </div>
</template>
