"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { useGenericQueryForwardingSupported } from "@/hooks/use-generic-query-forwarding-supported";
import { apiErrorMessage } from "@/lib/api/fetch";
import { repositoriesApi } from "@/lib/api/repositories";
import { toUserMessage } from "@/lib/error-utils";
import {
  MAX_FORWARDED_QUERY_PARAMS,
  isGenericRemote,
  validateForwardedQueryParam,
} from "@/lib/generic-query-params";
import type { Repository } from "@/types";

import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { ChipListEditor } from "./mcp-config-fields";

interface ForwardedQueryParamsFieldProps {
  idPrefix: string;
  values: string[];
  onChange: (next: string[]) => void;
  readOnly?: boolean;
  /** Whether a name is typed but not added, so saving now would leave it out. */
  onPendingChange?: (pending: boolean) => void;
}

/** The forwarded query parameter list, shared by the create dialog and the settings tab. */
export function ForwardedQueryParamsField({
  idPrefix,
  values,
  onChange,
  readOnly = false,
  onPendingChange,
}: ForwardedQueryParamsFieldProps) {
  const [pending, setPending] = useState("");
  return (
    <div className="space-y-1">
      <ChipListEditor
        id={`${idPrefix}-forwarded-query-params`}
        label="Forwarded query parameters"
        values={values}
        onChange={onChange}
        validate={(name) => validateForwardedQueryParam(name, values)}
        placeholder="mode"
        readOnly={readOnly}
        onDraftChange={(draft) => {
          setPending(draft.trim());
          onPendingChange?.(draft.trim() !== "");
        }}
        help={
          <>
            <p>
              Names of the query parameters sent on to the upstream, matched
              exactly and case-sensitively, at most {MAX_FORWARDED_QUERY_PARAMS}.
              With none, no query is forwarded. For example, with{" "}
              <code>mode</code> listed a download of <code>dl/?mode=json</code>{" "}
              asks the upstream for <code>dl/?mode=json</code>, not{" "}
              <code>dl/</code>.
            </p>
            <p className="mt-1">
              Each forwarded value is cached on its own, so name only parameters
              with a small fixed set of values. Credentials and signatures
              (<code>token</code>, <code>sig</code>, <code>X-Amz-*</code> and the
              like) are never forwarded. Downloads through a Virtual repository
              do not forward the query yet (artifact-keeper#6712).
            </p>
          </>
        }
      />
      {pending && (
        <p className="text-xs text-amber-800 dark:text-amber-300">
          &apos;{pending}&apos; is not in the list yet, press Add or Enter to include it
        </p>
      )}
    </div>
  );
}

interface GenericQueryParamsSettingsProps {
  repository: Repository;
  /** The backend requires `write:repositories` and repository administration. */
  canEdit: boolean;
}

/**
 * Forwarded query parameters of a Generic Remote (#1287,
 * artifact-keeper#6563). Renders nothing on any other repository and on a
 * backend without the setting.
 */
export function GenericQueryParamsSettings({ repository, canEdit }: GenericQueryParamsSettingsProps) {
  const queryClient = useQueryClient();
  const backendSupported = useGenericQueryForwardingSupported();
  const stored = repository.generic_forwarded_query_params;
  // `null` until the list is edited.
  const [draft, setDraft] = useState<string[] | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);

  const mutation = useMutation({
    mutationFn: (names: string[]) =>
      repositoriesApi.setGenericForwardedQueryParams(repository.key, names),
    onSuccess: (updated) => {
      queryClient.setQueryData(["repository", repository.key], updated);
      queryClient.invalidateQueries({ queryKey: ["repositories"] });
      setDraft(null);
      setSaveError(null);
      toast.success("Forwarded query parameters saved");
    },
    // The edit stays, with the backend's reason under the field.
    onError: (error) =>
      setSaveError(
        apiErrorMessage(error) ?? toUserMessage(error, "Failed to save the forwarded query parameters")
      ),
  });

  if (!isGenericRemote(repository.format, repository.repo_type)) return null;
  // A build whose version cannot be compared still shows it when the
  // response carries the list.
  if (!backendSupported && !Array.isArray(stored)) return null;

  const current = stored ?? [];
  const values = draft ?? current;
  const changed =
    draft !== null &&
    (draft.length !== current.length || draft.some((n, i) => n !== current[i]));

  // The fragment's separator closes this section in the settings column.
  return (
    <>
      <section aria-labelledby="settings-query-params-heading">
        <h3 id="settings-query-params-heading" className="text-base font-semibold mb-4">
          Query Forwarding
        </h3>
        <div className="space-y-3">
          <ForwardedQueryParamsField
            idPrefix="settings"
            values={values}
            onChange={(next) => {
              setDraft(next);
              setSaveError(null);
            }}
            readOnly={!canEdit}
            onPendingChange={setTyping}
          />
          {saveError && (
            <p role="alert" className="text-sm text-destructive">
              Not saved: {saveError}
            </p>
          )}
          {canEdit ? (
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                disabled={!changed || typing || mutation.isPending}
                onClick={() => mutation.mutate(values)}
              >
                {mutation.isPending && <Loader2 className="size-4 animate-spin" />}
                Save
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!changed || mutation.isPending}
                onClick={() => {
                  setDraft(null);
                  setSaveError(null);
                }}
              >
                Discard
              </Button>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              Only an instance administrator can change the forwarded query parameters here.
            </p>
          )}
        </div>
      </section>
      <Separator />
    </>
  );
}
