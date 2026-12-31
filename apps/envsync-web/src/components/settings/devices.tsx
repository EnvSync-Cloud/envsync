import { Button } from "@/components/ui/button";
import { Badge, Time } from "@/components/ui/marks";
import { Section } from "@/components/ui/states";
import { approveDevice, type Device, signOutDevice } from "@/data/account.functions";
import { useAct } from "@/lib/use-shell";

import { Line } from "./signing-in";

export function Devices({ devices, approval }: { devices: Device[]; approval: boolean }) {
  const act = useAct();
  return (
    <Section title="Signed-in devices" note="Sign out anything you don't recognize.">
      <div className="lines">
        {devices.map((device) => {
          const { id, name } = device;
          const waiting = approval && device.waiting;
          return (
            <Line
              key={id}
              icon={device.commandLine ? "CLI" : "Device"}
              name={name}
              about={
                <>
                  {waiting && (
                    <>
                      <b className="warn-text">Waiting for approval</b>,{" "}
                    </>
                  )}
                  {device.commandLine ? "Command line" : "Browser"},{" "}
                  {device.current ? "active now" : <Time at={device.lastSeen} />}
                </>
              }
            >
              {device.current ? (
                <Badge tone="good">This one</Badge>
              ) : (
                <span className="two-btn">
                  <Button
                    look={waiting ? "ghost" : "line"}
                    aria-label={`Sign out ${name}`}
                    onClick={() => act(() => signOutDevice({ data: id }), { done: `${name} signed out` })}
                  >
                    Sign out
                  </Button>
                  {waiting && (
                    <Button
                      aria-label={`Approve ${name}`}
                      onClick={() =>
                        act(() => approveDevice({ data: id }), { done: `${name} can be used now` })
                      }
                    >
                      Approve
                    </Button>
                  )}
                </span>
              )}
            </Line>
          );
        })}
      </div>
    </Section>
  );
}
