import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { Public } from '#infra/security/auth.decorators.ts';
import { publicContract } from '@moelian/contracts/public';

import { TagsService } from './tags.service.ts';

@Controller()
@Public()
export class PublicTagsController {
  constructor(private readonly tagsService: TagsService) {}

  @Implement(publicContract.tags.listAll)
  listAll() {
    return implement(publicContract.tags.listAll).handler(() => this.tagsService.listAllPublic());
  }
}
