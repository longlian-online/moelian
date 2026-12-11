import { Injectable } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { NodeRequest } from '@nestjs/platform-node';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import type { ReaderProfile } from '@moelian/contracts/reader';

import { assertReaderOrigin, readerCookieOptions } from './reader-http.helper.ts';
import { READER_COOKIE_NAME, READER_SESSION_TTL_MS } from './readers.constants.ts';

@Injectable()
export class ReaderHttpService {
  constructor(
    private readonly config: AppConfigService,
    private readonly adapter: HttpAdapterHost,
  ) {}

  prepare(req: NodeRequest): void {
    req.res.setHeader('Cache-Control', 'private, no-store');
    if (req.method !== 'GET')
      assertReaderOrigin(req.headers.origin, this.config.cors.allowedOrigins);
  }

  setSession(req: NodeRequest, issued: { reader: ReaderProfile; token: string }): ReaderProfile {
    this.adapter.httpAdapter.setCookie(req.res, READER_COOKIE_NAME, issued.token, {
      ...readerCookieOptions(req, this.config.isProduction),
      maxAge: READER_SESSION_TTL_MS / 1000,
    });
    return issued.reader;
  }

  clearSession(req: NodeRequest): void {
    const options = readerCookieOptions(req, this.config.isProduction);
    this.adapter.httpAdapter.clearCookie(req.res, READER_COOKIE_NAME, options);
  }
}
