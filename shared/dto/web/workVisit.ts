import { z } from 'zod';

export const WorkVisitRequest = z.object({
	visitId: z.uuid(),
	kind: z.enum(['detail', 'chapter']),
	id: z.number().int().positive().max(2147483647),
});

export type WorkVisitRequest = z.infer<typeof WorkVisitRequest>;
