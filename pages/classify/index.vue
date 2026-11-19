<template>
	<div class="category-page">
		<div class="category-shelf">
			<MobileSectionNav />

			<div class="gallery-container">
				<header class="page-header">
					<h1 class="page-title">作品分类</h1>
				</header>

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

				<div v-else class="tag-grid">
					<NuxtLink
						v-for="category in categories"
						:key="category.id"
						:to="`/classify/${category.id}`"
						class="tag-card"
					>
						<div class="tag-cover-box">
							<v-img
								v-if="category.cover"
								:src="category.cover"
								:alt="category.content"
								class="tag-cover-img"
								cover
							>
								<template #placeholder>
									<div class="cover-state">
										<v-progress-circular indeterminate size="24" />
									</div>
								</template>
								<template #error>
									<div class="cover-state">
										<v-icon
											icon="mdi-image-off-outline"
											size="40"
											color="grey"
										/>
									</div>
								</template>
							</v-img>
							<div v-else class="cover-state">
								<v-icon icon="mdi-image-off-outline" size="40" color="grey" />
							</div>
						</div>
						<div class="tag-content-area">
							<span class="tag-name">{{ category.content }}</span>
							<span class="tag-count">{{ category.workTotal }} 部</span>
						</div>
					</NuxtLink>
				</div>
			</div>
		</div>
	</div>
</template>

<script setup lang="ts">
import type { TagWebItem } from '~/shared/dto/web';

useHead({
	title: '作品分类 - 夢怜龍華',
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

/* 木质条与应用内书架顶边一致，移动端留出导航高度。 */
.category-shelf {
	position: relative;
	padding-top: 22px;
}

.category-shelf::before {
	content: '';
	position: absolute;
	top: 0;
	left: 0;
	right: 0;
	height: 22px;
	background: repeating-linear-gradient(
			1deg,
			transparent 0 3px,
			rgba(142, 104, 56, 0.055) 4px 5px,
			transparent 6px 11px
		),
		linear-gradient(95deg, #eedec0, #f6e9cc 35%, #e9d8b7 75%, #f3e5c6);
}

.gallery-container {
	max-width: 1200px;
	margin: 0 auto;
	padding: 24px 20px 64px;
}

.page-header {
	margin-bottom: 20px;
	padding-left: 4px;
}

.page-title {
	font-size: 2.25rem;
	font-weight: 900;
	color: #5a463d;
	letter-spacing: -0.02em;
	margin: 0;
}

.tag-grid {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
	gap: 24px;
}

.tag-card {
	background: #fff;
	border-radius: 16px;
	overflow: hidden;
	box-shadow: 0 20px 40px -10px rgba(125, 90, 90, 0.15);
	transition: all 0.3s ease;
	cursor: pointer;
}

.tag-card:hover {
	box-shadow: 0 25px 50px -12px rgba(125, 90, 90, 0.25);
	transform: translateY(-4px);
}

/* 分类卡片统一 3:2，历史 4:3 封面按比例裁切。 */
.tag-cover-box {
	position: relative;
	width: 100%;
	aspect-ratio: 3 / 2;
	overflow: hidden;
	background-color: #f2ece6;
}

.tag-cover-img {
	width: 100%;
	height: 100%;
	object-fit: cover;
}

.cover-state {
	display: flex;
	align-items: center;
	justify-content: center;
	width: 100%;
	height: 100%;
	background-color: #f2ece6;
}

.tag-content-area {
	display: flex;
	align-items: baseline;
	justify-content: space-between;
	gap: 12px;
	padding: 16px 18px 18px;
}

.tag-name {
	display: -webkit-box;
	-webkit-box-orient: vertical;
	-webkit-line-clamp: 2;
	overflow: hidden;
	font-size: 1.125rem;
	font-weight: 700;
	line-height: 1.35;
	color: #5a463d;
	word-break: break-word;
}

.tag-count {
	flex-shrink: 0;
	font-size: 0.8125rem;
	font-variant-numeric: tabular-nums;
	color: #a89583;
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

@media (max-width: 640px) {
	.category-shelf {
		padding-top: 44px;
	}

	.category-shelf::before {
		height: 44px;
	}

	.gallery-container {
		padding: 8px 15px 48px;
	}

	.page-title {
		font-size: 1.75rem;
	}

	.tag-grid {
		grid-template-columns: repeat(2, 1fr);
		gap: 16px;
	}

	.tag-content-area {
		flex-direction: column;
		align-items: flex-start;
		gap: 4px;
		padding: 12px 14px 14px;
	}

	.tag-name {
		font-size: 1rem;
	}
}
</style>