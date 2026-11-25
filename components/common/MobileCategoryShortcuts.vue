<script setup lang="ts">
import type { TagWebItem } from '~/shared/dto/web';
import { publicAssets } from '~/utils/assets';

const props = defineProps<{ selectedTags: string[] }>();
const emit = defineEmits<{ select: [tag: string | undefined] }>();
const { data, status, error, refresh } = useApiFetch<TagWebItem[]>('/api/web/tag/all', { lazy: true });
const categories = computed(() => data.value?.data ?? []);
const { ready, shortcuts, visibleIds, restore, toggle } = useCategoryShortcuts(categories);
const managing = ref(false);
const visibleIdSet = computed(() => new Set(visibleIds.value));
const recommendation = { id: 0, content: '推荐', cover: null };
const entries = computed(() => [recommendation, ...(ready.value ? shortcuts.value : [])]);

function isSelected(category: TagWebItem) {
	return category.id === recommendation.id
		? props.selectedTags.length === 0
		: props.selectedTags.length === 1 && props.selectedTags[0] === category.content;
}

function toggleShortcut(category: TagWebItem) {
	const removingSelected = visibleIdSet.value.has(category.id) && isSelected(category);
	toggle(category.id);
	if (removingSelected) emit('select', undefined);
}

function hideBrokenCover(event: Event) {
	if (event.currentTarget instanceof HTMLImageElement) event.currentTarget.hidden = true;
}

onMounted(restore);
</script>

<template>
	<section class="shortcut-bar" aria-label="作品分类" :aria-busy="!ready">
		<div class="shortcut-list" role="group" aria-label="快捷分类">
			<button
				v-for="category in entries"
				:key="category.id"
				type="button"
				class="shortcut"
				:aria-pressed="isSelected(category)"
				@click="emit('select', category.id === recommendation.id ? undefined : category.content)"
			>
				<span class="shortcut-thumbnail" aria-hidden="true">
					<span class="shortcut-cover">
						<img
							:src="publicAssets.orangeLogo"
							alt=""
							class="shortcut-mark"
							:class="{ 'shortcut-mark--recommendation': category.id === recommendation.id }"
						/>
						<img
							v-if="category.cover"
							:key="category.cover"
							:src="category.cover"
							alt=""
							class="shortcut-art"
							@error="hideBrokenCover"
						/>
					</span>
					<svg v-if="isSelected(category)" class="shortcut-outline" viewBox="0 0 64 64">
						<path d="M62 52A10 10 0 0 1 52 62H12A10 10 0 0 1 2 52V12A10 10 0 0 1 12 2H52A10 10 0 0 1 62 12V52" pathLength="1" />
					</svg>
				</span>
				<span class="shortcut-name">{{ category.content }}</span>
			</button>
		</div>
		<v-dialog v-model="managing" fullscreen aria-labelledby="category-manager-title">
			<template #activator="{ props: activatorProps }">
				<v-btn
					v-bind="activatorProps"
					icon="mdi-plus"
					variant="tonal"
					rounded="lg"
					size="var(--shortcut-cover-size)"
					class="shortcut-add"
					aria-label="全部分类"
				/>
			</template>
			<v-card class="category-manager" color="#fffbf4">
				<v-toolbar color="#f4e6d3">
					<v-btn icon="mdi-arrow-left" aria-label="返回书架" @click="managing = false" />
					<v-toolbar-title id="category-manager-title">全部分类</v-toolbar-title>
					<v-btn @click="managing = false">完成</v-btn>
				</v-toolbar>
				<div v-if="status === 'idle' || status === 'pending'" class="category-manager-status" role="status">
					<v-progress-circular indeterminate aria-label="正在加载分类" />
				</div>
				<div v-else-if="error" class="category-manager-status" role="alert">
					分类加载失败 <v-btn variant="text" @click="refresh()">重试</v-btn>
				</div>
				<p v-else-if="!categories.length" class="category-manager-status">暂无分类</p>
				<v-list v-else class="category-manager-list" bg-color="transparent" aria-label="全部分类">
					<v-list-item v-for="category in categories" :key="category.id">
						<template #prepend>
							<span class="shortcut-cover manager-cover" aria-hidden="true">
								<img :src="publicAssets.orangeLogo" alt="" class="shortcut-mark" />
								<v-img v-if="category.cover" :src="category.cover" alt="" cover />
							</span>
						</template>
						<v-list-item-title>{{ category.content }}</v-list-item-title>
						<v-list-item-subtitle>{{ category.workTotal ?? 0 }} 部作品</v-list-item-subtitle>
						<template #append>
							<v-btn
								:icon="visibleIdSet.has(category.id) ? 'mdi-minus' : 'mdi-plus'"
								:variant="visibleIdSet.has(category.id) ? 'text' : 'tonal'"
								:aria-label="`${visibleIdSet.has(category.id) ? '移除' : '添加'}${category.content}`"
								@click="toggleShortcut(category)"
							/>
						</template>
					</v-list-item>
				</v-list>
			</v-card>
		</v-dialog>
	</section>
</template>

<style scoped>
.shortcut-bar {
	--shortcut-cover-size: 56px;
	--shortcut-cover-offset: 10px;
	display: flex;
	align-items: flex-start;
	gap: 8px;
	padding: 8px 16px 5px;
	background: #f8efe1;
	color: #594032;
}

.shortcut-list {
	display: flex;
	flex: 1;
	gap: 6px;
	min-width: 0;
	overflow-x: auto;
	padding: var(--shortcut-cover-offset) 3px 3px;
	scrollbar-width: thin;
}

.shortcut {
	display: grid;
	flex: 0 0 68px;
	justify-items: center;
	align-content: start;
	gap: 9px;
	min-width: 0;
	padding: 0 4px;
	border-radius: 10px;
	font-size: 0.8125rem;
}

.shortcut[aria-pressed='true'] .shortcut-name {
	color: #934623;
	font-weight: 700;
}

.shortcut:focus-visible {
	outline: 2px solid #9e5736;
	outline-offset: 1px;
}

.shortcut-thumbnail {
	position: relative;
	display: block;
}

.shortcut-outline {
	position: absolute;
	inset: -5px;
	width: calc(100% + 10px);
	height: calc(100% + 10px);
	fill: none;
	stroke: #b66b42;
	stroke-width: 2.5;
	stroke-linecap: round;
	stroke-dasharray: 1;
	pointer-events: none;
}

@media (prefers-reduced-motion: no-preference) {
	.shortcut-outline path {
		animation: draw-shortcut-outline 700ms linear both;
	}
}

@keyframes draw-shortcut-outline {
	from { stroke-dashoffset: 0.988; }
	to { stroke-dashoffset: 0; }
}

.shortcut-cover {
	position: relative;
	display: block;
	width: var(--shortcut-cover-size, 56px);
	aspect-ratio: 1;
	overflow: hidden;
	border-radius: 6px;
	background: #eedcc7;
}

.shortcut-cover :deep(.v-img) {
	height: 100%;
}

.shortcut-art {
	position: absolute;
	inset: 0;
	width: 100%;
	height: 100%;
	object-fit: cover;
}

.shortcut-mark {
	position: absolute;
	inset: 0;
	width: 20px;
	height: 20px;
	margin: auto;
	object-fit: contain;
}

.shortcut-mark--recommendation {
	width: 34px;
	height: 34px;
}

.shortcut-name {
	width: 100%;
	overflow: hidden;
	text-align: center;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.shortcut-add {
	flex: none;
	margin-top: var(--shortcut-cover-offset);
}

.category-manager {
	color: #594032;
}

.category-manager-list {
	min-height: 0;
	overflow-y: auto;
}

.category-manager-status {
	padding: 24px 16px;
	text-align: center;
}

.manager-cover {
	margin-inline-end: 12px;
}
</style>
