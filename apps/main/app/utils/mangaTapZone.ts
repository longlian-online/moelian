export const getMangaTapZone = (clientX: number, bounds: { left: number; width: number }) => {
  const offset = clientX - bounds.left;
  if (offset < bounds.width / 3) return 'left';
  if (offset > (bounds.width * 2) / 3) return 'right';
  return 'center';
};
