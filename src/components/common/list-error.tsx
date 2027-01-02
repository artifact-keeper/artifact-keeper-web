"use client";

import type { ComponentProps, ReactNode } from "react";
import { AlertCircle, RotateCcw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { toUserMessage } from "@/lib/error-utils";

interface ListErrorProps extends Omit<ComponentProps<"div">, "title" | "children"> {
  error: unknown;
  onRetry?: () => unknown;
  title?: string;
  /** Replaces the text taken from `error` */
  message?: ReactNode;
  /** Only a refresh failed: the rows loaded before stay on screen below this note */
  stale?: boolean;
  /** The way back when a later page of a list failed */
  onPreviousPage?: () => void;
}

/**
 * What a list shows when its request failed (#1384). "Nothing here yet" or a
 * zero would read as if the data were gone.
 */
export function ListError({
  error,
  onRetry,
  title = "Couldn't load this list",
  message,
  stale = false,
  onPreviousPage,
  className,
  ...props
}: ListErrorProps) {
  const detail = message ?? toUserMessage(error, "The request failed.");
  const retry = onRetry && (
    <Button type="button" variant="outline" size="sm" onClick={() => onRetry()}>
      <RotateCcw className="size-4" />
      Retry
    </Button>
  );

  if (stale) {
    return (
      <div
        role="alert"
        className={cn(
          "flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/40 px-4 py-2 text-sm",
          className
        )}
        {...props}
      >
        <div className="min-w-0">
          <p className="font-medium">Couldn&apos;t refresh. This is what was loaded before.</p>
          <div className="break-words text-xs text-muted-foreground">{detail}</div>
        </div>
        {retry}
      </div>
    );
  }

  return (
    <div
      role="alert"
      className={cn("flex flex-col items-center justify-center px-4 py-12 text-center", className)}
      {...props}
    >
      <AlertCircle className="mb-2 size-8 text-destructive opacity-80" />
      <p className="text-sm font-medium">{title}</p>
      <div className="mt-1 max-w-lg break-words text-xs text-muted-foreground">{detail}</div>
      <div className="mt-4 flex gap-2">
        {onPreviousPage && (
          <Button type="button" variant="outline" size="sm" onClick={onPreviousPage}>
            Previous page
          </Button>
        )}
        {retry}
      </div>
    </div>
  );
}
