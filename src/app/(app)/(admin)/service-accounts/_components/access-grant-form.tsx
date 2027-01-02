"use client";

import { X } from "lucide-react";

import type { PermissionAction } from "@/lib/api/permissions";
import type { Project } from "@/lib/api/projects";
import {
  GRANT_ACTIONS,
  type AccessGrantValue,
  type GrantTarget,
} from "@/lib/service-account-access";

import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { RepositoryPicker } from "@/components/common/repository-picker";

/** Radix Select refuses an empty item value. */
const NO_PROJECT = "__none__";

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
        <RepositoryPicker
          aria-label="Repositories"
          placeholder="Select repositories..."
          value={chosen}
          onSelect={(r) => r && toggleRepo({ id: r.id, label: r.key })}
          filter={(r) => !grantedTargetIds?.has(r.id)}
        />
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
