<template>
	<v-dialog v-model="dialog" max-width="920" scrollable>
		<template #activator="{ props: activatorProps }">
			<v-btn
				icon="mdi-plus-box-multiple-outline"
				size="x-small"
				variant="text"
				color="primary"
				:title="`管理标签「${tagContent}」的作品`"
				v-bind="activatorProps"
			></v-btn>
		</template>

		<v-card :title="`管理「${tagContent}」的作品`">
			<template #append>
				<v-btn icon="mdi-close" elevation="0" @click="dialog = false"></v-btn>
			</template>

			<v-radio-group
				v-model="mode"
				inline
				hide-details
				density="compact"
				class="px-4 pt-2"
			>
				<v-radio label="添加" value="bind"></v-radio>
				<v-radio label="解绑" value="unbind"></v-radio>
			</v-radio-group>

			<v-card-text>
				<v-row dense class="mb-2">
					<v-col cols="12" sm="4">
						<v-text-field
							v-model="filter.title"
							label="标题"
							variant="outlined"
							density="compact"
							hide-details
							clearable
							prepend-inner-icon="mdi-magnify"
						></v-text-field>
					</v-col>
					<v-col cols="12" sm="4">
						<v-select
							v-model="filter.contentType"
							label="类型"
							:items="contentTypeItems"
							variant="outlined"
							density="compact"
							hide-details
							clearable
						></v-select>
					</v-col>
					<v-col cols="12" sm="4">
						<v-select
							:model-value="filter.bound"
							:items="boundItems"
							label="绑定状态"
							variant="outlined"
							density="compact"
							hide-details
							clearable
							@update:model-value="filter.bound = $event ?? null"
						></v-select>
					</v-col>
				</v-row>

				<v-data-table-server
					v-model:sort-by="sortBy"
					:items="workList"
					:headers="headers"
					:items-length="totalItems"
					:items-per-page="-1"
					hide-default-footer
					:loading="isPending"
					loading-text="正在加载作品..."
					no-data-text="没有找到匹配的作品"
				>
					<template #[`item.select`]="{ item }">
						<v-checkbox-btn
							:model-value="selected.has(item.id)"
							:disabled="!isSelectable(item)"
							@update:model-value="
								(checked: boolean | null) => toggleSelect(item, !!checked)
							"
						></v-checkbox-btn>
					</template>

					<template #[`item.title`]="{ item }">
						<div class="d-flex align-center ga-2">
							<span
								class="status-dot"
								:class="
									item.status === 'Enable'
										? 'status-dot--enable'
										: 'status-dot--disable'
								"
							></span>
							<span class="text-truncate" :title="item.title">
								{{ item.title }}
							</span>
						</div>
					</template>

					<template #[`item.content_type`]="{ item }">
						{{ item.content_type === 'Manga' ? '漫画' : '小说' }}
					</template>

					<template #[`item.bound`]="{ item }">
						<v-chip
							size="x-small"
							:color="isBound(item) ? 'success' : 'grey'"
							variant="tonal"
						>
							{{ isBound(item) ? '已绑定' : '未绑定' }}
						</v-chip>
					</template>
				</v-data-table-server>

				<div v-if="pageCount > 1" class="text-center pt-4">
					<v-pagination
						v-model="page"
						:length="pageCount"
						density="compact"
						active-color="primary"
						:total-visible="5"
					></v-pagination>
				</div>
			</v-card-text>

			<v-divider></v-divider>

			<v-card-actions class="pa-4">
				<span class="text-body-2">已选 {{ selected.size }} 件</span>
				<v-btn
					v-if="selected.size > 0"
					text="清空"
					size="small"
					variant="plain"
					:disabled="submitting"
					@click="selected.clear()"
				></v-btn>
				<v-spacer></v-spacer>
				<v-btn
					text="取消"
					variant="plain"
					:disabled="submitting"
					@click="dialog = false"
				></v-btn>
				<v-btn
					:color="mode === 'bind' ? 'primary' : 'error'"
					variant="tonal"
					:loading="submitting"
					:disabled="submitting || selected.size === 0"
					@click="handleSubmit"
				>
					{{ mode === 'bind' ? '追加标签' : '解除绑定' }}
				</v-btn>
			</v-card-actions>
		</v-card>
	</v-dialog>
</template>

<script setup lang="ts">
import { debounce } from 'radash';
import type { ApiResponse } from '~/shared/types/api';
import type {
	WorkAdminListItem,
	WorkAdminListRes,
} from '~/shared/dto/admin/work';

const props = defineProps<{
	tagId: number;
	tagContent: string;
}>();

const emit = defineEmits<{
	changed: [];
}>();

type Mode = 'bind' | 'unbind';
type BoundFilter = boolean | null;

const { $tip } = useNuxtApp();

const dialog = ref(false);
const submitting = ref(false);
const page = ref(1);
const limit = 10;
const mode = ref<Mode>('bind');
const sortBy = ref<Array<{ key: string; order: 'asc' | 'desc' }>>([]);

/** 跨页选择：以 id 为键保存作品摘要，翻页不清空 */
const selected = ref(new Map<number, WorkAdminListItem>());

const filter = reactive<{
	title: string;
	contentType: 'Manga' | 'Novel' | null;
	bound: BoundFilter;
}>({
	title: '',
	contentType: null,
	bound: null,
});
const appliedFilter = ref({
	title: '',
	contentType: null,
	bound: null as BoundFilter,
});

const contentTypeItems = [
	{ title: '漫画', value: 'Manga' },
	{ title: '小说', value: 'Novel' },
];

const boundItems = [
	{ title: '已绑定', value: true },
	{ title: '未绑定', value: false },
];

const headers = [
	{ title: '', key: 'select', sortable: false, width: '48px' },
	{ title: 'ID', key: 'id', width: '88px' },
	{ title: '标题', key: 'title' },
	{ title: '类型', key: 'content_type', width: '88px' },
	{ title: '作者', key: 'author', width: '140px' },
	{ title: '绑定', key: 'bound', width: '96px' },
] as const;

const sortKey = computed(() => sortBy.value[0]?.key);
const sortOrder = computed(() => sortBy.value[0]?.order);

const { data: workData, refresh: refreshList, pending: isPending } = useApiFetch<
	WorkAdminListRes
>('/api/admin/work', {
	query: computed(() => ({
		page: page.value,
		limit,
		title: appliedFilter.value.title || undefined,
		contentType: appliedFilter.value.contentType || undefined,
		boundToTagId: props.tagId,
		boundToTag:
			appliedFilter.value.bound === null
				? undefined
				: String(appliedFilter.value.bound),
		sortBy: sortKey.value,
		sortOrder: sortOrder.value,
	})),
	immediate: false,
	watch: false,
});

const workList = computed(() => workData.value?.data?.list || []);
const totalItems = computed(() => workData.value?.data?.total || 0);
const pageCount = computed(() => Math.ceil(totalItems.value / limit));

const isBound = (item: WorkAdminListItem) =>
	item.tags.includes(props.tagContent);

/** 已绑定的作品在添加模式下不可选，未绑定的在解绑模式下不可选 */
const isSelectable = (item: WorkAdminListItem) =>
	mode.value === 'bind' ? !isBound(item) : isBound(item);

const toggleSelect = (item: WorkAdminListItem, checked: boolean) => {
	if (checked) {
		selected.value.set(item.id, item);
	} else {
		selected.value.delete(item.id);
	}
};

const resetFilters = () => {
	filter.title = '';
	filter.contentType = null;
	filter.bound = null;
	appliedFilter.value = { title: '', contentType: null, bound: null };
};

watch(
	filter,
	debounce({ delay: 300 }, () => {
		appliedFilter.value = { ...filter };
		if (page.value !== 1) {
			page.value = 1;
		} else {
			refreshList();
		}
	}),
	{ deep: true },
);

/** 翻页时重新拉取当前页数据 */
watch(page, () => refreshList());

/** 排序变化后回到第一页再拉取 */
watch(sortBy, () => {
	if (page.value !== 1) {
		page.value = 1;
	} else {
		refreshList();
	}
});

/** 切换添加/解绑时清空选择，避免把另一模式选中的作品带过去 */
watch(mode, () => selected.value.clear());

/** 每次打开都重置筛选、分页、排序和选择 */
watch(dialog, (open) => {
	if (!open) return;
	mode.value = 'bind';
	resetFilters();
	sortBy.value = [];
	selected.value.clear();
	if (page.value !== 1) {
		page.value = 1;
	} else {
		refreshList();
	}
});

/** 追加或解除绑定；失败时保留已选作品，便于原地重试 */
const handleSubmit = async () => {
	if (selected.value.size === 0) return;
	submitting.value = true;
	const isBind = mode.value === 'bind';
	try {
		const response = await $fetch<
			ApiResponse<{ requested: number; added?: number; skipped?: number; removed?: number }>
		>(`/api/admin/tag/${props.tagId}/works`, {
			method: isBind ? 'POST' : 'DELETE',
			body: { work_ids: [...selected.value.keys()] },
		});
		if (response.code !== 0 || !response.data) {
			throw new Error(response.message || '操作失败');
		}

		if (isBind) {
			const { added = 0, skipped = 0 } = response.data;
			$tip(
				skipped > 0
					? `新增 ${added} 件，${skipped} 件此前已绑定`
					: `新增 ${added} 件`,
				{ color: 'success', icon: 'mdi-check-circle' },
			);
		} else {
			$tip(`解除绑定 ${response.data.removed ?? 0} 件`, {
				color: 'success',
				icon: 'mdi-check-circle',
			});
		}

		selected.value.clear();
		await refreshList();
		emit('changed');
	} catch (err) {
		const message = err instanceof Error ? err.message : '操作失败';
		$tip(message, { color: 'error', icon: 'mdi-alert-circle' });
	} finally {
		submitting.value = false;
	}
};
</script>

<style scoped>
.status-dot {
	display: inline-block;
	flex: none;
	width: 8px;
	height: 8px;
	border-radius: 50%;
}

.status-dot--enable {
	background: rgb(var(--v-theme-success));
}

.status-dot--disable {
	background: rgb(var(--v-theme-warning));
}
</style>