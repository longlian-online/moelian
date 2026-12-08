export type NovelReadingBlock =
  | {
      readonly type: 'text';
      readonly content: string;
    }
  | {
      readonly type: 'img';
      readonly url: string;
      readonly label: string;
    };
