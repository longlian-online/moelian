<script setup lang="ts">
import { formatVisitCount } from '~/utils/formatVisitCount';
defineProps<{ viewCount?: number; chapterViewCount?: number }>();
</script>
<template>
	<div class="work-visit-counts">
		<span :title="`浏览量：${viewCount ?? 0} 次`"
			>浏览量 {{ formatVisitCount(viewCount) }} 次</span
		>
		<span :title="`章节总访问量：${chapterViewCount ?? 0} 次`"
			>章节总访问量 {{ formatVisitCount(chapterViewCount) }} 次</span
		>
	</div>
</template>
<style scoped>
.work-visit-counts {
	display: flex;
	flex-wrap: wrap;
	gap: 2px 12px;
	margin-block: 6px;
	font-size: 11px;
	line-height: 1.5;
	color: #80635b;
}
</style>
