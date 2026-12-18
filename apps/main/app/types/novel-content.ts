export type NovelReadingBlock =
  | {
      id: string;
      type: 'text';
      content: string;
    }
  | {
      id: string;
      type: 'img';
      imageIndex: number;
      url: string;
      label: string;
      width?: number;
      height?: number;
    };
