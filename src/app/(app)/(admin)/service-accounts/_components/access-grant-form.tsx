"use client";

import { useState } from "react";
import { Check, ChevronsUpDown, X } from "lucide-react";

import type { PermissionAction } from "@/lib/api/permissions";
import type { Project } from "@/lib/api/projects";
import { GRANT_ACTIONS, type AccessGrantValue } from "@/lib/service-account-access";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";

export interface RepositoryOption {
  id: string;
  key: string;
}

/** Radix Select refuses an empty item value. */
const NO_PROJECT = "__none__";

interface AccessGrantFormProps {
  value: AccessGrantValue;
  onChange: (value: AccessGrantValue) => void;
  repositories: readonly RepositoryOption[];
  /** Omit to hide the project picker (the project list did not load). */
  projects?: readonly Project[];
  /** Targets the account already has a rule on; not offered again. */
  grantedTargetIds?: ReadonlySet<string>;
  idPrefix?: string;
}

/** Repositories, an optional project, and the actions to grant on them. */
export function AccessGrantForm({
  value,
  onChange,
  repositories,
  projects,
  grantedTargetIds,
  idPrefix = "grant",
}: AccessGrantFormProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const repoKey = new Map(repositories.map((r) => [r.id, r.key]));
  const offered = repositories.filter((r) => !grantedTargetIds?.has(r.id));
  const offeredProjects = projects?.filter((p) => !grantedTargetIds?.has(p.id));

  const toggleRepo = (id: string) =>
    onChange({
      ...value,
      repositoryIds: value.repositoryIds.includes(id)
        ? value.repositoryIds.filter((r) => r !== id)
        : [...value.repositoryIds, id],
    });

  const toggleAction = (action: PermissionAction) =>
    onChange({
      ...value,
      actions: value.actions.includes(action)
        ? value.actions.filter((a) => a !== action)
        : GRANT_ACTIONS.filter((a) => a === action || value.actions.includes(a)),
    });

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label>Repositories</Label>
        <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              role="combobox"
              aria-label="Repositories"
              aria-expanded={pickerOpen}
              className="w-full justify-between font-normal"
            >
              <span className="truncate">
                {value.repositoryIds.length === 0
                  ? "Select repositories..."
                  : `${value.repositoryIds.length} selected`}
              </span>
              <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
            <Command>
              <CommandInput aria-label="Search repositories" placeholder="Search repositories..." />
              <CommandList>
                <CommandEmpty>No repositories match.</CommandEmpty>
                <CommandGroup>
                  {offered.map((r) => (
                    <CommandItem key={r.id} value={r.key} onSelect={() => toggleRepo(r.id)}>
                      <Check
                        className={`size-4 ${value.repositoryIds.includes(r.id) ? "opacity-100" : "opacity-0"}`}
                      />
                      <span className="min-w-0 flex-1 truncate">{r.key}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
        {value.repositoryIds.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {value.repositoryIds.map((id) => (
              <Badge key={id} variant="secondary" className="gap-1 text-xs">
                {repoKey.get(id) ?? id}
                <button
                  type="button"
                  aria-label={`Remove ${repoKey.get(id) ?? id}`}
                  onClick={() => toggleRepo(id)}
                >
                  <X className="size-3" />
                </button>
              </Badge>
            ))}
          </div>
        )}
      </div>

      {offeredProjects && offeredProjects.length > 0 && (
        <div className="space-y-2">
          <Label>Project (optional)</Label>
          <Select
            value={value.projectId || NO_PROJECT}
            onValueChange={(v) => onChange({ ...value, projectId: v === NO_PROJECT ? "" : v })}
          >
            <SelectTrigger className="w-full" aria-label="Project">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_PROJECT}>No project</SelectItem>
              {offeredProjects.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name || p.key}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            A project grant covers every repository in the project, including ones added later.
          </p>
        </div>
      )}

      <div className="space-y-2">
        <Label>Actions</Label>
        <div className="flex items-center gap-4">
          {GRANT_ACTIONS.map((action) => (
            <div key={action} className="flex items-center gap-2">
              <Checkbox
                id={`${idPrefix}-action-${action}`}
                checked={value.actions.includes(action)}
                onCheckedChange={() => toggleAction(action)}
              />
              <Label htmlFor={`${idPrefix}-action-${action}`} className="cursor-pointer text-sm capitalize">
                {action}
              </Label>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
