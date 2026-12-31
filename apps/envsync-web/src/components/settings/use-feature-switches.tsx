import { useAsk } from "@/components/ui/dialog";
import { switchFeature } from "@/data/features.functions";
import type { FeatureSwitch } from "@/lib/feature-switches";
import { useAct } from "@/lib/use-shell";

/** `flip` turns a feature on right away, and asks before it turns one off. */
export function useFeatureSwitches() {
  const act = useAct();
  const [ask, question] = useAsk();
  const flip = ({ id, name }: FeatureSwitch, on: boolean) => {
    const save = () =>
      act(() => switchFeature({ data: { id, on } }), { done: `${name} turned ${on ? "on" : "off"}` });
    if (on) return void save();
    ask({
      title: `Turn off ${name === "Agent Access" ? name : name.toLowerCase()}?`,
      body: "It stops for everyone, on the dashboard, in the command line and for agents. Nothing is deleted.",
      action: "Turn off",
      run: async () => (await save()) !== false,
    });
  };
  return { flip, question };
}
