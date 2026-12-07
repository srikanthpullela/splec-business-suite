import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { PrismaService } from './prisma.service';

/**
 * Row-Level Security is only enforced when the API's database role is neither a superuser
 * nor BYPASSRLS. Some managed Postgres providers hand out such roles by default — warn loudly
 * so operators create a dedicated role (see scripts/create-app-role.sql and docs/12-deployment.md).
 * Application-level tenant scoping still applies either way.
 */
@Injectable()
export class RlsCheckService implements OnApplicationBootstrap {
  private readonly logger = new Logger('RLS');
  enforced: boolean | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap() {
    try {
      const [role] = await this.prisma.$queryRaw<{ rolname: string; rolsuper: boolean; rolbypassrls: boolean }[]>`
        SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
      this.enforced = !!role && !role.rolsuper && !role.rolbypassrls;
      if (this.enforced) {
        this.logger.log(`Row-Level Security enforced for database role "${role.rolname}"`);
      } else {
        this.logger.warn(
          `⚠ Database role "${role?.rolname}" is ${role?.rolsuper ? 'a SUPERUSER' : 'BYPASSRLS'} — PostgreSQL Row-Level Security is NOT enforced. ` +
            'Tenant isolation still relies on application-level scoping. Create a dedicated role with scripts/create-app-role.sql.',
        );
      }
    } catch (err) {
      this.logger.warn(`Could not verify RLS enforcement: ${(err as Error).message}`);
    }
  }
}
