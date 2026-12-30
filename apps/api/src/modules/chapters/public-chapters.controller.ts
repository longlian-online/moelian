import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { Public } from '#infra/security/auth.decorators.ts';
import { PublicRateLimit } from '#infra/security/public-rate-limit.decorator.ts';
import { publicContract } from '@moelian/contracts/public';

import { ChaptersService } from './chapters.service.ts';

@Controller()
@Public()
export class PublicChaptersController {
  constructor(private readonly chaptersService: ChaptersService) {}

  @PublicRateLimit('chapter')
  @Implement(publicContract.chapters.getContent)
  getContent() {
    return implement(publicContract.chapters.getContent).handler(({ input }) =>
      this.chaptersService.getPublicContent(input.params.id),
    );
  }
}
