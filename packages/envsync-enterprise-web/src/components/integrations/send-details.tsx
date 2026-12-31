import type { ReactNode } from "react";

import { Time } from "@shell/components/ui/marks";
import { Facts, Note, Skeleton } from "@shell/components/ui/states";
import { count } from "@shell/lib/format";
import { useLoaded } from "@shell/lib/use-loaded";

import { loadSteps } from "../../data/integrations.functions";
import { EnvName } from "../common/env-name";
import { NEVER_REMOVES } from "./place-dialog";
import { placeName, type Send, whatHappened } from "./places";
import { serviceName } from "./services";

/** What one send did, for the panel beside a list of them. */
export function SendDetails({ send, children }: { send: Send; children?: ReactNode }) {
  const { projectId, places, service, seconds, error, at } = send;
  return (
    <>
      <div className="panel-part">
        {error && (
          <Note icon="Warn" tone="bad">
            {error}
          </Note>
        )}
        <Facts
          facts={[
            ["Result", whatHappened(send)],
            ...places.flatMap((place, index): [ReactNode, ReactNode][] => [
              ["From", <EnvName key={index} projectId={projectId ?? ""} envId={place.env} both />],
              ["To", placeName(place)],
            ]),
            ["Service", serviceName(service)],
            ["Started", <Time key="at" at={at} />],
            ["Took", seconds === null ? "Not finished" : seconds ? count(seconds, "second") : "Less than a second"],
          ]}
        />
        {children}
      </div>
      <Steps send={send} />
    </>
  );
}

function Steps({ send: { id, service, state } }: { send: Send }) {
  const { data: steps, problem } = useLoaded(id, state, () => loadSteps({ data: { id, service } }));
  return (
    <div className="panel-part">
      <h3>Step by step</h3>
      {problem && <p className="dim">{problem}</p>}
      {!steps && !problem && <Skeleton rows={2} />}
      {steps && (
        <ol className="steps-log">
          {steps.map((step, index) => (
            <li key={index} data-bad={step.bad}>
              {step.text}
            </li>
          ))}
        </ol>
      )}
      <p className="dim">{NEVER_REMOVES}</p>
    </div>
  );
}
