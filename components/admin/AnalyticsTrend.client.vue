<script setup lang="ts">
import * as echarts from 'echarts/core';
import { LineChart } from 'echarts/charts';
import {
	GridComponent,
	TooltipComponent,
	LegendComponent,
	AriaComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { AnalyticsDay } from '#shared/dto/admin/analytics';
echarts.use([
	LineChart,
	GridComponent,
	TooltipComponent,
	LegendComponent,
	AriaComponent,
	CanvasRenderer,
]);
const props = defineProps<{ days: AnalyticsDay[]; showStay?: boolean }>();
const element = ref<HTMLElement>();
let chart: echarts.ECharts | undefined;
let observer: ResizeObserver | undefined;
function render() {
	if (!chart) return;
	const metrics = [
		{ name: '详情访问次数', key: 'detailViews' },
		{ name: '章节阅读次数', key: 'chapterViews' },
		{ name: '章节读完次数', key: 'completions' },
	] as const;
	chart.setOption(
		{
			aria: { enabled: true },
			color: ['#5268be', '#30a69a', '#df9a45', '#ac70b5'],
			tooltip: { trigger: 'axis', renderMode: 'richText' },
			legend: { bottom: 0, type: 'scroll' },
			grid: { left: 55, right: props.showStay ? 65 : 20, top: 35, bottom: 65 },
			xAxis: { type: 'category', data: props.days.map((day) => day.date) },
			yAxis: [
				{ type: 'value', name: '次数', minInterval: 1 },
				...(props.showStay ? [{ type: 'value', name: '秒' }] : []),
			],
			series: [
				...metrics.map((metric) => ({
					name: metric.name,
					type: 'line',
					showSymbol: false,
					data: props.days.map((day) => day[metric.key]),
				})),
				...(props.showStay
					? [
							{
								name: '平均活跃停留（全站）',
								type: 'line',
								showSymbol: false,
								yAxisIndex: 1,
								connectNulls: false,
								data: props.days.map((day) =>
									day.averageStayMs === null
										? null
										: Number((day.averageStayMs / 1000).toFixed(1)),
								),
							},
						]
					: []),
			],
		},
		true,
	);
}
onMounted(() => {
	if (!element.value) return;
	chart = echarts.init(element.value);
	render();
	observer = new ResizeObserver(() => chart?.resize());
	observer.observe(element.value);
});
watch(() => [props.days, props.showStay], render, { deep: true });
onBeforeUnmount(() => {
	observer?.disconnect();
	chart?.dispose();
});
</script>
<template>
	<div
		ref="element"
		class="analytics-trend"
		role="img"
		aria-label="按北京时间分组的每日访问趋势"
	/>
</template>
<style scoped>
.analytics-trend {
	width: 100%;
	height: 340px;
	min-width: 0;
}
</style>
