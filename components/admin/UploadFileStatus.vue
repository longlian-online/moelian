<script setup lang="ts">
defineProps<{ state?: string; progress?: number; error?: string }>();
</script>
<template>
	<div class="d-flex align-center ga-2 mt-1" aria-live="polite">
		<template v-if="state === 'Uploaded'">
			<v-progress-linear
				:model-value="100"
				color="success"
				rounded
				height="4"
			/>
			<v-icon color="success" size="20" aria-label="上传完成"
				>mdi-check-circle</v-icon
			>
		</template>
		<template v-else-if="state === 'Uploading'">
			<v-progress-linear
				:model-value="progress ?? 0"
				:indeterminate="progress === undefined"
				color="primary"
				rounded
				height="4"
				aria-label="文件上传进度"
			/>
			<span class="text-caption text-no-wrap">{{
				progress === undefined ? '上传中' : `${progress}%`
			}}</span>
		</template>
		<template v-else-if="state === 'Failed'">
			<v-icon color="error" size="20">mdi-alert-circle</v-icon
			><span class="text-caption text-error">{{
				error || '上传失败，请重试'
			}}</span>
		</template>
		<span v-else class="text-caption text-medium-emphasis">待上传</span>
	</div>
</template>
