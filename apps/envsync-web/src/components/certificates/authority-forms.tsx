import { PlaceName, usePlaceOptions } from "@/components/brand/place-name";
import { Button } from "@/components/ui/button";
import { Time } from "@/components/ui/marks";
import { QuickForm, required } from "@/components/ui/quick-form";
import { Note } from "@/components/ui/states";
import {
  type EnvAuthority,
  installAuthority,
  labelEnvironment,
  makeAuthorityRequest,
  signRequest,
} from "@/data/certificates.functions";
import { copyLater } from "@/lib/copy";
import { useAct, useShell } from "@/lib/use-shell";

import { VALID_FOR } from "./issue-certificate";

type Props = { open: boolean; onClose: () => void };

export function SignRequest(props: Props) {
  const act = useAct();
  return (
    <QuickForm
      {...props}
      title="Sign a request"
      note="For a service that made its own key. The key never leaves it, so EnvSync can't renew this certificate by itself."
      submit="Sign"
      start={() => ({ request: "", days: "90" })}
      fields={[
        {
          id: "request",
          label: "Request",
          as: "area",
          placeholder: "-----BEGIN CERTIFICATE REQUEST-----",
          hint: "Also called a CSR. The certificate takes its name from it.",
          check: required("request", "Paste the request."),
        },
        { id: "days", label: "Valid for", as: "pick", options: VALID_FOR },
      ]}
      onSave={async ({ request, days }) =>
        (await act(() => signRequest({ data: { request: request.trim(), days: Number(days) } }), {
          done: "The request is signed",
          description: "Copy the certificate from its menu.",
        })) !== false
      }
    />
  );
}

export function EnvironmentAuthorities({ made, ...props }: Props & { made: EnvAuthority[] }) {
  const { projects } = useShell();
  const places = usePlaceOptions();
  const act = useAct();
  const homeOf = (env: string) =>
    projects.find((project) => project.environments.some((one) => one.id === env))?.id;
  return (
    <QuickForm
      {...props}
      title="One authority per environment"
      note="Your organization's authority signs one for the environment."
      submit="Make authority"
      start={() => ({ project: projects[0]?.id ?? "", env: "", label: "" })}
      fields={[
        {
          id: "project",
          label: "Project",
          as: "pick",
          half: true,
          options: places.projects,
          then: () => ({ env: "" }),
        },
        {
          id: "env",
          label: "Environment",
          as: "pick",
          half: true,
          options: ({ project }) =>
            places.environments(project).filter(({ value }) => !made.some(({ env }) => env === value)),
          check: required("env", "Pick an environment."),
        },
        {
          id: "label",
          label: "Label",
          placeholder: "Shop, live",
          hint: "Optional. A name your team will know.",
        },
      ]}
      onSave={async ({ env, label }) =>
        (await act(() => labelEnvironment({ data: { env, label: label.trim() } }), {
          done: "The environment has its own authority",
        })) !== false
      }
    >
      {() =>
        made.length > 0 && (
          <div className="lines">
            {made.map(({ env, label, at }) => (
              <div key={env}>
                <span className="grow">
                  <PlaceName project={homeOf(env)} env={env} both />
                  <small>{label}</small>
                </span>
                <span className="dim">
                  Since <Time at={at} />
                </span>
              </div>
            ))}
          </div>
        )
      }
    </QuickForm>
  );
}

const TWO_CERTIFICATES = /-----BEGIN CERTIFICATE-----[\s\S]+-----BEGIN CERTIFICATE-----/;

export function OwnAuthority(props: Props) {
  const { org } = useShell();
  const act = useAct();
  return (
    <QuickForm
      {...props}
      title="Use your own authority"
      note="Your root key stays offline. You sign one request for EnvSync, and it issues everything below that."
      submit="Use it"
      wide
      start={() => ({ chain: "" })}
      fields={[
        {
          id: "chain",
          label: "Signed certificate, then your root",
          as: "area",
          placeholder: "-----BEGIN CERTIFICATE-----",
          check: ({ chain }) =>
            !TWO_CERTIFICATES.test(chain) && "Paste both certificates, one after the other.",
        },
      ]}
      onSave={async ({ chain }) =>
        (await act(() => installAuthority({ data: chain }), { done: "Your authority is in use" })) !== false
      }
    >
      {() => (
        <Note
          icon="Certificate"
          action={
            <Button
              icon="Copy"
              onClick={() => copyLater(() => makeAuthorityRequest({ data: org.name }), "Request")}
            >
              Copy the request
            </Button>
          }
        >
          Sign this request with your root first. Then paste what comes out.
        </Note>
      )}
    </QuickForm>
  );
}
