import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { publicContract } from '@moelian/contracts/public';

import { Public } from '../../infra/security/auth.decorators.ts';
import { ChaptersService } from './chapters.service.ts';

@Controller()
@Public()
export class PublicChaptersController {
  constructor(private readonly chaptersService: ChaptersService) {}

  @Implement(publicContract.chapters.getContent)
  getContent() {
    return implement(publicContract.chapters.getContent).handler(({ input }) =>
      this.chaptersService.getPublicContent(input.params.id),
    );
  }
}
