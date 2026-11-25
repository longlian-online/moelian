<template>
	<v-navigation-drawer
		v-model="drawer"
		temporary
		location="left"
		color="#fffaf1"
	>
		<div class="drawer-brand"><NavBrand /></div>
		<v-divider></v-divider>
		<nav class="drawer-nav" aria-label="侧栏导航">
			<v-list-item
				v-for="section in drawerSections"
				:key="section.to"
				:to="section.to"
				:active="currentSection === section.to"
				:aria-current="currentSection === section.to ? 'page' : undefined"
				:title="section.label"
				class="drawer-link"
			>
				<template #prepend>
					<SiteSectionIcon :paths="section.iconPaths" />
				</template>
			</v-list-item>
		</nav>
	</v-navigation-drawer>
</template>

<script setup lang="ts">
import { isSiteSectionActive, siteSections, settingsSection } from '~/utils/siteSections';

// 从 provide 注入 drawer 的状态和切换函数
const drawer = inject('drawer-state', ref(false));
const route = useRoute();
const drawerSections = [...siteSections, settingsSection];
const currentSection = computed(() =>
	drawerSections.find(section => isSiteSectionActive(route.path, section.to))?.to,
);
</script>

<style scoped>
.drawer-link {
	--v-activated-opacity: 0;
	min-height: 48px;
	color: var(--site-navigation-muted);
}
.drawer-link[aria-current='page'] {
	color: var(--site-navigation-orange);
}
.drawer-link :deep(.v-list-item__spacer) {
	width: 12px;
}
.drawer-link :deep(.v-list-item-title) {
	font-size: 14px;
}
.drawer-brand {
	display: flex;
	justify-content: center;
	align-items: center;
	min-height: 80px;
	padding: 12px;
	background: #fffaf1;
}
.drawer-brand :deep(.nav-brand) {
	gap: 8px;
}
.drawer-brand :deep(.brand-moelian) {
	width: 96px;
}
.drawer-brand :deep(.brand-chinese) {
	width: 88px;
}
.drawer-brand :deep(.brand-cross) {
	width: 16px;
	height: 16px;
}
</style>
