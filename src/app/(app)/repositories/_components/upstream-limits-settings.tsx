"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Gauge, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { adminApi } from "@/lib/api/admin";
import { apiErrorMessage } from "@/lib/api/fetch";
import { upstreamLimitsApi, type UpstreamLimits } from "@/lib/api/upstream-limits";
import { backendAtLeast, UPSTREAM_LIMITS_MIN } from "@/lib/backend-version";
import { toUserMessage } from "@/lib/error-utils";
import {
  LIMIT_UNITS,
  bytesToLimitInput,
  limitInputToBytes,
  type LimitInput,
  type LimitUnit,
} from "@/lib/upstream-limits";
import { formatBytes } from "@/lib/utils";
import type { Repository } from "@/types";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export const upstreamLimitsKey = (repoKey: string) => ["upstream-limits", repoKey] as const;

type LimitField = "max_object_bytes" | "bytes_per_day";

interface LimitRowProps {
  field: LimitField;
  label: string;
  help: string;
  input: LimitInput;
  onChange: (next: LimitInput) => void;
  error?: string;
  disabled: boolean;
}

function LimitRow({ field, label, help, input, onChange, error, disabled }: LimitRowProps) {
  const id = `settings-upstream-${field.replaceAll("_", "-")}`;
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex gap-2">
        <Input
          id={id}
          type="number"
          min="0"
          step="any"
          inputMode="decimal"
          placeholder="Unlimited"
          value={input.value}
          onChange={(e) => onChange({ ...input, value: e.target.value })}
          disabled={disabled}
          aria-invalid={!!error}
          aria-describedby={`${id}-help${error ? ` ${id}-error` : ""}`}
          className="flex-1"
        />
        <Select
          value={input.unit}
          onValueChange={(v) => onChange({ ...input, unit: v as LimitUnit })}
          disabled={disabled}
        >
          <SelectTrigger className="w-24" aria-label={`${label} unit`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {LIMIT_UNITS.map((u) => (
              <SelectItem key={u} value={u}>
                {u}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <p id={`${id}-help`} className="text-xs text-muted-foreground">
        {help}
      </p>
    </div>
  );
}

function UsageToday({ limits }: { limits: UpstreamLimits }) {
  const resets = new Date(limits.resets_at);
  const resetsText = Number.isNaN(resets.getTime()) ? limits.resets_at : resets.toLocaleString();
  if (limits.bytes_per_day == null) {
    return (
      <p className="text-xs text-muted-foreground" data-testid="upstream-usage">
        No daily budget, so today&apos;s upstream reads are not counted.
      </p>
    );
  }
  const percent = Math.min(100, (limits.bytes_today / limits.bytes_per_day) * 100);
  return (
    <div className="space-y-1.5" data-testid="upstream-usage">
      <p className="text-sm">
        Read today: {formatBytes(limits.bytes_today)} of {formatBytes(limits.bytes_per_day)} (
        {Math.floor(percent)}%)
      </p>
      <Progress value={percent} aria-label="Daily upstream budget used" />
      <p className="text-xs text-muted-foreground">Resets {resetsText} (next UTC midnight)</p>
    </div>
  );
}

interface UpstreamLimitsSettingsProps {
  repository: Repository;
  /**
   * Whether the caller may change the limits. The backend requires the
   * `write:repositories` scope and repository administration.
   */
  canEdit: boolean;
}

/**
 * Upstream byte limits of a Remote (#1285, artifact-keeper#6400): the
 * largest object read from the upstream and a daily byte budget, with
 * today's usage. Renders nothing for other repository types and on a backend
 * without the limits.
 */
export function UpstreamLimitsSettings({ repository, canEdit }: UpstreamLimitsSettingsProps) {
  const queryClient = useQueryClient();
  const isRemote = repository.repo_type === "remote";
  const { data: health } = useQuery({
    queryKey: ["health"],
    queryFn: () => adminApi.getHealth(),
    staleTime: 5 * 60 * 1000,
  });
  const supported = isRemote && backendAtLeast(health?.version, UPSTREAM_LIMITS_MIN);
  const { data, isLoading } = useQuery({
    queryKey: upstreamLimitsKey(repository.key),
    queryFn: () => upstreamLimitsApi.get(repository.key),
    enabled: supported,
  });
  // Edits per field; a field never touched sends its stored bytes unchanged.
  const [edits, setEdits] = useState<Partial<Record<LimitField, LimitInput>>>({});
  const [saveError, setSaveError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (payload: Record<LimitField, number | null>) =>
      upstreamLimitsApi.set(repository.key, payload),
    onSuccess: (limits) => {
      queryClient.setQueryData(upstreamLimitsKey(repository.key), limits);
      setEdits({});
      setSaveError(null);
      toast.success("Upstream limits saved");
    },
    // The edit stays, with the backend's reason under the form.
    onError: (error) =>
      setSaveError(apiErrorMessage(error) ?? toUserMessage(error, "Failed to save the upstream limits")),
  });

  if (!supported) return null;
  // `null`: the backend has no limits route. A failed first read leaves them
  // unknown, a failed refetch keeps what was read.
  if (!isLoading && data == null) return null;

  const inputFor = (field: LimitField): LimitInput =>
    edits[field] ?? bytesToLimitInput(data?.[field] ?? null);
  const parsed = {
    max_object_bytes: limitInputToBytes(inputFor("max_object_bytes")),
    bytes_per_day: limitInputToBytes(inputFor("bytes_per_day")),
  };
  const errorOf = (field: LimitField) =>
    edits[field] && "error" in parsed[field] ? (parsed[field] as { error: string }).error : undefined;
  const bytesOf = (field: LimitField): number | null => {
    const p = parsed[field];
    if (!edits[field] || "error" in p) return data?.[field] ?? null;
    return p.bytes;
  };
  const payload = { max_object_bytes: bytesOf("max_object_bytes"), bytes_per_day: bytesOf("bytes_per_day") };
  const invalid = !!errorOf("max_object_bytes") || !!errorOf("bytes_per_day");
  const changed =
    !!data &&
    (payload.max_object_bytes !== data.max_object_bytes || payload.bytes_per_day !== data.bytes_per_day);
  const setField = (field: LimitField) => (next: LimitInput) => {
    setEdits((e) => ({ ...e, [field]: next }));
    setSaveError(null);
  };

  // The fragment's separator closes this section in the settings column.
  return (
    <>
      <section aria-labelledby="settings-upstream-limits-heading">
        <div className="flex items-center gap-2 mb-2">
          <Gauge className="size-4 text-muted-foreground" />
          <h3 id="settings-upstream-limits-heading" className="text-base font-semibold">
            Upstream Limits
          </h3>
        </div>
        <p className="text-xs text-muted-foreground mb-4">
          Caps on what this Remote reads from its upstream. Cached content keeps
          serving when a limit trips. A change applies on this server at once and
          on the other replicas within a minute.
        </p>

        {isLoading || !data ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <div className="space-y-4">
            <LimitRow
              field="max_object_bytes"
              label="Max object size"
              help="Larger upstream objects, metadata included, are refused with 502 UPSTREAM_OBJECT_TOO_LARGE. Empty or 0 is no limit."
              input={inputFor("max_object_bytes")}
              onChange={setField("max_object_bytes")}
              error={errorOf("max_object_bytes")}
              disabled={!canEdit || mutation.isPending}
            />
            <LimitRow
              field="bytes_per_day"
              label="Daily byte budget"
              help="Once spent, requests that need the upstream get 429 UPSTREAM_BUDGET_EXCEEDED until the next UTC midnight. Empty or 0 is no budget."
              input={inputFor("bytes_per_day")}
              onChange={setField("bytes_per_day")}
              error={errorOf("bytes_per_day")}
              disabled={!canEdit || mutation.isPending}
            />
            <UsageToday limits={data} />

            {saveError && (
              <p role="alert" className="text-sm text-destructive">
                Not saved: {saveError}
              </p>
            )}
            {canEdit ? (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={!changed || invalid || mutation.isPending}
                    onClick={() => mutation.mutate(payload)}
                  >
                    {mutation.isPending && <Loader2 className="size-4 animate-spin" />}
                    Save
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={Object.keys(edits).length === 0 || mutation.isPending}
                    onClick={() => {
                      setEdits({});
                      setSaveError(null);
                    }}
                  >
                    Discard
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Saving sends both limits and replaces both stored values, including
                  a change made elsewhere since this page loaded.
                </p>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                Only an instance administrator can change the upstream limits here.
              </p>
            )}
          </div>
        )}
      </section>
      <Separator />
    </>
  );
}
