import { DynamicModule, Global, Inject, Injectable, Module } from '@nestjs/common';

import type { AppConfig } from './env.schema.ts';
import { loadLocalEnv, parseEnv } from './env.schema.ts';

const APP_CONFIG = Symbol('APP_CONFIG');

@Injectable()
export class AppConfigService {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  get value(): AppConfig {
    return this.config;
  }

  get nodeEnv(): AppConfig['nodeEnv'] {
    return this.config.nodeEnv;
  }

  get isProduction(): boolean {
    return this.config.isProduction;
  }

  get api(): AppConfig['api'] {
    return this.config.api;
  }

  get database(): AppConfig['database'] {
    return this.config.database;
  }

  get auth(): AppConfig['auth'] {
    return this.config.auth;
  }

  get cors(): AppConfig['cors'] {
    return this.config.cors;
  }

  get cos(): AppConfig['cos'] {
    return this.config.cos;
  }

  get docs(): AppConfig['docs'] {
    return this.config.docs;
  }

  get cleanup(): AppConfig['cleanup'] {
    return this.config.cleanup;
  }
}

export interface AppConfigModuleOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
}

@Global()
@Module({})
export class AppConfigModule {
  static forRoot(options?: AppConfigModuleOptions): DynamicModule {
    const configProvider = {
      provide: APP_CONFIG,
      useFactory: (): AppConfig => {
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
