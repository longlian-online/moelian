<template>
	<ClientOnly>
		<div :key="String($route.params.id)" class="manga-reader-surface">
			<!-- 双页模式 -->
			<TwoPageReader
				v-if="pageLayout"
				:data="chapterList"
				:chapters="chapters"
				:sorted-urls="sortedUrls"
				:toggle-fullscreen="toggleFullscreen"
				:initial-page-index="initialPageIndex"
				@progress-change="savePageProgress"
			/>
			<!-- 单页 上下滚动 -->
			<OnePageReader
				v-if="!pageLayout && !scrollDirection"
				:data="chapterList"
				:chapters="chapters"
				:sorted-urls="sortedUrls"
				:is-first-chapter="isFirstChapter"
				:is-last-chapter="isLastChapter"
				:go-to-prev-chapter="goToPrevChapter"
				:go-to-next-chapter="goToNextChapter"
				:toggle-fullscreen="toggleFullscreen"
				:initial-page-index="initialPageIndex"
				@progress-change="savePageProgress"
			/>
			<!-- 单页 左右滚动 -->
			<SinglePageReader
				v-if="!pageLayout && scrollDirection"
				:data="chapterList"
				:chapters="chapters"
				:sorted-urls="sortedUrls"
				:is-first-chapter="isFirstChapter"
				:is-last-chapter="isLastChapter"
				:go-to-prev-chapter="goToPrevChapter"
				:go-to-next-chapter="goToNextChapter"
				:toggle-fullscreen="toggleFullscreen"
				:initial-page-index="initialPageIndex"
				@progress-change="savePageProgress"
			/>
		</div>
	</ClientOnly>
</template>

<script setup lang="ts">
import { useChapterAnalytics } from '~/composables/useAnalytics';
import { isMangaChapterEnd } from '~/utils/readingAnalytics';
import { formatChapterTitle } from '~/utils/chapterSeo';
import type {
	WorkContentRes,
	WorkDetailChapterItem,
} from '~/shared/dto/web/work';

definePageMeta({
	key: (route) => route.path,
	hideFooter: true, // 告诉路由隐藏页脚
	readerTheme: 'manga', //漫画阅读器
});
const route = useRoute();
const chapterId = computed(() => Number(route.params.id));
const { data, error: apiError } = await useApiFetch<WorkContentRes>(
	`/api/web/work/chapter/${chapterId.value}/content`,
	{
		method: 'GET',
	},
);

if (apiError.value) {
	const statusCode =
		'statusCode' in apiError.value
			? (apiError.value.statusCode as number)
			: 500;
	throw createError({
		statusCode,
		statusMessage: '获取章节内容失败',
		fatal: true,
	});
}

const chapterList = ref<string[]>();

const rawChapters = ref<WorkDetailChapterItem[]>();
if (data.value && data.value.data) {
	// 检查漫画链接列表是否为空
	if (!data.value.data.manga.urls || data.value.data.manga.urls.length === 0) {
		throw createError({
			statusCode: 404,
			statusMessage: '该章节暂无内容',
			fatal: true,
		});
	}
	chapterList.value = data.value.data.manga.urls;
	rawChapters.value = data.value.data.chapters;
} else {
	throw createError({
		statusCode: 404,
		statusMessage: '章节内容不存在',
		fatal: true,
	});
}

const { recordProgress } = useChapterAnalytics(() => {
	const chapter = data.value?.data;
	if (!chapter || !chapterList.value?.length) return;
	return { chapterId: chapter.chapterId, workId: chapter.work.id };
});

const chapters = computed(() => {
	// 1. 检查列表是否存在或为空
	if (!rawChapters.value || rawChapters.value.length === 0) {
		return [];
	}
	// 2. 使用 slice() 创建数组副本，避免修改原始数据
	return rawChapters.value.slice();
});

/** 按文件名自然排序后的图片 URL 列表（公共逻辑） */
const sortedUrls = computed(() =>
	sortUrlArrayByFilenameNaturalOrder([...(chapterList.value || [])]),
);

/** 当前章节在章节列表中的索引 */
const currentChapterIndex = computed(() =>
	chapters.value.findIndex((c) => c.id === chapterId.value),
);

/** 是否为第一章（公共逻辑） */
const isFirstChapter = computed(() => currentChapterIndex.value === 0);

/** 是否为最后一章（公共逻辑） */
const isLastChapter = computed(
	() => currentChapterIndex.value === chapters.value.length - 1,
);

/** 跳转到上一章（公共逻辑） */
function goToPrevChapter() {
	if (currentChapterIndex.value <= 0) return;
	const prevChapter = chapters.value[currentChapterIndex.value - 1];
	navigateTo(`/manga/chapter/${prevChapter.id}`);
}

/** 跳转到下一章（公共逻辑） */
function goToNextChapter() {
	if (
		currentChapterIndex.value < 0 ||
		currentChapterIndex.value >= chapters.value.length - 1
	)
		return;
	const nextChapter = chapters.value[currentChapterIndex.value + 1];
	navigateTo(`/manga/chapter/${nextChapter.id}`);
}

/** 切换全屏（公共逻辑） */
function toggleFullscreen() {
	if (!document.fullscreenElement) {
		document.documentElement.requestFullscreen();
	} else if (document.exitFullscreen) {
		document.exitFullscreen();
	}
}

const isNavbarVisible = inject('isNavbarVisible') as Ref<boolean>;
onMounted(() => {
	//加载时默认为false
	if (isNavbarVisible) {
		isNavbarVisible.value = false;
	}
});

// 当组件即将卸载时（即离开此页面时），将导航条设置为显示
onBeforeUnmount(() => {
	if (isNavbarVisible) {
		isNavbarVisible.value = true;
	}
});

const settingsStore = useSettingsStore();
// 使用 storeToRefs 来解构 state 属性，同时保持响应式
const { pageLayout, scrollDirection, readingMode } = storeToRefs(settingsStore);

provide('pageLayout', pageLayout);
provide('scrollDirection', scrollDirection);
provide('readingMode', readingMode);

/** 双页模式时强制锁定为左右滚动（公共逻辑） */
watch(
	pageLayout,
	(newVal) => {
		if (newVal === true) scrollDirection.value = true;
	},
	{ immediate: true },
);

// 动态设置页面标题
const currentChapter = ref<WorkDetailChapterItem | null>(null);
currentChapter.value =
	(data.value.data.chapters || []).find((c) => c.id === chapterId.value) ||
	null;

const { getProgress, saveMangaProgress } = useReadingProgress();
const savedProgress = getProgress('manga', chapterId.value);
const initialPageIndex = ref(
	savedProgress?.position.kind === 'manga'
		? savedProgress.position.pageIndex
		: 0,
);
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingPageIndex = initialPageIndex.value;

const persistPageProgress = () => {
	if (!currentChapter.value) return;
	saveMangaProgress({
		chapterId: chapterId.value,
		chapterNo: currentChapter.value.no,
		pageIndex: pendingPageIndex,
		totalPages: sortedUrls.value.length,
	});
};

const savePageProgress = (pageIndex: number) => {
	pendingPageIndex = pageIndex;
	recordProgress(
		isMangaChapterEnd(pageIndex, sortedUrls.value.length, pageLayout.value),
	);
	if (saveTimer) clearTimeout(saveTimer);
	saveTimer = setTimeout(persistPageProgress, 400);
};

const handlePageHide = () => persistPageProgress();

onMounted(() => {
	window.addEventListener('pagehide', handlePageHide);
	if (isMangaChapterEnd(0, sortedUrls.value.length, pageLayout.value)) {
		recordProgress(true);
	}
});
onBeforeUnmount(() => {
	window.removeEventListener('pagehide', handlePageHide);
	if (saveTimer) clearTimeout(saveTimer);
	persistPageProgress();
});

const chapterSeoTitle = computed(() => {
	const chapter = currentChapter.value;
	const work = data.value?.data?.work;
	if (!chapter || !work) return 'moelian';
	return `${formatChapterTitle(chapter.title, chapter.no, 'manga')} - ${work.title}`;
});
const chapterSeoDescription = computed(() => {
	const work = data.value?.data?.work;
	return work ? `${chapterSeoTitle.value}。作者：${work.author}。` : 'moelian';
});
useSeoMeta({
	title: () => chapterSeoTitle.value,
	description: () => chapterSeoDescription.value,
	ogTitle: () => chapterSeoTitle.value,
	ogDescription: () => chapterSeoDescription.value,
	twitterTitle: () => chapterSeoTitle.value,
	twitterDescription: () => chapterSeoDescription.value,
});
</script>

<style scoped></style>
