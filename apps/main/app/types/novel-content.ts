export type NovelReadingBlock =
  | {
      id: string;
      type: 'text';
      content: string;
    }
  | {
      id: string;
      type: 'img';
      url: string;
      label: string;
    };
