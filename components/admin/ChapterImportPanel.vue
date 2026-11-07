<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { fitPreviewImage } from '~/utils/upload/preview';
import { summarizeUpload } from '~/utils/upload/summary';
import { moveUploadItem } from '~/utils/upload/order';
import { findNovelImage, type NovelIndexItem } from '~/utils/upload/novel';
import { NovelIndexSchema } from '~/shared/dto/admin/upload';
import type {
	ImportContentType,
	ImportSource,
	PreparedImportChapter,
	ProcessedImportFile,
} from '~/shared/types/upload-worker';
import {
	readDroppedFiles,
	uploadFileName,
	acceptsUploadFile,
} from '~/utils/upload/drop';
import { useChapterImport } from '~/composables/useChapterImport';
const { $tip } = useNuxtApp();
const emit = defineEmits<{ completed: [] }>();
const props = defineProps<{
	workId: number;
	contentType: ImportContentType;
	targetChapter?: { id: number; title: string };
}>();
const importer = useChapterImport(
	props.workId,
	props.contentType,
	props.targetChapter,
);
const {
	chapters,
	busy,
	phase,
	error,
	progress,
	total,
	recovery,
	locked,
	canUpload,
	completedCount,
	uploadedCount,
	outputCount,
	fileStates,
} = importer;
const selected = ref<ImportSource[]>([]),
	fileInput = ref<HTMLInputElement | null>(null),
	folderInput = ref<HTMLInputElement | null>(null);
const dragging = ref(false),
	readingDrop = ref(false),
	page = ref(1),
	preview = ref<number | null>(null);
const novelPreview = ref<PreparedImportChapter | null>(null);
const novelContent = ref<NovelIndexItem[]>([]);
const zoom = ref(1),
	rotation = ref(0);
const draggedIndex = ref<number | null>(null),
	dropIndex = ref<number | null>(null);
const activeImage = computed(() =>
	preview.value === null ? null : chapters.value[0]?.files[preview.value],
);
const previewArea = ref<HTMLElement | null>(null);
const imageSize = ref({ width: 1, height: 1 });
const areaSize = ref({ width: 600, height: 600 });
let previewObserver: ResizeObserver | undefined;
watch(previewArea, (element) => {
	previewObserver?.disconnect();
	if (!element) return;
	previewObserver = new ResizeObserver(([entry]) => {
		areaSize.value = {
			width: entry.contentRect.width,
			height: entry.contentRect.height,
		};
	});
	previewObserver.observe(element);
});
onBeforeUnmount(() => previewObserver?.disconnect());
const previewImageStyle = computed(() => {
	const size = fitPreviewImage(
		imageSize.value.width,
		imageSize.value.height,
		areaSize.value.width,
		areaSize.value.height,
		rotation.value,
	);
	return {
		width: `${size.width * zoom.value}px`,
		height: `${size.height * zoom.value}px`,
		transform: `rotate(${rotation.value}deg)`,
	};
});
function imageLoaded(event: Event) {
	if (event.target instanceof HTMLImageElement)
		imageSize.value = {
			width: event.target.naturalWidth,
			height: event.target.naturalHeight,
		};
}
function openImage(index: number) {
	preview.value = index;
	zoom.value = 1;
	rotation.value = 0;
}
function startDrag(event: DragEvent, index: number) {
	if (busy.value || locked.value || !event.dataTransfer) {
		event.preventDefault();
		return;
	}
	draggedIndex.value = index;
	event.dataTransfer.effectAllowed = 'move';
	event.dataTransfer.setData('text/plain', String(index));
}
function endDrag() {
	draggedIndex.value = null;
	dropIndex.value = null;
}
function reorder(index: number) {
	if (!busy.value && !locked.value && draggedIndex.value !== null) {
		if (isManga.value && chapters.value[0])
			moveUploadItem(chapters.value[0].files, draggedIndex.value, index);
		else moveUploadItem(chapters.value, draggedIndex.value, index);
	}
	endDrag();
}
async function openNovel(chapter: PreparedImportChapter) {
	const file = chapter.files.find((file) => file.sourceName === 'index.json');
	if (!file) return;
	novelPreview.value = chapter;
	novelContent.value = [];
	try {
		const blocks = NovelIndexSchema.parse(JSON.parse(await file.blob.text()));
		if (novelPreview.value === chapter) novelContent.value = blocks;
	} catch {
		if (novelPreview.value === chapter) novelPreview.value = null;
		error.value = '无法预览正文，请重新处理该文档';
	}
}
function novelImage(name: string) {
	const file = findNovelImage(novelPreview.value?.files ?? [], name);
	return file ? imageUrl(file) : '';
}
const previews = new Map<Blob, string>();
const isManga = computed(() => props.contentType === 'Manga');
const accept = computed(() =>
	isManga.value ? '.png,.jpg,.jpeg,.webp,.bmp,.avif' : '.docx',
);
const processingFailed = computed(() =>
	chapters.value.some((c) => c.error || c.files.some((f) => f.error)),
);
const visibleImages = computed(
	() =>
		chapters.value[0]?.files.slice((page.value - 1) * 24, page.value * 24) ??
		[],
);
const imagePages = computed(() =>
	Math.ceil((chapters.value[0]?.files.length ?? 0) / 24),
);
const bytes = (n: number) =>
	n < 1024 * 1024
		? `${(n / 1024).toFixed(1)} KB`
		: `${(n / 1024 / 1024).toFixed(2)} MB`;
function imageUrl(file: ProcessedImportFile) {
	if (file.error) return '';
	let url = previews.get(file.blob);
	if (!url) {
		url = URL.createObjectURL(file.blob);
		previews.set(file.blob, url);
	}
	return url;
}
function revokePreviews() {
	for (const url of previews.values()) URL.revokeObjectURL(url);
	previews.clear();
	preview.value = null;
	novelPreview.value = null;
	novelContent.value = [];
}
onBeforeUnmount(revokePreviews);
const ignoredCount = ref(0);
function setSelection(files: ImportSource[]) {
	const accepted = files.filter((source) => {
		if (source.name.split('/').some((part) => part.startsWith('.')))
			return false;
		if (source.name.includes('/'))
			return acceptsUploadFile(source.name, props.contentType);
		return true;
	});
	ignoredCount.value = files.length - accepted.length;
	selected.value = accepted;
	error.value = '';
}
async function choose(event: Event) {
	const element = event.target;
	if (!(element instanceof HTMLInputElement)) return;
	setSelection(
		Array.from(element.files ?? [], (file) => ({
			name: file.webkitRelativePath || file.name,
			file,
		})),
	);
	element.value = '';
	await process();
}
function panelDragOver(event: DragEvent) {
	if (draggedIndex.value !== null || busy.value || readingDrop.value) return;
	if (event.dataTransfer?.types.includes('Files')) {
		dragging.value = true;
		event.dataTransfer.dropEffect = 'copy';
	}
}
function panelDragLeave(event: DragEvent) {
	if (
		!(event.relatedTarget instanceof Node) ||
		!(event.currentTarget instanceof Node) ||
		!event.currentTarget.contains(event.relatedTarget)
	)
		dragging.value = false;
}
function rowDrop(event: DragEvent, index: number) {
	if (draggedIndex.value !== null) {
		event.stopPropagation();
		reorder(index);
	}
}
async function drop(event: DragEvent) {
	dragging.value = false;
	if (draggedIndex.value !== null) {
		endDrag();
		return;
	}
	if (busy.value || readingDrop.value || !event.dataTransfer) return;
	readingDrop.value = true;
	try {
		setSelection(await readDroppedFiles(event.dataTransfer));
		await process();
	} catch {
		error.value = '无法读取拖入的文件夹，请使用选择文件夹按钮';
	} finally {
		readingDrop.value = false;
	}
}
async function process() {
	if (!selected.value.length) {
		error.value = '请选择文件';
		return;
	}
	const invalid = selected.value.find(
		(source) => !acceptsUploadFile(source.name, props.contentType),
	);
	if (invalid) {
		error.value = `不支持的文件：${uploadFileName(invalid.name)}`;
		return;
	}
	revokePreviews();
	page.value = 1;
	await importer.prepare(selected.value);
}
async function discard() {
	revokePreviews();
	selected.value = [];
	await importer.discard();
}
function removeChapter(index: number) {
	if (busy.value || locked.value) return;
	chapters.value.splice(index, 1);
}
function removeImage(chapter: PreparedImportChapter, index: number) {
	if (busy.value || locked.value) return;
	const removed = chapter.files.splice(index, 1)[0];
	if (removed) {
		const url = previews.get(removed.blob);
		if (url) URL.revokeObjectURL(url);
		previews.delete(removed.blob);
	}
}
function fileState(chapter: PreparedImportChapter, index: number) {
	const name = importer.filesFor(chapter)[index]?.name;
	return fileStates[`${chapter.clientId}:${name}`];
}
const expandedChapters = ref<string[]>([]);
function toggleChapterFiles(id: string) {
	expandedChapters.value = expandedChapters.value.includes(id)
		? expandedChapters.value.filter((item) => item !== id)
		: [...expandedChapters.value, id];
}
function chapterStatus(chapter: PreparedImportChapter) {
	return summarizeUpload(
		chapter.files.map((file, index) => ({
			size: file.blob.size,
			...fileState(chapter, index),
		})),
	);
}
watch(error, (message) => {
	if (message) $tip(message, { color: 'error', icon: 'mdi-alert-circle' });
});
let lastResult = '';
watch(
	[phase, busy],
	([message, working]) => {
		if (working || message === '等待选择文件') {
			lastResult = '';
			return;
		}
		if (error.value || message === lastResult) return;
		lastResult = message;
		const completed =
			completedCount.value > 0 &&
			completedCount.value === chapters.value.length;
		$tip(message, {
			color: completed ? 'success' : 'warning',
			icon: completed ? 'mdi-check' : 'mdi-alert-circle',
		});
	},
	{ flush: 'post' },
);
watch(
	[busy, completedCount],
	([working, count]) => {
		// 等上传流程完成清理后再通知父级，避免跳转卸载时中断批次收尾。
		if (
			!working &&
			!error.value &&
			count > 0 &&
			count === chapters.value.length
		)
			emit('completed');
	},
	{ flush: 'post' },
);
watch(
	() => chapters.value[0]?.files.length,
	() => {
		page.value = Math.min(page.value, Math.max(1, imagePages.value));
	},
);
</script>

<template>
	<section
		class="pa-4"
		@dragover.prevent="panelDragOver"
		@dragleave="panelDragLeave"
		@drop.prevent="drop"
	>
		<div class="d-flex align-center justify-space-between mb-4 ga-3 flex-wrap">
			<div>
				<h2 class="text-h6">上传{{ isManga ? '漫画' : '小说' }}</h2>
				<p class="text-body-2 text-medium-emphasis">
					{{
						isManga
							? '支持图片与文件夹 · WebP 质量 90'
							: '支持 DOCX 与文件夹 · 每个文件生成一个章节'
					}}
				</p>
			</div>
		</div>
		<v-alert v-if="recovery" type="warning" variant="tonal" class="mb-4">
			已保存{{
				recovery.batchId ? '上传批次' : '待确认批次'
			}}。重新选择原文件并处理后可继续；已成功文件会自动跳过。恢复期间标题与顺序保持原确认结果。
			<v-btn
				class="ml-2"
				size="small"
				variant="text"
				:disabled="busy"
				@click="discard"
				>放弃恢复</v-btn
			>
		</v-alert>
		<v-card
			variant="tonal"
			:color="dragging ? 'primary' : undefined"
			rounded="lg"
			class="drop-zone pa-6 text-center"
		>
			<v-icon size="28" color="primary">mdi-cloud-upload-outline</v-icon>
			<p class="my-3">
				{{ isManga ? '拖入图片或图片文件夹' : '拖入 DOCX 文件或文件夹' }}
			</p>
			<div class="d-flex flex-wrap justify-center ga-3">
				<v-btn
					variant="tonal"
					:disabled="busy || readingDrop"
					@click="fileInput?.click()"
					>选择{{ isManga ? '文件' : 'DOCX' }}</v-btn
				>
				<v-btn
					variant="outlined"
					:disabled="busy || readingDrop"
					@click="folderInput?.click()"
					>选择文件夹</v-btn
				>
				<v-btn
					variant="text"
					:disabled="
						busy || readingDrop || (!selected.length && !chapters.length)
					"
					@click="discard"
					>清空列表</v-btn
				>
			</div>
			<input
				ref="fileInput"
				type="file"
				:accept="accept"
				:multiple="isManga || !targetChapter"
				hidden
				aria-label="选择章节文件"
				@change="choose"
			/>
			<input
				ref="folderInput"
				type="file"
				webkitdirectory
				multiple
				hidden
				aria-label="选择章节文件夹"
				@change="choose"
			/>
			<p v-if="selected.length" class="mt-3 text-body-2">
				已选择 {{ selected.length }} 个文件 ·
				{{ bytes(selected.reduce((n, s) => n + s.file.size, 0)) }}
			</p>
			<p v-if="ignoredCount" class="mt-2 text-caption">
				已忽略 {{ ignoredCount }} 个隐藏文件或不支持的文件
			</p>
			<p v-if="readingDrop" class="mt-3">正在读取文件夹…</p>
		</v-card>
		<v-list
			v-if="selected.length && !chapters.length"
			class="source-list border rounded-lg mt-3"
			density="compact"
			aria-label="已选择的文件"
		>
			<v-list-item
				v-for="(source, index) in selected"
				:key="`${source.name}:${index}`"
				:title="uploadFileName(source.name)"
				:subtitle="bytes(source.file.size)"
				prepend-icon="mdi-file-outline"
			>
				<template #append
					><v-btn
						icon="mdi-close"
						variant="text"
						size="x-small"
						:aria-label="`移除 ${source.name}`"
						:disabled="busy || readingDrop"
						@click="selected.splice(index, 1)"
				/></template>
			</v-list-item>
		</v-list>

		<div class="d-flex flex-wrap ga-3 mt-4">
			<v-btn
				v-if="processingFailed"
				:disabled="busy"
				variant="outlined"
				@click="importer.retryProcessing"
				>重试处理失败项</v-btn
			>
			<v-btn
				v-if="busy"
				color="warning"
				variant="outlined"
				@click="importer.cancel"
				>取消</v-btn
			>
		</div>
		<p
			v-if="busy"
			class="my-3 text-body-2 text-medium-emphasis"
			aria-live="polite"
		>
			{{ phase }}
		</p>
		<v-progress-linear
			v-if="busy"
			:model-value="total ? (progress / total) * 100 : 0"
			:indeterminate="!total"
			color="primary"
			class="mb-4"
		/>
		<v-card v-if="chapters.length" class="mt-4">
			<v-card-title>文件列表</v-card-title>
			<v-card-subtitle class="text-wrap"
				>支持拖拽文件或文件夹上传，拖动列表行可调整顺序。</v-card-subtitle
			>
			<v-card-text>
				<template v-if="isManga && chapters[0]">
					<v-text-field
						v-model="chapters[0].title"
						label="章节标题"
						maxlength="128"
						counter
						:disabled="
							busy || locked || chapters[0].completed || !!targetChapter
						"
					/>
					<p v-if="chapters[0].uploadError" class="text-error text-body-2 mb-3">
						{{ chapters[0].uploadError }}
					</p>
					<TransitionGroup name="upload-order" tag="div" class="upload-list">
						<div
							v-for="(file, offset) in visibleImages"
							:key="`${file.sourceName}:${file.hash}`"
							class="upload-row"
							:draggable="!busy && !locked"
							@dragstart="startDrag($event, (page - 1) * 24 + offset)"
							@dragend="endDrag"
							:class="{
								'upload-row--target': dropIndex === (page - 1) * 24 + offset,
								'upload-row--moving': draggedIndex === (page - 1) * 24 + offset,
							}"
							@dragover.prevent="
								draggedIndex !== null && (dropIndex = (page - 1) * 24 + offset)
							"
							@drop.prevent="rowDrop($event, (page - 1) * 24 + offset)"
						>
							<span
								class="drag-handle"
								:draggable="!busy && !locked"
								:aria-disabled="busy || locked"
								title="拖动调整顺序"
								><v-icon>mdi-drag</v-icon></span
							>
							<span class="text-caption text-medium-emphasis row-number">{{
								(page - 1) * 24 + offset + 1
							}}</span>
							<button
								class="thumbnail"
								:disabled="!!file.error"
								:aria-label="`预览 ${uploadFileName(file.sourceName)}`"
								@click="openImage((page - 1) * 24 + offset)"
							>
								<v-img
									v-if="!file.error"
									:src="imageUrl(file)"
									:draggable="false"
									width="44"
									height="52"
									cover
								/><v-icon v-else color="error">mdi-image-broken</v-icon>
							</button>
							<div class="row-content">
								<button
									class="file-name text-body-2"
									:title="file.sourceName"
									:disabled="!!file.error"
									@click="openImage((page - 1) * 24 + offset)"
								>
									{{ uploadFileName(file.sourceName) }}
								</button>
								<p class="text-caption text-medium-emphasis">
									{{ bytes(file.blob.size) }}
								</p>
								<UploadFileStatus
									:state="
										fileState(chapters[0], (page - 1) * 24 + offset)?.state
									"
									:progress="
										fileState(chapters[0], (page - 1) * 24 + offset)?.progress
									"
									:error="
										fileState(chapters[0], (page - 1) * 24 + offset)?.error
									"
								/>
								<p v-if="file.error" class="text-caption text-error">
									{{ file.error }}
								</p>
							</div>
							<div class="row-actions">
								<v-btn
									size="small"
									variant="text"
									aria-label="向前移动图片"
									:disabled="busy || locked || (page - 1) * 24 + offset === 0"
									@click="
										importer.moveFile(chapters[0], (page - 1) * 24 + offset, -1)
									"
									stacked
									class="upload-action"
									><v-icon size="20">mdi-arrow-up</v-icon
									><span class="text-caption">上移</span></v-btn
								>
								<v-btn
									size="small"
									variant="text"
									aria-label="向后移动图片"
									:disabled="
										busy ||
										locked ||
										(page - 1) * 24 + offset === chapters[0].files.length - 1
									"
									@click="
										importer.moveFile(chapters[0], (page - 1) * 24 + offset, 1)
									"
									stacked
									class="upload-action"
									><v-icon size="20">mdi-arrow-down</v-icon
									><span class="text-caption">下移</span></v-btn
								>
								<v-btn
									size="small"
									variant="text"
									aria-label="移除图片"
									:disabled="busy || locked"
									@click="removeImage(chapters[0], (page - 1) * 24 + offset)"
									color="error"
									stacked
									class="upload-action"
									><v-icon size="20">mdi-delete-outline</v-icon
									><span class="text-caption">删除</span></v-btn
								>
							</div>
						</div>
					</TransitionGroup>
					<v-pagination
						v-if="imagePages > 1"
						v-model="page"
						:length="imagePages"
						:total-visible="5"
						class="my-3"
					/>
				</template>
				<TransitionGroup v-else name="upload-order" tag="div">
					<div
						v-for="(chapter, index) in chapters"
						:key="chapter.clientId"
						class="novel-upload-row"
						:draggable="!busy && !locked"
						@dragstart="startDrag($event, index)"
						@dragend="endDrag"
						:class="{
							'upload-row--target': dropIndex === index,
							'upload-row--moving': draggedIndex === index,
						}"
						@dragover.prevent="draggedIndex !== null && (dropIndex = index)"
						@drop.prevent="rowDrop($event, index)"
					>
						<div class="d-flex align-center ga-2 flex-wrap">
							<span class="drag-handle" title="拖动调整章节顺序"
								><v-icon>mdi-drag</v-icon></span
							>
							<span class="row-number text-caption text-medium-emphasis">{{
								index + 1
							}}</span>
							<v-icon color="primary" size="28">mdi-file-word-outline</v-icon>
							<div class="row-content novel-row-content">
								<v-text-field
									v-model="chapter.title"
									aria-label="章节标题"
									label="章节标题"
									variant="outlined"
									class="mb-1"
									:draggable="false"
									density="compact"
									hide-details
									maxlength="128"
									:disabled="
										busy || locked || chapter.completed || !!targetChapter
									"
									@dragstart.stop.prevent
								/>
								<p
									class="text-caption text-medium-emphasis"
									:title="chapter.sourceName"
								>
									{{ uploadFileName(chapter.sourceName) }} ·
									{{
										bytes(
											chapter.files.reduce(
												(sum, file) => sum + file.blob.size,
												0,
											),
										)
									}}
								</p>
								<UploadFileStatus
									v-bind="chapterStatus(chapter)"
									:error="chapter.error || chapter.uploadError"
								/>
							</div>
							<div class="row-actions">
								<v-btn
									v-if="chapter.files.length > 1"
									variant="text"
									size="small"
									aria-label="展开或收起文件明细"
									:aria-expanded="expandedChapters.includes(chapter.clientId)"
									@click="toggleChapterFiles(chapter.clientId)"
									stacked
									class="upload-action"
									><v-icon
										:icon="
											expandedChapters.includes(chapter.clientId)
												? 'mdi-chevron-up'
												: 'mdi-chevron-down'
										"
										size="20"
									/><span class="text-caption">{{
										expandedChapters.includes(chapter.clientId)
											? '收起'
											: '明细'
									}}</span></v-btn
								>
								<v-btn
									variant="text"
									size="small"
									aria-label="预览正文"
									:disabled="!!chapter.error || !chapter.files.length"
									@click="openNovel(chapter)"
									stacked
									class="upload-action"
									><v-icon size="20">mdi-eye-outline</v-icon
									><span class="text-caption">预览</span></v-btn
								>
								<v-btn
									variant="text"
									size="small"
									aria-label="上移章节"
									:disabled="busy || locked || index === 0"
									@click="importer.moveChapter(index, -1)"
									stacked
									class="upload-action"
									><v-icon size="20">mdi-arrow-up</v-icon
									><span class="text-caption">上移</span></v-btn
								>
								<v-btn
									variant="text"
									size="small"
									aria-label="下移章节"
									:disabled="busy || locked || index === chapters.length - 1"
									@click="importer.moveChapter(index, 1)"
									stacked
									class="upload-action"
									><v-icon size="20">mdi-arrow-down</v-icon
									><span class="text-caption">下移</span></v-btn
								>
								<v-btn
									variant="text"
									size="small"
									aria-label="移除章节"
									:disabled="busy || locked"
									@click="removeChapter(index)"
									color="error"
									stacked
									class="upload-action"
									><v-icon size="20">mdi-delete-outline</v-icon
									><span class="text-caption">删除</span></v-btn
								>
							</div>
						</div>
						<v-expand-transition>
							<div
								v-if="
									chapter.files.length > 1 &&
									expandedChapters.includes(chapter.clientId)
								"
								class="novel-file-details"
							>
								<div
									v-for="(file, fileIndex) in chapter.files"
									:key="file.sourceName"
									class="py-2"
								>
									<p class="text-caption">
										{{
											file.sourceName === 'index.json'
												? '正文'
												: uploadFileName(file.sourceName)
										}}
										· {{ bytes(file.blob.size) }}
									</p>
									<UploadFileStatus
										:state="fileState(chapter, fileIndex)?.state"
										:progress="fileState(chapter, fileIndex)?.progress"
										:error="fileState(chapter, fileIndex)?.error"
									/>
								</div>
							</div>
						</v-expand-transition>
						<p
							v-if="
								(chapter.error || chapter.uploadError) &&
								chapterStatus(chapter).state !== 'Failed'
							"
							class="text-error text-caption mt-1"
						>
							{{ chapter.error || chapter.uploadError }}
						</p>
					</div>
				</TransitionGroup>
			</v-card-text>
			<v-divider />
			<v-card-actions class="upload-footer pa-4 ga-3">
				<p class="text-body-2 text-medium-emphasis">
					{{ chapters.length }} 个章节 · {{ outputCount }} 个输出文件 · 已上传
					{{ uploadedCount }} 个 · 已确认 {{ completedCount }} 个章节
				</p>
				<v-spacer />
				<v-btn
					color="primary"
					variant="flat"
					size="large"
					:disabled="busy || !canUpload || completedCount === chapters.length"
					@click="importer.upload"
					>{{ recovery ? '重试上传 / 继续确认' : '确认顺序并上传' }}</v-btn
				>
			</v-card-actions>
			<v-card-text class="pt-0 text-caption text-medium-emphasis"
				>只有全部文件通过服务端校验，章节才可发布。关闭或刷新页面后，需要重新选择原文件恢复。单章节最多1000个输出文件。</v-card-text
			>
		</v-card>
		<v-dialog
			:model-value="preview !== null"
			max-width="1200"
			@update:model-value="preview = null"
		>
			<v-card>
				<div
					class="preview-toolbar d-flex align-center flex-wrap ga-1 pa-2 border-b"
				>
					<span class="text-body-2 row-content text-truncate px-2"
						>{{ uploadFileName(activeImage?.sourceName ?? '') }} ·
						{{ (preview ?? 0) + 1 }} / {{ chapters[0]?.files.length }}</span
					>
					<v-btn
						icon="mdi-minus"
						variant="text"
						size="small"
						aria-label="缩小"
						:disabled="zoom <= 0.25"
						@click="zoom = Math.max(0.25, zoom - 0.25)"
					/>
					<v-btn
						variant="text"
						size="small"
						@click="
							zoom = 1;
							rotation = 0;
						"
						>{{ Math.round(zoom * 100) }}%</v-btn
					>
					<v-btn
						icon="mdi-plus"
						variant="text"
						size="small"
						aria-label="放大"
						:disabled="zoom >= 4"
						@click="zoom = Math.min(4, zoom + 0.25)"
					/>
					<v-btn
						icon="mdi-rotate-right"
						variant="text"
						size="small"
						aria-label="旋转"
						@click="rotation = (rotation + 90) % 360"
					/>
					<v-btn
						icon="mdi-close"
						variant="text"
						size="small"
						aria-label="关闭预览"
						@click="preview = null"
					/>
				</div>
				<div class="preview-layout">
					<v-btn
						class="preview-arrow"
						icon="mdi-chevron-left"
						variant="text"
						aria-label="上一张"
						:disabled="preview === 0"
						@click="openImage((preview ?? 0) - 1)"
					/>
					<div ref="previewArea" class="image-preview">
						<img
							v-if="activeImage && !activeImage.error"
							:key="imageUrl(activeImage)"
							:src="imageUrl(activeImage)"
							:alt="activeImage.sourceName"
							:style="previewImageStyle"
							@load="imageLoaded"
						/>
						<p v-else class="pa-6 text-error">当前图片处理失败，无法预览</p>
					</div>
					<v-btn
						class="preview-arrow"
						icon="mdi-chevron-right"
						variant="text"
						aria-label="下一张"
						:disabled="preview === (chapters[0]?.files.length ?? 0) - 1"
						@click="openImage((preview ?? 0) + 1)"
					/>
				</div>
			</v-card>
		</v-dialog>
		<v-dialog
			:model-value="novelPreview !== null"
			max-width="900"
			scrollable
			@update:model-value="novelPreview = null"
		>
			<v-card>
				<v-card-title class="d-flex align-center"
					><span class="text-truncate">{{ novelPreview?.title }}</span
					><v-spacer /><v-btn
						icon="mdi-close"
						variant="text"
						aria-label="关闭正文预览"
						@click="novelPreview = null"
				/></v-card-title>
				<v-divider />
				<v-card-text class="novel-preview">
					<template v-for="(item, index) in novelContent" :key="index">
						<p v-if="item.type === 'text'">{{ item.content }}</p>
						<img v-else :src="novelImage(item.url)" alt="章节插图" />
					</template>
				</v-card-text>
			</v-card>
		</v-dialog>
	</section>
</template>
<style scoped>
.novel-upload-row {
	padding: 12px 0;
}
.novel-upload-row + .novel-upload-row {
	border-top: thin solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.novel-row-content {
	min-width: 180px;
}
.novel-file-details {
	padding: 8px 12px 0 76px;
}

.drop-zone {
	border: 2px dashed rgba(var(--v-theme-primary), 0.45);
}

.chapter-title {
	min-width: 160px;
	flex: 1;
}

.source-list {
	max-height: 240px;
	overflow-y: auto;
}
.upload-row {
	display: flex;
	align-items: center;
	gap: 12px;
	padding: 10px 12px;
}
.upload-row + .upload-row {
	border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
.upload-row--target {
	box-shadow: inset 0 3px rgb(var(--v-theme-primary));
	background: rgba(var(--v-theme-primary), 0.06);
}
.drag-handle {
	cursor: grab;
	color: rgb(var(--v-theme-on-surface-variant));
	padding: 8px 0;
}
.drag-handle[aria-disabled='true'] {
	cursor: default;
	opacity: 0.35;
}
.row-number {
	min-width: 24px;
	text-align: center;
}
.row-content {
	flex: 1;
	min-width: 0;
}
.file-name {
	text-align: left;
	overflow-wrap: anywhere;
}
.thumbnail {
	flex-shrink: 0;
	border-radius: 4px;
	overflow: hidden;
}
.row-actions {
	display: flex;
	flex-shrink: 0;
}
.preview-layout {
	display: flex;
	align-items: center;
	gap: 4px;
	padding: 8px 4px;
}
.preview-arrow {
	flex-shrink: 0;
}
.image-preview {
	height: 75vh;
	flex: 1;
	min-width: 0;
	overflow: auto;
	display: grid;
	place-items: center;
}
.image-preview img {
	display: block;
	max-width: none;
	object-fit: contain;
}
.novel-preview {
	max-height: 75vh;
	font-size: 17px;
	line-height: 1.9;
}
.novel-preview p {
	white-space: pre-wrap;
	margin-bottom: 1em;
}
.novel-preview img {
	display: block;
	max-width: 100%;
	margin: 16px auto;
}
@media (max-width: 600px) {
	.upload-row {
		gap: 6px;
		padding: 8px 4px;
		flex-wrap: wrap;
	}
	.row-actions {
		margin-left: auto;
	}
	.row-content {
		min-width: 100px;
	}
}

:is(.upload-row, .novel-upload-row)[draggable='true'] {
	cursor: grab;
}
:is(.upload-row, .novel-upload-row)[draggable='true']:active {
	cursor: grabbing;
}
:is(.upload-row, .novel-upload-row)[draggable='true']:hover:not(
		.upload-row--target
	) {
	background: rgba(var(--v-theme-on-surface), var(--v-hover-opacity, 0.04));
}
:is(.upload-row, .novel-upload-row)[draggable='true']:hover .drag-handle {
	color: rgb(var(--v-theme-primary));
}
.novel-upload-row :deep(input) {
	cursor: text;
}
:is(.upload-row, .novel-upload-row)[draggable='false'] .drag-handle {
	cursor: default;
	opacity: 0.35;
}
.row-actions .upload-action {
	min-width: 44px;
	width: auto;
	height: 52px;
	padding-inline: 8px;
}

.upload-order-move {
	transition: transform 180ms ease;
}
.upload-row--moving {
	opacity: 0.5;
}
@media (prefers-reduced-motion: reduce) {
	.upload-order-move {
		transition: none;
	}
}

.upload-footer {
	flex-wrap: wrap;
}
@media (max-width: 600px) {
	.upload-footer > p {
		flex-basis: 100%;
	}
}
</style>
