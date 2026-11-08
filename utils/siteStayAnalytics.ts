/** 将可见停留拆成不重叠的区间，方便后续直接按访问 ID 求和。 */
export function createSiteStayTimer(
	report: (durationMs: number) => void,
	now: () => number,
) {
	let startedAt: number | undefined;

	function checkpoint() {
		if (startedAt === undefined) return;
		const endedAt = now();
		const durationMs = Math.floor(endedAt - startedAt);
		if (durationMs < 1) return;
		startedAt = endedAt;
		report(durationMs);
	}

	return {
		resume() {
			startedAt ??= now();
		},
		checkpoint,
		pause() {
			checkpoint();
			startedAt = undefined;
		},
	};
}
