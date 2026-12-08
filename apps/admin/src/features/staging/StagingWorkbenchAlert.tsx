import { Alert, Button } from '@heroui/react';
import { RotateCw } from 'lucide-react';

import type { StagingWorkbenchError } from './staging-helpers';

export interface StagingWorkbenchAlertProps {
  readonly error: StagingWorkbenchError | null;
  readonly isRefreshing: boolean;
  readonly onRefresh: () => void;
  readonly testId?: string;
}

export const StagingWorkbenchAlert = ({
  error,
  isRefreshing,
  onRefresh,
  testId,
}: StagingWorkbenchAlertProps) => {
  if (error === null) {
    return null;
  }

  const isConflict = error.kind === 'conflict';
  const showRefresh = isConflict || error.kind === 'expired';
  const title = isConflict
    ? '版本冲突（409）'
    : error.kind === 'expired'
      ? '暂存已过期'
      : '保存失败';

  return (
    <Alert className="shrink-0" data-testid={testId} status={isConflict ? 'warning' : 'danger'}>
      <Alert.Indicator />
      <Alert.Content>
        <Alert.Title>{title}</Alert.Title>
        <Alert.Description>{error.message}</Alert.Description>
      </Alert.Content>
      {showRefresh ? (
        <Button
          isPending={isRefreshing}
          size="sm"
          type="button"
          variant="secondary"
          onPress={onRefresh}
        >
          <RotateCw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
          刷新最新版本
        </Button>
      ) : null}
    </Alert>
  );
};
