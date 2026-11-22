/** 将拖动项插入目标位置，其他项保持相对顺序。 */
export function moveUploadItem<T>(items: T[], from: number, to: number) {
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 0 ||
    to < 0 ||
    from >= items.length ||
    to >= items.length ||
    from === to
  )
    return;
  const [item] = items.splice(from, 1);
  items.splice(to, 0, item);
}
