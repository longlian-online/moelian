import { AlertCircle } from 'lucide-react';

export interface FormAlertBannerProps {
  readonly message: string;
}

export const FormAlertBanner = ({ message }: FormAlertBannerProps) => (
  <div
    className="
      flex items-center gap-2 rounded-xl border border-danger/20 bg-danger-soft px-3.5 py-2.5
      text-sm text-danger-soft-foreground
    "
    role="alert"
  >
    <AlertCircle aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
    <span>{message}</span>
  </div>
);
