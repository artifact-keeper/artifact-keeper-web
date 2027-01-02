"use client";

import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

interface StatCardProps {
  icon: LucideIcon;
  label: string;
  value: string | number;
  description?: ReactNode;
  color?: "default" | "blue" | "green" | "yellow" | "red" | "purple";
  onClick?: () => void;
  /**
   * Where the tile leads (#822). Renders the tile as a real link, so it is
   * focusable and opens with the keyboard; prefer it over `onClick` for
   * navigation.
   */
  href?: string;
  className?: string;
  /** Hover tooltip content. */
  tooltip?: ReactNode;
  /** The value is not known, as when its request failed: shows "-" instead of a zero */
  unavailable?: boolean;
}

const colorMap = {
  default: "text-muted-foreground",
  blue: "text-blue-600 dark:text-blue-400",
  green: "text-emerald-600 dark:text-emerald-400",
  yellow: "text-amber-600 dark:text-amber-400",
  red: "text-red-600 dark:text-red-400",
  purple: "text-purple-600 dark:text-purple-400",
};

const bgColorMap = {
  default: "bg-muted/50",
  blue: "bg-blue-50 dark:bg-blue-950/30",
  green: "bg-emerald-50 dark:bg-emerald-950/30",
  yellow: "bg-amber-50 dark:bg-amber-950/30",
  red: "bg-red-50 dark:bg-red-950/30",
  purple: "bg-purple-50 dark:bg-purple-950/30",
};

export function StatCard({
  icon: Icon,
  label,
  value: knownValue,
  description,
  color: knownColor = "default",
  onClick,
  href,
  className,
  tooltip,
  unavailable = false,
}: StatCardProps) {
  const value = unavailable ? "-" : knownValue;
  const color = unavailable ? "default" : knownColor;
  const interactive = !!onClick || !!href;
  const card = (
    <Card
      className={cn(
        "@container transition-all duration-200",
        interactive && "cursor-pointer hover:shadow-md hover:-translate-y-0.5",
        className
      )}
      onClick={onClick}
    >
      {/* In a narrow card the label gets a line of its own, or it would break inside words */}
      <CardContent className="flex items-center gap-4 @max-[13rem]:flex-col @max-[13rem]:items-start @max-[13rem]:gap-3">
        <div
          className={cn(
            "flex size-11 shrink-0 items-center justify-center rounded-xl",
            bgColorMap[color]
          )}
        >
          <Icon className={cn("size-5", colorMap[color])} />
        </div>
        <div className="min-w-0 flex-1 @max-[13rem]:w-full">
          <p className="text-sm text-muted-foreground break-words">{label}</p>
          <p className="text-2xl font-semibold tracking-tight">{value}</p>
          {description && (
            <p className="text-xs text-muted-foreground mt-0.5 truncate">
              {description}
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );

  const target = href ? (
    <Link
      href={href}
      aria-label={`${label}: ${value}`}
      className="block rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {card}
    </Link>
  ) : (
    card
  );

  if (!tooltip) return target;

  return (
    <Tooltip>
      <TooltipTrigger asChild>{target}</TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  );
}
