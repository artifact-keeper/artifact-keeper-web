"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useDocumentTitle } from "@/hooks/use-document-title";

interface PageHeaderProps {
  title: string;
  description?: string;
  actions?: ReactNode;
  className?: string;
}

export function PageHeader({
  title,
  description,
  actions,
  className,
}: PageHeaderProps) {
  useDocumentTitle(title);

  return (
    <div
      className={cn(
        "flex flex-wrap items-start justify-between gap-4 pb-6",
        className
      )}
    >
      {/* The actions go to a line of their own when the title would get less than 16rem */}
      <div className="min-w-0 grow basis-64">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description && (
          <p className="mt-1 text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      {actions && <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
