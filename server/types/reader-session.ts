import type { ReaderSessionRes } from '#shared/dto/session';

// 仅供服务端建立会话；版本放入 Cookie 的 secure 数据，不作为登录响应返回。
export type ReaderSessionData = ReaderSessionRes & { sessionVersion: number };
