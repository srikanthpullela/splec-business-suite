import { Module } from '@nestjs/common';
import { DeliveryModule } from '../delivery/delivery.module';
import { ReleasesController } from './releases.controller';
import { ReleasesService } from './releases.service';
import { ProjectVelocityController, SprintsController } from './sprints.controller';
import { SprintsService } from './sprints.service';

/** Agile delivery: sprints (planning, start/complete, board, burndown/burnup, velocity) and releases (scope, changelog). */
@Module({
  imports: [DeliveryModule],
  controllers: [SprintsController, ProjectVelocityController, ReleasesController],
  providers: [SprintsService, ReleasesService],
  exports: [SprintsService, ReleasesService],
})
export class AgileModule {}
