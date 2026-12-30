import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { LockKeyhole, Users, ShieldCheck } from "lucide-react";
import { toast } from "sonner";

import { api } from "@/api";
import { sdk } from "@/api/base";
import { API_KEYS } from "@/constants";
import { useAuthContext } from "@/contexts/auth";
import { PageShell } from "@/components/PageShell";
import { Button } from "@/components/ui/button";
import { confirmAction } from "@/components/ui/confirm";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { appDetailPath } from "@/lib/app-routes";

const relationPriority = { viewer: 1, editor: 2, admin: 3 } as const;
const sourceOrder = ["org", "direct", "team"] as const;
const sourceLabel: Record<(typeof sourceOrder)[number], string> = {
  org: "Organization",
  direct: "Direct",
  team: "Team",
};

const ProjectAccess = () => {
  const { appId } = useParams();
  const { isLoading: isAuthLoading, isAuthenticated } = useAuthContext();
  const authEnabled = !isAuthLoading && isAuthenticated;

  const [subjectType, setSubjectType] = useState<"user" | "team">("user");
  const [subjectId, setSubjectId] = useState("");
  const [relation, setRelation] = useState<"viewer" | "editor" | "admin">("viewer");
  const [activeSection, setActiveSection] = useState<"access" | "effective" | "environments">("access");
  const [envTypeId, setEnvTypeId] = useState("");

  const appQuery = api.applications.allApplications({ enabled: authEnabled });
  const project = useMemo(
    () => appQuery.data.find((entry) => entry.id === appId),
    [appQuery.data, appId],
  );

  const { data: permissions } = api.permissions.getMyPermissions({ enabled: authEnabled });
  const canManage = Boolean(permissions?.can_manage_apps);
  const { data: grants = [] } = api.permissions.getAppGrants(appId, { enabled: authEnabled });
  const { data: effectiveAccess = [] } = api.permissions.getAppEffectiveAccess(appId, { enabled: authEnabled });
  const { data: teams = [] } = api.teams.getTeams({ enabled: authEnabled });
  const { data: users = [] } = api.users.getAllUsers({ enabled: authEnabled });
  const { data: envTypes = [] } = useQuery({
    queryKey: [API_KEYS.ALL_ENVIRONMENT_TYPES, appId],
    queryFn: async () => {
      if (!appId) return [];
      const app = await sdk.applications.getApp(appId);
      return app.env_types ?? [];
    },
    enabled: authEnabled && Boolean(appId),
  });
  const { data: envGrants = [] } = api.permissions.getEnvTypeGrants(envTypeId, {
    enabled: authEnabled && Boolean(envTypeId),
  });

  const grantAccess = api.permissions.grantAppAccess({
    onSuccess: () => toast.success("Access granted"),
    onError: ({ error }) => toast.error(error.message || "Failed to grant access"),
  });
  const revokeAccess = api.permissions.revokeAppAccess({
    onSuccess: () => toast.success("Access revoked"),
    onError: ({ error }) => toast.error(error.message || "Failed to revoke access"),
  });
  const grantEnvAccess = api.permissions.grantEnvTypeAccess({
    onSuccess: () => toast.success("Environment access granted"),
    onError: ({ error }) => toast.error(error.message || "Failed to grant environment access"),
  });
  const revokeEnvAccess = api.permissions.revokeEnvTypeAccess({
    onSuccess: () => toast.success("Environment access revoked"),
    onError: ({ error }) => toast.error(error.message || "Failed to revoke environment access"),
  });

  useEffect(() => {
    if (!envTypes.length) {
      setEnvTypeId("");
      return;
    }
    if (!envTypes.some((envType) => envType.id === envTypeId)) {
      setEnvTypeId(envTypes[0]!.id);
    }
  }, [envTypes, envTypeId]);

  const subjectOptions = subjectType === "user"
    ? users.map((entry) => ({
        id: entry.id,
        label: entry.full_name || entry.email,
        sublabel: entry.email,
      }))
    : teams.map((entry) => ({
        id: entry.id,
        label: entry.name,
        sublabel: entry.description || "Team",
      }));

  const handleGrant = () => {
    if (!appId || !subjectId) return;
    grantAccess.mutate({
      appId,
      payload: { subject_id: subjectId, subject_type: subjectType, relation },
    });
  };

  const handleEnvGrant = () => {
    if (!envTypeId || !subjectId) return;
    grantEnvAccess.mutate({
      envTypeId,
      payload: { subject_id: subjectId, subject_type: subjectType, relation },
    });
  };

  const grantSummary = useMemo(() => {
    const directUsers = grants.filter((grant) => grant.subject_type === "user").length;
    const directTeams = grants.filter((grant) => grant.subject_type === "team").length;
    const inherited = effectiveAccess.filter((entry) => entry.sources.includes("team")).length;
    const orgUsers = effectiveAccess.filter((entry) => entry.sources.includes("org")).length;
    return { directUsers, directTeams, inherited, orgUsers };
  }, [effectiveAccess, grants]);

  const effectiveTeamAccess = useMemo(
    () =>
      grants
        .filter((grant) => grant.subject_type === "team")
        .map((grant) => ({
          ...grant,
          teamName: teams.find((entry) => entry.id === grant.subject_id)?.name || grant.subject_id,
          source: "direct team grant" as const,
        }))
        .sort((left, right) => left.teamName.localeCompare(right.teamName)),
    [grants, teams],
  );

  const handleSectionChange = (value: string) => {
    if (value === "effective") {
      setActiveSection("effective");
      return;
    }
    if (value === "environments") {
      setActiveSection("environments");
      return;
    }
    setActiveSection("access");
  };

  if (isAuthLoading || appQuery.isPending) {
    return (
      <PageShell title="Project Access" icon={LockKeyhole} isLoading>
        {null}
      </PageShell>
    );
  }

  if (!appId || !project) {
    return (
      <div className="animate-page-enter rounded-lg border border-dashed border-border bg-card/60 p-8 text-center text-muted-foreground">
        Project not found.
      </div>
    );
  }

  return (
    <div className="animate-page-enter space-y-6">
      <PageShell
        title="Project Access"
        description="People and teams that can open this project."
        icon={LockKeyhole}
        actions={
          <Button asChild variant="outline" className="border-border text-foreground">
            <Link to={appDetailPath(appId)}>Back to project</Link>
          </Button>
        }
        stats={[
          grantSummary.directUsers > 0
            ? {
                label: grantSummary.directUsers === 1 ? "direct user" : "direct users",
                value: (
                  <span data-testid="project-access-summary-direct-users">
                    {grantSummary.directUsers}
                  </span>
                ),
              }
            : null,
          grantSummary.directTeams > 0
            ? {
                label: grantSummary.directTeams === 1 ? "team grant" : "team grants",
                value: (
                  <span data-testid="project-access-summary-team-grants">
                    {grantSummary.directTeams}
                  </span>
                ),
              }
            : null,
          grantSummary.inherited > 0
            ? {
                label: grantSummary.inherited === 1 ? "inherited user" : "inherited users",
                value: (
                  <span data-testid="project-access-summary-inherited-users">
                    {grantSummary.inherited}
                  </span>
                ),
              }
            : null,
        ].filter((stat): stat is NonNullable<typeof stat> => stat !== null)}
        secondaryNav={
          <Tabs data-testid="project-access-tabs" value={activeSection} onValueChange={handleSectionChange}>
            <TabsList className="h-auto bg-transparent p-0">
              <TabsTrigger data-testid="project-access-tab-control" value="access" className="rounded-xl text-foreground data-[state=active]:bg-accent data-[state=active]:text-foreground">
                Access Control
              </TabsTrigger>
              <TabsTrigger data-testid="project-access-tab-effective" value="effective" className="rounded-xl text-muted-foreground data-[state=active]:bg-accent data-[state=active]:text-foreground">
                Effective Permissions
              </TabsTrigger>
              <TabsTrigger data-testid="project-access-tab-environments" value="environments" className="rounded-xl text-muted-foreground data-[state=active]:bg-accent data-[state=active]:text-foreground">
                Environments
              </TabsTrigger>
            </TabsList>
          </Tabs>
        }
      >
      {activeSection === "access" && (
        <div data-testid="project-access-panel-control" className="space-y-4">
          <Card className="border-border bg-card/70">
            <CardHeader>
              <CardTitle className="text-foreground">Grant Access</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid gap-3 md:grid-cols-[9rem_minmax(0,1fr)_9rem_auto] md:items-end">
                <div className="space-y-2">
                  <p className="text-sm text-muted-foreground">Subject type</p>
                  <Select
                    value={subjectType}
                    onValueChange={(value) => {
                      setSubjectType(value as "user" | "team");
                      setSubjectId("");
                    }}
                  >
                    <SelectTrigger aria-label="Subject type" className="bg-card text-foreground">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="border-border bg-card">
                      <SelectItem value="user" className="text-foreground">User</SelectItem>
                      <SelectItem value="team" className="text-foreground">Team</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <p className="text-sm text-muted-foreground">Subject</p>
                  <Select value={subjectId} onValueChange={setSubjectId}>
                    <SelectTrigger aria-label={`Subject, ${subjectType}`} className="bg-card text-foreground">
                      <SelectValue placeholder={`Select ${subjectType}`} />
                    </SelectTrigger>
                    <SelectContent className="border-border bg-card">
                      {subjectOptions.map((option) => (
                        <SelectItem key={option.id} value={option.id} className="text-foreground">
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <p className="text-sm text-muted-foreground">Access level</p>
                  <Select value={relation} onValueChange={(value) => setRelation(value as "viewer" | "editor" | "admin")}>
                    <SelectTrigger aria-label="Access level" className="bg-card text-foreground">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="border-border bg-card">
                      <SelectItem value="viewer" className="text-foreground">Viewer</SelectItem>
                      <SelectItem value="editor" className="text-foreground">Editor</SelectItem>
                      <SelectItem value="admin" className="text-foreground">Admin</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <Button
                  
                  onClick={handleGrant}
                  disabled={!canManage || !subjectId}
                >
                  Grant access
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card className="border-border bg-card/70">
            <CardHeader>
              <CardTitle className="text-foreground">Direct Grants</CardTitle>
            </CardHeader>
            <CardContent>
              {grants.length === 0 ? (
                <p className="text-sm text-muted-foreground">No direct grants.</p>
              ) : (
              <Table>
                <TableHeader>
                  <TableRow className="border-border hover:bg-transparent">
                    <TableHead className="text-muted-foreground">Subject</TableHead>
                    <TableHead className="text-muted-foreground">Type</TableHead>
                    <TableHead className="text-muted-foreground">Relation</TableHead>
                    <TableHead className="text-right text-muted-foreground">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {grants.map((grant) => {
                    const label = grant.subject_type === "user"
                      ? users.find((entry) => entry.id === grant.subject_id)?.email || grant.subject_id
                      : teams.find((entry) => entry.id === grant.subject_id)?.name || grant.subject_id;

                    return (
                      <TableRow key={`${grant.subject_type}-${grant.subject_id}-${grant.relation}`} className="border-border">
                        <TableCell className="text-foreground">
                          <span className={grant.subject_type === "user" ? "hdx-mask" : undefined}>{label}</span>
                        </TableCell>
                        <TableCell className="text-muted-foreground capitalize">{grant.subject_type}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className="border-border font-normal text-foreground">
                            {grant.relation}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          {canManage && (
                            <Button
                              variant="ghost"
                              className="text-red-300 hover:bg-red-950 hover:text-red-200"
                              onClick={async () => {
                                const confirmed = await confirmAction({
                                  title: `Revoke access for ${label}?`,
                                  description: `They lose the ${grant.relation} access granted here to this project. Access from a role or another team stays.`,
                                  action: "Revoke access",
                                });
                                if (confirmed) revokeAccess.mutate({ appId, payload: grant });
                              }}
                            >
                              Revoke
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              )}
            </CardContent>
          </Card>
        </div>
      )}
      {activeSection === "effective" && (
        <div data-testid="project-access-panel-effective" className="space-y-4">
          <Card data-testid="project-access-effective-users" className="border-border bg-card/70">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-foreground">
                <Users className="size-5 text-muted-foreground" />
                Effective User Access
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow className="border-border hover:bg-transparent">
                    <TableHead className="text-muted-foreground">User</TableHead>
                    <TableHead className="text-muted-foreground">Effective Role</TableHead>
                    <TableHead className="text-muted-foreground">Source</TableHead>
                    <TableHead className="text-muted-foreground">Inherited Teams</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {effectiveAccess.length === 0 ? (
                    <TableRow className="border-border">
                      <TableCell colSpan={4} className="py-8 text-center text-sm text-muted-foreground">
                        No one has access yet.
                      </TableCell>
                    </TableRow>
                  ) : effectiveAccess
                    .slice()
                    .sort((a, b) => (relationPriority[b.relation || "viewer"] || 0) - (relationPriority[a.relation || "viewer"] || 0))
                    .map((entry) => (
                      <TableRow key={entry.user_id} className="border-border">
                        <TableCell className="text-foreground">
                          <span className="hdx-mask">{entry.email}</span>
                        </TableCell>
                        <TableCell>
                          {entry.relation ? (
                            <Badge variant="outline" className="border-border font-normal text-foreground">
                              {entry.relation}
                            </Badge>
                          ) : (
                            <Badge variant="secondary" className="bg-muted text-muted-foreground">No access</Badge>
                          )}
                        </TableCell>
                        <TableCell>
                          {entry.sources.length ? (
                            <div className="flex flex-wrap gap-2">
                              {sourceOrder
                                .filter((source) => entry.sources.includes(source))
                                .map((source) => (
                                  <Badge key={source} variant="secondary" className="bg-blue-500/10 text-blue-300">
                                    {sourceLabel[source]}
                                  </Badge>
                                ))}
                            </div>
                          ) : (
                            <span className="text-tertiary">-</span>
                          )}
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {entry.teams.length ? entry.teams.join(", ") : "-"}
                        </TableCell>
                      </TableRow>
                    ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card data-testid="project-access-effective-teams" className="border-border bg-card/70">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-foreground">
                <ShieldCheck className="size-5 text-blue-400" />
                Effective Team Access
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow className="border-border hover:bg-transparent">
                    <TableHead className="text-muted-foreground">Team</TableHead>
                    <TableHead className="text-muted-foreground">Granted Role</TableHead>
                    <TableHead className="text-muted-foreground">Source</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {effectiveTeamAccess.length ? (
                    effectiveTeamAccess.map((grant) => (
                      <TableRow key={`${grant.subject_id}-${grant.relation}`} className="border-border">
                        <TableCell className="text-foreground">{grant.teamName}</TableCell>
                        <TableCell>
                          <Badge variant="outline" className="border-border font-normal text-foreground">
                            {grant.relation}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-muted-foreground">{grant.source}</TableCell>
                      </TableRow>
                    ))
                  ) : (
                    <TableRow className="border-border">
                      <TableCell colSpan={3} className="py-8 text-center text-tertiary">
                        No team grants in effect.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
      )}
      {activeSection === "environments" && (
        <div data-testid="project-access-panel-environments" className="space-y-4">
          <Card className="border-border bg-card/70">
            <CardHeader>
              <CardTitle className="text-foreground">Grant environment access</CardTitle>
            </CardHeader>
            <CardContent>
              {envTypes.length === 0 ? (
                <p className="text-sm text-muted-foreground">This project has no environments yet.</p>
              ) : (
                <div className="grid gap-3 md:grid-cols-[9rem_9rem_minmax(0,1fr)_9rem_auto] md:items-end">
                  <div className="space-y-2">
                    <p className="text-sm text-muted-foreground">Environment</p>
                    <Select value={envTypeId} onValueChange={setEnvTypeId}>
                      <SelectTrigger aria-label="Select environment" data-testid="project-access-env-select" className="bg-card text-foreground">
                        <SelectValue placeholder="Select environment" />
                      </SelectTrigger>
                      <SelectContent className="border-border bg-card">
                        {envTypes.map((envType) => (
                          <SelectItem key={envType.id} value={envType.id} className="text-foreground">
                            {envType.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <p className="text-sm text-muted-foreground">Subject type</p>
                    <Select
                      value={subjectType}
                      onValueChange={(value) => {
                        setSubjectType(value as "user" | "team");
                        setSubjectId("");
                      }}
                    >
                      <SelectTrigger aria-label="Subject type" className="bg-card text-foreground">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="border-border bg-card">
                        <SelectItem value="user" className="text-foreground">User</SelectItem>
                        <SelectItem value="team" className="text-foreground">Team</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <p className="text-sm text-muted-foreground">Subject</p>
                    <Select value={subjectId} onValueChange={setSubjectId}>
                      <SelectTrigger aria-label={`Subject, ${subjectType}`} className="bg-card text-foreground">
                        <SelectValue placeholder={`Select ${subjectType}`} />
                      </SelectTrigger>
                      <SelectContent className="border-border bg-card">
                        {subjectOptions.map((option) => (
                          <SelectItem key={option.id} value={option.id} className="text-foreground">
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <p className="text-sm text-muted-foreground">Access level</p>
                    <Select value={relation} onValueChange={(value) => setRelation(value as "viewer" | "editor" | "admin")}>
                      <SelectTrigger aria-label="Access level" className="bg-card text-foreground">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="border-border bg-card">
                        <SelectItem value="viewer" className="text-foreground">Viewer</SelectItem>
                        <SelectItem value="editor" className="text-foreground">Editor</SelectItem>
                        <SelectItem value="admin" className="text-foreground">Admin</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <Button
                    data-testid="project-access-env-grant"
                    onClick={handleEnvGrant}
                    disabled={!canManage || !subjectId || !envTypeId}
                  >
                    Grant access
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="border-border bg-card/70">
            <CardHeader>
              <CardTitle className="text-foreground">Environment grants</CardTitle>
            </CardHeader>
            <CardContent>
              {!envTypeId ? (
                <p className="text-sm text-muted-foreground">Select an environment to list grants.</p>
              ) : envGrants.length === 0 ? (
                <p className="text-sm text-muted-foreground">No direct grants on this environment.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow className="border-border hover:bg-transparent">
                      <TableHead className="text-muted-foreground">Subject</TableHead>
                      <TableHead className="text-muted-foreground">Type</TableHead>
                      <TableHead className="text-muted-foreground">Relation</TableHead>
                      <TableHead className="text-right text-muted-foreground">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {envGrants.map((grant) => {
                      const label = grant.subject_type === "user"
                        ? users.find((entry) => entry.id === grant.subject_id)?.email || grant.subject_id
                        : teams.find((entry) => entry.id === grant.subject_id)?.name || grant.subject_id;

                      return (
                        <TableRow key={`${grant.subject_type}-${grant.subject_id}-${grant.relation}`} className="border-border">
                          <TableCell className="text-foreground">
                            <span className={grant.subject_type === "user" ? "hdx-mask" : undefined}>{label}</span>
                          </TableCell>
                          <TableCell className="text-muted-foreground capitalize">{grant.subject_type}</TableCell>
                          <TableCell>
                            <Badge variant="outline" className="border-border font-normal text-foreground">
                              {grant.relation}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right">
                            {canManage && (
                              <Button
                                data-testid="project-access-env-revoke"
                                variant="ghost"
                                className="text-red-300 hover:bg-red-950 hover:text-red-200"
                                onClick={async () => {
                                  const confirmed = await confirmAction({
                                    title: `Revoke access for ${label}?`,
                                    description: `They lose the ${grant.relation} access granted here to this environment. Access from a role or another team stays.`,
                                    action: "Revoke access",
                                  });
                                  if (confirmed) revokeEnvAccess.mutate({ envTypeId, payload: grant });
                                }}
                              >
                                Revoke
                              </Button>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      )}
      </PageShell>
    </div>
  );
};

export default ProjectAccess;
