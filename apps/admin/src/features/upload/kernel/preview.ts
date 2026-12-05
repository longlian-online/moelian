export const fitPreviewImage = (
  width: number,
  height: number,
  availableWidth: number,
  availableHeight: number,
  rotation: number,
) => {
  const rotated = Math.abs(rotation % 180) === 90;
  const scale = Math.min(
    availableWidth / (rotated ? height : width),
    availableHeight / (rotated ? width : height),
  );
  return { width: width * scale, height: height * scale };
};
