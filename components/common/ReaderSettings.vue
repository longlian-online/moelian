<template>
	<v-card elevation="0">
		<v-toolbar title="设置">
			<template v-if="closable" #append>
				<v-btn icon="mdi-close" aria-label="关闭设置" @click="$emit('close')" />
			</template>
			<template #prepend>
				<v-icon icon="mdi-cog" class="mx-2"></v-icon>
			</template>
		</v-toolbar>

		<div class="d-flex flex-row">
			<v-tabs v-model="tab" color="primary" direction="vertical">
				<v-tab
					prepend-icon="mdi-image-multiple"
					text="漫画设置"
					value="option-2"
				></v-tab>
				<v-tab prepend-icon="mdi-book" text="小说设置" value="option-3"></v-tab>
				<v-tab
					prepend-icon="mdi-eye-outline"
					text="显示设置"
					value="option-4"
				></v-tab>
			</v-tabs>
			<v-divider vertical></v-divider>
			<v-tabs-window v-model="tab">
				<v-tabs-window-item value="option-2">
					<v-card flat>
						<v-card-text>
							<v-card-title class="pa-0">页面设置</v-card-title>
							<v-switch
								v-model="pageLayout"
								label="双页阅读"
								:disabled="isMobile"
								color="primary"
								hide-details
								inset
							/>
							<v-card-title class="pa-0">阅读模式</v-card-title>
							<v-switch
								v-model="scrollDirection"
								:disabled="pageLayout"
								:label="` ${scrollDirection ? '左右滚动' : '上下滚动'}`"
								color="primary"
								hide-details
								inset
							>
							</v-switch>
							<v-card-title class="pa-0">翻页方向</v-card-title>
							<v-switch
								v-model="readingMode"
								:label="` ${readingMode ? '日漫模式' : '普通模式'}`"
								color="primary"
								hide-details
								inset
							></v-switch>
						</v-card-text>
					</v-card>
				</v-tabs-window-item>

				<v-tabs-window-item value="option-3">
					<ThemeSetting> </ThemeSetting>
				</v-tabs-window-item>
				<v-tabs-window-item value="option-4">
                    <v-card flat>
                        <v-card-text>
                            <v-card-title class="pa-0">结局标签</v-card-title>
                            <v-switch
                                v-model="showEndingTags"
                                :label="` ${showEndingTags ? '显示 HE / BE 标签' : '隐藏 HE / BE 标签'}`"
                                color="primary"
                                hide-details
                                inset
                            ></v-switch>
                        </v-card-text>
                    </v-card>
                </v-tabs-window-item>
			</v-tabs-window>
		</div>
	</v-card>
</template>

<script setup lang="ts">
defineProps<{ closable?: boolean }>();
defineEmits<{ close: [] }>();

const settingsStore = useSettingsStore();
const { isMobile } = useDevice();
const { pageLayout, scrollDirection, readingMode, showEndingTags } = storeToRefs(settingsStore);
const tab = ref('option-2');

</script>
