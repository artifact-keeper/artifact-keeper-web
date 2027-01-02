import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { SCOPES, EXPIRY_OPTIONS } from "@/lib/constants/token";
import type { RepoSelector } from "@/lib/api/service-accounts";
import {
  RepoSelectorForm,
  type RepoSelectorPreview,
} from "@/components/common/repo-selector-form";
import {
  ARTIFACT_READ_SCOPE,
  EMPTY_SCOPES_HINT,
  NO_READ_SCOPE_NOTICE,
  scopesReadArtifacts,
} from "@/lib/token-scopes";

type ScopeOption = { value: string; label: string };

interface TokenCreateFormProps {
  title: string;
  description: string;
  name: string;
  onNameChange: (name: string) => void;
  namePlaceholder?: string;
  expiry: string;
  onExpiryChange: (expiry: string) => void;
  scopes: string[];
  onScopesChange: (scopes: string[]) => void;
  availableScopes?: readonly ScopeOption[];
  isPending: boolean;
  onSubmit: () => void;
  onCancel: () => void;
  submitLabel?: string;
  /** When true, shows the repository selector section. */
  showRepoSelector?: boolean;
  repoSelector?: RepoSelector;
  onRepoSelectorChange?: (selector: RepoSelector) => void;
  /** The selector preview the caller may use, none hides the Preview button */
  repoSelectorPreview?: RepoSelectorPreview;
  /** Extra content shown below the scopes, above the actions. */
  notice?: ReactNode;
}

export function TokenCreateForm({
  title,
  description,
  name,
  onNameChange,
  namePlaceholder = "e.g., CI/CD Pipeline",
  expiry,
  onExpiryChange,
  scopes,
  onScopesChange,
  availableScopes = SCOPES as readonly ScopeOption[],
  isPending,
  onSubmit,
  onCancel,
  submitLabel = "Create",
  showRepoSelector = false,
  repoSelector,
  onRepoSelectorChange,
  repoSelectorPreview,
  notice,
}: TokenCreateFormProps) {
  const [labelPending, setLabelPending] = useState(false);
  const toggleScope = (scope: string) => {
    onScopesChange(
      scopes.includes(scope)
        ? scopes.filter((s) => s !== scope)
        : [...scopes, scope]
    );
  };
  // A mint with no scope is refused by backend 1.13.0 and never made a useful
  // token before it, so the form will not send one (#1279).
  const noScopes = scopes.length === 0;
  // From backend 1.13.0 a token's scopes also bound what it can read; warn on
  // any backend, since the guidance is accurate either way.
  const cannotRead = !noScopes && !scopesReadArtifacts(scopes);
  const canAddRead = availableScopes.some(
    (s) => s.value === ARTIFACT_READ_SCOPE
  );

  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (noScopes || labelPending) return;
          onSubmit();
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="token-form-name">Name</Label>
          <Input
            id="token-form-name"
            value={name}
            onChange={(e) => onNameChange(e.target.value)}
            placeholder={namePlaceholder}
            required
          />
        </div>
        <div className="space-y-2">
          <Label>Expiration</Label>
          <Select value={expiry} onValueChange={onExpiryChange}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {EXPIRY_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-3">
          <Label>Scopes</Label>
          <div className="grid grid-cols-2 gap-3">
            {availableScopes.map((s) => (
              <label
                key={s.value}
                className="flex items-center gap-2 text-sm"
              >
                <Checkbox
                  checked={scopes.includes(s.value)}
                  onCheckedChange={() => toggleScope(s.value)}
                />
                {s.label}
              </label>
            ))}
          </div>
          {noScopes && (
            <p
              id="token-form-scopes-hint"
              className="text-xs text-destructive"
              data-testid="token-form-no-scopes"
            >
              {EMPTY_SCOPES_HINT}
            </p>
          )}
          {cannotRead && (
            <div
              role="status"
              className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-300"
              data-testid="token-form-no-read-scope"
            >
              <p>{NO_READ_SCOPE_NOTICE}</p>
              {canAddRead && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onScopesChange([...scopes, ARTIFACT_READ_SCOPE])}
                >
                  Add Read
                </Button>
              )}
            </div>
          )}
        </div>
        {showRepoSelector && repoSelector && onRepoSelectorChange && (
          <div className="space-y-2 border-t pt-4">
            <Label>Repository Access</Label>
            <p className="text-xs text-muted-foreground">
              Restrict which repositories this token can access. Leave empty for
              unrestricted access.
            </p>
            <RepoSelectorForm
              value={repoSelector}
              onChange={onRepoSelectorChange}
              preview={repoSelectorPreview}
              onPendingLabelChange={setLabelPending}
            />
          </div>
        )}
        {notice}
        <DialogFooter>
          <Button variant="outline" type="button" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={isPending || !name || noScopes || labelPending}
            aria-describedby={noScopes ? "token-form-scopes-hint" : undefined}
          >
            {isPending ? "Creating..." : submitLabel}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}
