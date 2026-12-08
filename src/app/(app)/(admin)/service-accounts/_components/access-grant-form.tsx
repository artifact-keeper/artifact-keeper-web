"use client";

import { useDeferredValue, useState } from "react";
import { Check, ChevronsUpDown, X } from "lucide-react";

import type { PermissionAction } from "@/lib/api/permissions";
import type { Project } from "@/lib/api/projects";
import { useRepositories } from "@/hooks/use-repositories";
import {
  GRANT_ACTIONS,
  type AccessGrantValue,
  type GrantTarget,
} from "@/lib/service-account-access";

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
import { ListTruncationNotice } from "@/components/common/list-truncation-notice";

/** Radix Select refuses an empty item value. */
const NO_PROJECT = "__none__";

/** The backend caps the repository listing at 100 per page. */
const REPO_PAGE_SIZE = 100;

interface AccessGrantFormProps {
  value: AccessGrantValue;
  onChange: (value: AccessGrantValue) => void;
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
  projects,
  grantedTargetIds,
  idPrefix = "grant",
}: AccessGrantFormProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [search, setSearch] = useState("");
  // Searched on the server, so repositories past the first 100 can be found.
  const q = useDeferredValue(search).trim();
  const { data: reposData, isLoading: reposLoading } = useRepositories(
    { per_page: REPO_PAGE_SIZE, q: q || undefined },
    { enabled: pickerOpen },
  );
  const offered = (reposData?.items ?? []).filter((r) => !grantedTargetIds?.has(r.id));
  const offeredProjects = projects?.filter((p) => !grantedTargetIds?.has(p.id));
  const chosen = new Set(value.repositories.map((r) => r.id));

  const toggleRepo = (repo: GrantTarget) =>
    onChange({
      ...value,
      repositories: chosen.has(repo.id)
        ? value.repositories.filter((r) => r.id !== repo.id)
        : [...value.repositories, repo],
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
        <Popover
          open={pickerOpen}
          onOpenChange={(open) => {
            setPickerOpen(open);
            if (!open) setSearch("");
          }}
        >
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
                {value.repositories.length === 0
                  ? "Select repositories..."
                  : `${value.repositories.length} selected`}
              </span>
              <ChevronsUpDown className="ml-2 size-4 shrink-0 opacity-50" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
            <Command shouldFilter={false}>
              <CommandInput
                aria-label="Search repositories"
                placeholder="Search repositories..."
                value={search}
                onValueChange={setSearch}
              />
              <CommandList>
                {!reposLoading && offered.length === 0 && (
                  <CommandEmpty>No repositories match.</CommandEmpty>
                )}
                <ListTruncationNotice
                  shown={reposData?.items?.length ?? 0}
                  total={reposData?.pagination?.total ?? 0}
                  className="px-3 py-2 text-xs"
                />
                <CommandGroup>
                  {offered.map((r) => (
                    <CommandItem
                      key={r.id}
                      value={r.id}
                      onSelect={() => toggleRepo({ id: r.id, label: r.key })}
                    >
                      <Check className={`size-4 ${chosen.has(r.id) ? "opacity-100" : "opacity-0"}`} />
                      <span className="min-w-0 flex-1 truncate">{r.key}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
        {value.repositories.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {value.repositories.map((r) => (
              <Badge key={r.id} variant="secondary" className="gap-1 text-xs">
                {r.label}
                <button type="button" aria-label={`Remove ${r.label}`} onClick={() => toggleRepo(r)}>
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
            value={value.project?.id ?? NO_PROJECT}
            onValueChange={(v) => {
              const p = offeredProjects.find((x) => x.id === v);
              onChange({ ...value, project: p ? { id: p.id, label: p.name || p.key } : null });
            }}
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
