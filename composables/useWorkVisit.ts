import { uuidv7 } from 'uuidv7';
import type { WorkVisitRequest } from '#shared/dto/web/workVisit';

export function useWorkVisit(
	kind: WorkVisitRequest['kind'],
	getLoadedId: () => number | undefined,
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

				void $fetch('/api/web/work/visit', {
					method: 'POST',
					body: {
						kind,
						id,
						visitId: uuidv7(),
					} satisfies WorkVisitRequest,
					keepalive: true,
					retry: 0,
				}).catch(() => {
					// 统计接口不可用时，阅读照常进行。
				});
			},
			{ immediate: true, flush: 'post' },
		);
	});
}
