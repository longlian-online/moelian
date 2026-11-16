<script setup lang="ts">
import type {
	AnalyticsQuery,
	AnalyticsWorkDetail,
} from '#shared/dto/admin/analytics';
const props = defineProps<{ workId: number; query: AnalyticsQuery }>();
const { data, pending, error, refresh } =
	await useApiFetch<AnalyticsWorkDetail>(
		() => `/api/admin/analytics/${props.workId}`,
		{ query: computed(() => props.query) },
	);
const detail = computed(() => data.value?.data);
const rate = (value: number | null) =>
	value === null ? '—' : `${(value * 100).toFixed(1)}%`;
const headers = [
	{ title: '章节序号', key: 'no' },
	{ title: '章节', key: 'title' },
	{ title: '阅读次数', key: 'chapterViews' },
	{ title: '读完次数', key: 'completions' },
	{ title: '读完率', key: 'completionRate' },
];
</script>
<template>
	<v-card-text>
		<v-progress-linear
			v-if="pending"
			indeterminate
			aria-label="正在加载作品统计"
		/>
		<p v-if="pending" class="py-6">正在加载作品统计…</p>
		<v-alert v-else-if="error || !detail" type="error" variant="tonal"
			>作品统计加载失败，作品可能已删除或不符合当前筛选。<v-btn
				variant="text"
				@click="refresh()"
				>重试</v-btn
			></v-alert
		>
		<template v-else>
			<h2 class="text-h6">{{ detail.work.title }}</h2>
			<p class="my-3">
				详情访问 {{ detail.work.detailViews }} 次 · 章节阅读
				{{ detail.work.chapterViews }} 次 · 读完率
				{{ rate(detail.work.completionRate) }} · 分享入口点击
				{{ detail.work.shareClicks }} 次
			</p>
			<p v-if="detail.work.type === 'Novel'">
				安利选段点击 {{ detail.work.quoteClicks }} 次
			</p>
			<v-alert
				v-if="
					!detail.trend.some(
						(day) =>
							day.detailViews ||
							day.chapterViews ||
							day.completions ||
							day.shareClicks ||
							day.quoteClicks,
					)
				"
				type="info"
				variant="tonal"
				class="my-3"
				>所选日期内暂无作品访问数据。</v-alert
			>
			<ClientOnly
				><AnalyticsTrend :days="detail.trend" /><template #fallback
					><p>正在加载趋势图…</p></template
				></ClientOnly
			>
			<h3 class="text-subtitle-1 mt-5">章节阅读统计</h3>
			<v-data-table
				:headers="headers"
				:items="detail.chapters"
				:items-per-page="10"
				no-data-text="该作品暂无章节"
				items-per-page-text="每页章节数"
			>
				<template #item.completionRate="{ item }">{{
					rate(item.completionRate)
				}}</template>
			</v-data-table>
		</template>
	</v-card-text>
</template>
