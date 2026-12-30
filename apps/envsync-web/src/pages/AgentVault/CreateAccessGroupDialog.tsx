import { useState } from "react";

import type { App } from "@/constants";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

const NO_PROJECT = "__none__";
const NO_ENV = "__none__";

export type CreateAccessGroupForm = {
  name: string;
  step_up_required: boolean;
  app_id: string | null;
  env_type_id: string | null;
};

interface CreateAccessGroupDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projects: App[];
  environments: Array<{ id: string; name: string }>;
  onProjectChange: (appId: string | null) => void;
  isSubmitting: boolean;
  onSubmit: (form: CreateAccessGroupForm) => void;
}

export function CreateAccessGroupDialog({
  open,
  onOpenChange,
  projects,
  environments,
  onProjectChange,
  isSubmitting,
  onSubmit,
}: CreateAccessGroupDialogProps) {
  const [name, setName] = useState("");
  const [stepUp, setStepUp] = useState(false);
  const [appId, setAppId] = useState<string>(NO_PROJECT);
  const [envId, setEnvId] = useState<string>(NO_ENV);

  const reset = () => {
    setName("");
    setStepUp(false);
    setAppId(NO_PROJECT);
    setEnvId(NO_ENV);
    onProjectChange(null);
  };

  const handleOpen = (next: boolean) => {
    if (!next) reset();
    onOpenChange(next);
  };

  const handleSubmit = () => {
    const trimmed = name.trim();
    if (!trimmed || isSubmitting) return;
    onSubmit({
      name: trimmed.slice(0, 80),
      step_up_required: stepUp,
      app_id: appId === NO_PROJECT ? null : appId,
      env_type_id: envId === NO_ENV ? null : envId,
    });
  };

  return (
    <Dialog open={open} onOpenChange={handleOpen}>
      <DialogContent data-testid="create-access-group-dialog">
        <DialogHeader>
          <DialogTitle>Create Access Group</DialogTitle>
          <DialogDescription>
            Name the job this group is for, then attach connectors and optional project access.
            The name is the CLI <code>--access</code> value and cannot be changed later.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="access-group-name">Name</Label>
            <Input
              id="access-group-name"
              data-testid="access-group-name"
              value={name}
              maxLength={80}
              onChange={(event) => setName(event.target.value)}
              placeholder="Research Group"
            />
          </div>
          <div className="flex items-center justify-between rounded-xl border border-border px-3 py-2">
            <Label htmlFor="access-group-step-up">Require step-up to inject</Label>
            <Switch
              id="access-group-step-up"
              data-testid="access-group-step-up"
              checked={stepUp}
              onCheckedChange={(checked) => setStepUp(checked === true)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="create-access-group-dialog-project">Project (optional)</Label>
            <Select
              value={appId}
              onValueChange={(value) => {
                setAppId(value);
                setEnvId(NO_ENV);
                onProjectChange(value === NO_PROJECT ? null : value);
              }}
            >
              <SelectTrigger id="create-access-group-dialog-project" data-testid="access-group-project">
                <SelectValue placeholder="No project" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_PROJECT}>No project</SelectItem>
                {projects.map((project) => (
                  <SelectItem key={project.id} value={project.id}>
                    {project.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="create-access-group-dialog-environment">Environment (optional)</Label>
            <Select value={envId} onValueChange={setEnvId} disabled={appId === NO_PROJECT}>
              <SelectTrigger id="create-access-group-dialog-environment" data-testid="access-group-environment">
                <SelectValue placeholder="No environment" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_ENV}>No environment</SelectItem>
                {environments.map((environment) => (
                  <SelectItem key={environment.id} value={environment.id}>
                    {environment.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => handleOpen(false)}>
            Cancel
          </Button>
          <Button
            data-testid="create-access-group-submit"
            disabled={!name.trim() || isSubmitting}
            onClick={handleSubmit}
          >
            Create Access Group
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
