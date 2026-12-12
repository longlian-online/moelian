import { Button, Description, Dropdown, Label, Separator, Spinner, Tooltip } from '@heroui/react';
import { MoreHorizontal } from 'lucide-react';
import type { Key, MouseEvent, ReactNode } from 'react';

import { cn } from '@/lib/tv';

const ROW_ACTION_TOOLTIP_DELAY_MS = 150;

const stopEventPropagation = (event: MouseEvent): void => {
  event.stopPropagation();
};

export interface TableRowActionsProps {
  children: ReactNode;
  className?: string;
}

export const TableRowActions = ({ children, className }: TableRowActionsProps) => (
  <div className={cn('inline-flex flex-nowrap items-center justify-end gap-1', className)}>
    {children}
  </div>
);

export interface TableRowIconButtonProps {
  icon: ReactNode;
  label: string;
  tooltip?: string;
  disabledTooltip?: string;
  isDisabled?: boolean;
  isPending?: boolean;
  className?: string;
  onPress: () => void;
}

export const TableRowIconButton = ({
  icon,
  label,
  tooltip,
  disabledTooltip,
  isDisabled = false,
  isPending = false,
  className,
  onPress,
}: TableRowIconButtonProps) => {
  const tooltipText = isDisabled ? (disabledTooltip ?? tooltip ?? label) : (tooltip ?? label);

  const button = (
    <Button
      aria-label={label}
      className={cn(
        `
          text-muted
          hover:text-foreground
        `,
        className,
      )}
      isDisabled={isDisabled}
      isIconOnly
      isPending={isPending}
      size="sm"
      type="button"
      variant="ghost"
      onPress={onPress}
    >
      {isPending ? (
        <Spinner color="current" size="sm" />
      ) : (
        <span
          aria-hidden="true"
          className="
            inline-flex items-center justify-center
            [&_svg]:size-3.5
          "
        >
          {icon}
        </span>
      )}
    </Button>
  );

  return (
    <Tooltip delay={ROW_ACTION_TOOLTIP_DELAY_MS}>
      {isDisabled ? (
        <Tooltip.Trigger
          className="inline-flex"
          role="presentation"
          tabIndex={-1}
          onClick={stopEventPropagation}
        >
          {button}
        </Tooltip.Trigger>
      ) : (
        button
      )}
      <Tooltip.Content showArrow>
        <Tooltip.Arrow />
        <p className="max-w-56 text-xs/relaxed">{tooltipText}</p>
      </Tooltip.Content>
    </Tooltip>
  );
};

export interface TableRowActionButtonProps {
  children: ReactNode;
  ariaLabel?: string;
  tooltip?: string;
  isDisabled?: boolean;
  isPending?: boolean;
  className?: string;
  onPress: () => void;
}

export const TableRowActionButton = ({
  children,
  ariaLabel,
  tooltip,
  isDisabled = false,
  isPending = false,
  className,
  onPress,
}: TableRowActionButtonProps) => {
  const button = (
    <Button
      aria-label={ariaLabel}
      className={cn(
        `
          px-2.5 whitespace-nowrap text-muted
          hover:text-foreground
        `,
        className,
      )}
      isDisabled={isDisabled}
      isPending={isPending}
      size="sm"
      type="button"
      variant="ghost"
      onPress={onPress}
    >
      {children}
    </Button>
  );

  if (tooltip === undefined) {
    return button;
  }

  return (
    <Tooltip delay={ROW_ACTION_TOOLTIP_DELAY_MS}>
      {isDisabled ? (
        <Tooltip.Trigger
          className="inline-flex"
          role="presentation"
          tabIndex={-1}
          onClick={stopEventPropagation}
        >
          {button}
        </Tooltip.Trigger>
      ) : (
        button
      )}
      <Tooltip.Content showArrow>
        <Tooltip.Arrow />
        <p className="max-w-56 text-xs/relaxed">{tooltip}</p>
      </Tooltip.Content>
    </Tooltip>
  );
};

export interface TableRowActionMenuItem {
  id: string;
  label: string;
  description?: string;
  icon: ReactNode;
  tone?: 'default' | 'danger';
  isDisabled?: boolean;
  separatorBefore?: boolean;
  onAction: () => void;
}

export interface TableRowActionMenuProps {
  ariaLabel: string;
  items: Array<TableRowActionMenuItem>;
  isDisabled?: boolean;
  popoverClassName?: string;
}

export const TableRowActionMenu = ({
  ariaLabel,
  items,
  isDisabled = false,
  popoverClassName,
}: TableRowActionMenuProps) => {
  if (items.length === 0) {
    return null;
  }

  const disabledKeys = items.filter((item) => item.isDisabled === true).map((item) => item.id);

  const handleAction = (actionKey: Key): void => {
    const matched = items.find((item) => item.id === String(actionKey));
    if (matched !== undefined && matched.isDisabled !== true) {
      matched.onAction();
    }
  };

  return (
    <Dropdown>
      <Button
        aria-label={ariaLabel}
        className="
          text-muted
          hover:text-foreground
        "
        isDisabled={isDisabled}
        isIconOnly
        size="sm"
        type="button"
        variant="ghost"
      >
        <MoreHorizontal aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
      </Button>
      <Dropdown.Popover className={cn('min-w-44', popoverClassName)} placement="bottom end">
        <Dropdown.Menu disabledKeys={disabledKeys} onAction={handleAction}>
          {items.flatMap((item, index) => {
            const isDanger = item.tone === 'danger';
            const nodes: Array<ReactNode> = [];
            if (item.separatorBefore === true && index > 0) {
              nodes.push(<Separator key={`sep-${item.id}`} />);
            }
            nodes.push(
              <Dropdown.Item
                key={item.id}
                aria-label={item.label}
                id={item.id}
                textValue={item.label}
                variant={isDanger ? 'danger' : undefined}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    `
                      inline-flex shrink-0 items-center justify-center
                      [&_svg]:size-3.5
                    `,
                    isDanger ? 'text-danger' : 'text-muted',
                  )}
                >
                  {item.icon}
                </span>
                {item.description !== undefined ? (
                  <div className="flex flex-col">
                    <Label>{item.label}</Label>
                    <Description>{item.description}</Description>
                  </div>
                ) : (
                  <Label>{item.label}</Label>
                )}
              </Dropdown.Item>,
            );
            return nodes;
          })}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
};
