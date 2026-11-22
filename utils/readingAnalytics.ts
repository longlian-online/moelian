import { uuidv7 } from 'uuidv7';

export interface ReadingSession {
  id: string;
  workId: number;
  lastActivityAt: number;
}

const idleTimeoutMs = 30 * 60 * 1000;

/** 同一作品在 30 分钟内有阅读活动时续接会话，换作品或超时则开启新会话。 */
export function getReadingSession(
  previous: ReadingSession | null,
  workId: number,
  now = Date.now(),
): ReadingSession {
  const canContinue = previous?.workId === workId && now - previous.lastActivityAt < idleTimeoutMs;
  return {
    id: canContinue ? previous.id : uuidv7(),
    workId,
    lastActivityAt: now,
  };
}

/** 双页模式传入画面的起始页，下一个页码也属于当前画面。 */
export function isMangaChapterEnd(pageIndex: number, totalPages: number, doublePage: boolean) {
  return totalPages > 0 && pageIndex + (doublePage ? 1 : 0) >= totalPages - 1;
}
