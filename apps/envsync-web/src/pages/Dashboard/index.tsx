import { Plus, UserPlus, Key, Activity, Database, Clock, ChevronRight, AlertCircle } from "lucide-react";
import { Link } from "react-router-dom";
import { PageShell } from "@/components/PageShell";
import { PageError } from "@/components/ui/page-error";
import { OnboardingBanner } from "@/components/OnboardingBanner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useDashboard, type DashboardStats } from "@/hooks/useDashboard";
import { formatLastUsed } from "@/lib/utils";
import { apiKeysPath, appDetailPath, orgAccessPath, projectCreatePath, projectsPath } from "@/lib/app-routes";
import { AgentWorkspace } from "@/pages/Agent/AgentWorkspace";

function activityDetail(text: string) {
  const cleaned = text
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "")
    .replace(/\b(in app|for environment type|for app)\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([.,])/g, "$1")
    .trim();
  return cleaned.replace(/^[.,\s]+|[.,\s]+$/g, "");
}

function StatValue({ value }: { value: number | null }) {
  if (value === null) {
    return (
      <span className="inline-flex items-center gap-1.5 text-amber-400">
        <AlertCircle className="size-4" />
        <span className="text-sm">Error</span>
      </span>
    );
  }
  return <>{value}</>;
}

export default function Dashboard() {
  const { stats, recentProjects, auditLogs, isLoading, auditLoading, error } = useDashboard();

  if (error) {
    return (
      <PageError
        title="Failed to load dashboard"
        message={error instanceof Error ? error.message : "An unexpected error occurred"}
        onRetry={() => window.location.reload()}
      />
    );
  }

  const hasProjects = stats.projectsCount !== null && stats.projectsCount > 0;

  return (
    <PageShell
      title="Dashboard"
      isLoading={isLoading}
      stats={[
        {
          label: stats.projectsCount === 1 ? "project" : "projects",
          value: <StatValue value={stats.projectsCount} />,
          tone: stats.projectsCount === null ? "warning" : "default",
        },
        {
          label: stats.variablesCount === 1 ? "config item" : "config items",
          value: <StatValue value={stats.variablesCount} />,
          tone: stats.variablesCount === null ? "warning" : "default",
        },
        {
          label: stats.teamMembersCount === 1 ? "team member" : "team members",
          value: <StatValue value={stats.teamMembersCount} />,
          tone: stats.teamMembersCount === null ? "warning" : "default",
        },
        {
          label: stats.apiKeysCount === 1 ? "API key" : "API keys",
          value: <StatValue value={stats.apiKeysCount} />,
          tone: stats.apiKeysCount === null ? "warning" : "default",
        },
      ]}
    >
      <AgentWorkspace />
      {/* Quick actions bar */}
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild size="sm">
          <Link to={projectCreatePath()}>
            <Plus className="size-4 mr-1.5" />
            Create Project
          </Link>
        </Button>
        <Button asChild size="sm" variant="outline">
          <Link to={orgAccessPath("users")}>
            <UserPlus className="size-4 mr-1.5" />
            Invite Member
          </Link>
        </Button>
        <Button asChild size="sm" variant="outline">
          <Link to={apiKeysPath()}>
            <Key className="size-4 mr-1.5" />
            API Keys
          </Link>
        </Button>
      </div>

      {/* 2-column grid: Projects + Recent Activity */}
      <div className="grid grid-cols-1 gap-0 @768px:grid-cols-2 border border-border rounded-xl overflow-hidden">
        {/* Column 1: Projects */}
        <div data-tour="tour-projects" className="border-b @768px:border-b-0 @768px:border-r border-border">
          <div className="flex items-center justify-between px-4 py-3 border-b border-border">
            <div className="flex items-center gap-2">
              <Database className="size-4 text-muted-foreground" />
              <h3 className="text-sm font-medium text-foreground">Projects</h3>
              {stats.projectsCount !== null && (
                <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                  {stats.projectsCount}
                </Badge>
              )}
            </div>
            <Link to={projectsPath()} className="text-xs text-muted-foreground transition-colors hover:text-foreground">
              View all
            </Link>
          </div>
          <div className="max-h-[280px] overflow-y-auto">
            {recentProjects.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <p className="text-xs text-muted-foreground">No projects yet</p>
                {!hasProjects && (
                  <Link to={projectCreatePath()} className="mt-1 inline-block text-xs text-foreground">
                    Create your first project →
                  </Link>
                )}
              </div>
            ) : (
              recentProjects.map((project) => (
                <Link
                  key={project.id}
                  to={appDetailPath(project.id)}
                  className="flex items-center justify-between px-4 py-2.5 hover:bg-muted/50 transition-colors border-b border-border last:border-0"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="size-7 rounded bg-muted flex items-center justify-center flex-shrink-0">
                      <span className="text-xs font-medium text-muted-foreground">
                        {project.name.charAt(0).toUpperCase()}
                      </span>
                    </div>
                    <span className="text-sm text-foreground truncate">{project.name}</span>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <span className="text-[11px] text-muted-foreground">
                      {(project.env_count ?? 0) + (project.secret_count ?? 0)}
                    </span>
                    <ChevronRight className="size-3 text-muted-foreground" />
                  </div>
                </Link>
              ))
            )}
          </div>
        </div>

        {/* Column 2: Recents */}
        <div>
          <div className="flex items-center justify-between px-4 py-3 border-b border-border">
            <div className="flex items-center gap-2">
              <Clock className="size-4 text-muted-foreground" />
              <h3 className="text-sm font-medium text-foreground">Recent Activity</h3>
            </div>
            <Link to="/audit" className="text-xs text-muted-foreground transition-colors hover:text-foreground">
              View all
            </Link>
          </div>
          <div className="max-h-[280px] overflow-y-auto">
            {auditLoading ? (
              <div className="px-4 py-4 space-y-3">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="flex items-center gap-2.5 animate-pulse">
                    <div className="size-7 rounded bg-muted" />
                    <div className="flex-1 space-y-1">
                      <div className="h-3 bg-muted rounded w-3/4" />
                      <div className="h-2 bg-muted rounded w-1/2" />
                    </div>
                  </div>
                ))}
              </div>
            ) : auditLogs.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <p className="text-xs text-muted-foreground">No recent activity</p>
              </div>
            ) : (
              auditLogs.slice(0, 6).map((log, idx) => (
                <div
                  key={log.id ?? idx}
                  className="flex items-start gap-2.5 px-4 py-2.5 border-b border-border last:border-0"
                >
                  <div className="size-7 rounded bg-muted flex items-center justify-center flex-shrink-0 mt-0.5">
                    <Activity className="size-3 text-muted-foreground" />
                  </div>
                  <div className="min-w-0 flex-1">
                    {(() => {
                      const action = (log.action || "activity").replace(/_/g, " ");
                      const detail = activityDetail(log.message || log.details || "");
                      const showDetail = detail.length > 0 && detail.toLowerCase() !== action.toLowerCase();
                      return (
                        <>
                          <p className="truncate text-sm text-foreground">{action}</p>
                          <p className="mt-0.5 truncate text-xs text-muted-foreground">
                            {showDetail ? `${detail} · ` : ""}
                            {log.created_at ? formatLastUsed(log.created_at) : ""}
                          </p>
                        </>
                      );
                    })()}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Onboarding banner - only shows for new users, dismissible */}
      <OnboardingBanner
        hasProjects={hasProjects}
        hasTeamMembers={(stats.teamMembersCount ?? 0) > 1}
        hasApiKeys={(stats.apiKeysCount ?? 0) > 0}
      />
    </PageShell>
  );
}
