"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCanListFindings } from "@/hooks/use-can-list-findings";
import {
  LayoutDashboard,
  Database,
  Boxes,
  Hammer,
  Globe,
  RefreshCw,
  Puzzle,
  Blocks,
  Webhook,
  ArrowRightLeft,
  Bot,
  BookOpen,
  GitPullRequestArrow,
  Workflow,
  Key,
  PackageCheck,
  FileSignature,
  BadgeCheck,
  Shield,
  ShieldBan,
  ShieldCheck,
  ShieldAlert,
  HelpCircle,
  ListChecks,
  Search,
  Bug,
  Inbox,
  FileCheck,
  Lock,
  Users,
  UsersRound,
  HardDrive,
  KeyRound,
  GitBranch,
  Settings,
  BarChart3,
  Recycle,
  Radio,
  Activity,
  HeartPulse,
  Scale,
  FolderSearch,
  ClipboardCheck,
  Filter,
  Gauge,
  ScrollText,
  Network,
  Crosshair,
  Hourglass,
  Plug,
  FolderKanban,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/providers/auth-provider";
import {
  hasCapability,
  CAP_SECURITY_REVIEW,
} from "@/components/auth/require-capability";
import { useFeatureFlags } from "@/providers/system-config-provider";
import { adminApi } from "@/lib/api/admin";
import { backendAtLeast, EXCEPTIONS_MIN } from "@/lib/backend-version";
import { useFormatHandlers } from "@/hooks/use-format-handlers";
import { backendSupportsMcp } from "@/lib/mcp/format";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarFooter,
  SidebarRail,
} from "@/components/ui/sidebar";
import { currentWebBuildLabel } from "@/lib/build-version";
import { ProjectSwitcher } from "./project-switcher";
import { useActiveProject } from "@/providers/project-provider";

interface NavItem {
  title: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
}

const overviewItems: NavItem[] = [
  { title: "Dashboard", href: "/", icon: LayoutDashboard },
];

const projectsItem: NavItem = { title: "Projects", href: "/projects", icon: FolderKanban };

const artifactItems: NavItem[] = [
  { title: "Repositories", href: "/repositories", icon: Database },
  { title: "Packages", href: "/packages", icon: Boxes },
  { title: "Builds", href: "/builds", icon: Hammer },
  { title: "Staging", href: "/staging", icon: GitPullRequestArrow },
  { title: "MCP Servers", href: "/mcp-servers", icon: Plug },
  { title: "Setup Guide", href: "/setup", icon: BookOpen },
  { title: "Request Exception", href: "/exceptions/request", icon: HelpCircle },
];

const integrationItems: NavItem[] = [
  { title: "Peers", href: "/peers", icon: Globe },
  { title: "Replication", href: "/replication", icon: RefreshCw },
  { title: "Sync Policies", href: "/sync-policies", icon: Workflow },
  { title: "Plugins", href: "/plugins", icon: Puzzle },
  { title: "Format Handlers", href: "/format-handlers", icon: Blocks },
  { title: "Webhooks", href: "/webhooks", icon: Webhook },
  { title: "Access Tokens", href: "/access-tokens", icon: Key },
  { title: "Migration", href: "/migration", icon: ArrowRightLeft },
];

const securityItems: NavItem[] = [
  { title: "Dashboard", href: "/security", icon: Shield },
  { title: "Scan Results", href: "/security/scans", icon: Search },
  { title: "Acknowledgements", href: "/security/acknowledgements", icon: BadgeCheck },
  { title: "Proxy Blocked", href: "/security/proxy-blocked", icon: ShieldBan },
  { title: "Vulnerabilities", href: "/security/findings", icon: Bug },
  { title: "Scan Queue", href: "/security/queue", icon: Inbox },
  { title: "Blast Radius", href: "/security/blast-radius", icon: Crosshair },
  { title: "DT Projects", href: "/security/dt-projects", icon: FolderSearch },
  { title: "Quality Gates", href: "/quality-gates", icon: ShieldCheck },
  { title: "Quality Checks", href: "/quality-checks", icon: ListChecks },
  { title: "Policies", href: "/security/policies", icon: FileCheck },
  { title: "License Policies", href: "/license-policies", icon: Scale },
  { title: "Curation", href: "/curation", icon: PackageCheck },
  { title: "Age Gate", href: "/age-gate", icon: Hourglass },
  { title: "Exceptions", href: "/exceptions", icon: ShieldAlert },
  { title: "Signing", href: "/signing", icon: FileSignature },
  { title: "Permissions", href: "/permissions", icon: Lock },
];

/** The one page a security reviewer who is not an admin can reach. */
const reviewerItems: NavItem[] = [
  { title: "Exceptions", href: "/exceptions", icon: ShieldAlert },
];

const operationsItems: NavItem[] = [
  { title: "Analytics", href: "/analytics", icon: BarChart3 },
  { title: "Downloads", href: "/downloads", icon: Network },
  { title: "Approvals", href: "/approvals", icon: ClipboardCheck },
  { title: "Promotion Rules", href: "/promotion-rules", icon: Filter },
  { title: "Health", href: "/system-health", icon: HeartPulse },
  { title: "Lifecycle", href: "/lifecycle", icon: Recycle },
  { title: "Monitoring", href: "/monitoring", icon: Activity },
  { title: "Telemetry", href: "/telemetry", icon: Radio },
];

const adminItems: NavItem[] = [
  projectsItem,
  { title: "Users", href: "/users", icon: Users },
  { title: "Groups", href: "/groups", icon: UsersRound },
  { title: "Service Accounts", href: "/service-accounts", icon: Bot },
  { title: "Rate Limits", href: "/rate-limits", icon: Gauge },
  { title: "Audit Log", href: "/audit", icon: ScrollText },
  { title: "Backups", href: "/backups", icon: HardDrive },
  { title: "SSO Providers", href: "/settings/sso", icon: KeyRound },
  { title: "CI/CD OIDC", href: "/settings/sso/ci", icon: GitBranch },
  { title: "Settings", href: "/settings", icon: Settings },
];

function NavGroup({
  label,
  items,
  pathname,
}: {
  label: string;
  items: NavItem[];
  pathname: string;
}) {
  return (
    <SidebarGroup>
      <SidebarGroupLabel>{label}</SidebarGroupLabel>
      <SidebarMenu>
        {items.map((item) => (
          <SidebarMenuItem key={item.href}>
            <SidebarMenuButton
              asChild
              isActive={pathname === item.href}
              tooltip={item.title}
            >
              <Link href={item.href}>
                <item.icon className="size-4" />
                <span>{item.title}</span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </SidebarGroup>
  );
}

export function AppSidebar() {
  const pathname = usePathname();
  const { isAuthenticated, user } = useAuth();
  const isAdmin = user?.is_admin ?? false;
  // A security reviewer is not an admin, so the admin-only Security group
  // below would hide the one page they exist to use. `hasCapability` is true
  // for admins too, hence the explicit `&& !isAdmin` on the standalone group.
  const isReviewer = hasCapability(user, CAP_SECURITY_REVIEW);
  const flags = useFeatureFlags();
  // The drill-down answers only an unscoped instance admin (artifact-keeper#5865):
  // a repository-scoped admin token gets 403 and an older backend 404.
  const canListFindings = useCanListFindings();
  const { projects, projectsLoaded } = useActiveProject();

  // Global admins find Projects under Administration. The Administration group
  // is hidden from everyone else, so a project admin gets the link under
  // Overview instead. Finding out whether someone administers a project costs
  // several requests, so it is not done on every page: until a page has asked,
  // the link is shown, and it goes away once the list is known to be empty.
  const visibleOverviewItems =
    isAuthenticated && !isAdmin && (projects.length > 0 || !projectsLoaded)
      ? [...overviewItems, projectsItem]
      : overviewItems;

  const { data: health } = useQuery({
    queryKey: ["health"],
    queryFn: () => adminApi.getHealth(),
    enabled: isAuthenticated,
    staleTime: 5 * 60 * 1000,
  });

  // The MCP catalog only exists on a backend that registers the `mcp`
  // format (artifact-keeper#5253); an older one would show an empty page.
  const { data: formatHandlers } = useFormatHandlers();
  const mcpSupported = backendSupportsMcp(Array.isArray(formatHandlers) ? formatHandlers : undefined);
  // The exception queue needs backend EXCEPTIONS_MIN (artifact-keeper#5782,
  // #5783); an older one 404s every call, so its entries are hidden there.
  const exceptionsSupported = backendAtLeast(health?.version, EXCEPTIONS_MIN);
  const visibleArtifactItems = artifactItems.filter(
    (item) =>
      (mcpSupported || item.href !== "/mcp-servers") &&
      (exceptionsSupported || item.href !== "/exceptions/request"),
  );

  // For integration items, non-admin authenticated users don't see Migration
  const visibleIntegrationItems = isAdmin
    ? integrationItems
    : integrationItems.filter((item) => item.href !== "/migration");

  // Hide scanner-dependent security entries when the backend reports no
  // scanner configured (#271). "Scan Results" needs Trivy or OpenSCAP;
  // "DT Projects" needs the Dependency-Track integration. The rest of the
  // Security group (policies, permissions, quality gates) is always shown
  // since it doesn't depend on a scanner being wired up.
  const visibleSecurityItems = securityItems.filter((item) => {
    if (item.href === "/security/scans") {
      return flags.trivyEnabled || flags.openscapEnabled;
    }
    if (item.href === "/security/dt-projects") {
      return flags.dependencyTrackEnabled;
    }
    if (item.href === "/security/findings") {
      return canListFindings;
    }
    if (item.href === "/exceptions") {
      return exceptionsSupported;
    }
    return true;
  });

  const webBuild = currentWebBuildLabel();
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild>
              <Link href="/">
                <Image
                  src="/logo-96.png"
                  alt="Artifact Keeper"
                  width={32}
                  height={32}
                />
                <div className="flex flex-col gap-0.5 leading-none">
                  <span className="font-semibold">Artifact Keeper</span>
                  <span
                    className="text-xs text-muted-foreground"
                    title={webBuild.title}
                    data-testid="app-version"
                  >
                    Web {webBuild.label}
                    {health?.version ? ` / Server ${health.version}` : ""}
                    {health?.dirty && health?.commit
                      ? ` (${health.commit.slice(0, 7)})`
                      : ""}
                  </span>
                </div>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent className="pb-4">
        {isAuthenticated && <ProjectSwitcher />}
        <NavGroup label="Overview" items={visibleOverviewItems} pathname={pathname} />
        <NavGroup label="Artifacts" items={visibleArtifactItems} pathname={pathname} />
        {isAuthenticated && (
          <NavGroup
            label="Integration"
            items={visibleIntegrationItems}
            pathname={pathname}
          />
        )}
        {isReviewer && !isAdmin && exceptionsSupported && (
          <NavGroup
            label="Security"
            items={reviewerItems}
            pathname={pathname}
          />
        )}
        {isAdmin && (
          <>
            <NavGroup
              label="Security"
              items={visibleSecurityItems}
              pathname={pathname}
            />
            <NavGroup
              label="Operations"
              items={operationsItems}
              pathname={pathname}
            />
            <NavGroup
              label="Administration"
              items={adminItems}
              pathname={pathname}
            />
          </>
        )}
      </SidebarContent>
      <SidebarFooter />
      <SidebarRail />
    </Sidebar>
  );
}
