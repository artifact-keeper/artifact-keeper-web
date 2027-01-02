import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { ListError } from "@/components/common/list-error";

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
  /** The request failed, so nothing is known to be empty: shown instead of the rest */
  error?: unknown;
  onRetry?: () => unknown;
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
  error,
  onRetry,
}: EmptyStateProps) {
  if (error) return <ListError error={error} onRetry={onRetry} className={className} />;

  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center py-16 text-center",
        className
      )}
    >
      <div className="flex size-14 items-center justify-center rounded-2xl bg-muted mb-4">
        <Icon className="size-6 text-muted-foreground" />
      </div>
      <h3 className="text-base font-medium">{title}</h3>
      {description && (
        <p className="mt-1 max-w-sm text-sm text-muted-foreground">
          {description}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
