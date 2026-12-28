"use client";

import { useDocumentTitle } from "@/hooks/use-document-title";

import { useState, useMemo } from "react";
import { useTranslations } from "next-intl";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Blocks, Search, FlaskConical, AlertCircle, RotateCcw, Loader2, CheckCircle2, XCircle } from "lucide-react";
import { toast } from "sonner";

import {
  formatHandlersApi,
  type FormatHandler,
  type FormatTestResult,
} from "@/lib/api/format-handlers";
import { FORMAT_HANDLERS_QUERY_KEY } from "@/hooks/use-format-handlers";
import { mutationErrorToast, toUserMessage } from "@/lib/error-utils";
import { useAuth } from "@/providers/auth-provider";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";

const QUERY_KEY = FORMAT_HANDLERS_QUERY_KEY;

export default function FormatHandlersPage() {
  const t = useTranslations("app/(app)/(admin)/format-handlers/page");
  useDocumentTitle(t("documentTitle"));
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [search, setSearch] = useState("");
  const [testTarget, setTestTarget] = useState<FormatHandler | null>(null);
  const [testPath, setTestPath] = useState("");
  const [testContent, setTestContent] = useState("");
  const [testResult, setTestResult] = useState<FormatTestResult | null>(null);

  const { data: handlers, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => formatHandlersApi.list(),
    enabled: !!user?.is_admin,
  });

  const toggleMutation = useMutation({
    mutationFn: (vars: { key: string; enabled: boolean }) =>
      formatHandlersApi.setEnabled(vars.key, vars.enabled),
    onSuccess: (h) => {
      queryClient.invalidateQueries({ queryKey: QUERY_KEY });
      toast.success(t(h.is_enabled ? "enabledToast" : "disabledToast", { name: h.display_name }));
    },
    onError: mutationErrorToast(t("toggleError")),
  });

  const testMutation = useMutation({
    mutationFn: (vars: { key: string; path: string; content: string }) =>
      formatHandlersApi.test(vars.key, { path: vars.path, content: vars.content }),
    onSuccess: (res) => setTestResult(res),
    onError: mutationErrorToast(t("testError")),
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const all = handlers ?? [];
    if (!q) return all;
    return all.filter(
      (h) =>
        h.format_key.toLowerCase().includes(q) ||
        h.display_name.toLowerCase().includes(q) ||
        h.extensions.some((e) => e.toLowerCase().includes(q)),
    );
  }, [handlers, search]);

  if (!user?.is_admin) {
    return (
      <div className="p-8 text-center text-muted-foreground" role="alert">
        <Blocks className="mx-auto mb-2 size-8 opacity-50" />
        <p className="text-sm">{t("adminRequired")}</p>
      </div>
    );
  }

  function openTest(h: FormatHandler) {
    setTestTarget(h);
    setTestPath("");
    setTestContent("");
    setTestResult(null);
  }
  const canRunTest = testPath.trim() !== "" && testContent !== "" && !testMutation.isPending;

  return (
    <div className="space-y-6 p-6">
      <div className="flex items-center gap-2">
        <Blocks className="size-6" />
        <div>
          <h1 className="text-xl font-semibold">{t("title")}</h1>
          <p className="text-sm text-muted-foreground">
            {t("description")}
          </p>
        </div>
      </div>

      <div className="relative max-w-sm">
        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
        <Input className="pl-8" placeholder={t("filterPlaceholder")} value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t("filterLabel")} />
      </div>

      {isLoading && (
        <div className="space-y-2" role="status" aria-busy="true">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      )}

      {!isLoading && isError && (
        <div className="flex flex-col items-center justify-center py-12 text-center" role="alert">
          <AlertCircle className="size-8 mb-2 text-destructive opacity-80" />
          <p className="text-sm font-medium">{t("loadError")}</p>
          <p className="mt-1 text-xs text-muted-foreground">{toUserMessage(error, t("unknownError"))}</p>
          <Button variant="outline" size="sm" className="mt-4" onClick={() => refetch()} disabled={isFetching}>
            <RotateCcw className={`size-4 ${isFetching ? "animate-spin" : ""}`} />
            {t("retry")}
          </Button>
        </div>
      )}

      {!isLoading && !isError && filtered.length === 0 && (
        <div className="rounded-md border border-dashed py-12 text-center text-sm text-muted-foreground">
          {search ? t("noMatches") : t("empty")}
        </div>
      )}

      {!isLoading && !isError && filtered.length > 0 && (
        <ul className="divide-y rounded-md border">
          {filtered.map((h) => (
            <li key={h.id} className="flex items-center justify-between gap-4 px-4 py-3">
              <div className="flex items-center gap-3">
                <Switch
                  checked={h.is_enabled}
                  onCheckedChange={(v) => toggleMutation.mutate({ key: h.format_key, enabled: v })}
                  aria-label={t("enableLabel", { name: h.display_name })}
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-medium">{h.display_name}</span>
                    <Badge variant="outline" className="font-mono">{h.format_key}</Badge>
                    <Badge variant={h.handler_type === "Wasm" ? "secondary" : "outline"}>{h.handler_type}</Badge>
                  </div>
                  <p className="truncate text-xs text-muted-foreground">
                    {t("handlerMeta", {
                      extensions: h.extensions.length > 0 ? h.extensions.join(", ") : t("noExtensions"),
                      priority: h.priority,
                    })}
                  </p>
                </div>
              </div>
              <Button variant="ghost" size="sm" aria-label={t("testLabel", { name: h.display_name })} onClick={() => openTest(h)}>
                <FlaskConical className="size-4" /> {t("test")}
              </Button>
            </li>
          ))}
        </ul>
      )}

      {/* Test dialog */}
      <Dialog open={testTarget !== null} onOpenChange={(o) => !o && setTestTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("testDialogTitle", { name: testTarget?.display_name ?? "" })}</DialogTitle>
            <DialogDescription>
              {t("testDialogDescription")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="fh-path">{t("pathLabel")}</Label>
              <Input id="fh-path" value={testPath} onChange={(e) => setTestPath(e.target.value)} placeholder="acme/acme-1.0.0.whl" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fh-content">{t("contentLabel")}</Label>
              <Textarea id="fh-content" rows={6} value={testContent} onChange={(e) => setTestContent(e.target.value)} placeholder={t("contentPlaceholder")} />
            </div>
            {testResult && (
              <div
                className={`flex items-start gap-2 rounded-md border p-3 text-sm ${testResult.valid ? "border-emerald-500/40 text-emerald-600" : "border-destructive/40 text-destructive"}`}
                role={testResult.valid ? "status" : "alert"}
              >
                {testResult.valid ? <CheckCircle2 className="size-4 mt-0.5" /> : <XCircle className="size-4 mt-0.5" />}
                <span>{testResult.valid ? t("valid") : testResult.parse_error || t("invalid")}</span>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setTestTarget(null)}>{t("close")}</Button>
            <Button
              disabled={!canRunTest}
              onClick={() => testTarget && testMutation.mutate({ key: testTarget.format_key, path: testPath.trim(), content: testContent })}
            >
              {testMutation.isPending ? <Loader2 className="size-4 animate-spin" /> : <FlaskConical className="size-4" />}
              {t("runTest")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
