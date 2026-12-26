import { Inject, Injectable } from '@nestjs/common';

import type { AppConfig } from './env.schema.ts';

export const APP_CONFIG = Symbol('APP_CONFIG');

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

  get redis(): AppConfig['redis'] {
    return this.config.redis;
  }

  get auth(): AppConfig['auth'] {
    return this.config.auth;
  }

  get cors(): AppConfig['cors'] {
    return this.config.cors;
  }

  get storage(): AppConfig['storage'] {
    return this.config.storage;
  }

  get mail(): AppConfig['mail'] {
    return this.config.mail;
  }

  get isLocalStorageDevEnabled(): boolean {
    return !this.config.isProduction && this.config.storage.driver === 'local';
  }

  get cos(): AppConfig['cos'] {
    return this.config.cos;
  }

  get cdn(): AppConfig['cdn'] {
    return this.config.cdn;
  }

  get log(): AppConfig['log'] {
    return this.config.log;
  }

  get docs(): AppConfig['docs'] {
    return this.config.docs;
  }

  get cron(): AppConfig['cron'] {
    return this.config.cron;
  }
}
