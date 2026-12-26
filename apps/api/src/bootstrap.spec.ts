import { Controller, ForbiddenException, Get, Module, UnauthorizedException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { configureApp } from './bootstrap';

jest.mock('./core/config/env', () => ({
  loadEnv: () => ({ CORS_ORIGINS: '', SWAGGER_ENABLED: false }),
}));

@Controller('integrations/where/members')
class MemberTestController {
  @Get('unauthorized')
  unauthorized() { throw new UnauthorizedException(); }

  @Get('forbidden')
  forbidden() { throw new ForbiddenException(); }
}

@Module({ controllers: [MemberTestController] })
class MemberTestModule {}

describe('WHERE member response privacy', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [MemberTestModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
  });
  afterAll(async () => app.close());

  it.each([['unauthorized', 401], ['forbidden', 403]])('sets no-store on %s responses', async (path, status) => {
    await request(app.getHttpServer()).get(`/api/v1/integrations/where/members/${path}`).expect(status).expect('Cache-Control', 'no-store');
  });
});
