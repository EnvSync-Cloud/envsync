import infoLogs, { LogTypes } from "@/libs/logger";

import { scrubSecrets } from "./token-vault.contract";

type TokenVaultLogSink = (line: string, level: "info" | "error") => void;

const defaultSink: TokenVaultLogSink = (line, level) => {
	infoLogs(line, level === "error" ? LogTypes.ERROR : LogTypes.LOGS, "TokenVault");
};

let sink: TokenVaultLogSink = defaultSink;

export function setTokenVaultLogSink(next: TokenVaultLogSink | null) {
	sink = next ?? defaultSink;
}

export function tokenVaultLog(line: string, level: "info" | "error", secrets: readonly string[] = []) {
	sink(scrubSecrets(line, secrets), level);
}
