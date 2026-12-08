/**
 * Create one OpenFGA store and write the EnvSync model.
 * Prints two lines: STORE <id> and MODEL <id>. No other output.
 */
import { authorizationModelDef } from "../../../packages/envsync-api/src/libs/openfga/model.ts";

async function shortError(res: Response): Promise<string> {
	const text = (await res.text()).replace(/\s+/g, " ").slice(0, 180);
	if (/@|Bearer |eyJ/.test(text)) return "body redacted";
	return text;
}

const base = (process.env.OPENFGA_API_URL ?? "").replace(/\/$/, "");
if (import.meta.main && !base) {
	console.error("openfga url missing");
	process.exit(1);
}

if (import.meta.main) {
const storeRes = await fetch(`${base}/stores`, {
	method: "POST",
	headers: { "content-type": "application/json" },
	body: JSON.stringify({ name: "envsync-mcp-oauth-e2e" }),
});
if (!storeRes.ok) {
	console.error(`store create failed status=${storeRes.status} ${await shortError(storeRes)}`);
	process.exit(1);
}
const store = (await storeRes.json()) as { id?: string };
if (!store.id) {
	console.error("store create returned no id");
	process.exit(1);
}

const modelRes = await fetch(`${base}/stores/${store.id}/authorization-models`, {
	method: "POST",
	headers: { "content-type": "application/json" },
	body: JSON.stringify(authorizationModelDef),
});
if (!modelRes.ok) {
	console.error(`model write failed status=${modelRes.status} ${await shortError(modelRes)}`);
	process.exit(1);
}
const model = (await modelRes.json()) as { authorization_model_id?: string };
if (!model.authorization_model_id) {
	console.error("model write returned no id");
	process.exit(1);
}

console.log(`STORE ${store.id}`);
console.log(`MODEL ${model.authorization_model_id}`);
}
