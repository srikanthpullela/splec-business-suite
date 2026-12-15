import { Controller, Delete, Get, Header, HttpCode, Patch, Post, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import {
  IDEA_IMAGE_MAX_BYTES,
  IDEA_IMAGE_TYPES,
  createIdeaCommentSchema,
  createIdeaSchema,
  ideaGroupSchema,
  ideaListQuerySchema,
  updateIdeaCommentSchema,
  updateIdeaGroupSchema,
  updateIdeaSchema,
  type CreateIdeaCommentInput,
  type CreateIdeaInput,
  type IdeaGroupInput,
  type IdeaListQuery,
  type UpdateIdeaCommentInput,
  type UpdateIdeaGroupInput,
  type UpdateIdeaInput,
} from '@splec/shared';
import { RequirePermissions } from '../../core/auth/auth.decorators';
import { ApiZodBody, ApiZodQuery, IdParam, ZBody, ZQuery } from '../../core/validation/zod';
import { FILE_EXTENSIONS } from '../../core/files/file-types';
import { IdeasService, type UploadedImage } from './ideas.service';

@ApiTags('Ideas')
@Controller('idea-groups')
export class IdeaGroupsController {
  constructor(private readonly ideas: IdeasService) {}

  @Get()
  @RequirePermissions('ideas.view')
  @ApiOperation({ summary: 'Idea groups with idea counts (plus the total and ungrouped counts)' })
  list() {
    return this.ideas.groups();
  }

  @Post()
  @RequirePermissions('ideas.contribute')
  @ApiZodBody(ideaGroupSchema)
  create(@ZBody(ideaGroupSchema) body: IdeaGroupInput) {
    return this.ideas.createGroup(body);
  }

  @Patch(':id')
  @RequirePermissions('ideas.contribute')
  @ApiOperation({ summary: 'Rename or recolour a group (its creator or ideas.manage)' })
  @ApiZodBody(updateIdeaGroupSchema)
  update(@IdParam() id: string, @ZBody(updateIdeaGroupSchema) body: UpdateIdeaGroupInput) {
    return this.ideas.updateGroup(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('ideas.contribute')
  @ApiOperation({ summary: 'Delete a group (its creator or ideas.manage); its ideas become ungrouped' })
  async remove(@IdParam() id: string) {
    await this.ideas.removeGroup(id);
  }
}

@ApiTags('Ideas')
@Controller('ideas')
export class IdeasController {
  constructor(private readonly ideas: IdeasService) {}

  @Get()
  @RequirePermissions('ideas.view')
  @ApiOperation({ summary: 'Ideas, most recently active first (filter by group, search title and text)' })
  @ApiZodQuery(ideaListQuerySchema)
  list(@ZQuery(ideaListQuerySchema) q: IdeaListQuery) {
    return this.ideas.list(q);
  }

  @Post()
  @RequirePermissions('ideas.contribute')
  @ApiZodBody(createIdeaSchema)
  create(@ZBody(createIdeaSchema) body: CreateIdeaInput) {
    return this.ideas.create(body);
  }

  @Get(':id')
  @RequirePermissions('ideas.view')
  get(@IdParam() id: string) {
    return this.ideas.get(id);
  }

  @Patch(':id')
  @RequirePermissions('ideas.contribute')
  @ApiOperation({ summary: 'Edit an idea (its author or ideas.manage); send baseUpdatedAt to avoid overwriting newer edits' })
  @ApiZodBody(updateIdeaSchema)
  update(@IdParam() id: string, @ZBody(updateIdeaSchema) body: UpdateIdeaInput) {
    return this.ideas.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('ideas.contribute')
  @ApiOperation({ summary: 'Delete an idea with its comments and images (its author or ideas.manage)' })
  async remove(@IdParam() id: string) {
    await this.ideas.remove(id);
  }

  @Get(':id/comments')
  @RequirePermissions('ideas.view')
  @ApiOperation({ summary: 'All comments, oldest first: discussion comments, threads on passages (anchor) and their replies (parentId)' })
  comments(@IdParam() id: string) {
    return this.ideas.comments(id);
  }

  @Post(':id/comments')
  @RequirePermissions('ideas.contribute')
  @ApiOperation({ summary: 'Comment on the idea, start a thread on a passage (anchor) or reply to a thread (parentId)' })
  @ApiZodBody(createIdeaCommentSchema)
  addComment(@IdParam() id: string, @ZBody(createIdeaCommentSchema) body: CreateIdeaCommentInput) {
    return this.ideas.addComment(id, body);
  }
}

@ApiTags('Ideas')
@Controller('idea-comments')
export class IdeaCommentsController {
  constructor(private readonly ideas: IdeasService) {}

  @Patch(':id')
  @RequirePermissions('ideas.contribute')
  @ApiOperation({ summary: 'Edit your own comment' })
  @ApiZodBody(updateIdeaCommentSchema)
  update(@IdParam() id: string, @ZBody(updateIdeaCommentSchema) body: UpdateIdeaCommentInput) {
    return this.ideas.updateComment(id, body.body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('ideas.contribute')
  @ApiOperation({ summary: 'Delete your own comment (or any, with ideas.manage); a thread goes with its first comment' })
  async remove(@IdParam() id: string) {
    await this.ideas.removeComment(id);
  }

  @Post(':id/resolve')
  @HttpCode(200)
  @RequirePermissions('ideas.contribute')
  @ApiOperation({ summary: 'Resolve a thread on a passage of the idea' })
  resolve(@IdParam() id: string) {
    return this.ideas.setThreadResolved(id, true);
  }

  @Post(':id/reopen')
  @HttpCode(200)
  @RequirePermissions('ideas.contribute')
  @ApiOperation({ summary: 'Reopen a resolved thread' })
  reopen(@IdParam() id: string) {
    return this.ideas.setThreadResolved(id, false);
  }
}

@ApiTags('Ideas')
@Controller('idea-images')
export class IdeaImagesController {
  constructor(private readonly ideas: IdeasService) {}

  @Post()
  @RequirePermissions('ideas.contribute')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: IDEA_IMAGE_MAX_BYTES, files: 1, fields: 0 } }))
  @ApiOperation({ summary: `Upload an image (PNG, JPEG, WebP or GIF, up to ${IDEA_IMAGE_MAX_BYTES / 1024 / 1024} MB) for an idea or comment` })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', required: ['file'], properties: { file: { type: 'string', format: 'binary' } } } })
  upload(@UploadedFile() file?: UploadedImage) {
    return this.ideas.uploadImage(file);
  }

  @Get(':id')
  @RequirePermissions('ideas.view')
  @Header('Cache-Control', 'private, max-age=31536000, immutable')
  @ApiProduces(...IDEA_IMAGE_TYPES)
  async get(@IdParam() id: string): Promise<StreamableFile> {
    const image = await this.ideas.image(id);
    return new StreamableFile(image.data, {
      type: image.contentType,
      length: image.size,
      disposition: `inline; filename="idea-image-${id.slice(-12)}.${FILE_EXTENSIONS[image.contentType]}"`,
    });
  }
}
