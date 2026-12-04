import type { OxlintOverride } from 'oxlint';

export const NEST_OVERRIDES: Array<OxlintOverride> = [
  {
    files: ['apps/api/src/**/*.ts', 'apps/api/tests/e2e/**/*.ts'],
    rules: {
      // NestJS 依赖注入需要运行期 emitDecoratorMetadata 保留构造参数类引用，
      // 禁止强制将其改写为 import type。
      'typescript/consistent-type-imports': 'off',
      // NestJS 模块与动态模块（如 @Module({}) class XxxModule）是装饰器承载类。
      'typescript/no-extraneous-class': ['error', { allowWithDecorator: true }],
      'import/no-unassigned-import': [
        'error',
        { allow: ['reflect-metadata', '**/*.css', '**/*.sass', '**/*.scss'] },
      ],
    },
  },
  {
    files: ['apps/api/src/**/*.ts', 'apps/api/tests/**/*.ts'],
    rules: {
      'moelian/api-architecture': 'error',
    },
  },
  {
    files: ['apps/api/tests/**/*.ts'],
    rules: {
      'import/no-unassigned-import': [
        'error',
        { allow: ['reflect-metadata', '**/*.css', '**/*.sass', '**/*.scss'] },
      ],
    },
  },
];
