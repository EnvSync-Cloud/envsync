import type { IconName } from "@/components/ui/icon";

export type FeatureId = "agents" | "commandLine" | "vault";
export type FeatureSwitch = { id: FeatureId; name: string; about: string; icon: IconName };

export const COMMAND_LINE_APPROVAL: FeatureSwitch = {
  id: "commandLine",
  name: "Command line approval",
  about: "Each computer's key is approved before it works",
  icon: "CLI",
};

export const FEATURE_SWITCHES: FeatureSwitch[] = [
  { id: "agents", name: "Agent apps", about: "Apps like Claude Code can ask to connect", icon: "Agent" },
  COMMAND_LINE_APPROVAL,
  { id: "vault", name: "Agent Access", about: "Agents use a reference and never see the value", icon: "Secret" },
];
