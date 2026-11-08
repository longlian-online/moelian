import type {
	CustomAnalyticsEventRequest,
	WorkVisitRequest,
} from '#shared/dto/web/workVisit';

export async function insertWorkVisit(
	visit: WorkVisitRequest,
	receivedAt: Date,
) {
	const isDetail = visit.kind === 'detail';
	const eventType = {
		detail: 'work_detail_view',
		chapter: 'chapter_view',
		chapter_complete: 'chapter_complete',
	}[visit.kind];
	const chapterId = isDetail ? null : visit.id;
	const properties = JSON.stringify(visit.properties ?? {});

	await useDB().$executeRaw`
		INSERT INTO "AnalyticsEvent" ("event_id", "event_type", "work_id", "chapter_id", "reading_attempt_id", "reading_session_id", "received_at", "properties")
		SELECT ${visit.visitId}::uuid, ${eventType}, w.id, ${chapterId}::integer,
			${visit.readingAttemptId ?? null}::uuid, ${visit.readingSessionId ?? null}::uuid, ${receivedAt}, ${properties}::jsonb
		FROM "Work" w
		WHERE w.status = 'Enable' AND w.deleted_at IS NULL
			AND w.id = CASE WHEN ${isDetail} THEN ${visit.id} ELSE (
				SELECT c.work_id FROM "Chapter" c
				WHERE c.id = ${visit.id} AND c.status = 'Enable' AND c.deleted_at IS NULL
			) END
	`;
}

export async function insertCustomEvent(
	event: CustomAnalyticsEventRequest,
	receivedAt: Date,
) {
	await useDB().analyticsEvent.create({
		data: {
			event_id: event.eventId,
			event_type: event.eventCode,
			received_at: receivedAt,
			properties: event.properties ?? {},
		},
	});
}
