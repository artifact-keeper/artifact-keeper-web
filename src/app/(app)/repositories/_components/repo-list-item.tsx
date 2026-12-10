"use client";

import { Lock, Users, Settings, Pencil, Trash2, Package, Search, FolderKanban } from "lucide-react";
import type { Repository, RepositoryVisibility } from "@/types";
import { resolveVisibility } from "./visibility-select";
import { REPO_TYPE_COLORS, cn } from "@/lib/utils";
import { repoSizeLabel } from "@/lib/repo-size";
import type { UpstreamModeInfo } from "@/lib/upstream-mode";
import { CacheOnlyBadge } from "./upstream-mode-badge";
import { SafeText } from "@/components/common/safe-text";
import { NAME_MAX_LENGTH, safeText } from "@/lib/untrusted-text";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/**
 * Visibility marker for the repository row.
 *
 * `public` is unmarked, as it always was — an open repository is the state that
 * needs no warning. The other two are now distinguished: a padlock no longer
 * stands for "not public", because that would render `internal` (readable by
 * everyone signed in) identically to `private` (readable by a named few), which
 * is the single most consequential difference a list row can show.
 */
function VisibilityIcon({ visibility }: { visibility: RepositoryVisibility }) {
  if (visibility === "public") return null;
  if (visibility === "internal") {
    return (
      <Users
        className="size-3 shrink-0 text-muted-foreground"
        role="img"
        aria-label="Internal — readable by any signed-in user"
      />
    );
  }
  return (
    <Lock
      className="size-3 shrink-0 text-muted-foreground"
      role="img"
      aria-label="Private — readable only by users granted access"
    />
  );
}

interface RepoListItemProps {
  repo: Repository;
  isSelected: boolean;
  onSelect: (repo: Repository) => void;
  onEdit?: (repo: Repository) => void;
  onDelete?: (repo: Repository) => void;
  artifactMatchCount?: number;
  /**
   * Resolved format label (#592). For repos backed by a WASM plugin layout
   * (`format: "generic"` + `format_key`) the parent passes the plugin layout
   * name so the row does not show a bare "GENERIC"; defaults to `repo.format`.
   */
  formatLabel?: string;
  /**
   * Upstream mode of a Remote (#1094), read by the parent. A "Cache-only"
   * badge shows when the effective mode is `cache_only`; omitted or `null`
   * (unknown, older backend) shows nothing.
   */
  upstreamMode?: UpstreamModeInfo | null;
  /** Name of the project the repository belongs to, shown as a badge. */
  projectName?: string;
}

export function RepoListItem({ repo, isSelected, onSelect, onEdit, onDelete, artifactMatchCount, formatLabel, upstreamMode, projectName }: RepoListItemProps) {
  // #672: the row's primary action is a real <button> that is a SIBLING of the
  // actions dropdown trigger — never an ancestor — so no interactive element
  // nests inside another and the row's accessible name stays clean (it no
  // longer concatenates the "Repository actions" label).
  return (
    <div
      className={cn(
        "group flex items-start w-full border-l-2 border-transparent hover:bg-accent/50 transition-colors",
        isSelected && "bg-accent border-l-primary"
      )}
    >
      <button
        type="button"
        onClick={() => onSelect(repo)}
        className="flex-1 min-w-0 text-left px-3 py-2.5 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <div className="flex items-start gap-2 min-w-0">
          <Package className="size-4 mt-0.5 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-medium truncate">{repo.key}</span>
              <VisibilityIcon visibility={resolveVisibility(repo)} />
              {repo.repo_type === "remote" && (
                <CacheOnlyBadge
                  upstreamMode={upstreamMode}
                  focusable={false}
                  className="text-[10px] px-1.5 py-0 leading-4"
                />
              )}
            </div>
            <p className="text-xs text-muted-foreground truncate" aria-hidden={repo.name === repo.key}>
              {repo.name}
            </p>
            <div className="flex items-center gap-1.5 mt-0.5">
              <span className="text-[11px] font-medium uppercase text-muted-foreground">
                {formatLabel ?? repo.format}
              </span>
              <span className="text-muted-foreground">·</span>
              <span className={cn("text-[11px] font-medium", REPO_TYPE_COLORS[repo.repo_type] ? "" : "text-muted-foreground")}>
                <span className={cn("inline-block size-1.5 rounded-full mr-1",
                  repo.repo_type === "local" ? "bg-green-500" :
                  repo.repo_type === "remote" ? "bg-blue-500" :
                  repo.repo_type === "staging" ? "bg-amber-500" : "bg-purple-500"
                )} />
                {repo.repo_type}
              </span>
              <span className="text-muted-foreground">·</span>
              <span className="text-[11px] text-muted-foreground">
                {repoSizeLabel(repo).text}
              </span>
            </div>
            {projectName && (
              <div className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                <FolderKanban className="size-2.5" aria-hidden="true" />
                <SafeText className="truncate" title={`Project: ${safeText(projectName, { max: NAME_MAX_LENGTH })}`} value={projectName} max={NAME_MAX_LENGTH} />
              </div>
            )}
            {artifactMatchCount && (
              <div className="flex items-center gap-1 mt-0.5">
                <Search className="size-2.5 text-blue-500" />
                <span className="text-[11px] text-blue-500">
                  {artifactMatchCount} artifact{artifactMatchCount > 1 ? "s" : ""} match
                </span>
              </div>
            )}
          </div>
        </div>
      </button>
      {(onEdit || onDelete) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              className="shrink-0 mt-2.5 mr-3 text-muted-foreground hover:text-foreground"
              aria-label={`Repository actions for ${repo.name}`}
            >
              <Settings className="size-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {onEdit && (
              <DropdownMenuItem onClick={() => onEdit(repo)}>
                <Pencil className="size-3.5 mr-2" />
                Edit
              </DropdownMenuItem>
            )}
            {onDelete && (
              <DropdownMenuItem className="text-destructive" onClick={() => onDelete(repo)}>
                <Trash2 className="size-3.5 mr-2" />
                Delete
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
