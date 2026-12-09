"use client";

import { GRADE_COLORS } from "@/types/quality-gates";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

interface HealthBadgeProps {
  /**
   * `null` when the artifact is unrated: nothing has been assessed for it
   * (backend 1.13.0, artifact-keeper#5656). Shown as a muted "Unrated" badge,
   * the same style as the Security dashboard's unrated repository grade.
   */
  grade: string | null | undefined;
  score?: number | null;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const sizeClasses = {
  sm: "px-1.5 py-0.5 text-xs",
  md: "px-2.5 py-0.5 text-sm",
  lg: "px-3 py-1 text-base",
};

export const UNRATED_EXPLANATION = "No checks have run for this artifact yet";

export function HealthBadge({
  grade,
  score,
  size = "md",
  className,
}: HealthBadgeProps) {
  const unrated = grade == null || grade === "";
  const badge = (
    <span
      className={cn(
        "inline-flex items-center justify-center rounded-md font-bold",
        sizeClasses[size],
        (!unrated && GRADE_COLORS[grade]) || "bg-muted text-muted-foreground",
        className
      )}
    >
      {unrated ? "Unrated" : grade}
    </span>
  );

  if (unrated) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>{badge}</TooltipTrigger>
        <TooltipContent>{UNRATED_EXPLANATION}</TooltipContent>
      </Tooltip>
    );
  }

  if (score != null) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>{badge}</TooltipTrigger>
        <TooltipContent>Score: {Math.round(score)}/100</TooltipContent>
      </Tooltip>
    );
  }

  return badge;
}
