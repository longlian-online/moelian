import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import type { ReaderRegistrationCheckBody } from '@moelian/contracts/reader';
import { isUniqueConstraintError } from '@moelian/db';
import type { DbClient } from '@moelian/db';

@Injectable()
export class ReaderRegistrationFieldsService {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  async check({ username, email }: ReaderRegistrationCheckBody) {
    const conditions = [];
    if (username !== undefined) conditions.push({ username });
    if (email !== undefined) conditions.push({ email });
    const readers = await this.db.reader.findMany({
      where: { OR: conditions },
      select: { username: true, email: true },
    });
    return {
      username: readers.some((reader) => reader.username === username),
      email: readers.some((reader) => reader.email === email),
    };
  }

  async assertEmailAvailable(email: string) {
    const data = await this.check({ email });
    if (data.email) throw new AppError('READER_ACCOUNT_CONFLICT', undefined, { data });
  }

  async rethrowRegistrationError(
    input: ReaderRegistrationCheckBody,
    cause: unknown,
  ): Promise<never> {
    if (!isUniqueConstraintError(cause)) throw cause;
    const data = await this.check(input);
    throw new AppError('READER_ACCOUNT_CONFLICT', undefined, { cause, data });
  }
}
