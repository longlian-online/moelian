<template>
	<v-container
		fluid
		class="shelf-page"
		:class="{
			'shelf-page--mobile': props.mobile,
			'safari-book3d-workaround': safariBook3dWorkaround,
		}"
	>
		<MobileCategoryShortcuts
			v-if="compact"
			:selected-tags="selectedTags"
			@select="selectCategory"
		/>
		<v-row justify="center" class="content-row">
			<v-col>
				<NetworkErrorState
					v-if="workState.error"
					:retrying="workState.isLoading"
					@retry="refresh()"
					@home="navigateTo('/')"
				/>
				<BookshelfDisplay
					v-else-if="workState.isLoading || listStatus === 'idle' || !workState.data"
					:works="[]"
					:mobile="props.mobile"
					:content-type="props.contentType"
					loading
				/>

				<template v-else-if="totalItems === 0">
					<v-alert
						type="info"
						icon="mdi-magnify-remove-outline"
						variant="tonal"
						class="mt-10 pa-6"
					>
						<h3 class="text-h6 mb-2">抱歉，没有找到相关作品</h3>
						<p>
							请尝试更换关键词 **「{{ workState.searchKey }}」**
							或清除搜索内容后再次查找。
						</p>
					</v-alert>
				</template>

				<template v-else>
					<WorkInfiniteScroll
						:revision="listRevision"
						class="bookshelf-infinite"
						@load="loadMoreWorks"
					>
						<BookshelfDisplay
							:works="cards"
							:mobile="props.mobile"
							:content-type="props.contentType"
						/>
					</WorkInfiniteScroll>
				</template>
			</v-col>
		</v-row>
	</v-container>
</template>

<script setup lang="ts">
import { useSafariBook3dWorkaround } from '~/composables/useSafariBook3dWorkaround';
import { useWorkPagination } from '~/composables/useWorkPagination';
import { fetchWorkPage } from '~/utils/workList';

const props = withDefaults(
	defineProps<{ contentType: 'manga' | 'novel'; mobile?: boolean }>(),
	{ mobile: false },
);
const safariBook3dWorkaround = useSafariBook3dWorkaround();
// 仅在书架主页关闭滚动边界回弹，避免固定导航下露出页面底色。
useHead({ htmlAttrs: { class: 'bookshelf-page-active' } });

const route = useRoute();
const compact = useCompactNavigation();
const selectedTags = computed(() => {
	const tags = route.query.tags;
	return (Array.isArray(tags) ? tags : [tags]).filter((tag): tag is string => Boolean(tag));
});
const selectCategory = (tag: string | undefined) =>
	navigateTo({ path: route.path, query: { ...route.query, tags: tag } });
const webWorkStore = useWebWorkStore();
const workState = computed(() =>
	props.contentType === 'manga'
		? webWorkStore.mangaState
		: webWorkStore.novelState,
);
const totalItems = computed(() => workState.value.data?.total ?? 0);
const {
	works: cards,
	revision: listRevision,
	loadMore: loadMoreWorks,
} = useWorkPagination({
	firstPage: () => workState.value.data,
	resetKey: () => JSON.stringify([props.contentType, route.query]),
	pending: () => workState.value.isLoading,
	requestPage: (page, signal) =>
		fetchWorkPage(
			{
				page,
				type: workState.value.type,
				key: workState.value.searchKey,
				tags: [...workState.value.tags],
				sortType: 'UPDATE',
			},
			signal,
		),
});
const { refresh, status: listStatus } = await useAsyncData(
	computed(
		() => `${props.contentType}-list-data-${JSON.stringify(route.query)}`,
	),
	async () => {
		workState.value.tags = selectedTags.value;
		workState.value.searchKey = String(route.query.key ?? '');
		workState.value.inputKey = workState.value.searchKey;
		workState.value.page = 1;
		await webWorkStore.fetchWorkList(workState.value);
		return cards.value;
	},
	{ lazy: true },
);
</script>

<style scoped>
.shelf-page {
	padding: 0;
}
.shelf-page--mobile {
	--shelf-header-height: 0px;
}
/* MOE-11：兼容规则留在书架主页，避免影响详情、推荐等复用书体。 */
.safari-book3d-workaround :deep(.book-3d-home .book-body) {
	transform: translateZ(0);
}
.shelf-page > .content-row {
	margin: 0;
}
.shelf-page > .content-row > .v-col {
	padding: 0;
}
</style>

<style>
html.bookshelf-page-active,
html.bookshelf-page-active body {
	overscroll-behavior-y: none;
}
</style>
