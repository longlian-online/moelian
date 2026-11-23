<template>
	<div>
		<v-card-title class="pa-0 d-flex align-center">
			字号
			<v-spacer />
			<span class="text-caption text-medium-emphasis">{{ current }}px</span>
		</v-card-title>
		<div class="font-size-control">
			<v-btn
				icon="mdi-format-font-size-decrease"
				size="small"
				variant="text"
				:disabled="!canDecrease"
				aria-label="减小字号"
				@click="decrease"
			/>
			<v-slider
				:model-value="current"
				class="font-size-slider"
				:min="min"
				:max="max"
				:step="stepSize"
				show-ticks="always"
				thumb-label
				hide-details
				:aria-label="`正文字号，当前 ${current} 像素`"
				@update:model-value="setFontSize"
			/>
			<v-btn
				icon="mdi-format-font-size-increase"
				size="small"
				variant="text"
				:disabled="!canIncrease"
				aria-label="增大字号"
				@click="increase"
			/>
		</div>
	</div>
</template>

<script setup lang="ts">
const { current, min, max, stepSize, canIncrease, canDecrease, setFontSize, increase, decrease } =
	useReaderFontSize();
</script>

<style scoped>
.font-size-control {
	display: flex;
	align-items: center;
	gap: 4px;
	min-width: 0;
}

.font-size-slider {
	min-width: 0;
	padding-inline: 8px;
}

.font-size-slider :deep(.v-slider-thumb__label) {
	font-size: 11px;
}
</style>