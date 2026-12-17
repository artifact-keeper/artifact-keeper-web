import { Badge } from "@/components/ui/badge";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import {
  NO_READ_SCOPE_BADGE,
  NO_READ_SCOPE_TOOLTIP,
  tokenLacksArtifactRead,
} from "@/lib/token-scopes";

const WARN_STYLE =
  "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-400";

/**
 * A token's scopes as badges, plus a "No read scope" marker when none of them
 * lets it read internal or private artifacts (#1279). Shared by every token
 * list: Access Tokens, Service Accounts and the admin Users token dialog.
 */
export function TokenScopeBadges({
  scopes,
}: {
  scopes?: readonly string[] | null;
}) {
  return (
    <div className="flex flex-wrap gap-1">
      {(scopes ?? []).map((s) => (
        <Badge key={s} variant="secondary" className="text-xs">
          {s}
        </Badge>
      ))}
      {tokenLacksArtifactRead(scopes) && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Badge
              variant="outline"
              className={`text-xs ${WARN_STYLE}`}
              data-testid="token-no-read-scope"
              tabIndex={0}
            >
              {NO_READ_SCOPE_BADGE}
            </Badge>
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-xs text-xs">
            {NO_READ_SCOPE_TOOLTIP}
          </TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}
