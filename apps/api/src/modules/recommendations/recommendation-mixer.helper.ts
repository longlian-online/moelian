import type { RecallSource } from '@moelian/contracts/common';

import type { MixSlotResult, RecallCandidate } from './recommendations.constants.ts';

/** 单条通道配比项（用于平滑加权轮询生成穿插槽位）。 */
export interface ChannelMixEntry {
  source: RecallSource;
  weight: number;
}

export interface MixCandidatesInput {
  limit: number;
  channelWeights: Array<ChannelMixEntry>;
  candidateMap: Map<RecallSource, Array<RecallCandidate>>;
  fallbackSource: RecallSource;
}

/** 初次混排输出：missingFallbackSlots 记录兜底预捞池耗尽后的剩余空位，供二次补拉填充。 */
export interface MixCandidatesOutput {
  items: Array<MixSlotResult>;
  missingFallbackSlots: Array<{ index: number; intendedSource: RecallSource }>;
  selectedIds: Set<number>;
}

/** 平滑加权轮询生成均匀穿插的通道槽位序列，天然支持任意数量通道配比。 */
export const buildInterleavedSlots = (
  channelWeights: Array<ChannelMixEntry>,
  limit: number,
): Array<RecallSource> => {
  const active = channelWeights.filter((entry) => entry.weight > 0);
  if (active.length === 0 || limit <= 0) {
    return [];
  }

  const totalWeight = active.reduce((sum, entry) => sum + entry.weight, 0);
  const currentWeights = active.map(() => 0);
  const slots: Array<RecallSource> = [];

  for (let i = 0; i < limit; i += 1) {
    let bestIndex = 0;
    let bestWeight = Number.NEGATIVE_INFINITY;

    // Nginx 平滑加权轮询：每轮累加权重并选中最大值，随后扣除总权重以保证分布均匀。
    for (let j = 0; j < active.length; j += 1) {
      const entry = active[j];
      const current = currentWeights[j];
      if (!entry || current === undefined) continue;

      const updated = current + entry.weight;
      currentWeights[j] = updated;
      if (updated > bestWeight) {
        bestWeight = updated;
        bestIndex = j;
      }
    }

    const picked = active[bestIndex];
    const pickedWeight = currentWeights[bestIndex];
    if (!picked || pickedWeight === undefined) break;

    currentWeights[bestIndex] = pickedWeight - totalWeight;
    slots.push(picked.source);
  }

  return slots;
};

/** 从通道候选队列中顺位弹出下一条尚未出现在已选集合中的作品，实现跨路去重。 */
const popNextUnique = (
  queue: Array<RecallCandidate> | undefined,
  cursor: { index: number },
  selectedIds: ReadonlySet<number>,
): RecallCandidate | null => {
  if (!queue) return null;
  while (cursor.index < queue.length) {
    const candidate = queue[cursor.index];
    cursor.index += 1;
    if (candidate && !selectedIds.has(candidate.workId)) {
      return candidate;
    }
  }
  return null;
};

/** 按槽位穿插混排、跨路去重，并将空缺槽位优先用兜底通道候选池填补。 */
export const mixCandidates = (input: MixCandidatesInput): MixCandidatesOutput => {
  const slots = buildInterleavedSlots(input.channelWeights, input.limit);
  const cursors = new Map<RecallSource, { index: number }>();
  const getCursor = (source: RecallSource): { index: number } => {
    let cursor = cursors.get(source);
    if (!cursor) {
      cursor = { index: 0 };
      cursors.set(source, cursor);
    }
    return cursor;
  };

  const selectedIds = new Set<number>();
  const resultSlots: Array<MixSlotResult | null> = slots.map(() => null);
  const pendingFallbackSlots: Array<{ index: number; intendedSource: RecallSource }> = [];

  // 第一轮：优先按槽位原定通道填充，无可用候选的槽位暂存至待兜底列表。
  for (let i = 0; i < slots.length; i += 1) {
    const intendedSource = slots[i];
    if (!intendedSource) continue;

    const candidate = popNextUnique(
      input.candidateMap.get(intendedSource),
      getCursor(intendedSource),
      selectedIds,
    );
    if (candidate) {
      selectedIds.add(candidate.workId);
      resultSlots[i] = {
        position: i + 1,
        workId: candidate.workId,
        recallSource: candidate.source,
        intendedSource,
        isFallback: false,
        score: candidate.score ?? null,
      };
    } else {
      pendingFallbackSlots.push({ index: i, intendedSource });
    }
  }

  const missingFallbackSlots: Array<{ index: number; intendedSource: RecallSource }> = [];
  const fallbackQueue = input.candidateMap.get(input.fallbackSource);
  const fallbackCursor = getCursor(input.fallbackSource);

  // 第二轮：用兜底通道初次预捞池填补空缺，仍不足的槽位交由上层触发 recallFallback。
  for (const slot of pendingFallbackSlots) {
    const candidate = popNextUnique(fallbackQueue, fallbackCursor, selectedIds);
    if (candidate) {
      selectedIds.add(candidate.workId);
      resultSlots[slot.index] = {
        position: slot.index + 1,
        workId: candidate.workId,
        recallSource: candidate.source,
        intendedSource: slot.intendedSource,
        isFallback: slot.intendedSource !== input.fallbackSource,
        score: candidate.score ?? null,
      };
    } else {
      missingFallbackSlots.push(slot);
    }
  }

  const items = resultSlots.filter((item): item is MixSlotResult => item !== null);
  return { items, missingFallbackSlots, selectedIds };
};

/** 将二次兜底拉回的候选填入剩余空缺槽位并重新规整 position 顺位。 */
export const applyFallbackFill = (
  mixed: MixCandidatesOutput,
  extraFallbackCandidates: Array<RecallCandidate>,
  fallbackSource: RecallSource,
): Array<MixSlotResult> => {
  if (mixed.missingFallbackSlots.length === 0 || extraFallbackCandidates.length === 0) {
    return mixed.items.map((item, idx) => ({
      position: idx + 1,
      workId: item.workId,
      recallSource: item.recallSource,
      intendedSource: item.intendedSource,
      isFallback: item.isFallback,
      score: item.score,
    }));
  }

  const byPosition = new Map<number, MixSlotResult>();
  for (const item of mixed.items) {
    byPosition.set(item.position - 1, item);
  }

  let extraIdx = 0;
  for (const slot of mixed.missingFallbackSlots) {
    while (extraIdx < extraFallbackCandidates.length) {
      const candidate = extraFallbackCandidates[extraIdx];
      extraIdx += 1;
      if (!candidate || mixed.selectedIds.has(candidate.workId)) continue;

      mixed.selectedIds.add(candidate.workId);
      byPosition.set(slot.index, {
        position: slot.index + 1,
        workId: candidate.workId,
        recallSource: candidate.source,
        intendedSource: slot.intendedSource,
        isFallback: slot.intendedSource !== fallbackSource,
        score: candidate.score ?? null,
      });
      break;
    }
  }

  return [...byPosition.entries()]
    .toSorted(([a], [b]) => a - b)
    .map(([, item], idx) => ({
      position: idx + 1,
      workId: item.workId,
      recallSource: item.recallSource,
      intendedSource: item.intendedSource,
      isFallback: item.isFallback,
      score: item.score,
    }));
};
