<script setup lang="ts">
import { BarChart, LineChart } from 'echarts/charts';
import { AriaComponent, GridComponent, TooltipComponent } from 'echarts/components';
import * as echarts from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';

import type { AnalyticsDay } from '#shared/dto/admin/analytics';

const props = defineProps<{
  days: Array<AnalyticsDay>;
  metric: {
    title: string;
    value: 'detailViews' | 'chapterViews' | 'completions' | 'averageStayMs';
    color: string;
  };
}>();
defineOptions({ name: 'AnalyticsMetricChart' });

echarts.use([BarChart, LineChart, GridComponent, TooltipComponent, AriaComponent, CanvasRenderer]);
const element = useTemplateRef<HTMLElement>('element');
const failed = ref(false);
let chart: echarts.ECharts | undefined;
let observer: ResizeObserver | undefined;
const render = () => {
  if (!chart) return;
  const { title, value, color } = props.metric;
  const isStay = value === 'averageStayMs';
  chart.setOption(
    {
      aria: { enabled: true },
      color: [color],
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: isStay ? 'line' : 'shadow' },
        renderMode: 'richText',
      },
      grid: { left: 55, right: 20, top: 35, bottom: 40 },
      xAxis: { type: 'category', data: props.days.map((day) => day.date) },
      yAxis: {
        type: 'value',
        name: isStay ? '秒' : '次数',
        minInterval: isStay ? undefined : 1,
      },
      series: [
        {
          name: title,
          ...(isStay
            ? {
                type: 'line',
                symbol: 'circle',
                symbolSize: 5,
                connectNulls: false,
              }
            : { type: 'bar', barMaxWidth: 28 }),
          data: props.days.map((day) => {
            if (value !== 'averageStayMs') return day[value];
            return day.averageStayMs === null
              ? null
              : Number((day.averageStayMs / 1000).toFixed(1));
          }),
        },
      ],
    },
    true,
  );
};
const disposeChart = () => {
  observer?.disconnect();
  observer = undefined;
  chart?.dispose();
  chart = undefined;
};
const showFailure = () => {
  failed.value = true;
  disposeChart();
};
const drawChart = () => {
  if (!element.value) return;
  try {
    failed.value = false;
    chart ??= echarts.init(element.value);
    render();
    if (!observer) {
      observer = new ResizeObserver(() => {
        try {
          chart?.resize();
        } catch {
          showFailure();
        }
      });
      observer.observe(element.value);
    }
  } catch {
    showFailure();
  }
};
onMounted(drawChart);
watch([() => props.days, () => props.metric], drawChart, { deep: true });
onBeforeUnmount(disposeChart);
</script>

<template>
  <v-alert v-if="failed" type="error" variant="tonal" class="mt-2">
    趋势图绘制失败。
    <v-btn variant="text" @click="drawChart">重试</v-btn>
  </v-alert>
  <div
    ref="element"
    :aria-hidden="failed"
    :class="{ 'analytics-trend--failed': failed }"
    class="analytics-trend"
    role="img"
    :aria-label="`按北京时间分组的${metric.title}趋势`"
  />
</template>

<style scoped>
.analytics-trend {
  width: 100%;
  height: 220px;
  min-width: 0;
}
.analytics-trend--failed {
  visibility: hidden;
  pointer-events: none;
}
</style>
