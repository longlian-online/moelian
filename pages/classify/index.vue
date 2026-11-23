<template>
	<div class="category-page">
		<MobileSectionNav class="category-nav" />

		<div class="gallery-container">
			<div v-if="isPending" class="state-container">
				<v-progress-circular indeterminate color="primary" />
			</div>

			<NetworkErrorState
				v-else-if="error"
				:retrying="isPending"
				@retry="refresh()"
				@home="navigateTo('/manga')"
			/>

			<div v-else-if="!categories.length" class="state-container">
				<v-icon icon="mdi-tag-off" size="64" color="grey" />
				<p class="empty-text">暂无分类</p>
			</div>

			<ul v-else class="category-grid" role="list" aria-label="分类">
				<li
					v-for="category in categories"
					:key="category.id"
					class="category-entry"
				>
					<NuxtLink :to="`/classify/${category.id}`" class="cat-card">
						<svg class="cat-ears" aria-hidden="true" viewBox="0 0 180 44">
							<path d="M6 44C9 33 9 13 16 7C22 1 29 5 36 12C45 21 53 34 61 44ZM116 44C125 34 135 19 145 11C152 5 159 5 163 10C169 17 169 33 174 44Z" />
						</svg>
						<svg class="cat-tail" aria-hidden="true" viewBox="0 0 92 52">
							<path d="M8 4C12 26 24 42 45 44C63 46 77 35 80 23C83 12 76 9 71 14" />
						</svg>
						<div class="tag-caption">
							<span class="tag-name" :title="category.content">{{ category.content }}</span>
							<span class="tag-count">{{ category.workTotal ?? 0 }} 部作品</span>
							<span class="cat-stamp" aria-hidden="true">
								<v-icon icon="mdi-paw" size="18" />
							</span>
						</div>
						<div class="tag-cover-box" aria-hidden="true">
							<img :src="publicAssets.orangeLogo" alt="" class="tag-cover-mark" />
							<v-img
								v-if="category.cover"
								:src="category.cover"
								alt=""
								class="tag-cover-img"
							/>
						</div>
					</NuxtLink>
				</li>
			</ul>
		</div>
	</div>
</template>

<script setup lang="ts">
import type { TagWebItem } from '~/shared/dto/web';
import { publicAssets } from '~/utils/assets';

useHead({
	title: '分类 - 夢怜龍華',
	meta: [
		{
			name: 'description',
			content: '浏览所有作品分类，发现不同类型的作品。',
		},
	],
});

const { data, pending: isPending, error, refresh } =
	useApiFetch<TagWebItem[]>('/api/web/tag/all');

const categories = computed(() => data.value?.data ?? []);
</script>

<style scoped>
.category-page {
	background: #eee3d3;
	min-height: 100vh;
}

.category-page > .category-nav {
	position: static;
}

.gallery-container {
	max-width: 1248px;
	margin: 0 auto;
	padding: 32px 24px 64px;
	font-family: 'Songti SC', 'STSong', 'Noto Serif CJK SC', 'SimSun', serif;
}

.category-grid {
	display: grid;
	grid-template-columns: repeat(3, minmax(0, 1fr));
	gap: 100px clamp(34px, 5vw, 64px);
	margin: 0 auto;
	padding: 36px 22px 24px;
	list-style: none;
}

.category-entry {
	--paper: #fff9ef;
	--accent: #e9a879;
	--wash: #f7e0cc;
	min-width: 0;
}

.category-entry:nth-child(3n + 2) {
	--accent: #c995a4;
	--wash: #f4e0e5;
}

.category-entry:nth-child(3n) {
	--accent: #9da882;
	--wash: #e8ead9;
}

.cat-card {
	position: relative;
	isolation: isolate;
	display: flex;
	flex-direction: column;
	height: 100%;
	padding: 9px;
	border-radius: 14px 14px 20px 20px;
	background: var(--paper);
	box-shadow: 0 2px 0 #d8c3aa, 0 12px 24px -13px #80604478;
	color: #533b2f;
	text-decoration: none;
	transform: rotate(3deg);
}

.cat-card:focus-visible {
	outline: 2px solid #9e5736;
	outline-offset: 4px;
}

.cat-ears {
	position: absolute;
	bottom: calc(100% - 2px);
	left: 50%;
	width: min(57%, 204px);
	height: auto;
	fill: var(--paper);
	transform: translateX(-50%);
	pointer-events: none;
}

.cat-tail {
	position: absolute;
	z-index: -1;
	right: 8%;
	bottom: -38px;
	width: 84px;
	height: 48px;
	fill: none;
	stroke: var(--accent);
	stroke-width: 8;
	stroke-linecap: round;
	transform-origin: 8% 10%;
	pointer-events: none;
}

.cat-stamp {
	display: grid;
	flex: none;
	place-items: center;
	width: 30px;
	height: 30px;
	border: 1px dashed var(--accent);
	border-radius: 50%;
	background: var(--wash);
	transform: rotate(12deg);
	pointer-events: none;
}

.tag-cover-box {
	position: relative;
	/* 与后台标签封面的裁剪框保持一致。 */
	aspect-ratio: 3 / 2;
	border-radius: 8px;
	overflow: hidden;
	background: radial-gradient(ellipse at top left, var(--paper), var(--wash));
}

.tag-cover-img {
	width: 100%;
	height: 100%;
}

.tag-cover-mark {
	position: absolute;
	inset: 0;
	margin: auto;
	width: 24%;
	height: 48%;
	object-fit: contain;
	opacity: 0.65;
}

.tag-caption {
	display: flex;
	align-items: center;
	gap: 8px;
	margin-bottom: 7px;
	padding: 7px 8px 7px 12px;
	border-radius: 8px;
	background: linear-gradient(105deg, var(--wash), var(--paper) 78%);
}

.tag-name {
	flex: 1;
	min-width: 0;
	overflow: hidden;
	color: #3d2a23;
	font-size: clamp(1.625rem, 3vw, 2rem);
	font-weight: 700;
	line-height: 1.25;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.tag-count {
	flex: none;
	padding: 3px 9px;
	border-radius: 5px 11px 11px 5px;
	background: var(--wash);
	font-family: system-ui, sans-serif;
	font-size: 0.8125rem;
	font-variant-numeric: tabular-nums;
	white-space: nowrap;
}

@media (prefers-reduced-motion: no-preference) {
	.cat-card {
		transition: transform 0.25s ease, filter 0.25s ease;
	}

	.cat-card:active {
		transform: translateY(-4px) rotate(4deg) scale(1.01);
	}
}

@media (hover: hover) and (prefers-reduced-motion: no-preference) {
	.category-entry:hover .cat-card {
		z-index: 1;
		transform: translateY(-11px) rotate(5deg) scale(1.025);
		filter: drop-shadow(8px 14px 9px #80604442);
	}
}

.state-container {
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	gap: 16px;
	padding: 80px 20px;
}

.empty-text {
	font-size: 1.2rem;
	font-weight: 500;
	color: #c9c1ab;
}

@media (width < 1024px) {
	.category-grid {
		grid-template-columns: repeat(2, minmax(0, 1fr));
		max-width: 900px;
	}
}

@media (width < 640px) {
	.gallery-container {
		padding: 12px 15px 48px;
	}

	.category-grid {
		grid-template-columns: minmax(0, 1fr);
		gap: 84px;
		max-width: 440px;
		padding-inline: 17px 21px;
	}
}

@media (width < 360px), (640px <= width < 740px) {
	.cat-stamp {
		display: none;
	}
}
</style>
