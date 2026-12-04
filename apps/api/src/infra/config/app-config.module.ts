import { DynamicModule, Global, Module } from '@nestjs/common';

import { APP_CONFIG, AppConfigService } from './app-config.service.ts';
import { loadLocalEnv } from './env-loader.ts';
import type { AppConfig } from './env.schema.ts';
import { parseEnv } from './env.schema.ts';

export type AppConfigModuleOptions =
  | { readonly config: AppConfig; readonly env?: never }
  | { readonly env: Readonly<Record<string, string | undefined>>; readonly config?: never };

@Global()
@Module({})
export class AppConfigModule {
  static forRoot(options?: AppConfigModuleOptions): DynamicModule {
    const configProvider = {
      provide: APP_CONFIG,
      useFactory: (): AppConfig => {
        if (options?.config) {
          return options.config;
        }
        if (options?.env) {
          return parseEnv(options.env);
        }
        loadLocalEnv();
        return parseEnv(process.env);
      },
    };

    return {
      module: AppConfigModule,
      global: true,
      providers: [configProvider, AppConfigService],
      exports: [APP_CONFIG, AppConfigService],
    };
  }
}
