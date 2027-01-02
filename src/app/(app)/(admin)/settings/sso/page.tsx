"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Plus,
  Pencil,
  Trash2,
  Shield,
  ToggleLeft,
  ToggleRight,
  Globe,
  Server,
  FileKey,
  Loader2,
  CheckCircle,
  Plug,
} from "lucide-react";

import { useAuth } from "@/providers/auth-provider";
import { ssoApi } from "@/lib/api/sso";
import { toUserMessage, mutationErrorToast } from "@/lib/error-utils";
import {
  SAML_SLUG_MAX_LENGTH,
  samlAuthUrls,
  samlConflictField,
  validateSamlSlug,
} from "@/lib/saml-slug";
import type {
  OidcConfig,
  OidcAttributeMappingPatch,
  LdapConfig,
  SamlConfig,
  UpdateOidcConfigRequest,
  UpdateLdapConfigRequest,
  UpdateSamlConfigRequest,
} from "@/types/sso";

import {
  DEFAULT_OIDC_LOGOUT,
  OidcLogoutFields,
  oidcLogoutMapping,
  readOidcLogoutSettings,
  useOidcLogoutSupported,
} from "./_components/oidc-logout-settings";
import {
  optionalField,
  unclearableMessage,
  useUnclearableFields,
} from "./_components/cleared-fields";

import { CopyButton } from "@/components/common/copy-button";
import { PageHeader } from "@/components/common/page-header";
import { StatCard } from "@/components/common/stat-card";
import { StatusBadge } from "@/components/common/status-badge";
import { ConfirmDialog } from "@/components/common/confirm-dialog";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ListError } from "@/components/common/list-error";

// ---------------------------------------------------------------------------
// OIDC Tab
// ---------------------------------------------------------------------------

function OidcTab() {
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<OidcConfig | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<OidcConfig | null>(null);

  const [name, setName] = useState("");
  const [issuerUrl, setIssuerUrl] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [scopes, setScopes] = useState("openid profile email");
  const [autoCreateUsers, setAutoCreateUsers] = useState(true);
  const [mapGroupsToGroups, setMapGroupsToGroups] = useState(false);
  const [allowLegacyRsaKeys, setAllowLegacyRsaKeys] = useState(false);
  const [usernameClaim, setUsernameClaim] = useState("preferred_username");
  const [emailClaim, setEmailClaim] = useState("email");
  const [displayNameClaim, setDisplayNameClaim] = useState("name");
  const [groupsClaim, setGroupsClaim] = useState("groups");
  const [adminGroup, setAdminGroup] = useState("");
  const [idpLogout, setIdpLogout] = useState(DEFAULT_OIDC_LOGOUT);
  const idpLogoutSupported = useOidcLogoutSupported(editTarget?.attribute_mapping);

  const { data: configs, isLoading, error, refetch } = useQuery({
    queryKey: ["sso", "oidc"],
    queryFn: ssoApi.listOidc,
  });

  const createMutation = useMutation({
    mutationFn: ssoApi.createOidc,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sso"] });
      toast.success("OIDC provider created successfully");
      closeDialog();
    },
    onError: mutationErrorToast("Failed to create OIDC provider"),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateOidcConfigRequest }) =>
      ssoApi.updateOidc(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sso"] });
      toast.success("OIDC provider updated successfully");
      closeDialog();
    },
    onError: mutationErrorToast("Failed to update OIDC provider"),
  });

  const deleteMutation = useMutation({
    mutationFn: ssoApi.deleteOidc,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sso"] });
      toast.success("OIDC provider deleted");
      setDeleteTarget(null);
    },
    onError: mutationErrorToast("Failed to delete OIDC provider"),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      enabled ? ssoApi.disableOidc(id) : ssoApi.enableOidc(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sso"] });
      toast.success("OIDC provider status updated");
    },
    onError: mutationErrorToast("Failed to toggle OIDC provider"),
  });

  function resetForm() {
    setName("");
    setIssuerUrl("");
    setClientId("");
    setClientSecret("");
    setScopes("openid profile email");
    setAutoCreateUsers(true);
    setMapGroupsToGroups(false);
    setAllowLegacyRsaKeys(false);
    setUsernameClaim("preferred_username");
    setEmailClaim("email");
    setDisplayNameClaim("name");
    setGroupsClaim("groups");
    setAdminGroup("");
    setIdpLogout(DEFAULT_OIDC_LOGOUT);
  }

  function closeDialog() {
    setDialogOpen(false);
    setEditTarget(null);
    resetForm();
  }

  function openCreate() {
    resetForm();
    setEditTarget(null);
    setDialogOpen(true);
  }

  function openEdit(config: OidcConfig) {
    setEditTarget(config);
    setName(config.name);
    setIssuerUrl(config.issuer_url);
    setClientId(config.client_id);
    setClientSecret("");
    setScopes(config.scopes.join(" "));
    setAutoCreateUsers(config.auto_create_users);
    setMapGroupsToGroups(config.map_groups_to_groups);
    setAllowLegacyRsaKeys(config.allow_legacy_rsa_keys);
    // #516: the backend reads the OIDC claim overrides under the
    // `<field>_claim` keys (username_claim / email_claim / groups_claim).
    // Prefer those, but fall back to the legacy bare keys so a provider
    // saved by a pre-fix UI still displays its configured claim names.
    setUsernameClaim(
      config.attribute_mapping?.username_claim ||
        config.attribute_mapping?.username ||
        "preferred_username",
    );
    setEmailClaim(
      config.attribute_mapping?.email_claim ||
        config.attribute_mapping?.email ||
        "email",
    );
    setDisplayNameClaim(
      config.attribute_mapping?.display_name_claim ||
        config.attribute_mapping?.display_name ||
        "name",
    );
    setGroupsClaim(
      config.attribute_mapping?.groups_claim ||
        config.attribute_mapping?.groups ||
        "groups",
    );
    setAdminGroup(config.attribute_mapping?.admin_group || "");
    setIdpLogout(readOidcLogoutSettings(config.attribute_mapping));
    setDialogOpen(true);
  }

  function handleSubmit() {
    // #406: When editing an existing provider, preserve attribute_mapping
    // entries the form doesn't render (e.g. backend-managed keys set via
    // env vars such as the OIDC redirect_uri claim). The form only knows
    // about five fields, but the column is a JSONB blob — without the
    // spread, the PUT wipes everything else server-side.
    //
    // On create there's nothing to preserve, so start fresh.
    // #516: the backend (sso.rs::resolve_oidc_claim_name) expects the claim
    // overrides under the `<field>_claim` keys — `username_claim`,
    // `email_claim`, `display_name_claim`, `groups_claim`. The pre-fix UI
    // wrote bare `username` / `email` / `groups` keys that the backend
    // silently ignored.
    const attributeMapping: OidcAttributeMappingPatch = {
      ...(editTarget?.attribute_mapping ?? {}),
    };
    // An empty field means the default. The backend applies that only when the
    // key is missing, so remove it: null on update, left out on create (#1498).
    for (const [key, value] of [
      ["username_claim", usernameClaim],
      ["email_claim", emailClaim],
      ["display_name_claim", displayNameClaim],
      ["groups_claim", groupsClaim],
    ]) {
      if (value.trim()) attributeMapping[key] = value.trim();
      else if (editTarget) attributeMapping[key] = null;
    }
    // Drop the legacy bare keys so an edited provider doesn't carry both the
    // old (ignored) and new claim keys in the JSONB blob.
    delete attributeMapping.username;
    delete attributeMapping.email;
    delete attributeMapping.display_name;
    delete attributeMapping.groups;
    if (adminGroup) {
      attributeMapping.admin_group = adminGroup;
    } else if (editTarget) {
      // Empty admin_group means the operator deliberately cleared it. The
      // backend merges the mapping: null removes the key, a missing key keeps
      // the stored group (#1359).
      attributeMapping.admin_group = null;
    }
    if (idpLogoutSupported) {
      Object.assign(attributeMapping, oidcLogoutMapping(idpLogout, !!editTarget));
    }

    const scopeList = scopes
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (editTarget) {
      const data: UpdateOidcConfigRequest = {
        name,
        issuer_url: issuerUrl,
        client_id: clientId,
        scopes: scopeList,
        attribute_mapping: attributeMapping,
        auto_create_users: autoCreateUsers,
        map_groups_to_groups: mapGroupsToGroups,
        allow_legacy_rsa_keys: allowLegacyRsaKeys,
      };
      if (clientSecret) {
        data.client_secret = clientSecret;
      }
      updateMutation.mutate({ id: editTarget.id, data });
    } else {
      createMutation.mutate({
        name,
        issuer_url: issuerUrl,
        client_id: clientId,
        client_secret: clientSecret,
        scopes: scopeList,
        attribute_mapping: attributeMapping,
        auto_create_users: autoCreateUsers,
        map_groups_to_groups: mapGroupsToGroups,
        allow_legacy_rsa_keys: allowLegacyRsaKeys,
      });
    }
  }

  const isSaving = createMutation.isPending || updateMutation.isPending;

  if (isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    );
  }

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle className="text-base">OIDC Providers</CardTitle>
            <CardDescription>
              OpenID Connect providers for federated authentication.
            </CardDescription>
          </div>
          <Button size="sm" onClick={openCreate}>
            <Plus className="size-4 mr-1.5" />
            Add Provider
          </Button>
        </CardHeader>
        <CardContent>
          {error && !configs?.length ? (
            <ListError error={error} onRetry={refetch} />
          ) : configs && configs.length > 0 ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Issuer URL</TableHead>
                  <TableHead>Client ID</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {configs.map((config) => (
                  <TableRow key={config.id}>
                    <TableCell className="font-medium">{config.name}</TableCell>
                    <TableCell className="max-w-[200px] truncate text-muted-foreground">
                      {config.issuer_url}
                    </TableCell>
                    <TableCell className="max-w-[150px] truncate text-muted-foreground font-mono text-xs">
                      {config.client_id}
                    </TableCell>
                    <TableCell>
                      <StatusBadge
                        status={config.is_enabled ? "Active" : "Disabled"}
                        color={config.is_enabled ? "green" : "default"}
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8"
                          aria-label={`${config.is_enabled ? "Disable" : "Enable"} OIDC provider ${config.name}`}
                          onClick={() =>
                            toggleMutation.mutate({
                              id: config.id,
                              enabled: config.is_enabled,
                            })
                          }
                        >
                          {config.is_enabled ? (
                            <ToggleRight className="size-4 text-emerald-600" />
                          ) : (
                            <ToggleLeft className="size-4 text-muted-foreground" />
                          )}
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8"
                          aria-label={`Edit OIDC provider ${config.name}`}
                          onClick={() => openEdit(config)}
                        >
                          <Pencil className="size-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8 text-destructive hover:text-destructive"
                          aria-label={`Delete OIDC provider ${config.name}`}
                          onClick={() => setDeleteTarget(config)}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <Globe className="size-10 text-muted-foreground/50 mb-3" />
              <p className="text-sm text-muted-foreground">
                No OIDC providers configured.
              </p>
              <Button variant="outline" size="sm" className="mt-4" onClick={openCreate}>
                <Plus className="size-4 mr-1.5" />
                Add OIDC Provider
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Create / Edit Dialog */}
      <Dialog open={dialogOpen} onOpenChange={(open) => !open && closeDialog()}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editTarget ? "Edit OIDC Provider" : "Add OIDC Provider"}
            </DialogTitle>
            <DialogDescription>
              {editTarget
                ? "Update the OpenID Connect provider configuration."
                : "Configure a new OpenID Connect provider for SSO."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="oidc-name">Name</Label>
              <Input
                id="oidc-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Google Workspace"
                aria-required="true"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="oidc-issuer">Issuer URL</Label>
              <Input
                id="oidc-issuer"
                value={issuerUrl}
                onChange={(e) => setIssuerUrl(e.target.value)}
                placeholder="https://accounts.google.com"
                aria-required="true"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="oidc-client-id">Client ID</Label>
              <Input
                id="oidc-client-id"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                placeholder="your-client-id"
                aria-required="true"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="oidc-client-secret">Client Secret</Label>
              <Input
                id="oidc-client-secret"
                type="password"
                value={clientSecret}
                onChange={(e) => setClientSecret(e.target.value)}
                placeholder={
                  editTarget ? "Leave blank to keep existing" : "your-client-secret"
                }
                aria-required={!editTarget}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="oidc-scopes">Scopes</Label>
              <Input
                id="oidc-scopes"
                value={scopes}
                onChange={(e) => setScopes(e.target.value)}
                placeholder="openid profile email"
              />
              <p className="text-xs text-muted-foreground">
                Space-separated list of OAuth scopes to request.
              </p>
            </div>

            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label htmlFor="oidc-auto-create-users">Auto Create Users</Label>
                <p className="text-xs text-muted-foreground">
                  Automatically create user accounts on first login.
                </p>
              </div>
              <Switch
                id="oidc-auto-create-users"
                checked={autoCreateUsers}
                onCheckedChange={setAutoCreateUsers}
              />
            </div>

            <div className="flex items-center justify-between">
              <div className="space-y-0.5 pr-4">
                <Label htmlFor="oidc-map-groups-to-groups">
                  Map OIDC groups to local groups
                </Label>
                <p className="text-xs text-muted-foreground">
                  Reflect values from the OIDC groups claim into Artifact Keeper
                  group memberships on login. Matching groups are auto-created
                  for this provider; operator-managed groups are left unchanged.
                  Off keeps the legacy role-mapping behavior.
                </p>
              </div>
              <Switch
                id="oidc-map-groups-to-groups"
                checked={mapGroupsToGroups}
                onCheckedChange={setMapGroupsToGroups}
              />
            </div>

            <div className="flex items-center justify-between">
              <div className="space-y-0.5 pr-4">
                <Label htmlFor="oidc-allow-legacy-rsa-keys">
                  Allow legacy RSA keys (&lt; 2048-bit)
                </Label>
                <p className="text-xs text-muted-foreground">
                  Accept ID tokens signed with RSA keys shorter than 2048 bits via a
                  restricted RS256/384/512 PKCS#1 v1.5 fallback. Only enable for legacy
                  IdPs such as Lark AnyCross.{" "}
                  <span className="text-amber-600 dark:text-amber-400 font-medium">
                    Below the OWASP ASVS 4.0 baseline.
                  </span>
                </p>
              </div>
              <Switch
                id="oidc-allow-legacy-rsa-keys"
                checked={allowLegacyRsaKeys}
                onCheckedChange={setAllowLegacyRsaKeys}
              />
            </div>

            <Separator />

            <div>
              <p className="text-sm font-medium mb-3">Attribute Mapping</p>
              <div className="space-y-3">
                <div className="space-y-2">
                  <Label htmlFor="oidc-claim-username">Username Claim</Label>
                  <Input
                    id="oidc-claim-username"
                    value={usernameClaim}
                    onChange={(e) => setUsernameClaim(e.target.value)}
                    placeholder="preferred_username"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="oidc-claim-email">Email Claim</Label>
                  <Input
                    id="oidc-claim-email"
                    value={emailClaim}
                    onChange={(e) => setEmailClaim(e.target.value)}
                    placeholder="email"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="oidc-claim-display">Display Name Claim</Label>
                  <Input
                    id="oidc-claim-display"
                    value={displayNameClaim}
                    onChange={(e) => setDisplayNameClaim(e.target.value)}
                    placeholder="name"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="oidc-claim-groups">Groups Claim</Label>
                  <Input
                    id="oidc-claim-groups"
                    value={groupsClaim}
                    onChange={(e) => setGroupsClaim(e.target.value)}
                    placeholder="groups"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="oidc-admin-group">Admin Group</Label>
                  <Input
                    id="oidc-admin-group"
                    value={adminGroup}
                    onChange={(e) => setAdminGroup(e.target.value)}
                    placeholder="artifact-keeper-admins"
                  />
                  <p className="text-xs text-muted-foreground">
                    Users in this group will be granted admin privileges.
                  </p>
                </div>
              </div>
            </div>

            {idpLogoutSupported && (
              <OidcLogoutFields value={idpLogout} onChange={setIdpLogout} />
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={closeDialog} disabled={isSaving}>
              Cancel
            </Button>
            <Button
              onClick={handleSubmit}
              disabled={!name || !issuerUrl || !clientId || (!editTarget && !clientSecret) || isSaving}
            >
              {isSaving && <Loader2 className="size-4 animate-spin mr-1.5" />}
              {editTarget ? "Save Changes" : "Create Provider"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete OIDC Provider"
        description={`Are you sure you want to delete "${deleteTarget?.name}"? Users will no longer be able to sign in with this provider.`}
        confirmText="Delete"
        danger
        loading={deleteMutation.isPending}
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
      />
    </>
  );
}

// ---------------------------------------------------------------------------
// LDAP Tab
// ---------------------------------------------------------------------------

function LdapTab() {
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<LdapConfig | null>(null);
  const unclearable = useUnclearableFields();
  const [deleteTarget, setDeleteTarget] = useState<LdapConfig | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [serverUrl, setServerUrl] = useState("");
  const [bindDn, setBindDn] = useState("");
  const [bindPassword, setBindPassword] = useState("");
  const [userBaseDn, setUserBaseDn] = useState("");
  const [userFilter, setUserFilter] = useState("(uid={0})");
  const [useStarttls, setUseStarttls] = useState(false);
  const [usernameAttribute, setUsernameAttribute] = useState("uid");
  const [emailAttribute, setEmailAttribute] = useState("mail");
  const [displayNameAttribute, setDisplayNameAttribute] = useState("cn");
  const [groupsAttribute, setGroupsAttribute] = useState("memberOf");
  const [groupBaseDn, setGroupBaseDn] = useState("");
  const [groupFilter, setGroupFilter] = useState("");
  const [adminGroupDn, setAdminGroupDn] = useState("");
  const [priority, setPriority] = useState("0");

  const { data: configs, isLoading, error, refetch } = useQuery({
    queryKey: ["sso", "ldap"],
    queryFn: ssoApi.listLdap,
  });

  const createMutation = useMutation({
    mutationFn: ssoApi.createLdap,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sso"] });
      toast.success("LDAP provider created successfully");
      closeDialog();
    },
    onError: mutationErrorToast("Failed to create LDAP provider"),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateLdapConfigRequest }) =>
      ssoApi.updateLdap(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sso"] });
      toast.success("LDAP provider updated successfully");
      closeDialog();
    },
    onError: mutationErrorToast("Failed to update LDAP provider"),
  });

  const deleteMutation = useMutation({
    mutationFn: ssoApi.deleteLdap,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sso"] });
      toast.success("LDAP provider deleted");
      setDeleteTarget(null);
    },
    onError: mutationErrorToast("Failed to delete LDAP provider"),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      enabled ? ssoApi.disableLdap(id) : ssoApi.enableLdap(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sso"] });
      toast.success("LDAP provider status updated");
    },
    onError: mutationErrorToast("Failed to toggle LDAP provider"),
  });

  const testMutation = useMutation({
    mutationFn: ssoApi.testLdap,
    onMutate: (id) => setTestingId(id),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(
          `Connection successful${result.response_time_ms ? ` (${result.response_time_ms}ms)` : ""}`
        );
      } else {
        toast.error(`Connection failed: ${result.message}`);
      }
      setTestingId(null);
    },
    onError: (err: unknown) => {
      toast.error(toUserMessage(err, "Failed to test LDAP connection"));
      setTestingId(null);
    },
  });

  function resetForm() {
    setName("");
    setServerUrl("");
    setBindDn("");
    setBindPassword("");
    setUserBaseDn("");
    setUserFilter("(uid={0})");
    setUseStarttls(false);
    setUsernameAttribute("uid");
    setEmailAttribute("mail");
    setDisplayNameAttribute("cn");
    setGroupsAttribute("memberOf");
    setGroupBaseDn("");
    setGroupFilter("");
    setAdminGroupDn("");
    setPriority("0");
  }

  function closeDialog() {
    setDialogOpen(false);
    setEditTarget(null);
    resetForm();
  }

  function openCreate() {
    resetForm();
    setEditTarget(null);
    setDialogOpen(true);
  }

  function openEdit(config: LdapConfig) {
    setEditTarget(config);
    setName(config.name);
    setServerUrl(config.server_url);
    setBindDn(config.bind_dn || "");
    setBindPassword("");
    setUserBaseDn(config.user_base_dn);
    setUserFilter(config.user_filter);
    setUseStarttls(config.use_starttls);
    setUsernameAttribute(config.username_attribute);
    setEmailAttribute(config.email_attribute);
    setDisplayNameAttribute(config.display_name_attribute);
    setGroupsAttribute(config.groups_attribute);
    setGroupBaseDn(config.group_base_dn || "");
    setGroupFilter(config.group_filter || "");
    setAdminGroupDn(config.admin_group_dn || "");
    setPriority(String(config.priority));
    setDialogOpen(true);
  }

  function handleSubmit() {
    const priorityNum = parseInt(priority, 10) || 0;

    if (editTarget) {
      const data: UpdateLdapConfigRequest = {
        name,
        server_url: serverUrl,
        bind_dn: optionalField(bindDn, editTarget.bind_dn),
        user_base_dn: userBaseDn,
        user_filter: userFilter,
        username_attribute: usernameAttribute,
        email_attribute: emailAttribute,
        display_name_attribute: displayNameAttribute,
        groups_attribute: groupsAttribute,
        group_base_dn: optionalField(groupBaseDn, editTarget.group_base_dn),
        group_filter: optionalField(groupFilter, editTarget.group_filter),
        admin_group_dn: optionalField(adminGroupDn, editTarget.admin_group_dn),
        use_starttls: useStarttls,
        priority: priorityNum,
      };
      if (bindPassword) {
        data.bind_password = bindPassword;
      }
      const kept = unclearable({
        "Bind DN": data.bind_dn,
        "Admin Group DN": data.admin_group_dn,
      });
      if (kept.length > 0) {
        toast.error(unclearableMessage(kept));
        return;
      }
      updateMutation.mutate({ id: editTarget.id, data });
    } else {
      createMutation.mutate({
        name,
        server_url: serverUrl,
        bind_dn: bindDn || undefined,
        bind_password: bindPassword || undefined,
        user_base_dn: userBaseDn,
        user_filter: userFilter,
        username_attribute: usernameAttribute,
        email_attribute: emailAttribute,
        display_name_attribute: displayNameAttribute,
        groups_attribute: groupsAttribute,
        group_base_dn: groupBaseDn || undefined,
        group_filter: groupFilter || undefined,
        admin_group_dn: adminGroupDn || undefined,
        use_starttls: useStarttls,
        priority: priorityNum,
      });
    }
  }

  const isSaving = createMutation.isPending || updateMutation.isPending;

  if (isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    );
  }

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle className="text-base">LDAP Providers</CardTitle>
            <CardDescription>
              LDAP / Active Directory servers for directory-based authentication.
            </CardDescription>
          </div>
          <Button size="sm" onClick={openCreate}>
            <Plus className="size-4 mr-1.5" />
            Add Provider
          </Button>
        </CardHeader>
        <CardContent>
          {error && !configs?.length ? (
            <ListError error={error} onRetry={refetch} />
          ) : configs && configs.length > 0 ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Server URL</TableHead>
                  <TableHead>User Base DN</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {configs.map((config) => (
                  <TableRow key={config.id}>
                    <TableCell className="font-medium">{config.name}</TableCell>
                    <TableCell className="max-w-[180px] truncate text-muted-foreground font-mono text-xs">
                      {config.server_url}
                    </TableCell>
                    <TableCell className="max-w-[180px] truncate text-muted-foreground text-xs">
                      {config.user_base_dn}
                    </TableCell>
                    <TableCell>
                      <StatusBadge
                        status={config.is_enabled ? "Active" : "Disabled"}
                        color={config.is_enabled ? "green" : "default"}
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8"
                          aria-label={`Test LDAP connection ${config.name}`}
                          disabled={testingId === config.id}
                          onClick={() => testMutation.mutate(config.id)}
                        >
                          {testingId === config.id ? (
                            <Loader2 className="size-4 animate-spin" />
                          ) : (
                            <Plug className="size-4" />
                          )}
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8"
                          aria-label={`${config.is_enabled ? "Disable" : "Enable"} LDAP provider ${config.name}`}
                          onClick={() =>
                            toggleMutation.mutate({
                              id: config.id,
                              enabled: config.is_enabled,
                            })
                          }
                        >
                          {config.is_enabled ? (
                            <ToggleRight className="size-4 text-emerald-600" />
                          ) : (
                            <ToggleLeft className="size-4 text-muted-foreground" />
                          )}
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8"
                          aria-label={`Edit LDAP provider ${config.name}`}
                          onClick={() => openEdit(config)}
                        >
                          <Pencil className="size-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8 text-destructive hover:text-destructive"
                          aria-label={`Delete LDAP provider ${config.name}`}
                          onClick={() => setDeleteTarget(config)}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <Server className="size-10 text-muted-foreground/50 mb-3" />
              <p className="text-sm text-muted-foreground">
                No LDAP providers configured.
              </p>
              <Button variant="outline" size="sm" className="mt-4" onClick={openCreate}>
                <Plus className="size-4 mr-1.5" />
                Add LDAP Provider
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Create / Edit Dialog */}
      <Dialog open={dialogOpen} onOpenChange={(open) => !open && closeDialog()}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editTarget ? "Edit LDAP Provider" : "Add LDAP Provider"}
            </DialogTitle>
            <DialogDescription>
              {editTarget
                ? "Update the LDAP directory server configuration."
                : "Configure a new LDAP directory server for SSO."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="ldap-name">Name</Label>
              <Input
                id="ldap-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Corporate LDAP"
                aria-required="true"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="ldap-server">Server URL</Label>
              <Input
                id="ldap-server"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                placeholder="ldap://ldap.example.com:389"
                aria-required="true"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="ldap-bind-dn">Bind DN</Label>
              <Input
                id="ldap-bind-dn"
                value={bindDn}
                onChange={(e) => setBindDn(e.target.value)}
                placeholder="cn=admin,dc=example,dc=com"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="ldap-bind-password">Bind Password</Label>
              <Input
                id="ldap-bind-password"
                type="password"
                value={bindPassword}
                onChange={(e) => setBindPassword(e.target.value)}
                placeholder={
                  editTarget ? "Leave blank to keep existing" : "bind-password"
                }
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="ldap-user-base-dn">User Base DN</Label>
              <Input
                id="ldap-user-base-dn"
                value={userBaseDn}
                onChange={(e) => setUserBaseDn(e.target.value)}
                placeholder="ou=users,dc=example,dc=com"
                aria-required="true"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="ldap-user-filter">User Filter</Label>
              <Input
                id="ldap-user-filter"
                value={userFilter}
                onChange={(e) => setUserFilter(e.target.value)}
                placeholder="(uid={0})"
              />
              <p className="text-xs text-muted-foreground">
                Use {"{0}"} as a placeholder for the username.
              </p>
            </div>

            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label htmlFor="ldap-use-starttls">Use STARTTLS</Label>
                <p className="text-xs text-muted-foreground">
                  Upgrade the connection to TLS after connecting.
                </p>
              </div>
              <Switch id="ldap-use-starttls" checked={useStarttls} onCheckedChange={setUseStarttls} />
            </div>

            <Separator />

            <div>
              <p className="text-sm font-medium mb-3">Attribute Mapping</p>
              <div className="space-y-3">
                <div className="space-y-2">
                  <Label htmlFor="ldap-attr-username">Username Attribute</Label>
                  <Input
                    id="ldap-attr-username"
                    value={usernameAttribute}
                    onChange={(e) => setUsernameAttribute(e.target.value)}
                    placeholder="uid"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="ldap-attr-email">Email Attribute</Label>
                  <Input
                    id="ldap-attr-email"
                    value={emailAttribute}
                    onChange={(e) => setEmailAttribute(e.target.value)}
                    placeholder="mail"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="ldap-attr-display">Display Name Attribute</Label>
                  <Input
                    id="ldap-attr-display"
                    value={displayNameAttribute}
                    onChange={(e) => setDisplayNameAttribute(e.target.value)}
                    placeholder="cn"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="ldap-attr-groups">Groups Attribute</Label>
                  <Input
                    id="ldap-attr-groups"
                    value={groupsAttribute}
                    onChange={(e) => setGroupsAttribute(e.target.value)}
                    placeholder="memberOf"
                  />
                </div>
              </div>
            </div>

            <Separator />

            <div>
              <p className="text-sm font-medium mb-3">Group Settings</p>
              <div className="space-y-3">
                <div className="space-y-2">
                  <Label htmlFor="ldap-group-base-dn">Group Base DN</Label>
                  <Input
                    id="ldap-group-base-dn"
                    value={groupBaseDn}
                    onChange={(e) => setGroupBaseDn(e.target.value)}
                    placeholder="ou=groups,dc=example,dc=com"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="ldap-group-filter">Group Filter</Label>
                  <Input
                    id="ldap-group-filter"
                    value={groupFilter}
                    onChange={(e) => setGroupFilter(e.target.value)}
                    placeholder="(objectClass=groupOfNames)"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="ldap-admin-group-dn">Admin Group DN</Label>
                  <Input
                    id="ldap-admin-group-dn"
                    value={adminGroupDn}
                    onChange={(e) => setAdminGroupDn(e.target.value)}
                    placeholder="cn=admins,ou=groups,dc=example,dc=com"
                  />
                  <p className="text-xs text-muted-foreground">
                    Users in this group will be granted admin privileges.
                  </p>
                </div>
              </div>
            </div>

            <Separator />

            <div className="space-y-2">
              <Label htmlFor="ldap-priority">Priority</Label>
              <Input
                id="ldap-priority"
                type="number"
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                placeholder="0"
              />
              <p className="text-xs text-muted-foreground">
                Lower values are tried first when multiple LDAP servers are configured.
              </p>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={closeDialog} disabled={isSaving}>
              Cancel
            </Button>
            <Button
              onClick={handleSubmit}
              disabled={!name || !serverUrl || !userBaseDn || isSaving}
            >
              {isSaving && <Loader2 className="size-4 animate-spin mr-1.5" />}
              {editTarget ? "Save Changes" : "Create Provider"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete LDAP Provider"
        description={`Are you sure you want to delete "${deleteTarget?.name}"? Users will no longer be able to sign in with this provider.`}
        confirmText="Delete"
        danger
        loading={deleteMutation.isPending}
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
      />
    </>
  );
}

// ---------------------------------------------------------------------------
// SAML Tab
// ---------------------------------------------------------------------------

/**
 * One read-only, copyable endpoint URL. Extracted so the login and ACS rows,
 * which differ only in label and value, don't repeat the markup.
 */
function SamlUrlRow({ label, url }: { label: string; url: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-20 shrink-0 text-xs text-muted-foreground">{label}</span>
      <code className="min-w-0 flex-1 truncate font-mono text-xs">{url}</code>
      <CopyButton value={url} label={`Copy ${label}`} />
    </div>
  );
}

function SamlTab() {
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<SamlConfig | null>(null);
  const unclearable = useUnclearableFields();
  const [deleteTarget, setDeleteTarget] = useState<SamlConfig | null>(null);

  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [entityId, setEntityId] = useState("");
  const [ssoUrl, setSsoUrl] = useState("");
  const [sloUrl, setSloUrl] = useState("");
  const [certificate, setCertificate] = useState("");
  // Field-scoped error for the 409 a duplicate name or slug now returns
  // (artifact-keeper#2583); cleared on every new submit.
  const [conflict, setConflict] = useState<{
    field: "name" | "slug";
    message: string;
  } | null>(null);
  const [spEntityId, setSpEntityId] = useState("artifact-keeper");
  const [nameIdFormat, setNameIdFormat] = useState("urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress");
  const [signRequests, setSignRequests] = useState(false);
  const [requireSignedAssertions, setRequireSignedAssertions] = useState(true);
  const [useAbsoluteAcsUrl, setUseAbsoluteAcsUrl] = useState(false);
  const [mapGroupsToGroups, setMapGroupsToGroups] = useState(false);
  const [usernameClaim, setUsernameClaim] = useState("username");
  const [emailClaim, setEmailClaim] = useState("email");
  const [displayNameClaim, setDisplayNameClaim] = useState("displayName");
  const [groupsClaim, setGroupsClaim] = useState("groups");
  const [adminGroup, setAdminGroup] = useState("");

  const { data: configs, isLoading, error, refetch } = useQuery({
    queryKey: ["sso", "saml"],
    queryFn: ssoApi.listSaml,
  });

  const createMutation = useMutation({
    mutationFn: ssoApi.createSaml,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sso"] });
      toast.success("SAML provider created successfully");
      closeDialog();
    },
    onError: samlWriteError("Failed to create SAML provider"),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateSamlConfigRequest }) =>
      ssoApi.updateSaml(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sso"] });
      toast.success("SAML provider updated successfully");
      closeDialog();
    },
    onError: samlWriteError("Failed to update SAML provider"),
  });

  const deleteMutation = useMutation({
    mutationFn: ssoApi.deleteSaml,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sso"] });
      toast.success("SAML provider deleted");
      setDeleteTarget(null);
    },
    onError: mutationErrorToast("Failed to delete SAML provider"),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      enabled ? ssoApi.disableSaml(id) : ssoApi.enableSaml(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sso"] });
      toast.success("SAML provider status updated");
    },
    onError: mutationErrorToast("Failed to toggle SAML provider"),
  });

  /**
   * onError handler for the SAML writes: a duplicate name or slug answers
   * 409 since artifact-keeper#2583, so pin the backend's message to the
   * field that actually collided instead of raising a toast the operator
   * has to interpret. Anything else keeps the shared toast behaviour.
   */
  function samlWriteError(fallback: string) {
    const toastError = mutationErrorToast(fallback);
    return (err: unknown) => {
      const field = samlConflictField(err);
      if (!field) {
        toastError(err);
        return;
      }
      setConflict({ field, message: toUserMessage(err, fallback) });
    };
  }

  function resetForm() {
    setName("");
    setSlug("");
    setEntityId("");
    setSsoUrl("");
    setSloUrl("");
    setCertificate("");
    setConflict(null);
    setSpEntityId("artifact-keeper");
    setNameIdFormat("urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress");
    setSignRequests(false);
    setRequireSignedAssertions(true);
    setUseAbsoluteAcsUrl(false);
    setMapGroupsToGroups(false);
    setUsernameClaim("username");
    setEmailClaim("email");
    setDisplayNameClaim("displayName");
    setGroupsClaim("groups");
    setAdminGroup("");
  }

  function closeDialog() {
    setDialogOpen(false);
    setEditTarget(null);
    resetForm();
  }

  function openCreate() {
    resetForm();
    setEditTarget(null);
    setDialogOpen(true);
  }

  function openEdit(config: SamlConfig) {
    setEditTarget(config);
    setName(config.name);
    setSlug(config.slug || "");
    setConflict(null);
    setEntityId(config.entity_id);
    setSsoUrl(config.sso_url);
    setSloUrl(config.slo_url || "");
    setCertificate("");
    setSpEntityId(config.sp_entity_id);
    setNameIdFormat(config.name_id_format);
    setSignRequests(config.sign_requests);
    setRequireSignedAssertions(config.require_signed_assertions);
    setUseAbsoluteAcsUrl(config.use_absolute_acs_url);
    setMapGroupsToGroups(config.map_groups_to_groups);
    setUsernameClaim(config.attribute_mapping?.username || "username");
    setEmailClaim(config.attribute_mapping?.email || "email");
    setDisplayNameClaim(config.attribute_mapping?.display_name || "displayName");
    setGroupsClaim(config.attribute_mapping?.groups || "groups");
    setAdminGroup(config.admin_group || "");
    setDialogOpen(true);
  }

  function handleSubmit() {
    // #406: Same wholesale-overwrite hazard as the OIDC tab — the SAML
    // attribute_mapping column is a JSONB blob, so rebuilding it from only
    // the four form-rendered claim inputs (username/email/display_name/
    // groups) would wipe any extra keys the backend may have written. Spread
    // editTarget.attribute_mapping first so unknown keys round-trip.
    // On create there's nothing to preserve, so the spread is a no-op.
    const attributeMapping: Record<string, string> = {
      ...(editTarget?.attribute_mapping ?? {}),
      username: usernameClaim,
      email: emailClaim,
      display_name: displayNameClaim,
      groups: groupsClaim,
    };

    // A stale 409 from the previous attempt must not outlive it.
    setConflict(null);

    // An empty slug is omitted rather than sent: on create it means "no
    // alias", and on update the backend preserves the stored value for an
    // absent slug, so an operator who never touches the field cannot drop
    // an alias the IdP is already configured with.
    const trimmedSlug = slug.trim() || undefined;

    if (editTarget) {
      const data: UpdateSamlConfigRequest = {
        name,
        slug: trimmedSlug,
        entity_id: entityId,
        sso_url: ssoUrl,
        slo_url: optionalField(sloUrl, editTarget.slo_url),
        sp_entity_id: spEntityId,
        name_id_format: nameIdFormat,
        attribute_mapping: attributeMapping,
        sign_requests: signRequests,
        require_signed_assertions: requireSignedAssertions,
        admin_group: optionalField(adminGroup, editTarget.admin_group),
        use_absolute_acs_url: useAbsoluteAcsUrl,
        map_groups_to_groups: mapGroupsToGroups,
      };
      if (certificate) {
        data.certificate = certificate;
      }
      const kept = unclearable({ "Admin Group": data.admin_group });
      if (kept.length > 0) {
        toast.error(unclearableMessage(kept));
        return;
      }
      updateMutation.mutate({ id: editTarget.id, data });
    } else {
      createMutation.mutate({
        name,
        slug: trimmedSlug,
        entity_id: entityId,
        sso_url: ssoUrl,
        slo_url: sloUrl || undefined,
        certificate,
        sp_entity_id: spEntityId,
        name_id_format: nameIdFormat,
        attribute_mapping: attributeMapping,
        sign_requests: signRequests,
        require_signed_assertions: requireSignedAssertions,
        admin_group: adminGroup || undefined,
        use_absolute_acs_url: useAbsoluteAcsUrl,
        map_groups_to_groups: mapGroupsToGroups,
      });
    }
  }

  const isSaving = createMutation.isPending || updateMutation.isPending;
  const slugError = validateSamlSlug(slug.trim());
  // Previewed from the slug being typed, so the operator sees the URL the
  // save is about to produce; falls back to the provider id, which is the
  // only address a provider without a slug has.
  const authUrls = samlAuthUrls({ id: editTarget?.id, slug: slug.trim() });

  if (isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    );
  }

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle className="text-base">SAML Providers</CardTitle>
            <CardDescription>
              SAML 2.0 identity providers for enterprise single sign-on.
            </CardDescription>
          </div>
          <Button size="sm" onClick={openCreate}>
            <Plus className="size-4 mr-1.5" />
            Add Provider
          </Button>
        </CardHeader>
        <CardContent>
          {error && !configs?.length ? (
            <ListError error={error} onRetry={refetch} />
          ) : configs && configs.length > 0 ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Slug</TableHead>
                  <TableHead>Entity ID</TableHead>
                  <TableHead>SSO URL</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {configs.map((config) => (
                  <TableRow key={config.id}>
                    <TableCell className="font-medium">{config.name}</TableCell>
                    <TableCell className="text-muted-foreground text-xs">
                      {config.slug ? (
                        <code className="font-mono">{config.slug}</code>
                      ) : (
                        "--"
                      )}
                    </TableCell>
                    <TableCell className="max-w-[180px] truncate text-muted-foreground text-xs">
                      {config.entity_id}
                    </TableCell>
                    <TableCell className="max-w-[180px] truncate text-muted-foreground text-xs">
                      {config.sso_url}
                    </TableCell>
                    <TableCell>
                      <StatusBadge
                        status={config.is_enabled ? "Active" : "Disabled"}
                        color={config.is_enabled ? "green" : "default"}
                      />
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8"
                          aria-label={`${config.is_enabled ? "Disable" : "Enable"} SAML provider ${config.name}`}
                          onClick={() =>
                            toggleMutation.mutate({
                              id: config.id,
                              enabled: config.is_enabled,
                            })
                          }
                        >
                          {config.is_enabled ? (
                            <ToggleRight className="size-4 text-emerald-600" />
                          ) : (
                            <ToggleLeft className="size-4 text-muted-foreground" />
                          )}
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8"
                          aria-label={`Edit SAML provider ${config.name}`}
                          onClick={() => openEdit(config)}
                        >
                          <Pencil className="size-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8 text-destructive hover:text-destructive"
                          aria-label={`Delete SAML provider ${config.name}`}
                          onClick={() => setDeleteTarget(config)}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <FileKey className="size-10 text-muted-foreground/50 mb-3" />
              <p className="text-sm text-muted-foreground">
                No SAML providers configured.
              </p>
              <Button variant="outline" size="sm" className="mt-4" onClick={openCreate}>
                <Plus className="size-4 mr-1.5" />
                Add SAML Provider
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Create / Edit Dialog */}
      <Dialog open={dialogOpen} onOpenChange={(open) => !open && closeDialog()}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editTarget ? "Edit SAML Provider" : "Add SAML Provider"}
            </DialogTitle>
            <DialogDescription>
              {editTarget
                ? "Update the SAML 2.0 identity provider configuration."
                : "Configure a new SAML 2.0 identity provider for SSO."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="saml-name">Name</Label>
              <Input
                id="saml-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Okta"
                aria-required="true"
                aria-invalid={conflict?.field === "name" || undefined}
                aria-describedby={
                  conflict?.field === "name" ? "saml-name-error" : undefined
                }
              />
              {conflict?.field === "name" && (
                <p id="saml-name-error" role="alert" className="text-xs text-destructive">
                  {conflict.message}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="saml-slug">Slug (optional)</Label>
              <Input
                id="saml-slug"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="okta-prod"
                maxLength={SAML_SLUG_MAX_LENGTH}
                className="font-mono"
                aria-invalid={
                  !!slugError || conflict?.field === "slug" || undefined
                }
                aria-describedby={
                  slugError || conflict?.field === "slug"
                    ? "saml-slug-help saml-slug-error"
                    : "saml-slug-help"
                }
              />
              <p id="saml-slug-help" className="text-xs text-muted-foreground">
                A stable alias the login and ACS URLs accept in place of the
                provider id, so the URLs registered at the IdP survive this
                deployment being rebuilt. Lowercase letters, digits, hyphens
                and underscores, starting with a letter or digit; at most{" "}
                {SAML_SLUG_MAX_LENGTH} characters. Matching is exact, so
                &quot;Okta&quot; is not a second spelling of &quot;okta&quot;.
                {editTarget
                  ? " Leaving it blank keeps the stored slug — a slug can be changed but not removed."
                  : " Leave blank to address this provider by its id only."}
              </p>
              {(slugError || conflict?.field === "slug") && (
                <p id="saml-slug-error" role="alert" className="text-xs text-destructive">
                  {slugError ?? conflict?.message}
                </p>
              )}
            </div>

            {authUrls && (
              <div className="space-y-2 rounded-md border p-3">
                <p className="text-xs font-medium">
                  IdP endpoints (
                  {slug.trim() ? "addressed by slug" : "addressed by provider id"}
                  )
                </p>
                <SamlUrlRow label="Login URL" url={authUrls.loginUrl} />
                <SamlUrlRow label="ACS URL" url={authUrls.acsUrl} />
                <p className="text-xs text-muted-foreground">
                  Register the ACS URL with the IdP. These reflect the slug in
                  the field above and are live once the provider is saved.
                </p>
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="saml-entity-id">Entity ID</Label>
              <Input
                id="saml-entity-id"
                value={entityId}
                onChange={(e) => setEntityId(e.target.value)}
                placeholder="https://idp.example.com/metadata"
                aria-required="true"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="saml-sso-url">SSO URL</Label>
              <Input
                id="saml-sso-url"
                value={ssoUrl}
                onChange={(e) => setSsoUrl(e.target.value)}
                placeholder="https://idp.example.com/sso/saml"
                aria-required="true"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="saml-slo-url">SLO URL (optional)</Label>
              <Input
                id="saml-slo-url"
                value={sloUrl}
                onChange={(e) => setSloUrl(e.target.value)}
                placeholder="https://idp.example.com/slo/saml"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="saml-certificate">Certificate</Label>
              <Textarea
                id="saml-certificate"
                value={certificate}
                onChange={(e) => setCertificate(e.target.value)}
                placeholder={
                  editTarget
                    ? "Leave blank to keep existing certificate"
                    : "-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----"
                }
                rows={5}
                className="font-mono text-xs"
                aria-required={!editTarget}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="saml-sp-entity-id">SP Entity ID</Label>
              <Input
                id="saml-sp-entity-id"
                value={spEntityId}
                onChange={(e) => setSpEntityId(e.target.value)}
                placeholder="artifact-keeper"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="saml-name-id-format">NameID Format</Label>
              <Select value={nameIdFormat} onValueChange={setNameIdFormat}>
                <SelectTrigger id="saml-name-id-format">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">
                    Email Address
                  </SelectItem>
                  <SelectItem value="urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified">
                    Unspecified
                  </SelectItem>
                  <SelectItem value="urn:oasis:names:tc:SAML:2.0:nameid-format:persistent">
                    Persistent
                  </SelectItem>
                  <SelectItem value="urn:oasis:names:tc:SAML:2.0:nameid-format:transient">
                    Transient
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label htmlFor="saml-sign-requests">Sign Requests</Label>
                <p className="text-xs text-muted-foreground">
                  Sign authentication requests sent to the IdP.
                </p>
              </div>
              <Switch id="saml-sign-requests" checked={signRequests} onCheckedChange={setSignRequests} />
            </div>

            <div className="flex items-center justify-between">
              <div className="space-y-0.5">
                <Label htmlFor="saml-require-signed-assertions">Require Signed Assertions</Label>
                <p className="text-xs text-muted-foreground">
                  Require the IdP to sign SAML assertions.
                </p>
              </div>
              <Switch
                id="saml-require-signed-assertions"
                checked={requireSignedAssertions}
                onCheckedChange={setRequireSignedAssertions}
              />
            </div>

            <div className="flex items-center justify-between">
              <div className="space-y-0.5 pr-4">
                <Label htmlFor="saml-use-absolute-acs-url">Use absolute ACS URL</Label>
                <p className="text-xs text-muted-foreground">
                  Send an absolute AssertionConsumerServiceURL in the AuthnRequest
                  instead of the historical relative path. Enable for stricter SAML
                  2.0 IdPs that reject relative AssertionConsumerServiceURLs (e.g.
                  Lark AnyCross). Off keeps the pre-existing wire format.
                </p>
              </div>
              <Switch
                id="saml-use-absolute-acs-url"
                checked={useAbsoluteAcsUrl}
                onCheckedChange={setUseAbsoluteAcsUrl}
              />
            </div>

            <div className="flex items-center justify-between">
              <div className="space-y-0.5 pr-4">
                <Label htmlFor="saml-map-groups-to-groups">
                  Map IdP groups to Artifact Keeper groups
                </Label>
                <p className="text-xs text-muted-foreground">
                  Reflect the values of the assertion&apos;s groups attribute
                  into Artifact Keeper group memberships on login. Groups are
                  matched by name and auto-created for this provider; the
                  attribute read is the one configured under Groups Attribute
                  below (attribute_mapping.groups). A group this provider did
                  not create, including any operator-managed group of the same
                  name, is never reused: that membership is refused instead.
                  Membership is reconciled on every login, so removing a group
                  at the IdP removes the membership here; only groups this
                  provider created are touched. Off keeps the legacy
                  role-mapping behavior.
                </p>
              </div>
              <Switch
                id="saml-map-groups-to-groups"
                checked={mapGroupsToGroups}
                onCheckedChange={setMapGroupsToGroups}
              />
            </div>

            <Separator />

            <div>
              <p className="text-sm font-medium mb-3">Attribute Mapping</p>
              <div className="space-y-3">
                <div className="space-y-2">
                  <Label htmlFor="saml-attr-username">Username Attribute</Label>
                  <Input
                    id="saml-attr-username"
                    value={usernameClaim}
                    onChange={(e) => setUsernameClaim(e.target.value)}
                    placeholder="username"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="saml-attr-email">Email Attribute</Label>
                  <Input
                    id="saml-attr-email"
                    value={emailClaim}
                    onChange={(e) => setEmailClaim(e.target.value)}
                    placeholder="email"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="saml-attr-display">Display Name Attribute</Label>
                  <Input
                    id="saml-attr-display"
                    value={displayNameClaim}
                    onChange={(e) => setDisplayNameClaim(e.target.value)}
                    placeholder="displayName"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="saml-attr-groups">Groups Attribute</Label>
                  <Input
                    id="saml-attr-groups"
                    value={groupsClaim}
                    onChange={(e) => setGroupsClaim(e.target.value)}
                    placeholder="groups"
                  />
                </div>
              </div>
            </div>

            <Separator />

            <div className="space-y-2">
              <Label htmlFor="saml-admin-group">Admin Group</Label>
              <Input
                id="saml-admin-group"
                value={adminGroup}
                onChange={(e) => setAdminGroup(e.target.value)}
                placeholder="artifact-keeper-admins"
              />
              <p className="text-xs text-muted-foreground">
                Users in this group will be granted admin privileges.
              </p>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={closeDialog} disabled={isSaving}>
              Cancel
            </Button>
            <Button
              onClick={handleSubmit}
              disabled={
                !name ||
                !entityId ||
                !ssoUrl ||
                !!slugError ||
                (!editTarget && !certificate) ||
                isSaving
              }
            >
              {isSaving && <Loader2 className="size-4 animate-spin mr-1.5" />}
              {editTarget ? "Save Changes" : "Create Provider"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete SAML Provider"
        description={`Are you sure you want to delete "${deleteTarget?.name}"? Users will no longer be able to sign in with this provider.`}
        confirmText="Delete"
        danger
        loading={deleteMutation.isPending}
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
      />
    </>
  );
}

// ---------------------------------------------------------------------------
// Main Page
// ---------------------------------------------------------------------------

export default function SsoSettingsPage() {
  const { user } = useAuth();

  const { data: oidcConfigs } = useQuery({
    queryKey: ["sso", "oidc"],
    queryFn: ssoApi.listOidc,
  });

  const { data: ldapConfigs } = useQuery({
    queryKey: ["sso", "ldap"],
    queryFn: ssoApi.listLdap,
  });

  const { data: samlConfigs } = useQuery({
    queryKey: ["sso", "saml"],
    queryFn: ssoApi.listSaml,
  });

  if (!user?.is_admin) {
    return (
      <div className="space-y-6">
        <PageHeader title="SSO Providers" />
        <Alert variant="destructive">
          <AlertTitle>Access Denied</AlertTitle>
          <AlertDescription>
            You must be an administrator to manage SSO providers.
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  const oidcCount = oidcConfigs?.length ?? 0;
  const ldapCount = ldapConfigs?.length ?? 0;
  const samlCount = samlConfigs?.length ?? 0;
  const totalCount = oidcCount + ldapCount + samlCount;
  const allLoaded = !!oidcConfigs && !!ldapConfigs && !!samlConfigs;

  const enabledCount =
    (oidcConfigs?.filter((c) => c.is_enabled).length ?? 0) +
    (ldapConfigs?.filter((c) => c.is_enabled).length ?? 0) +
    (samlConfigs?.filter((c) => c.is_enabled).length ?? 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="SSO Providers"
        description="Configure single sign-on authentication providers."
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/settings/sso/ci">
              <Plug className="size-4 mr-1.5" />
              CI/CD OIDC Providers
            </Link>
          </Button>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard
          icon={Shield}
          label="Total Providers"
          value={totalCount}
          unavailable={!allLoaded}
          color="blue"
        />
        <StatCard
          icon={CheckCircle}
          label="Enabled"
          value={enabledCount}
          unavailable={!allLoaded}
          color="green"
        />
        <StatCard
          icon={Globe}
          label="OIDC"
          value={oidcCount}
          unavailable={!oidcConfigs}
          color="purple"
        />
        <StatCard
          icon={Server}
          label="LDAP"
          value={ldapCount}
          unavailable={!ldapConfigs}
          color="yellow"
        />
        <StatCard
          icon={FileKey}
          label="SAML"
          value={samlCount}
          unavailable={!samlConfigs}
          color="red"
        />
      </div>

      <Tabs defaultValue="oidc">
        <TabsList>
          <TabsTrigger value="oidc">
            <Globe className="size-4 mr-1.5" />
            OIDC
          </TabsTrigger>
          <TabsTrigger value="ldap">
            <Server className="size-4 mr-1.5" />
            LDAP
          </TabsTrigger>
          <TabsTrigger value="saml">
            <FileKey className="size-4 mr-1.5" />
            SAML
          </TabsTrigger>
        </TabsList>

        <TabsContent value="oidc" className="mt-4">
          <OidcTab />
        </TabsContent>

        <TabsContent value="ldap" className="mt-4">
          <LdapTab />
        </TabsContent>

        <TabsContent value="saml" className="mt-4">
          <SamlTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}
