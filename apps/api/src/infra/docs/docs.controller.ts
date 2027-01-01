import { ServerResponse } from 'node:http';

import { Controller, Get, Req, Res } from '@nestjs/common';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { OpenAPIGenerator } from '@orpc/openapi';
import { ZodToJsonSchemaConverter } from '@orpc/zod';
import { apiReference } from '@scalar/nestjs-api-reference';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { Public } from '#infra/security/auth.decorators.ts';
import { SkipRateLimit } from '#infra/security/rate-limit.decorator.ts';
import { contract, ERROR_STATUS_MAP } from '@moelian/contracts';
import { USER_SESSION_COOKIE } from '@moelian/contracts/user';

type NodeScalarHandler = (req: unknown, res: ServerResponse) => void;

export const DOCS_ROUTE = 'docs';
export const OPENAPI_ROUTE = 'openapi.json';

@Controller()
@Public()
@SkipRateLimit()
export class DocsController {
  private cachedSpec: unknown;
  private readonly scalarHandler: NodeScalarHandler;

  constructor(private readonly config: AppConfigService) {
    // withFastify: true 走标准 node:http ServerResponse.writeHead/write/end，与 platform-node 原生兼容。
    const handler: NodeScalarHandler = apiReference({
      withFastify: true,
      url: `/${OPENAPI_ROUTE}`,
      pageTitle: 'Moelian API Reference',
    });
    this.scalarHandler = handler;
  }

  @Get(OPENAPI_ROUTE)
  async getOpenApiSpec(): Promise<unknown> {
    if (!this.config.docs.enabled) {
      throw new AppError('NOT_FOUND');
    }
    if (!this.cachedSpec) {
      const generator = new OpenAPIGenerator({
        converters: [new ZodToJsonSchemaConverter()],
      });
      this.cachedSpec = await generator.generate(contract, {
        version: '3.1.0',
        base: {
          info: {
            title: 'Moelian API',
            version: '2.0.0',
          },
          components: {
            securitySchemes: {
              bearerAuth: {
                type: 'http',
                scheme: 'bearer',
                bearerFormat: 'JWT',
              },
              userSessionCookie: {
                type: 'apiKey',
                in: 'cookie',
                name: USER_SESSION_COOKIE,
              },
            },
          },
        },
        errorStatuses: ERROR_STATUS_MAP,
      });
    }
    return this.cachedSpec;
  }

  @Get(DOCS_ROUTE)
  getDocs(@Req() req: NodeRequest, @Res() res: NodeResponse): void {
    if (!this.config.docs.enabled) {
      throw new AppError('NOT_FOUND');
    }
    // Scalar 文档页需要加载官方前端脚本与内联配置，局部放宽文档路由的 CSP。
    res.removeHeader('Content-Security-Policy');
    this.scalarHandler(req, res);
  }
}
