import { cnMerge, createTV } from 'tailwind-variants/config';
import type { CnOptions, TWMergeConfig } from 'tailwind-variants/config';

const twMergeConfig: TWMergeConfig = {
  extend: {
    classGroups: {
      duration: [{ duration: ['press', 'state', 'size', 'drawer'] }],
    },
    theme: {
      radius: ['field'],
      shadow: ['surface', 'overlay', 'field'],
      text: ['2xs'],
    },
  },
};

const TV_CONFIG = { twMergeConfig } as const;

export const tv = createTV(TV_CONFIG);

export const cn = (...inputs: CnOptions) => cnMerge(...inputs)(TV_CONFIG);
