import { Module } from '@nestjs/common';
import { IdeaCommentsController, IdeaGroupsController, IdeaImagesController, IdeasController } from './ideas.controller';
import { IdeasService } from './ideas.service';

/** Ideas: directors' discussion space — markdown ideas in groups, comments on passages, images. */
@Module({
  controllers: [IdeaGroupsController, IdeasController, IdeaCommentsController, IdeaImagesController],
  providers: [IdeasService],
})
export class IdeasModule {}
