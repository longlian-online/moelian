<script setup lang="ts">
import type { HistoryItem, HistoryListRes } from '~/shared/dto/web/history';
import type { FavoriteListRes } from '~/shared/dto/web/favorites';
import type { WorkListRes } from '~/shared/dto/web/work';
import type { ApiResponse } from '~/shared/types/api';
const props = defineProps<{ kind: 'history' | 'favorites' }>();
const { reader, initialize } = useReaderAuth();
const { isMobile } = useDevice();
const title = computed(() => props.kind === 'history' ? '阅读记录' : '收藏');
const heading = computed(() => {
  if (props.kind !== 'history') return title.value;
  return reader.value ? `${reader.value.username}的浏览记录` : '浏览记录';
});
const page = ref(1);
const type = ref<'all' | 'manga' | 'novel'>('all');
const result = shallowRef<HistoryListRes | FavoriteListRes | null>(null);
const loading = ref(false);
const error = ref('');
const deleting = ref(false);
const confirmation = ref<number | 'all' | null>(null);
let generation = 0;
async function load() {
  const token = ++generation;
  result.value = null;
  error.value = '';
  loading.value = false;
  if (!reader.value) return;
  loading.value = true;
  try {
    const response = await $fetch<ApiResponse<HistoryListRes | FavoriteListRes>>(`/api/web/${props.kind}`, { query: { page: page.value, pageSize: 20, type: type.value } });
    if (response.code !== 0) throw new Error(response.message || '加载失败');
    if (token === generation) {
      result.value = response.data;
      if (page.value > 1 && !response.data.list.length) page.value--;
    }
  } catch { if (token === generation) error.value = '书架加载失败，请重试'; }
  finally { if (token === generation) loading.value = false; }
}
onMounted(async () => {
  watch(() => reader.value?.id, () => { page.value = 1; confirmation.value = null; void load(); });
  await initialize();
  if (reader.value && !loading.value && !result.value) await load();
});
watch([page, type], () => { void load(); });
watch(type, () => { page.value = 1; });
onBeforeUnmount(() => { generation++; });
const available = computed(() => (result.value?.list ?? []).filter((item) => item.availability === 'available' && item.work));
const unavailable = computed(() => (result.value?.list ?? []).filter((item) => item.availability !== 'available'));
function worksFor(contentType?: 'manga' | 'novel'): WorkListRes['list'] {
  return available.value.filter(item => !contentType || item.work?.type === contentType).map(item => ({
    id: item.workId, title: item.work!.title, author: item.work!.author, coverUrl: item.work!.coverUrl,
    type: item.work!.type === 'manga' ? 'Manga' : 'Novel', group: null, lengthType: 'Short', serialType: 'Serializing',
    lastNo: null, description: '', chapterUpdatedAt: null, tags: [],
  }));
}
const favorites = computed(() => worksFor());
const manga = computed(() => worksFor('manga'));
const novel = computed(() => worksFor('novel'));
function dateLabel(item: HistoryItem | FavoriteListRes['list'][number]) {
  return ('lastViewedAt' in item ? item.lastViewedAt : item.createdAt).replace('T', ' ').slice(0, 19);
}
async function remove() {
  if (confirmation.value === null || deleting.value || !reader.value) return;
  const owner = reader.value.id;
  const target = confirmation.value;
  deleting.value = true;
  try {
    const response = await $fetch<ApiResponse<null>>(`/api/web/${props.kind}${target === 'all' ? '' : `/${target}`}`, { method: 'DELETE' });
    if (response.code !== 0) throw new Error(response.message || '删除失败');
    if (reader.value?.id === owner) { confirmation.value = null; await load(); }
  } catch { if (reader.value?.id === owner) error.value = '删除失败，请重试'; }
  finally { deleting.value = false; }
}
useSeoMeta({ title: () => `${title.value} - moelian`, robots: 'noindex, nofollow' });
</script>

<template>
  <main class="reader-library">
    <h1 class="reader-library__title">{{ heading }}</h1>
    <p v-if="kind === 'history'">打开作品查看详情；继续阅读使用当前账号在本机保存的位置，不是云进度。</p>
    <p v-if="!reader">请通过顶部账号按钮登录读者账号后查看。</p>
    <template v-else>
      <div class="d-flex flex-wrap align-center ga-3 my-4">
        <v-select v-model="type" label="作品类型" :items="[{ title: '全部', value: 'all' }, { title: '漫画', value: 'manga' }, { title: '小说', value: 'novel' }]" hide-details style="max-width: 200px" />
        <v-btn :disabled="loading || deleting || !result?.total" variant="text" @click="confirmation = 'all'">清空{{ title }}</v-btn>
      </div>
      <v-alert v-if="error" type="error" role="alert">{{ error }} <v-btn variant="text" :disabled="loading" @click="load">重试加载</v-btn></v-alert>
      <BookshelfDisplay v-if="loading" :works="[]" :mobile="isMobile" loading />
      <template v-else-if="result">
        <p v-if="!result.total" class="my-8">暂无{{ title }}</p>
        <BookshelfDisplay v-if="kind === 'favorites' && favorites.length" :works="favorites" :mobile="isMobile" content-type="manga" />
        <template v-if="kind === 'history'">
          <BookshelfDisplay v-if="manga.length" :works="manga" :mobile="isMobile" content-type="manga" />
          <BookshelfDisplay v-if="novel.length" :works="novel" :mobile="isMobile" content-type="novel" />
        </template>
        <v-list v-if="result.list.length" aria-label="记录管理">
          <v-list-item v-for="item in result.list" :key="item.workId" :title="item.work?.title || '作品已下架或不可用'" :subtitle="dateLabel(item)">
            <template #append><v-btn variant="text" :disabled="deleting" @click="confirmation = item.workId">{{ kind === 'favorites' ? '取消收藏' : '删除记录' }}</v-btn></template>
          </v-list-item>
        </v-list>
        <p v-if="unavailable.length">不可用作品不提供详情或阅读链接。</p>
        <v-pagination v-if="result.total > 20" v-model="page" :length="Math.ceil(result.total / 20)" :disabled="loading || deleting" :total-visible="isMobile ? 3 : 7" />
      </template>
      <v-dialog :model-value="confirmation !== null" max-width="420" :persistent="deleting" @update:model-value="!$event && (confirmation = null)">
        <v-card title="确认删除" :text="confirmation === 'all' ? `清空全部${title}？此操作无法撤销。` : '确认删除这条记录？'">
          <v-card-actions><v-btn :disabled="deleting" @click="confirmation = null">取消</v-btn><v-btn :loading="deleting" @click="remove">确认删除</v-btn></v-card-actions>
        </v-card>
      </v-dialog>
    </template>
  </main>
</template>
<style scoped>
.reader-library { max-width: 1440px; margin: 0 auto; padding: 24px 16px; color: #6f5949; }
.reader-library__title { overflow-wrap: anywhere; }
</style>
