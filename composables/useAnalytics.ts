// 前端埋点统一入口。新增事件在这里定义编码和字段，页面只在操作发生时调用。
import { uuidv7 } from 'uuidv7';
import {
	getReadingSession,
	type ReadingSession,
} from '~/utils/readingAnalytics';
import type {
	CustomAnalyticsEventRequest,
	WorkVisitRequest,
} from '#shared/dto/web/workVisit';

type AnalyticsEventInput =
	| Omit<WorkVisitRequest, 'visitId'>
	| Omit<CustomAnalyticsEventRequest, 'eventId'>;

/** 为每次上报生成事件 ID，便于日后查询时识别同一条上报。 */
async function reportAnalyticsEvent(input: AnalyticsEventInput) {
	if (import.meta.server) return;

	const id = uuidv7();
	const body =
		input.kind === 'custom'
			? { ...input, eventId: id }
			: { ...input, visitId: id };
	try {
		await $fetch('/api/web/work/visit', {
			method: 'POST',
			body,
			keepalive: true,
			retry: 0,
		});
	} catch {
		// 采集失败时，页面交互继续运行。
	}
}

/** 详情加载成功且数据匹配当前路由时记录一次访问，刷新或重新进入会另记一次。 */
export function useWorkDetailAnalytics(
	getLoadedId: () => number | undefined,
	getProperties?: () => WorkVisitRequest['properties'],
) {
	const route = useRoute();

	onMounted(() => {
		let reported = false;
		watch(
			[() => route.path, getLoadedId],
			([path, id], previous) => {
				if (path !== previous?.[0]) reported = false;
				if (reported || !id || id !== Number(route.params.id)) return;
				reported = true;

				void reportAnalyticsEvent({
					kind: 'detail',
					id,
					properties: getProperties?.(),
				});
			},
			{ immediate: true, flush: 'post' },
		);
	});
}

type LoadedChapter = { chapterId: number; workId: number };

/**
 * 章节加载成功后记录进入事件。尝试 ID 关联本次进入与读完，
 * 会话 ID 关联同一标签页内连续打开的章节。
 */
export function useChapterAnalytics(
	getLoadedChapter: () => LoadedChapter | undefined,
) {
	const route = useRoute();
	// 同一标签页切章会重新创建页面组件，会话状态需要跨页面保留。
	const session = useState<ReadingSession | null>(
		'analytics:reading-session',
		() => null,
	);
	let attempt:
		| { chapterId: number; readingAttemptId: string; readingSessionId: string }
		| undefined;
	let completed = false;

	function startAttempt() {
		const chapter = getLoadedChapter();
		if (!chapter || chapter.chapterId !== Number(route.params.id)) return;
		if (attempt) return attempt;

		const current = getReadingSession(session.value, chapter.workId);
		session.value = current;
		attempt = {
			chapterId: chapter.chapterId,
			readingAttemptId: uuidv7(),
			readingSessionId: current.id,
		};
		void reportAnalyticsEvent({
			kind: 'chapter',
			id: attempt.chapterId,
			readingAttemptId: attempt.readingAttemptId,
			readingSessionId: attempt.readingSessionId,
		});
		return attempt;
	}

	onMounted(() => {
		watch(getLoadedChapter, startAttempt, { immediate: true, flush: 'post' });
	});

	/** 更新会话活动时间，首次到达阅读器判定的章节末尾时记录读完。 */
	function recordProgress(atEnd: boolean) {
		if (!import.meta.client) return;
		const current = startAttempt();
		if (!current) return;
		if (session.value?.id === current.readingSessionId) {
			session.value.lastActivityAt = Date.now();
		}
		if (!atEnd || completed) return;

		completed = true;
		void reportAnalyticsEvent({
			kind: 'chapter_complete',
			id: current.chapterId,
			readingAttemptId: current.readingAttemptId,
			readingSessionId: current.readingSessionId,
		});
	}

	return { recordProgress };
}

/** 点击作品分享入口时记录，从阅读器点击时附上所在章节。 */
export function trackWorkShare(workId: number, chapterId?: number) {
	void reportAnalyticsEvent({
		kind: 'custom',
		eventCode: 'moelian.work_share_click',
		properties: chapterId === undefined ? { workId } : { workId, chapterId },
	});
}

/** 点击小说选段分享时记录作品和章节 ID。采集内容仅限这两个 ID。 */
export function trackNovelQuoteShare(workId: number, chapterId: number) {
	void reportAnalyticsEvent({
		kind: 'custom',
		eventCode: 'moelian.novel_quote_share_click',
		properties: { workId, chapterId },
	});
}
