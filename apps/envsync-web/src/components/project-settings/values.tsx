import { Link } from "@tanstack/react-router";

import { Icon } from "@/components/ui/icon";
import { Badge, EnvMark } from "@/components/ui/marks";
import { Section } from "@/components/ui/states";
import { useProject } from "@/lib/use-shell";

export function Values() {
  const { id: projectId, environments, secrets, managed } = useProject();
  return (
    <Section id="values" title="Values" note="What this project can hold, and where.">
      <div className="lines">
        <div>
          <Icon name="Secret" />
          <span className="grow">
            <span>{secrets ? "Secrets are on" : "Secrets are off"}</span>
            <small>Chosen when the project was created. It can't be changed afterwards.</small>
          </span>
        </div>
        {environments.map((env) => (
          <Link key={env.id} className="line" to="/projects/$projectId/environments" params={{ projectId }}>
            <EnvMark color={env.color} closed={env.isProtected} />
            <span className="grow">
              <span className="cut">{env.name}</span>
              <small>{env.isProtected ? "Someone approves changes first" : "Changes apply right away"}</small>
            </span>
            {env.isDefault && <Badge>Default</Badge>}
            <Icon name="Next" />
          </Link>
        ))}
        {secrets && (
          <div>
            <Icon name="Key" />
            <span className="grow">
              <span>{managed ? "EnvSync holds the key" : "Only you hold the key"}</span>
              <small>
                {managed
                  ? "People with access can read secrets here and in the command line. "
                  : "EnvSync stores the secrets and can't read them. Lose the private key and they are gone. "}
                This is set at creation too. To change it, create a new project.
              </small>
            </span>
          </div>
        )}
      </div>
    </Section>
  );
}
