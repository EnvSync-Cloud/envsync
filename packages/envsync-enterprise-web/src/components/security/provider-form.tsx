import { type FormField, httpsOnly, QuickForm, required } from "@shell/components/ui/quick-form";
import { toast } from "@shell/components/ui/toast";
import { useAct } from "@shell/lib/use-shell";

import { saveSignInProvider, type SignInProvider } from "../../data/single-sign-on.functions";
import { lacksDefault, metadataProblem, samlProviders, webAddress } from "./saml";

export function askForDefault() {
  toast.error("Pick a default provider first", {
    description: "With two providers on, the sign-in page can't tell which one to use.",
  });
}

const blank = {
  type: "okta",
  name: "",
  how: "file",
  xml: "",
  entity: "",
  url: "",
  cert: "",
  isDefault: false,
};
type Form = typeof blank;

const startOf = (editing: SignInProvider | null, first: boolean): Form =>
  editing
    ? {
        ...blank,
        type: editing.type,
        name: editing.name,
        how: "hand",
        entity: editing.entity,
        url: editing.url,
        isDefault: editing.isDefault,
      }
    : { ...blank, isDefault: first };

function fieldsFor(editing: SignInProvider | null, providers: SignInProvider[]): FormField<Form>[] {
  const taken = (entity: string) =>
    providers.some((provider) => provider.id !== editing?.id && provider.entity === entity.trim());
  return [
    { id: "type", label: "Provider", as: "pick", half: true, show: () => !editing, options: samlProviders },
    {
      id: "name",
      label: "Name",
      half: true,
      placeholder: "Company accounts",
      hint: "Only admins see it here.",
      check: required("name", "Give it a name."),
    },
    {
      id: "how",
      label: "How to set it up",
      as: "tabs",
      options: [
        { value: "file", label: "Paste their file" },
        { value: "hand", label: "Fill it in" },
      ],
    },
    {
      id: "xml",
      label: "Metadata",
      as: "area",
      show: (form) => form.how === "file",
      placeholder: "<EntityDescriptor …",
      hint: editing
        ? "Paste the new metadata XML. It replaces the address and the certificate."
        : "Your provider calls this metadata XML. It fills in the rest.",
      check: (form) => metadataProblem(form.xml),
    },
    {
      id: "entity",
      label: "Their name",
      as: "code",
      half: true,
      show: (form) => form.how === "hand",
      hint: "Also called entity ID or issuer. A full address.",
      check: (form) => {
        // Okta's own names start with http://
        if (!webAddress(form.entity.trim())) return "Copy the full address from your provider.";
        return taken(form.entity) && "Another provider here already uses this one.";
      },
    },
    {
      id: "url",
      label: "Their sign-in page",
      as: "code",
      half: true,
      show: (form) => form.how === "hand",
      // One that came in with a file stays as it is.
      check: (form) => form.url.trim() !== editing?.url && httpsOnly<Form>("url")(form),
    },
    {
      id: "cert",
      label: "Certificate",
      as: "area",
      show: (form) => form.how === "hand",
      placeholder: editing ? "Leave empty to keep the current one" : "-----BEGIN CERTIFICATE-----",
      check: (form) => !editing && !form.cert.trim() && "Paste the certificate.",
    },
    {
      id: "isDefault",
      label: "Use it by default",
      as: "switch",
      hint: "Needed when more than one provider is on.",
    },
  ];
}

type Props = {
  open: boolean;
  editing: SignInProvider | null;
  providers: SignInProvider[];
  onClose: () => void;
};

export function ProviderForm({ open, editing, providers, onClose }: Props) {
  const act = useAct();
  const save = ({ type, name, how, xml, entity, url, cert, isDefault }: Form) => {
    if (lacksDefault(providers, { id: editing?.id, isDefault })) {
      askForDefault();
      return false;
    }
    const details =
      how === "file"
        ? { metadata: xml }
        : { entity: entity.trim(), url: url.trim(), certificate: cert.trim() || undefined };
    return act(
      () => saveSignInProvider({ data: { id: editing?.id, type, name: name.trim(), isDefault, ...details } }),
      editing
        ? { done: "Saved" }
        : {
            done: `${name.trim()} is ready`,
            description: "Try it from its menu before you tell everyone.",
          },
    );
  };
  return (
    <QuickForm
      open={open}
      onClose={onClose}
      title={editing ? `Edit ${editing.name}` : "Add sign-in provider"}
      submit={editing ? "Save" : "Add provider"}
      wide
      start={() => startOf(editing, providers.length === 0)}
      fields={fieldsFor(editing, providers)}
      onSave={save}
    />
  );
}
