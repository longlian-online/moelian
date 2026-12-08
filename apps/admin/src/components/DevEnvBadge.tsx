import { StatusBadge } from '@/components/StatusBadge';
import { resolveDevEnvBadge } from '@/lib/env';

export const DevEnvBadge = () => {
  if (!import.meta.env.DEV) {
    return null;
  }
  const resolved = resolveDevEnvBadge();
  if (resolved === null) {
    return null;
  }

  return (
    <span
      aria-label={`当前连接 ${resolved} 环境`}
      className="inline-flex shrink-0"
      data-testid="dev-env-badge"
    >
      <StatusBadge
        className="font-semibold tracking-wide"
        dot
        size="sm"
        tone="warning"
        variant="soft"
      >
        {resolved}
      </StatusBadge>
    </span>
  );
};
