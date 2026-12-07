import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    super({
      log: process.env.PRISMA_LOG === 'query' ? ['query', 'warn', 'error'] : process.env.NODE_ENV === 'test' ? [] : ['warn', 'error'],
      datasources: { db: { url: withPoolLimit(process.env.DATABASE_URL) } },
    });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}

/**
 * Prisma sizes its pool from the host's CPU count, which can exceed a small managed database's
 * connection limit. Default to DB_POOL_SIZE (10) unless the URL already sets connection_limit.
 */
export function withPoolLimit(url: string | undefined): string | undefined {
  if (!url || /[?&]connection_limit=/.test(url)) return url;
  const size = Number(process.env.DB_POOL_SIZE) || 10;
  return `${url}${url.includes('?') ? '&' : '?'}connection_limit=${size}`;
}
