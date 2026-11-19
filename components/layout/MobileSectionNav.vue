<template>
	<nav v-if="isMobile" class="mobile-section-nav" aria-label="站点分区">
		<NuxtLink
			v-for="item in items"
			:key="item.to"
			:to="item.to"
			class="mobile-section-nav__tab"
			:class="{ 'mobile-section-nav__tab--active': isActive(item.to) }"
			:aria-current="isActive(item.to) ? 'page' : undefined"
			>{{ item.label }}</NuxtLink
		>
	</nav>
</template>

<script setup lang="ts">
/** 漫画、小说、分类三页共用的移动端分区导航，高亮跟随当前路由。 */
const items = [
	{ to: '/manga', label: '漫画' },
	{ to: '/novel', label: '小说' },
	{ to: '/classify', label: '分类' },
] as const;

const { isMobile } = useDevice();
const route = useRoute();
const isActive = (path: string) =>
	route.path === path || route.path.startsWith(`${path}/`);
</script>

<style scoped>
.mobile-section-nav {
	position: absolute;
	top: 0;
	left: 0;
	right: 0;
	z-index: 2;
	display: flex;
	justify-content: center;
	align-items: stretch;
	gap: 24px;
	height: 44px;
}
.mobile-section-nav__tab {
	position: relative;
	display: flex;
	align-items: center;
	justify-content: center;
	min-width: 74px;
	padding: 0 16px;
	color: #705039;
	font-size: 16px;
	font-family:
		system-ui,
		-apple-system,
		'PingFang SC',
		'Microsoft YaHei',
		sans-serif;
	font-weight: 600;
	letter-spacing: 2px;
	text-decoration: none;
	-webkit-tap-highlight-color: transparent;
}
.mobile-section-nav__tab--active {
	font-weight: 700;
}
.mobile-section-nav__tab--active::after {
	content: '';
	position: absolute;
	bottom: 8px;
	left: calc(50% - 12px);
	width: 24px;
	height: 3px;
	border-radius: 3px;
	background: #e49c5b;
}
.mobile-section-nav__tab:focus-visible {
	outline: 2px solid #bd8f5e;
	outline-offset: -3px;
}
</style>