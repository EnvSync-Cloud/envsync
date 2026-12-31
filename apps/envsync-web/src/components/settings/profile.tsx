import { useState } from "react";

import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/fields";
import { Avatar } from "@/components/ui/marks";
import { Section } from "@/components/ui/states";
import { saveName, setPicture } from "@/data/account.functions";
import { useBusy } from "@/lib/use-busy";
import { useAct, useShell } from "@/lib/use-shell";

import { PictureButton } from "./picture-button";

export function Profile() {
  const { me, role } = useShell();
  const act = useAct();
  const [busy, run] = useBusy();
  const [typed, setTyped] = useState<string | null>(null);
  const name = typed ?? me.name;
  const saves = name.trim() !== "" && name !== me.name;
  const save = async () => {
    const done = await act(() => saveName({ data: name.trim() }), { done: "Profile saved" });
    if (done !== false) setTyped(null);
  };
  return (
    <Section title="Profile">
      <form
        className="card"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (saves) void run(save);
        }}
      >
        <div className="profile">
          <Avatar name={me.name} picture={me.picture} size="big" />
          <span className="two" style={{ flex: 1 }}>
            <b title={me.name}>{me.name}</b>
            <small title={me.email}>
              {me.email}, {role.name}
            </small>
          </span>
          <PictureButton
            label="Picture file"
            onPick={(form) => act(() => setPicture({ data: form }), { done: "Picture saved" })}
          >
            {me.picture ? "Change picture" : "Add picture"}
          </PictureButton>
        </div>
        <TextField
          label="Name"
          value={name}
          onChange={setTyped}
          error={!name.trim() && "Your name can't be empty."}
        />
        <div className="card-foot">
          <Button type="submit" look="main" disabled={!saves} busy={busy && "Saving…"}>
            Save
          </Button>
        </div>
      </form>
    </Section>
  );
}
