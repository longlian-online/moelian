<script setup lang="ts">
import {
  CONTENT_TYPE_LABELS,
  formatSiteDateTime,
  SERIAL_STATUS_LABELS,
  SUBMISSION_STATUS_LABELS,
} from '@moelian/contracts/common';
import type { Dashboard, Preview, PreviewBlocks } from '@moelian/contracts/user';

import SubmissionEntryForm from './SubmissionEntryForm.vue';

const auth = useUserAuthStore();
const ownerId = auth.user?.id;
const api = import.meta.client ? useUserApi().submissions : null;
const dashboard = shallowRef<Dashboard>();
const uploader = useTemplateRef<{ uploading: boolean; pending: boolean }>('uploader');
const loading = ref(false);
const stale = ref(false);
const errorMessage = ref('');
const editorKey = ref(0);
const editor = useTemplateRef<{ isDirty: boolean; coverBusy: boolean }>('editor');
const isDirty = computed(() => !!editor.value?.isDirty);
const busy = computed(
  () => !!editor.value?.coverBusy || loading.value || !!uploader.value?.uploading,
);
const pending = computed(() => busy.value || stale.value || !!uploader.value?.pending);
const previewBlocks = shallowRef<Array<PreviewBlocks[number] & { key: number }>>();
const selectedId = ref<number>();
const activeWork = computed(() =>
  dashboard.value?.works.find((work) => work.id === selectedId.value),
);
const isEditing = computed(
  () =>
    selectedId.value === 0 ||
    (activeWork.value?.reviewState === 'Editing' && !activeWork.value.blocked),
);

const searchQuery = ref('');
const page = ref(1);
const chapterFilter = ref('');
const filteredChapters = computed(() => {
  const keyword = chapterFilter.value.trim().toLowerCase();
  return activeWork.value?.chapters.filter((chapter) =>
    chapter.title.toLowerCase().includes(keyword),
  );
});

const selectEntry = (id?: number) => {
  selectedId.value = id;
  editorKey.value += 1;
  errorMessage.value = '';
  chapterFilter.value = '';
};

const sessionController = new AbortController();
onBeforeUnmount(() => sessionController.abort());
const isSessionActive = () =>
  Boolean(ownerId) && ownerId === auth.user?.id && !sessionController.signal.aborted;

const runRequest = async (task: (signal: AbortSignal) => Promise<void>) => {
  if (!api || !isSessionActive() || busy.value) return;
  loading.value = true;
  errorMessage.value = '';
  try {
    await task(sessionController.signal);
  } catch (error) {
    if (!isSessionActive()) return;
    if (extractOrpcErrorStatus(error) === 403) {
      dashboard.value = undefined;
      previewBlocks.value = undefined;
      await auth.refresh({ silent: true });
      return;
    }
    errorMessage.value = error instanceof Error ? error.message : '操作失败，请重试';
  } finally {
    loading.value = false;
  }
};

const openPreview = (body: Preview) =>
  api &&
  runRequest(async (signal) => {
    const blocks = await api.preview({ body }, { signal });
    if (isSessionActive())
      previewBlocks.value = blocks.map((block, key) => Object.assign(block, { key }));
  });

const loadPage = async (
  signal: AbortSignal,
  id?: number,
  keepForm = false,
  nextPage = page.value,
) => {
  if (!api) return;
  const query = id ? { workId: id } : { page: nextPage, search: searchQuery.value.trim() };
  const next = await api.list({ query }, { signal });
  if (!isSessionActive()) return;
  dashboard.value = next;
  stale.value = false;
  page.value = nextPage;
  if (!keepForm) selectEntry(id);
};

const refreshDashboard = () =>
  runRequest(async (signal) => {
    const id = selectedId.value;
    stale.value = true;
    await loadPage(signal, id, id === 0 || !!activeWork.value);
  });
const showPage = (next: number) => runRequest((signal) => loadPage(signal, undefined, false, next));
const openWork = (id: number) => runRequest((signal) => loadPage(signal, id));

const mutate = (
  task: (signal: AbortSignal) => Promise<{ id: number } | void>,
  options?: { confirmText?: string; keepSelection?: boolean },
) => {
  if (options?.confirmText && !window.confirm(options.confirmText)) return undefined;
  return runRequest(async (signal) => {
    const result = await task(signal);
    if (!isSessionActive()) return;
    stale.value = true;
    try {
      await loadPage(signal, result?.id, options?.keepSelection);
    } catch (error) {
      if (extractOrpcErrorStatus(error) === 403) throw error;
      if (!options?.keepSelection) {
        dashboard.value = undefined;
        selectedId.value = result?.id;
      }
      throw new Error('操作已成功，刷新失败，请重新加载。', { cause: error });
    }
  });
};

const takeDownWork = (workId: number) =>
  api &&
  mutate((signal) => api.takeDownWork({ params: { id: workId } }, { signal }), {
    confirmText: '确认下架整部作品并撤回待审更新？',
  });

const removeChapter = (chapterId: number) =>
  api &&
  mutate((signal) => api.removeChapter({ params: { id: chapterId } }, { signal }), {
    confirmText: '移除此章或待审替换？',
    keepSelection: true,
  });

const submitWork = (workId: number) =>
  api &&
  mutate((signal) => api.submit({ params: { id: workId } }, { signal }), {
    confirmText: '确认送审？审核期间作品将锁定。',
  });

const withdrawWork = (workId: number) =>
  api &&
  mutate((signal) => api.withdraw({ params: { id: workId } }, { signal }), {
    confirmText: '确认撤回本次送审？已公开内容不变。',
  });

onMounted(refreshDashboard);
</script>

<template>
  <section class="submission-dashboard" aria-label="我的投稿">
    <VAlert
      v-if="errorMessage"
      type="error"
      variant="tonal"
      closable
      @click:close="errorMessage = ''"
    >
      {{ errorMessage }}
    </VAlert>
    <VProgressLinear v-if="loading" indeterminate />
    <VBtn v-if="(!dashboard || errorMessage || stale) && !busy" @click="refreshDashboard">
      重新加载
    </VBtn>

    <template v-if="dashboard">
      <template v-if="activeWork || selectedId === 0">
        <div class="bar">
          <h2>{{ activeWork?.title ?? '新书入库' }}</h2>
          <VBtn variant="text" :disabled="busy" @click="showPage(page)">返回我的作品</VBtn>
        </div>
        <VSheet border rounded="lg" class="pa-4">
          <p v-if="activeWork">
            {{ CONTENT_TYPE_LABELS[activeWork.contentType] }} · {{ activeWork.author }} ·
            {{ SUBMISSION_STATUS_LABELS[activeWork.reviewState] }}
            {{ activeWork.submittedAt ? formatSiteDateTime(activeWork.submittedAt) : '' }}
            {{ activeWork.reason }}
          </p>
          <SubmissionEntryForm
            v-if="isEditing"
            :key="editorKey"
            ref="editor"
            :active-work
            :busy
            :stale
            @save="mutate"
            @error="errorMessage = $event"
          />
          <template v-else-if="activeWork">
            <img v-if="activeWork.coverUrl" :src="activeWork.coverUrl" width="120" alt="作品封面" />
            <p>
              {{ SERIAL_STATUS_LABELS[activeWork.serialStatus] }} · {{ activeWork.group }}
              {{ activeWork.tags.map((tag) => tag.name).join(' · ') }}
            </p>
            <p>{{ activeWork.description }}</p>
          </template>
        </VSheet>

        <template v-if="activeWork">
          <LazySubmissionUpload
            v-if="isEditing"
            :key="activeWork.id"
            ref="uploader"
            :work="activeWork"
            :disabled="loading || stale"
            @refresh="refreshDashboard"
          />
          <VTextField
            v-if="activeWork.chapters.length > 1 || chapterFilter"
            v-model="chapterFilter"
            label="搜索章节标题"
            hide-details
            density="compact"
          />
          <div v-for="chapter in filteredChapters" :key="chapter.id" class="bar">
            <span>
              {{
                chapter.pendingReplace
                  ? '待审替换'
                  : chapter.status === 'Published'
                    ? '已发布'
                    : '草稿'
              }}
              · {{ chapter.title }} ·
              {{ chapter.pageCount ? `${chapter.pageCount} 页` : `${chapter.wordCount ?? 0} 字` }}
            </span>
            <div>
              <VBtn
                variant="text"
                :disabled="busy"
                @click="openPreview({ source: 'chapter', id: chapter.id })"
              >
                预览
              </VBtn>
              <VBtn
                v-if="isEditing && (chapter.status === 'Draft' || chapter.pendingReplace)"
                variant="text"
                :disabled="pending"
                @click="removeChapter(chapter.id)"
              >
                移除
              </VBtn>
            </div>
          </div>
          <p v-if="isEditing && isDirty">作品资料尚未保存，请先保存再送审。</p>
          <VBtn
            v-if="isEditing"
            color="primary"
            :disabled="
              pending ||
              isDirty ||
              !activeWork.chapters.length ||
              (activeWork.status === 'Published' && !activeWork.hasChanges)
            "
            @click="submitWork(activeWork.id)"
          >
            {{
              activeWork.status === 'Draft' && activeWork.submittedAt ? '申请重新上架' : '提交审核'
            }}
          </VBtn>
          <VBtn
            v-else-if="activeWork.reviewState === 'Pending'"
            :disabled="busy"
            @click="withdrawWork(activeWork.id)"
          >
            撤回本次送审
          </VBtn>
          <VBtn
            v-if="activeWork.status === 'Published'"
            variant="text"
            color="error"
            :disabled="busy"
            @click="takeDownWork(activeWork.id)"
          >
            下架整部作品
          </VBtn>
        </template>
      </template>

      <template v-else>
        <div class="bar">
          <h2>我的作品</h2>
          <div>
            <VBtn variant="text" :disabled="busy" @click="refreshDashboard">刷新</VBtn>
            <VBtn color="primary" :disabled="busy" @click="selectEntry(0)">新建投稿</VBtn>
          </div>
        </div>
        <VTextField
          v-model="searchQuery"
          maxlength="128"
          :disabled="busy"
          append-inner-icon="mdi-magnify"
          label="搜索我的作品或署名"
          density="compact"
          hide-details
          @keyup.enter="showPage(1)"
          @click:append-inner="showPage(1)"
        />
        <p v-if="!dashboard.works.length">{{ searchQuery ? '没有匹配的作品' : '暂无稿件' }}</p>
        <VSheet v-for="work in dashboard.works" :key="work.id" border rounded="lg" class="pa-4">
          <h3>
            {{ CONTENT_TYPE_LABELS[work.contentType] }} · {{ work.title }} · {{ work.author }}
          </h3>
          <p v-if="work.reason">{{ work.reason }}</p>
          <div class="bar">
            <span>
              {{ SUBMISSION_STATUS_LABELS[work.reviewState] }} ·
              {{ work.status === 'Published' ? '已发布' : '未发布' }} ·
              {{ work.chapters.length }} 章
            </span>
            <VBtn variant="tonal" :disabled="busy" @click="openWork(work.id)">
              {{ work.reviewState === 'Editing' ? '上传与管理' : '查看作品' }}
            </VBtn>
          </div>
        </VSheet>
        <div v-if="page > 1 || dashboard.more" class="bar">
          <VBtn :disabled="busy || page === 1" @click="showPage(page - 1)">上一页</VBtn>
          第 {{ page }} 页
          <VBtn :disabled="busy || !dashboard.more" @click="showPage(page + 1)">下一页</VBtn>
        </div>
      </template>
    </template>

    <VDialog
      :model-value="!!previewBlocks"
      max-width="780"
      scrollable
      @update:model-value="previewBlocks = undefined"
    >
      <VCard title="只读预览">
        <VCardText>
          <template v-for="block in previewBlocks" :key="block.key">
            <p v-if="block.type === 'text'" class="paragraph">{{ block.content }}</p>
            <img v-else :src="block.url" style="max-width: 100%" alt="插图" />
          </template>
        </VCardText>
        <VCardActions>
          <VBtn @click="previewBlocks = undefined">关闭</VBtn>
        </VCardActions>
      </VCard>
    </VDialog>
  </section>
</template>

<style scoped>
.submission-dashboard {
  overflow-wrap: anywhere;
  color: #513b30;
  display: grid;
  gap: 1rem;
  grid-template-columns: minmax(0, 1fr);
}
.paragraph {
  line-height: 1.9;
  min-height: 1.9em;
}
.bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.6rem;
}
h2,
h3 {
  font-size: 1.1rem;
  font-weight: 600;
}
p {
  white-space: pre-wrap;
}
</style>
