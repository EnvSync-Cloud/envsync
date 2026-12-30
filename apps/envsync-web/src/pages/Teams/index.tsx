import { useMemo, useState } from "react";
import { Users, Plus, UserPlus, ShieldAlert, Trash2, Pencil, UserMinus } from "lucide-react";
import { toast } from "sonner";

import { api } from "@/api";
import { useAuthContext } from "@/contexts/auth";
import { PageShell } from "@/components/PageShell";
import { PageError } from "@/components/ui/page-error";
import { Button } from "@/components/ui/button";
import { confirmAction } from "@/components/ui/confirm";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";

const DEFAULT_COLORS = ["#8b5cf6", "#06b6d4", "#22c55e", "#f59e0b", "#ef4444"];

const Teams = () => {
  const { user, isLoading: isAuthLoading, isAuthenticated } = useAuthContext();
  const canManage = Boolean(user?.role?.is_admin || user?.role?.is_master);
  const authEnabled = !isAuthLoading && isAuthenticated;

  const { data: teams = [], isLoading: teamsLoading, error: teamsError, refetch: refetchTeams } = api.teams.getTeams({ enabled: authEnabled });
  const { data: roles = [] } = api.roles.getAllRoles({ enabled: authEnabled });
  const { data: users = [] } = api.users.getAllUsers({ enabled: authEnabled });

  const [selectedTeamId, setSelectedTeamId] = useState<string | null>(null);
  const { data: selectedTeam } = api.teams.getTeam(selectedTeamId || undefined, {
    enabled: authEnabled,
  });

  const createTeam = api.teams.createTeam({
    onSuccess: () => toast.success("Team created"),
    onError: ({ error }) => toast.error(error.message || "Failed to create team"),
  });
  const updateTeam = api.teams.updateTeam({
    onSuccess: () => toast.success("Team updated"),
    onError: ({ error }) => toast.error(error.message || "Failed to update team"),
  });
  const deleteTeam = api.teams.deleteTeam({
    onSuccess: () => {
      toast.success("Team deleted");
      setSelectedTeamId(null);
    },
    onError: ({ error }) => toast.error(error.message || "Failed to delete team"),
  });
  const addMember = api.teams.addMember({
    onSuccess: () => toast.success("Member added"),
    onError: ({ error }) => toast.error(error.message || "Failed to add member"),
  });
  const removeMember = api.teams.removeMember({
    onSuccess: () => toast.success("Member removed"),
    onError: ({ error }) => toast.error(error.message || "Failed to remove member"),
  });
  const assignRole = api.teams.assignRole({
    onSuccess: () => toast.success("Team role assigned"),
    onError: ({ error }) => toast.error(error.message || "Failed to assign role"),
  });
  const unassignRole = api.teams.unassignRole({
    onSuccess: () => toast.success("Team role removed"),
    onError: ({ error }) => toast.error(error.message || "Failed to remove role"),
  });

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingTeamId, setEditingTeamId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [color, setColor] = useState(DEFAULT_COLORS[0]);

  const [memberUserId, setMemberUserId] = useState("");
  const [teamRoleId, setTeamRoleId] = useState("");
  const [searchQuery, setSearchQuery] = useState("");

  const selectedRoleName = useMemo(() => {
    if (!selectedTeam?.role_id) return "No team role";
    return roles.find((role) => role.id === selectedTeam.role_id)?.name || "Assigned role";
  }, [roles, selectedTeam]);

  const memberIds = useMemo(
    () => new Set(selectedTeam?.members.map((member) => member.user_id) || []),
    [selectedTeam],
  );

  const availableUsers = useMemo(
    () => users.filter((entry) => !memberIds.has(entry.id)),
    [users, memberIds],
  );
  const filteredTeams = useMemo(
    () =>
      teams.filter((team) =>
        `${team.name} ${team.description || ""}`.toLowerCase().includes(searchQuery.toLowerCase())
      ),
    [searchQuery, teams]
  );
  const openCreate = () => {
    setEditingTeamId(null);
    setName("");
    setDescription("");
    setColor(DEFAULT_COLORS[0]);
    setEditorOpen(true);
  };

  const openEdit = () => {
    if (!selectedTeam) return;
    setEditingTeamId(selectedTeam.id);
    setName(selectedTeam.name);
    setDescription(selectedTeam.description || "");
    setColor(selectedTeam.color || DEFAULT_COLORS[0]);
    setEditorOpen(true);
  };

  const saveTeam = () => {
    if (!name.trim()) return;
    if (editingTeamId) {
      updateTeam.mutate({
        id: editingTeamId,
        payload: { name: name.trim(), description: description.trim() || undefined, color },
      });
    } else {
      createTeam.mutate({
        name: name.trim(),
        description: description.trim() || undefined,
        color,
      });
    }
    setEditorOpen(false);
  };

  const askDeleteTeam = async () => {
    if (!selectedTeam) return;
    const count = selectedTeam.members.length;
    const confirmed = await confirmAction({
      title: `Delete team ${selectedTeam.name}?`,
      description: `${count === 1 ? "1 member loses" : `${count} members lose`} the access they have through this team. This can't be undone.`,
      action: "Delete team",
    });
    if (confirmed) deleteTeam.mutate(selectedTeam.id);
  };

  const askRemoveMember = async (member: { user_id: string; full_name?: string | null; email: string }) => {
    if (!selectedTeam) return;
    const confirmed = await confirmAction({
      title: `Remove ${member.full_name || member.email} from ${selectedTeam.name}?`,
      description: "They lose the access they have through this team. You can add them again later.",
      action: "Remove member",
    });
    if (confirmed) removeMember.mutate({ teamId: selectedTeam.id, userId: member.user_id });
  };

  if (teamsError) {
    return (
      <PageError
        title="Failed to load teams"
        message={teamsError instanceof Error ? teamsError.message : "An unexpected error occurred"}
        onRetry={() => refetchTeams()}
      />
    );
  }

  return (
    <div className="animate-page-enter space-y-6">
      <PageShell
        title="Teams"
        description="Groups of members that share access to projects."
        icon={Users}
        isLoading={teamsLoading}
        stickyActions
        actions={
          canManage ? (
            <Button data-testid="teams-create" onClick={openCreate}>
              <Plus className="mr-2 size-4" />
              New Team
            </Button>
          ) : null
        }
      >
        <Card data-testid="teams-directory-list" className="border-border bg-card/70">
          <CardHeader>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <Input
                aria-label="Search teams"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search teams…"
                className="max-w-sm bg-card text-foreground"
              />
            </div>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow className="border-border hover:bg-transparent">
                  <TableHead className="text-muted-foreground">Name</TableHead>
                  <TableHead className="text-muted-foreground">Description</TableHead>
                  <TableHead className="text-muted-foreground">Team Role</TableHead>
                  <TableHead className="text-muted-foreground">Updated</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredTeams.length === 0 ? (
                  <TableRow className="border-border hover:bg-transparent">
                    <TableCell colSpan={4} className="h-32 text-center">
                      <div className="flex flex-col items-center gap-3">
                        <Users className="size-8 text-tertiary" />
                        <div>
                          <p className="font-medium text-muted-foreground">No teams yet</p>
                          <p className="mt-1 text-sm text-tertiary">Create your first team to start managing access.</p>
                        </div>
                        {canManage && (
                          <Button variant="outline" className="border-border text-foreground" onClick={openCreate}>
                            <Plus className="mr-2 size-4" />
                            Create your first team
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ) : (
                filteredTeams.map((team) => (
                  <TableRow
                    key={team.id}
                    data-testid={`teams-row-${team.id}`}
                    className={`cursor-pointer border-border ${selectedTeamId === team.id ? "bg-card" : "hover:bg-card/60"}`}
                    onClick={() => setSelectedTeamId(team.id)}
                  >
                    <TableCell className="font-medium text-foreground">
                      <div className="flex items-center gap-2">
                        <span className="size-3 rounded-full" style={{ backgroundColor: team.color }} />
                        <button
                          type="button"
                          className="text-left font-medium underline-offset-2 hover:underline"
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelectedTeamId(team.id);
                          }}
                        >
                          {team.name}
                        </button>
                      </div>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{team.description || "No description"}</TableCell>
                    <TableCell>
                      {team.role_id ? (
                        <Badge variant="outline" className="border-border font-normal text-foreground">
                          {roles.find((role) => role.id === team.role_id)?.name || "Assigned"}
                        </Badge>
                      ) : (
                        <Badge variant="secondary" className="bg-muted text-muted-foreground">
                          None
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {new Date(team.updated_at).toLocaleDateString()}
                    </TableCell>
                  </TableRow>
                )))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
        <Dialog open={Boolean(selectedTeamId)} onOpenChange={(open) => { if (!open) setSelectedTeamId(null); }}>
          <DialogContent className="max-h-[85vh] overflow-y-auto border-border bg-card sm:max-w-3xl" data-testid="teams-detail-panel">
          <DialogHeader className="pr-8">
            <DialogTitle className="text-foreground">
              {selectedTeam ? selectedTeam.name : "Team"}
            </DialogTitle>
            <p className="text-sm text-muted-foreground">
              {selectedTeam
                ? "Members inherit the team role and any app access granted to this team."
                : "Pick a team from the directory to manage membership and the shared role."}
            </p>
          </DialogHeader>
          {selectedTeam && canManage && (
            <div className="flex gap-2">
              <Button variant="outline" className="border-border text-foreground" onClick={openEdit}>
                <Pencil className="mr-2 size-4" />
                Edit
              </Button>
              <Button
                variant="outline"
                className="border-red-700 text-red-300 hover:bg-red-950"
                onClick={() => void askDeleteTeam()}
              >
                <Trash2 className="mr-2 size-4" />
                Delete
              </Button>
            </div>
          )}
          <div className="space-y-6">
            {selectedTeam ? (
              <>
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="rounded-lg border border-border bg-card/70 p-4">
                    <div className="mb-3 flex items-center gap-2">
                      <ShieldAlert className="size-4 text-muted-foreground" />
                      <h3 className="font-medium text-foreground">Team Role</h3>
                    </div>
                    <p className="mb-3 text-sm text-muted-foreground">
                      Team members keep their direct org role and also inherit this team-scoped role bundle.
                    </p>
                    <div className="mb-3 flex items-center gap-2">
                      <Badge variant="outline" className="border-border font-normal text-foreground">
                        {selectedRoleName}
                      </Badge>
                    </div>
                    {canManage && (
                      <div className="flex gap-2">
                        <Select value={teamRoleId} onValueChange={setTeamRoleId}>
                          <SelectTrigger aria-label="Choose role" className="bg-card text-foreground">
                            <SelectValue placeholder="Choose role" />
                          </SelectTrigger>
                          <SelectContent className="border-border bg-card">
                            {roles
                              .filter((role) => !role.isMaster)
                              .map((role) => (
                                <SelectItem key={role.id} value={role.id} className="text-foreground">
                                  {role.name}
                                </SelectItem>
                              ))}
                          </SelectContent>
                        </Select>
                        <Button
                          
                          onClick={() => teamRoleId && assignRole.mutate({ teamId: selectedTeam.id, role_id: teamRoleId })}
                        >
                          Assign
                        </Button>
                        {selectedTeam.role_id && (
                          <Button
                            variant="outline"
                            className="border-border text-foreground"
                            onClick={() => unassignRole.mutate({ teamId: selectedTeam.id })}
                          >
                            Clear
                          </Button>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="rounded-lg border border-border bg-card/70 p-4">
                    <div className="mb-3 flex items-center gap-2">
                      <UserPlus className="size-4 text-muted-foreground" />
                      <h3 className="font-medium text-foreground">Add Member</h3>
                    </div>
                    <p className="mb-3 text-sm text-muted-foreground">
                      App access can be granted to the team, and every member inherits that access automatically.
                    </p>
                    {canManage ? (
                      <div className="flex gap-2">
                        <Select value={memberUserId} onValueChange={setMemberUserId}>
                          <SelectTrigger aria-label="Select user" className="bg-card text-foreground">
                            <SelectValue placeholder="Select user" />
                          </SelectTrigger>
                          <SelectContent className="border-border bg-card">
                            {availableUsers.map((entry) => (
                              <SelectItem key={entry.id} value={entry.id} className="text-foreground">
                                {entry.full_name || entry.email}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Button
                          
                          onClick={() => memberUserId && addMember.mutate({ teamId: selectedTeam.id, user_id: memberUserId })}
                        >
                          Add
                        </Button>
                      </div>
                    ) : (
                      <p className="text-sm text-tertiary">Admin access required to manage membership.</p>
                    )}
                  </div>
                </div>

                <div className="rounded-lg border border-border bg-card/70 p-4">
                  <h3 className="mb-3 font-medium text-foreground">Members</h3>
                  <Table>
                    <TableHeader>
                      <TableRow className="border-border hover:bg-transparent">
                        <TableHead className="text-muted-foreground">User</TableHead>
                        <TableHead className="text-muted-foreground">Email</TableHead>
                        <TableHead className="text-muted-foreground">Joined</TableHead>
                        <TableHead className="text-right text-muted-foreground">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {selectedTeam.members.map((member) => (
                        <TableRow key={member.id} className="border-border">
                          <TableCell className="text-foreground">{member.full_name || "Unnamed user"}</TableCell>
                          <TableCell className="text-muted-foreground">
                            <span className="hdx-mask">{member.email}</span>
                          </TableCell>
                          <TableCell className="text-muted-foreground">
                            {new Date(member.created_at).toLocaleDateString()}
                          </TableCell>
                          <TableCell className="text-right">
                            {canManage && (
                              <Button
                                variant="ghost"
                                className="text-red-300 hover:bg-red-950 hover:text-red-200"
                                onClick={() => void askRemoveMember(member)}
                              >
                                <UserMinus className="mr-2 size-4" />
                                Remove
                              </Button>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </>
            ) : null}
          </div>
          </DialogContent>
        </Dialog>

      <Sheet open={editorOpen} onOpenChange={setEditorOpen}>
        <SheetContent side="right" className="border-border bg-card sm:max-w-xl">
          <SheetHeader>
            <SheetTitle className="text-foreground">
              {editingTeamId ? "Edit Team" : "Create Team"}
            </SheetTitle>
          </SheetHeader>
          <div className="mt-6 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="teams-name" className="text-foreground">Name *</Label>
              <Input id="teams-name" value={name} onChange={(event) => setName(event.target.value)} className="bg-card text-foreground" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="teams-description" className="text-foreground">Description</Label>
              <Textarea id="teams-description" value={description} onChange={(event) => setDescription(event.target.value)} className="bg-card text-foreground" />
            </div>
            <div className="space-y-2">
              <Label className="text-foreground">Color</Label>
              <div className="flex flex-wrap gap-2">
                {DEFAULT_COLORS.map((value) => (
                  <button
                    type="button"
                    key={value}
                    className={`size-8 rounded-full border-2 ${color === value ? "border-white" : "border-transparent"}`}
                    style={{ backgroundColor: value }}
                    aria-label={`Use ${value} as team color`}
                    aria-pressed={color === value}
                    onClick={() => setColor(value)}
                  />
                ))}
              </div>
            </div>
          </div>
          <SheetFooter className="mt-8">
            <Button variant="outline" className="border-border text-foreground" onClick={() => setEditorOpen(false)}>
              Cancel
            </Button>
            <Button onClick={saveTeam} disabled={!name.trim()}>
              Save
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
      </PageShell>
    </div>
  );
};

export default Teams;
