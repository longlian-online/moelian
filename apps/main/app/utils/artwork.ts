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
