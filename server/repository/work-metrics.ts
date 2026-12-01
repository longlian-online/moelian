export const refreshWorkMetrics = async (window: {
  start: Date;
  end: Date;
  rebuildDay: boolean;
}) => {
  const { start, end, rebuildDay } = window;
  await useDB()
    .$queryRaw`SELECT moelian_refresh_work_metrics(${start.toISOString()}::timestamptz, ${end.toISOString()}::timestamptz, ${rebuildDay}::boolean)`;
};
