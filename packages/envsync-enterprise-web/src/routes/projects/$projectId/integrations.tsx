import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@shell/components/ui/button";
import { Page, Panel } from "@shell/components/ui/page";
import { Segments } from "@shell/components/ui/pick";
import { Empty, Note } from "@shell/components/ui/states";
import { briefOf, loadKeyCounts, loadPeople } from "@shell/data/projects.functions";
import { useHotkey } from "@shell/lib/hotkeys";
import { createSearch, useCreateDialog } from "@shell/lib/search";
import { useAccess, useAct, useProject } from "@shell/lib/use-shell";

import { PlaceDialog } from "../../../components/integrations/place-dialog";
import { PlaceList } from "../../../components/integrations/place-list";
import { type Place, sendTitle } from "../../../components/integrations/places";
import { SendDetails } from "../../../components/integrations/send-details";
import { SendList } from "../../../components/integrations/send-list";
import { useSend } from "../../../components/integrations/use-send";
import { loadProjectIntegrations, pausePlace } from "../../../data/integrations.functions";

export const Route = createFileRoute("/_app/projects/$projectId/integrations")({
  staticData: { title: "Integrations" },
  validateSearch: createSearch,
  loader: async ({ parentMatchPromise }) => {
    const project = (await parentMatchPromise).loaderData!;
    const [integrations, counts, people] = await Promise.all([
      loadProjectIntegrations({ data: project.id }),
      loadKeyCounts({ data: briefOf(project) }),
      loadPeople(),
    ]);
    return { ...integrations, counts, people };
  },
  component: Integrations,
});

function Integrations() {
  const project = useProject();
  const { places, connections, sends, counts, people } = Route.useLoaderData();
  const can = useAccess();
  const act = useAct();
  const navigate = useNavigate();
  const { send, isSending } = useSend();
  const [view, setView] = useState<"places" | "sends">("places");
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Place | null>(null);
  const included = can.has("integrations") && can.has("project_integrations");
  const canAdd = can.admin && included && connections.length > 0;
  const [adding, setAdding] = useCreateDialog(canAdd);
  useHotkey("c", () => canAdd && setAdding(true));

  const open = sends.find((one) => one.id === openId);
  const keysIn = (envId: string) => {
    const { variables, secrets } = counts[envId] ?? {};
    return variables == null || secrets == null ? null : variables + secrets;
  };
  const pause = ({ bindingId, on }: Place) =>
    act(() => pausePlace({ data: { projectId: project.id, bindingId, on: !on } }), {
      done: on ? "Paused. What is there stays there." : "You can send to it again",
    });

  const connected = connections.length > 0;
  const noPlaces = (
    <Empty
      sketch="cards"
      title={connected || !can.admin ? "This project isn't sent anywhere yet" : "Nothing is connected yet"}
      action={
        can.admin && (
          <Button
            look="main"
            icon="Plus"
            onClick={() => (connected ? setAdding(true) : navigate({ to: "/settings/integrations" }))}
          >
            {connected ? "Add a place" : "Connect a service"}
          </Button>
        )
      }
    >
      {connected || !can.admin
        ? "Pick an environment and where it should land, like a Vercel project or a GitHub repository. Then press Send now whenever you want its values there."
        : "Connect Vercel, GitHub, AWS or another service to the organization first. Then send this project's values there."}
    </Empty>
  );

  return (
    <Page
      title="Integrations"
      count={places.length}
      allowed={can.projects && included}
      needs={included ? undefined : "Your plan doesn't include integrations."}
      actions={
        canAdd && (
          <Button look="main" icon="Plus" keys="c" onClick={() => setAdding(true)}>
            Add a place
          </Button>
        )
      }
      tools={
        can.admin &&
        places.length > 0 && (
          <Segments
            label="Show"
            value={view}
            onPick={(next) => {
              setView(next);
              setOpenId(null);
            }}
            options={[
              { value: "places", label: "Places" },
              { value: "sends", label: "Sends", count: sends.length },
            ]}
          />
        )
      }
      side={
        <Panel open={!!open} onClose={() => setOpenId(null)} name="Send" title={open && `To ${sendTitle(open)}`}>
          {open && (
            <SendDetails send={open}>
              {can.admin && open.state !== "running" && (
                <Button
                  icon="Sync"
                  onClick={() => {
                    setOpenId(null);
                    void send(project.id, open.service);
                  }}
                >
                  Send again
                </Button>
              )}
            </SendDetails>
          )}
        </Panel>
      }
    >
      {project.secrets && !project.managed && (
        <div className="strip setup">
          <Note icon="Lock" tone="warn">
            Only you hold this project's key, so EnvSync can't open its secrets. An environment that has secrets
            can't be sent. One with only variables can.
          </Note>
        </div>
      )}
      {view === "places" || !places.length ? (
        <PlaceList
          projectId={project.id}
          places={places}
          sends={sends}
          keysIn={keysIn}
          isSending={(service) => isSending(project.id, service)}
          acts={
            can.admin
              ? { send: (place) => void send(project.id, place.service), pause, edit: setEditing }
              : undefined
          }
          empty={noPlaces}
        />
      ) : (
        <SendList
          sends={sends}
          people={people}
          openId={openId}
          onOpen={setOpenId}
          empty={
            <Empty sketch="log" title="Nothing sent yet">
              Each send shows here with how many keys it carried.
            </Empty>
          }
        />
      )}
      <PlaceDialog
        open={adding || editing !== null}
        onClose={() => {
          setAdding(false);
          setEditing(null);
        }}
        project={project}
        places={places}
        connections={connections}
        counts={counts}
        editing={editing}
        onAdded={(service) => void send(project.id, service)}
      />
    </Page>
  );
}
