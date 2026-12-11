import { Prisma } from './generated/prisma/client.ts';

export const isPrismaKnownRequestError = (
  error: unknown,
  code?: string,
): error is Prisma.PrismaClientKnownRequestError =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  (code === undefined || error.code === code);

export const isUniqueConstraintError = (
  error: unknown,
): error is Prisma.PrismaClientKnownRequestError => isPrismaKnownRequestError(error, 'P2002');

export const isRecordNotFoundError = (
  error: unknown,
): error is Prisma.PrismaClientKnownRequestError => isPrismaKnownRequestError(error, 'P2025');

export const isForeignKeyError = (error: unknown): error is Prisma.PrismaClientKnownRequestError =>
  isPrismaKnownRequestError(error, 'P2003');
