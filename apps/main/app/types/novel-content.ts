export type NovelReadingBlock =
  | {
      readonly id: string;
      readonly type: 'text';
      readonly content: string;
    }
  | {
      readonly id: string;
      readonly type: 'img';
      readonly url: string;
      readonly label: string;
    };
