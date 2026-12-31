import type { Environment } from "@/data/session.functions";

/** What "Set up with your agent" copies: the steps for someone's own coding agent. */
export const createProjectPrompt = (organization: string) => `Create a project in EnvSync for this folder. I already have an account, in the organization "${organization}".

1. If the envsync command is missing, install it: curl -fsSL https://cli.envsync.cloud/install.sh | sh
2. Run "envsync auth whoami". If I'm not signed in, run "envsync auth login" and wait while I approve it in the browser.
3. Suggest a project name from this folder, 2 to 100 characters with letters, numbers, spaces, - and _, and ask me if it's right. Then run "envsync app create --name <name> --default-types --enable-secret --json".
4. Write envsyncrc.toml with app_name and env_type_name, set to the development environment.
5. Don't run "envsync push" yet. It saves every line of .env as a variable, secrets too. I'll add the keys next, from the Secrets and Variables pages.
6. Never print a secret value, and never send one through chat or MCP.

When you're done, tell me the project's name, its environments and what is left for me.`;

type AddKeys = { kind: "secrets" | "variables"; project: string; env: Pick<Environment, "name" | "isProtected"> };

/** Secrets, and anything for a protected environment, go through Import: the CLI would save them wrong. */
export function addKeysPrompt({ kind, project, env }: AddKeys) {
    const intro = `The project is "${project}" and the environment is "${env.name}".`;
  const last = "Then check that .env files are in .gitignore, and tell me if one was ever committed.";
    if (kind === "secrets" || env.isProtected) {
      const page = kind === "secrets" ? "Secrets" : "Variables";
      return `Help me move this folder's ${kind === "secrets" ? "secrets" : "settings"} into EnvSync. ${intro}

1. Look through the code, the config files and the key names in any .env file. Find every ${kind === "secrets" ? "secret this folder needs. Leave out settings that aren't secret, like a port or a log level" : "setting this folder needs that isn't secret, like a port or a log level. Leave out passwords, tokens and keys"}.
2. Show me the key names, what each one is for and which file has it now. Never print a value, and never send one through chat or MCP.
3. Don't run "envsync push" for these. ${kind === "secrets" ? "It saves them as variables, not as secrets." : `"${env.name}" is protected, so changes there need someone's approval.`}
4. When I agree with the list, ask me to open ${page} in the EnvSync dashboard, open the menu with three dots, choose Import, and paste those lines from my own file.${kind === "secrets" ? " Each line there should say Secret." : " Each line there should say Variable."}${env.isProtected ? " That opens a change request." : ""}
5. Wait until I say they're in. ${last}`;
    }
    return `Add this folder's settings to EnvSync as variables. ${intro}

1. If the envsync command is missing, install it: curl -fsSL https://cli.envsync.cloud/install.sh | sh
2. Run "envsync auth whoami". If I'm not signed in, run "envsync auth login" and wait while I approve it in the browser.
3. Look at the key names in .env. Show me which ones are plain settings, like a port or a log level, and which are secrets. Never print a value. Secrets don't go in here, so I'll add those on the Secrets page.
4. When I agree, make a temporary folder outside this project. Put in an envsyncrc.toml with app_name = "${project}" and env_type_name = "${env.name}", and a .env with only the settings I agreed to.
5. In that folder, run "envsync pull --output current.env". If current.env has anything in it, stop and tell me, because a push removes every variable that isn't in .env.
6. If it's empty, run "envsync push" there and delete the temporary folder. Tell me which keys went in.
7. ${last}`;
  }
