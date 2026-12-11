import { createORPCErrorFromJson, ORPCError } from '@orpc/client';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ErrorState } from '@/components/ErrorState';
import { extractOrpcErrorCode, resolveOrpcErrorMessage } from '@/lib/orpc/error';
import { APP_ERROR_MESSAGES } from '@moelian/contracts/common';
import { sanitizeErrorMessage } from '@moelian/upload-engine/client';

const POSTGRES_DETAIL_RE = /postgres/;

describe('lib/orpc/error', () => {
  afterEach(() => {
    cleanup();
  });

  it('extractOrpcErrorCode 仅提取 ORPCError 的字符串错误码', () => {
    expect(extractOrpcErrorCode(new ORPCError('TAG_NOT_FOUND'))).toBe('TAG_NOT_FOUND');
    expect(extractOrpcErrorCode(new Error('plain'))).toBeUndefined();
    expect(extractOrpcErrorCode({ code: 'NOT_ORPC' })).toBeUndefined();
    expect(extractOrpcErrorCode(null)).toBeUndefined();
  });

  it('已定义契约错误优先保留服务端场景化中文文案，并在自动裸码/英文标题时回落 APP_ERROR_MESSAGES', () => {
    const customDefined = createORPCErrorFromJson({
      defined: true,
      code: 'UPLOAD_STATE_CONFLICT',
      message: '目标章节内容已被其他操作更新，请刷新后重试',
      data: undefined,
    });
    expect(resolveOrpcErrorMessage(customDefined, '操作失败')).toBe(
      '目标章节内容已被其他操作更新，请刷新后重试',
    );

    const bareCodeDefined = createORPCErrorFromJson({
      defined: true,
      code: 'UPLOAD_STATE_CONFLICT',
      message: 'UPLOAD_STATE_CONFLICT',
      data: undefined,
    });
    expect(resolveOrpcErrorMessage(bareCodeDefined, '操作失败')).toBe(
      APP_ERROR_MESSAGES.UPLOAD_STATE_CONFLICT,
    );

    const titleCaseDefined = createORPCErrorFromJson({
      defined: true,
      code: 'UPLOAD_STATE_CONFLICT',
      message: 'Upload state conflict',
      data: undefined,
    });
    expect(resolveOrpcErrorMessage(titleCaseDefined, '操作失败')).toBe(
      APP_ERROR_MESSAGES.UPLOAD_STATE_CONFLICT,
    );

    const blankDefined = createORPCErrorFromJson({
      defined: true,
      code: 'WORK_NO_PUBLISHED_CHAPTERS',
      message: '   ',
      data: undefined,
    });
    expect(resolveOrpcErrorMessage(blankDefined, '操作失败')).toBe(
      APP_ERROR_MESSAGES.WORK_NO_PUBLISHED_CHAPTERS,
    );
  });

  it('严格执行 overrides 与 allowCodes 门控优先级', () => {
    const notReady = createORPCErrorFromJson({
      defined: true,
      code: 'RESOURCE_NOT_READY',
      message: '服务端通用文案',
      data: undefined,
    });
    expect(
      resolveOrpcErrorMessage(notReady, '操作失败', {
        overrides: { RESOURCE_NOT_READY: '该章节资源尚未就绪，暂无法执行此操作' },
      }),
    ).toBe('该章节资源尚未就绪，暂无法执行此操作');

    const badRequest = createORPCErrorFromJson({
      defined: true,
      code: 'BAD_REQUEST',
      message: '参数不合法',
      data: undefined,
    });
    expect(
      resolveOrpcErrorMessage(badRequest, '登录失败，请稍后重试', {
        allowCodes: ['INVALID_CREDENTIALS', 'ADMIN_DISABLED', 'TOO_MANY_REQUESTS'],
      }),
    ).toBe('登录失败，请稍后重试');

    const disabled = createORPCErrorFromJson({
      defined: true,
      code: 'ADMIN_DISABLED',
      message: APP_ERROR_MESSAGES.ADMIN_DISABLED,
      data: undefined,
    });
    expect(
      resolveOrpcErrorMessage(disabled, '登录失败，请稍后重试', {
        allowCodes: ['INVALID_CREDENTIALS', 'ADMIN_DISABLED', 'TOO_MANY_REQUESTS'],
      }),
    ).toBe(APP_ERROR_MESSAGES.ADMIN_DISABLED);
  });

  it('未定义 ORPCError 绝不泄露原始消息：已知契约码回落默认中文，未知码与普通 Error 回落 fallback', () => {
    const validationBadRequest = new ORPCError('BAD_REQUEST', {
      message: 'Input validation failed: body.title too long',
    });
    expect(resolveOrpcErrorMessage(validationBadRequest, '提交失败')).toBe(
      APP_ERROR_MESSAGES.BAD_REQUEST,
    );

    const undefinedKnown = new ORPCError('RESOURCE_NOT_UPLOADED');
    expect(resolveOrpcErrorMessage(undefinedKnown, '上传失败')).toBe(
      APP_ERROR_MESSAGES.RESOURCE_NOT_UPLOADED,
    );

    const internalServer = new ORPCError('INTERNAL_SERVER_ERROR', {
      message: 'SELECT * FROM admin_users failed',
    });
    expect(resolveOrpcErrorMessage(internalServer, '操作失败')).toBe('操作失败');

    const rawError = new Error('raw database stack trace');
    expect(resolveOrpcErrorMessage(rawError, '操作失败')).toBe('操作失败');
  });

  it('支持通过 sanitize 回调对服务端已定义文案中的敏感链接脱敏', () => {
    const definedWithUrl = createORPCErrorFromJson({
      defined: true,
      code: 'UPLOAD_PRODUCT_INVALID',
      message: '校验 https://bucket.cos.ap-shanghai.myqcloud.com/a.webp?q-signature=secret 失败',
      data: undefined,
    });

    const resolved = resolveOrpcErrorMessage(definedWithUrl, '上传失败', {
      sanitize: sanitizeErrorMessage,
    });
    expect(resolved).toBe('校验 [已脱敏链接] 失败');
    expect(resolved).not.toContain('secret');
  });

  it('ErrorState 接入统一解析器：展示契约中文文案且拦截未定义 5xx 与原生异常细节', () => {
    const { rerender } = render(
      <ErrorState
        error={createORPCErrorFromJson({
          defined: true,
          code: 'FORBIDDEN',
          message: '无权查看此统计报表',
          data: undefined,
        })}
      />,
    );
    expect(screen.getByText('无权查看此统计报表')).toBeTruthy();

    rerender(
      <ErrorState
        error={new ORPCError('INTERNAL_SERVER_ERROR', { message: 'postgres connection refused' })}
      />,
    );
    expect(screen.getByText('请稍后重试')).toBeTruthy();
    expect(screen.queryByText(POSTGRES_DETAIL_RE)).toBeNull();

    rerender(<ErrorState error={new TypeError('Cannot read properties of undefined')} />);
    expect(screen.getByText('请稍后重试')).toBeTruthy();

    rerender(
      <ErrorState description="自定义可读说明" error={new Error('raw error should be ignored')} />,
    );
    expect(screen.getByText('自定义可读说明')).toBeTruthy();
  });
});
