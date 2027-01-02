import { describe, expect, it } from 'vitest';

import {
  AccountStatus,
  ContentType,
  LengthType,
  PublishStatus,
  ReaderClassificationScene,
  ResourceStatus,
  ResourceType,
  SerialStatus,
  TagKind,
} from '@moelian/contracts/common';
import { staticDb } from '@moelian/db';

const CROSS_END_ENUMS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  AccountStatus,
  ContentType,
  LengthType,
  SerialStatus,
  PublishStatus,
  TagKind,
  ResourceType,
  ResourceStatus,
  ReaderClassificationScene,
};

const DB_PRIVATE_ENUMS = new Set(['AnalyticsGranularity', 'RecommendationExclusionReason']);

describe('跨端枚举与 Prisma 8 native_enum 一致性门禁', () => {
  it('每个 DB native_enum 均已显式归类为跨端契约枚举或 DB 私有枚举', () => {
    const dbEnumNames = Object.keys(staticDb.nativeEnums.public).toSorted();
    const expectedNames = [...Object.keys(CROSS_END_ENUMS), ...DB_PRIVATE_ENUMS].toSorted();
    expect(dbEnumNames).toEqual(expectedNames);
  });

  it('所有跨端契约枚举成员集合与 DB native_enum 完全一致', () => {
    const dbEnums: Readonly<
      Record<string, { readonly members: Readonly<Record<string, string>> }>
    > = staticDb.nativeEnums.public;

    for (const [name, contractEnum] of Object.entries(CROSS_END_ENUMS)) {
      const dbEnum = dbEnums[name];
      expect(dbEnum, `缺少 DB native_enum: ${name}`).toBeDefined();
      expect(Object.values(contractEnum).toSorted(), `${name} 成员集合与 DB 契约漂移`).toEqual(
        Object.values(dbEnum?.members ?? {}).toSorted(),
      );
    }
  });
});
