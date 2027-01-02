import { Badge } from "@/components/ui/badge";

/** "Expired" when `expiresAt` is in the past, otherwise nothing. */
export function TokenExpiredBadge({ expiresAt }: { readonly expiresAt?: string | null }) {
  if (!expiresAt || new Date(expiresAt) > new Date()) return null;
  return (
    <Badge variant="destructive" className="text-xs">
      Expired
    </Badge>
  );
}
