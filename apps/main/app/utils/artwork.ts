const artworkModules = import.meta.glob<string>('../assets/bookmarks/art-*.webp', {
  eager: true,
  import: 'default',
});

export const BOOKMARK_ARTWORKS: ReadonlyArray<string> = Object.entries(artworkModules)
  .toSorted(([left], [right]) => left.localeCompare(right))
  .map(([, src]) => src);

export const getRandomArtwork = (): string => {
  const index = Math.floor(Math.random() * BOOKMARK_ARTWORKS.length);
  return BOOKMARK_ARTWORKS[index] ?? BOOKMARK_ARTWORKS[0] ?? '';
};

/** 选图结果写入可序列化状态，同一位置在水合和重渲染时复用。 */
export const createRandomArtworkPicker =
  (state: Record<string, string>) =>
  (slot: string): string => {
    if (!Object.hasOwn(state, slot)) state[slot] = getRandomArtwork();
    return state[slot] ?? getRandomArtwork();
  };
