import type { WorkVisitRequest } from '#shared/dto/web/workVisit';

export async function insertWorkVisit(visit: WorkVisitRequest, day: string) {
	const isDetail = visit.kind === 'detail';
	// 只有首次收到的访问才参与累加，避免并发或跨日重试重复计数。
	await useDB().$executeRaw`
		WITH target AS (
			SELECT w.id
			FROM "Work" w
			WHERE w.status = 'Enable' AND w.deleted_at IS NULL
				AND w.id = CASE WHEN ${isDetail} THEN ${visit.id} ELSE (
					SELECT c.work_id FROM "Chapter" c
					WHERE c.id = ${visit.id} AND c.status = 'Enable' AND c.deleted_at IS NULL
				) END
		), receipt AS (
			INSERT INTO "WorkVisitReceipt" ("visit_id")
			SELECT ${visit.visitId}::uuid FROM target
			ON CONFLICT ("visit_id") DO NOTHING
			RETURNING "visit_id"
		)
		INSERT INTO "WorkVisitDaily" ("work_id", "day", "detail_count", "chapter_count")
		SELECT target.id, ${day}::date, ${isDetail ? 1 : 0}, ${isDetail ? 0 : 1}
		FROM target CROSS JOIN receipt
		ON CONFLICT ("work_id", "day") DO UPDATE SET
			"detail_count" = "WorkVisitDaily"."detail_count" + EXCLUDED."detail_count",
			"chapter_count" = "WorkVisitDaily"."chapter_count" + EXCLUDED."chapter_count"
	`;
}

export async function deleteWorkVisitReceiptsBefore(cutoff: Date) {
	const { count } = await useDB().workVisitReceipt.deleteMany({
		where: { received_at: { lt: cutoff } },
	});
	return count;
}
