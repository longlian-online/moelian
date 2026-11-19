<script setup lang="ts">
import { trackSearchSubmit } from '~/composables/useAnalytics';

const route = useRoute();
const router = useRouter();
const store = useWebWorkStore();
const { isMobile } = useDevice();
const compact = ref(isMobile);
const searchOpen = ref(false);
const accountActive = ref(false);
const navActive = computed(() => searchOpen.value || accountActive.value);
const headerVisible = useScrollReveal(true, {
	showAtTop: () => barHeight.value,
	alwaysVisible: navActive,
	clampToDocument: true,
	animationFrame: true,
});
const searchField = useTemplateRef<{ focus: () => void }>('searchField');
const searchId = `nav-search-${useId()}`;
const toggleDrawer = inject<() => void>('toggle-drawer-fn', () => {});
const currentInputKey = ref(String(route.query.key ?? ''));
const links = [
	{
		to: '/manga',
		label: '漫画',
		icon: 'mdi-book-open-page-variant-outline',
		tone: 'manga',
	},
	{
		to: '/novel',
		label: '小说',
		icon: 'mdi-book-heart-outline',
		tone: 'novel',
	},
	{
		to: '/classify',
		label: '分类',
		icon: 'mdi-tag-heart-outline',
		tone: 'category',
	},
];
const isActive = (path: string) =>
	route.path === path || route.path.startsWith(`${path}/`);
const barHeight = computed(() =>
	compact.value ? 56 + (searchOpen.value ? 56 : 0) : 64,
);
const currentLoading = computed(() =>
	route.path.startsWith('/novel') ? store.novelIsLoading : store.mangaIsLoading,
);
watch(
	() => route.query.key,
	(key) => {
		currentInputKey.value = String(key ?? '');
	},
);

// SSR 先按设备判断；挂载后响应窗口宽度，首轮水合结构保持一致。
onMounted(() => {
	const media = window.matchMedia('(max-width: 760px)');
	const update = () => {
		compact.value = media.matches;
		if (!compact.value) searchOpen.value = false;
	};
	update();
	media.addEventListener('change', update);
	onBeforeUnmount(() => media.removeEventListener('change', update));
});

const openSearch = async () => {
	headerVisible.value = true;
	searchOpen.value = true;
	await nextTick();
	searchField.value?.focus();
};
const navigateToSearch = (keyword?: string) => {
	const path = route.path.startsWith('/novel')
		? '/novel'
		: route.path.startsWith('/classify/')
			? route.path
			: '/manga';
	return router.push({
		path,
		query: { ...route.query, key: keyword },
	});
};
const handleSearchSubmit = () => {
	const keyword = currentInputKey.value?.trim();
	if (keyword) trackSearchSubmit(keyword);
	return navigateToSearch(keyword || undefined);
};
const handleClearSearch = () => {
	currentInputKey.value = '';
	void navigateToSearch();
};
</script>

<template>
	<v-app-bar
		class="journal-bar"
		color="#fffaf1"
		:height="barHeight"
		:class="{ 'journal-bar--hidden': !headerVisible && !navActive }"
		:inert="!headerVisible && !navActive"
		:elevation="0"
	>
		<div class="journal-header" :class="{ 'journal-header--compact': compact }">
			<div class="journal-top">
				<v-btn
					v-if="compact"
					class="journal-icon"
					icon="mdi-menu"
					variant="text"
					aria-label="打开菜单"
					@click="toggleDrawer"
				/>
				<NavBrand :compact="compact" />
				<nav v-if="!compact" class="journal-tabs" aria-label="主导航">
					<NuxtLink
						v-for="link in links"
						:key="link.to"
						:to="link.to"
						class="journal-tab"
						:class="[
							`journal-tab--${link.tone}`,
							{ 'journal-tab--active': isActive(link.to) },
						]"
						:aria-current="isActive(link.to) ? 'page' : undefined"
						><span class="journal-tab__content">
							<v-chip class="journal-tab__chip" variant="tonal" size="small">
								<v-icon
									class="journal-tab__icon"
									:icon="link.icon"
									size="16"
									aria-hidden="true"
								/>
								{{ link.label }}
							</v-chip>
							<v-icon
								v-if="isActive(link.to)"
								class="journal-tab__charm"
								icon="mdi-star-four-points"
								size="13"
								aria-hidden="true"
							/>
						</span></NuxtLink
					>
				</nav>
				<v-btn
					v-if="compact"
					class="journal-icon journal-search-toggle"
					icon="mdi-magnify"
					variant="text"
					aria-label="展开搜索"
					:aria-expanded="searchOpen"
					:aria-controls="searchId"
					@click="searchOpen ? (searchOpen = false) : openSearch()"
				/>
				<form
					v-if="!compact"
					class="journal-search"
					role="search"
					@submit.prevent="handleSearchSubmit"
				>
					<v-text-field
						v-model="currentInputKey"
						class="journal-search-field"
						:loading="currentLoading"
						prepend-inner-icon="mdi-magnify"
						label="搜索漫画、小说"
						variant="outlined"
						density="compact"
						hide-details
						single-line
						clearable
						@click:clear="handleClearSearch"
					>
						<template #append-inner
							><v-btn
								type="submit"
								variant="text"
								size="small"
								@click.stop
								>搜索</v-btn
							></template
						>
					</v-text-field>
				</form>
				<ReaderAuthDialog @active-change="accountActive = $event" />
			</div>
			<form
				v-if="compact && searchOpen"
				:id="searchId"
				class="journal-search journal-mobile-search"
				role="search"
				@submit.prevent="handleSearchSubmit"
				@keydown.esc="searchOpen = false"
			>
				<v-text-field
					ref="searchField"
					v-model="currentInputKey"
					class="journal-search-field"
					:loading="currentLoading"
					label="搜索漫画、小说"
					variant="outlined"
					density="compact"
					hide-details
					single-line
					clearable
					@click:clear="handleClearSearch"
				>
					<template #append-inner
						><v-btn
							type="submit"
							icon="mdi-magnify"
							variant="text"
							size="small"
							aria-label="搜索"
							@click.stop
					/></template>
				</v-text-field>
				<v-btn
					type="button"
					icon="mdi-close"
					variant="text"
					size="small"
					aria-label="关闭搜索"
					@click="searchOpen = false"
				/>
			</form>
		</div>
	</v-app-bar>
</template>

<style scoped>
.journal-bar {
	border-bottom: 1px solid #e7d8c7;
	box-shadow: 0 3px 12px rgb(106 77 51 / 5%) !important;
	color: #6f5949 !important;
}
/* 保留 Vuetify 的布局占位，只移动页眉，避免滚动方向被布局回弹干扰。 */
.journal-bar--hidden {
	transform: translateY(-100%) !important;
	pointer-events: none;
}
.journal-header {
	width: 100%;
	max-width: 1200px;
	margin-inline: auto;
	padding-inline: 24px;
	min-width: 0;
}
.journal-top {
	display: flex;
	align-items: center;
	gap: 28px;
	height: 64px;
	min-width: 0;
}
.journal-tabs {
	display: flex;
	align-items: center;
	gap: 8px;
	flex-shrink: 0;
}
.journal-tab {
	position: relative;
	display: flex;
	align-items: center;
	justify-content: center;
	min-width: 64px;
	height: 36px;
	padding: 0 16px;
	border-radius: 7px 7px 3px 3px;
	color: #88705e;
	font-size: 14px;
	text-decoration: none;
	transition: color 150ms ease;
}
.journal-tab:hover {
	background: transparent;
	color: inherit;
}
.journal-tab--active {
	background: transparent;
	color: inherit;
	font-weight: 600;
}
.journal-tab:focus-visible {
	outline: 2px solid #b78079;
	outline-offset: 3px;
}
.journal-tab__content {
	position: relative;
	display: inline-flex;
	align-items: center;
}
.journal-tab__chip {
	height: 34px;
	padding-inline: 11px;
	border: 1px solid var(--tab-edge);
	border-radius: 14px 17px 14px 7px;
	background: var(--tab-paper);
	box-shadow: 0 2px 0 rgb(168 117 117 / 9%);
	color: var(--tab-ink);
	font-size: 13px;
	font-weight: 600;
	transition:
		transform 160ms ease,
		background 160ms ease,
		border-color 160ms ease,
		box-shadow 160ms ease;
}
.journal-tab--home {
	--tab-paper: #fff6ee;
	--tab-edge: #ecd7c9;
	--tab-ink: #906b61;
	--tab-hover: #fff0e7;
	--tab-accent: #c9857f;
	--tab-selected: #f7e4de;
}
.journal-tab--manga {
	--tab-paper: #fff4f2;
	--tab-edge: #efd5d3;
	--tab-ink: #96666b;
	--tab-hover: #ffedeb;
	--tab-accent: #cf7f88;
	--tab-selected: #f7dfdf;
}
.journal-tab--novel {
	--tab-paper: #f8f4fb;
	--tab-edge: #e2d9ed;
	--tab-ink: #776989;
	--tab-hover: #f1eafa;
	--tab-accent: #9682ae;
	--tab-selected: #ece4f5;
}
.journal-tab--category {
	--tab-paper: #fbf6e9;
	--tab-edge: #e9ddc1;
	--tab-ink: #83704f;
	--tab-hover: #f7efd9;
	--tab-accent: #ad9361;
	--tab-selected: #f2e8cc;
}
.journal-tab__chip :deep(.v-chip__content) {
	display: inline-flex;
	align-items: center;
	gap: 5px;
}
.journal-tab__icon {
	color: var(--tab-accent);
	transform: rotate(-9deg);
	transition: transform 160ms ease;
}
.journal-tab__charm {
	position: absolute;
	top: -7px;
	right: -5px;
	z-index: 1;
	color: var(--tab-accent);
	filter: drop-shadow(0 1px 0 #fffaf1);
	transform: rotate(8deg);
	animation: journal-charm-float 2200ms ease-in-out infinite;
}
.journal-tab:hover .journal-tab__chip {
	transform: translateY(-1px) rotate(-1deg);
	border-color: var(--tab-accent);
	background: var(--tab-hover);
	box-shadow: 0 3px 0 rgb(168 117 117 / 12%);
}
.journal-tab:hover .journal-tab__icon {
	transform: rotate(0deg) scale(1.08);
}
.journal-tab--active .journal-tab__chip {
	transform: translateY(-1px);
	border-color: var(--tab-accent);
	background: var(--tab-selected);
	box-shadow: 0 3px 0 rgb(168 117 117 / 12%);
}
@keyframes journal-charm-float {
	0%,
	100% {
		transform: translateY(0) rotate(8deg);
	}
	50% {
		transform: translateY(-2px) rotate(2deg);
	}
}
.journal-top > :deep(.reader-account) {
	margin-left: -16px;
}
.journal-header--compact .journal-top > :deep(.reader-account) {
	margin-left: 0;
}
.journal-search {
	flex: 0 1 360px;
	margin-left: auto;
	min-width: 0;
}
.journal-search-field :deep(.v-field) {
	background: #f7f0e5;
	border-radius: 9px;
	color: #8b7561;
	font-size: 13px;
}
.journal-search-field :deep(.v-field__outline) {
	--v-field-border-opacity: 0.18;
}
.journal-search-field :deep(.v-field__input) {
	min-width: 0;
}
.journal-search-field :deep(.v-btn) {
	color: #96745f;
}
.journal-icon {
	flex: 0 0 40px;
	width: 40px;
	height: 40px;
	color: #92755f;
}
.journal-header--compact {
	padding-inline: 12px;
}
.journal-header--compact .journal-top {
	height: 56px;
	gap: 8px;
}
.journal-header--compact .journal-top :deep(.nav-brand) {
	margin-inline: auto;
}
.journal-mobile-search {
	display: flex;
	align-items: center;
	gap: 8px;
	margin: 0;
	height: 56px;
	width: 100%;
}
.journal-mobile-search .journal-search-field {
	flex: 1;
	min-width: 0;
}
@media (min-width: 761px) and (max-width: 1000px) {
	.journal-header {
		padding-inline: 16px;
	}
	.journal-top {
		gap: 16px;
	}
	.journal-tabs {
		gap: 2px;
	}
	.journal-tab {
		min-width: 54px;
		padding-inline: 12px;
	}
}
/* 320px 时保留双品牌，为菜单、搜索和账号各留固定点击空间。 */
@media (max-width: 380px) {
	.journal-header--compact {
		padding-inline: 8px;
	}
	.journal-header--compact .journal-top {
		gap: 4px;
	}
	.journal-header--compact :deep(.nav-brand--compact) {
		gap: 4px;
	}
	.journal-header--compact :deep(.brand-moelian) {
		width: 70px;
	}
	.journal-header--compact :deep(.brand-chinese) {
		width: 66px;
	}
	.journal-header--compact :deep(.brand-cross) {
		width: 10px;
	}
}
@media (prefers-reduced-motion: reduce) {
	.journal-tab,
	.journal-tab__chip,
	.journal-tab__icon {
		transition: none;
	}
	.journal-tab__charm {
		animation: none;
	}
}
</style>
