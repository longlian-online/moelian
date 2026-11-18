<script setup lang="ts">
import {
	AnalyticsQuery,
	type AnalyticsDashboard,
} from '#shared/dto/admin/analytics';
definePageMeta({ layout: 'admin' });
useHead({ title: '数据看板' });
function dateInBeijing(date: Date) {
	return new Date(date.getTime() + 8 * 3600000).toISOString().slice(0, 10);
}
function recent(days: number) {
	const end = dateInBeijing(new Date());
	return {
		start: dateInBeijing(
			new Date(
				new Date(`${end}T00:00:00+08:00`).getTime() - (days - 1) * 86400000,
			),
		),
		end,
	};
}
const range = ref(recent(7));
const draft = reactive({ ...range.value });
const preset = ref('7');
const type = ref<'All' | 'Manga' | 'Novel'>('All');
const validation = ref('');
const query = computed(() => ({
	...range.value,
	type: type.value === 'All' ? undefined : type.value,
}));
function applyPreset(value: string) {
	preset.value = value;
	if (value !== 'custom') {
		range.value = recent(Number(value));
		Object.assign(draft, range.value);
		validation.value = '';
	}
}
function applyDates() {
	const result = AnalyticsQuery.safeParse({
		...draft,
		type: type.value === 'All' ? undefined : type.value,
	});
	if (!result.success) {
		validation.value = result.error.issues[0]?.message ?? '日期无效';
		return;
	}
	validation.value = '';
	range.value = { start: result.data.start, end: result.data.end };
}
const page = ref(1);
const limit = ref(10);
const sortBy = ref<{ key: string; order?: boolean | 'asc' | 'desc' }[]>([
	{ key: 'chapterViews', order: 'desc' },
]);
watch(
	[query, sortBy, limit],
	() => {
		page.value = 1;
	},
	{ flush: 'sync' },
);
const dashboardQuery = computed(() => ({
	...query.value,
	page: page.value,
	limit: limit.value,
	sort: sortBy.value[0]?.key,
	order: sortBy.value[0]?.order === 'asc' ? 'asc' : 'desc',
}));
const { data, pending, status, error, refresh } =
	useApiFetch<AnalyticsDashboard>('/api/admin/analytics', {
		query: dashboardQuery,
		lazy: true,
	});
const dashboard = computed(() => data.value?.data);
const selectedId = ref<number | null>(null);
watch(type, () => {
	selectedId.value = null;
});
const headers = [
	{ title: '作品', key: 'title' },
	{ title: '类型', key: 'type' },
	{ title: '详情访问次数', key: 'detailViews' },
	{ title: '章节阅读次数', key: 'chapterViews' },
	{ title: '读完率', key: 'completionRate' },
	{ title: '分享入口点击次数', key: 'shareClicks' },
];

const rate = (value: number | null) =>
	value === null ? '—' : `${(value * 100).toFixed(1)}%`;
const duration = (value: number | null) =>
	value === null ? '—' : `${(value / 1000).toFixed(1)} 秒`;
const cards = computed(() =>
	dashboard.value
		? [
				{
					label: '作品详情访问次数',
					tone: 'blue',
					value: `${dashboard.value.overview.detailViews} 次`,
				},
				{
					label: '章节阅读次数',
					tone: 'pink',
					value: `${dashboard.value.overview.chapterViews} 次`,
				},
				{
					label: '章节读完次数',
					tone: 'purple',
					value: `${dashboard.value.overview.completions} 次`,
				},
				{
					label: '平均活跃停留时长（全站）',
					tone: 'orange',
					value: duration(dashboard.value.overview.averageStayMs),
				},
			]
		: [],
);
const empty = computed(
	() =>
		dashboard.value &&
		!dashboard.value.trend.some(
			(day) =>
				day.detailViews ||
				day.chapterViews ||
				day.completions ||
				day.shareClicks ||
				day.quoteClicks,
		),
);
</script>
<template>
	<v-container fluid class="dashboard pa-4 pa-md-6">
		<div class="d-flex flex-wrap align-center justify-space-between ga-3 mb-5">
			<div>
				<h1 class="text-h5 font-weight-bold">数据看板</h1>
			</div>
			<v-btn
				variant="tonal"
				prepend-icon="mdi-refresh"
				:loading="pending"
				@click="refresh()"
				>刷新数据</v-btn
			>
		</div>
		<v-card variant="outlined" class="pa-4 mb-5">
			<div class="filters">
				<v-select
					:model-value="preset"
					:items="[
						{ title: '最近 7 天', value: '7' },
						{ title: '近 30 天', value: '30' },
						{ title: '自定义日期', value: 'custom' },
					]"
					label="日期范围"
					hide-details
					@update:model-value="applyPreset"
				/>
				<v-select
					v-model="type"
					:items="[
						{ title: '全部作品', value: 'All' },
						{ title: '漫画', value: 'Manga' },
						{ title: '小说', value: 'Novel' },
					]"
					label="作品类型"
					hide-details
				/>
				<template v-if="preset === 'custom'">
					<v-text-field
						v-model="draft.start"
						type="date"
						label="开始日期（含）"
						hide-details
					/>
					<v-text-field
						v-model="draft.end"
						type="date"
						label="结束日期（含）"
						hide-details
					/>
					<v-btn color="primary" @click="applyDates">应用日期</v-btn>
				</template>
			</div>
			<v-alert v-if="validation" type="warning" variant="tonal" class="mt-3">{{
				validation
			}}</v-alert>
		</v-card>
		<v-progress-linear v-if="pending" indeterminate aria-label="正在加载看板" />
		<p
			v-if="(status === 'idle' || pending) && !dashboard"
			class="py-10 text-center"
			role="status"
		>
			正在加载数据看板…
		</p>
		<v-alert v-else-if="error || !dashboard" type="error" variant="tonal"
			>数据加载失败，请检查网络或管理员权限。<v-btn
				variant="text"
				@click="refresh()"
				>重试</v-btn
			></v-alert
		>
		<template v-else>
			<v-row>
				<v-col v-for="card in cards" :key="card.label" cols="12" sm="6" lg="3">
					<v-card
						class="metric-card pa-5"
						:class="`metric-card--${card.tone}`"
						elevation="0"
					>
						<p class="metric-label text-body-2">{{ card.label }}</p>
						<p class="metric-value text-h5 font-weight-bold mt-3">
							{{ card.value }}
						</p>
					</v-card>
				</v-col>
			</v-row>
			<v-alert v-if="empty" type="info" variant="tonal" class="mt-5"
				>所选日期和作品类型下暂无访问数据。</v-alert
			>
			<v-card variant="outlined" class="pa-4 mt-5"
				><h2 class="text-h6">每日趋势</h2>
				<ClientOnly
					><AnalyticsTrend :days="dashboard.trend" show-stay /><template
						#fallback
						><p>正在加载趋势图…</p></template
					></ClientOnly
				></v-card
			>
			<v-card variant="outlined" class="mt-5">
				<v-card-title>作品排行</v-card-title
				><v-card-subtitle
					>点击作品查看趋势与章节统计；点击列标题排序。</v-card-subtitle
				>
				<v-data-table-server
					v-model:page="page"
					v-model:items-per-page="limit"
					:items-per-page-options="[10, 25, 50]"
					:items-length="dashboard.worksTotal"
					:loading="pending"
					v-model:sort-by="sortBy"
					:headers="headers"
					:items="dashboard.works"
					no-data-text="当前筛选下暂无作品"
					items-per-page-text="每页作品数"
				>
					<template #item.title="{ item }"
						><v-btn
							variant="text"
							class="work-link"
							@click="selectedId = item.id"
							>{{ item.title }}</v-btn
						></template
					>
					<template #item.type="{ item }">{{
						item.type === 'Manga' ? '漫画' : '小说'
					}}</template>
					<template #item.completionRate="{ item }">{{
						rate(item.completionRate)
					}}</template>
				</v-data-table-server>
			</v-card>
			<v-alert type="info" variant="text" class="mt-3 text-caption"
				>访问按事件次数统计。读完率仅计算所选日期内开始且具有尝试 ID
				的阅读尝试，允许匹配之后的读完事件，历史比率可能更新。无有效尝试时显示「—」。已下架作品保留统计，已删除作品不纳入概览与排行。</v-alert
			>
		</template>
		<v-dialog
			:model-value="selectedId !== null"
			max-width="1100"
			scrollable
			@update:model-value="
				(value) => {
					if (!value) selectedId = null;
				}
			"
		>
			<v-card
				><v-card-title class="d-flex align-center justify-space-between"
					>作品统计<v-btn
						icon="mdi-close"
						variant="text"
						aria-label="关闭作品统计"
						@click="selectedId = null"
				/></v-card-title>
				<AnalyticsWorkDetail
					v-if="selectedId !== null"
					:key="selectedId"
					:work-id="selectedId"
					:query="query"
				/>
			</v-card>
		</v-dialog>
	</v-container>
</template>
<style scoped>
.dashboard {
	max-width: 1600px;
}
.metric-card {
	position: relative;
	overflow: hidden;
	height: 100%;
	min-height: 140px;
	border-radius: 6px;
	color: #fff;
}
.metric-card::after {
	content: '';
	position: absolute;
	top: -42px;
	right: -30px;
	width: 148px;
	height: 148px;
	border: 24px solid rgba(255, 255, 255, 0.1);
	border-radius: 50%;
	pointer-events: none;
}
.metric-card--blue {
	background: linear-gradient(110deg, #20aadd, #47cfe7);
}
.metric-card--pink {
	background: linear-gradient(110deg, #fa6896, #fb7ca6);
}
.metric-card--purple {
	background: linear-gradient(110deg, #9e77e8, #ae87ee);
}
.metric-card--orange {
	background: linear-gradient(110deg, #ffad20, #ffba36);
}
.metric-label,
.metric-value {
	position: relative;
	z-index: 1;
}
.filters {
	display: flex;
	flex-wrap: wrap;
	gap: 16px;
	align-items: center;
}
.filters > :deep(.v-input) {
	flex: 1 1 180px;
	min-width: 160px;
}
.work-link {
	max-width: 320px;
	height: auto;
	min-height: 36px;
	white-space: normal;
	text-align: left;
}
.work-link :deep(.v-btn__content) {
	white-space: normal;
	overflow-wrap: anywhere;
}
</style>
