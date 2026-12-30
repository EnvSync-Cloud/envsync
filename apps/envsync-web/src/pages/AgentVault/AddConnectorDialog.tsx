import { useMemo, useState } from "react";
import { ChevronDown, Search } from "lucide-react";

import { api } from "@/api";
import type {
  AddAccessGroupIntegrationInput,
  ConnectorCatalogEntry,
} from "@/api/agent-vault.api";
import { ConnectorLogo } from "@/components/ConnectorLogo";
import { connectorLogoParseError, parseConnectorLogoUrlInput } from "@/lib/connector-logo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type ConnectorKind = NonNullable<AddAccessGroupIntegrationInput["kind"]>;
type KindFilter = "all" | "api" | "mcp";

export const CONNECTOR_CATEGORY_FILTERS = [
  "Developer tools",
  "AI",
  "Payments",
  "Observability",
  "Database",
  "Communication",
  "Design",
  "Productivity",
  "Analytics",
  "Search",
  "Cloud",
  "CRM & Support",
] as const;

export function connectorAuthLabel(entry: ConnectorCatalogEntry): string {
  if (entry.auth_scheme === "oauth") {
    return entry.oauth_requires_client ? "OAuth app required" : "OAuth";
  }
  if (entry.auth_scheme === "none") return "No auth";
  if (entry.tags?.includes("pat")) return "PAT";
  if (entry.kind === "api" || entry.auth_scheme === "bearer" || entry.auth_scheme === "header") {
    return "API key";
  }
  if (entry.auth_scheme === "query") return "Query";
  return "Header";
}

export function filterConnectorCatalog(
  connectors: ConnectorCatalogEntry[],
  query: string,
  kind: KindFilter,
  category: string,
): ConnectorCatalogEntry[] {
  const needle = query.trim().toLowerCase();
  return connectors.filter((item) => {
    if (kind !== "all" && item.kind !== kind) return false;
    if (category && item.category !== category) return false;
    if (!needle) return true;
    const haystack = [
      item.name,
      item.category,
      item.host,
      item.endpoint,
      item.id,
      ...(item.tags ?? []),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(needle);
  });
}

export function connectorNeedsSecret(entry: ConnectorCatalogEntry) {
  return entry.auth_scheme !== "none" && entry.auth_scheme !== "oauth";
}

export function connectorNeedsOAuthClient(entry: ConnectorCatalogEntry) {
  return entry.auth_scheme === "oauth" && Boolean(entry.oauth_requires_client);
}

type AddConnectorDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groupName: string;
  isSubmitting: boolean;
  onSubmit: (input: AddAccessGroupIntegrationInput) => void;
  connectors?: ConnectorCatalogEntry[];
  initialSelection?: ConnectorCatalogEntry | "custom" | null;
  initialAdvancedOpen?: boolean;
};

export function AddConnectorDialog({
  open,
  onOpenChange,
  groupName,
  isSubmitting,
  onSubmit,
  connectors,
  initialSelection = null,
  initialAdvancedOpen = false,
}: AddConnectorDialogProps) {
  const catalogQuery = api.agentVault.connectorCatalog({ enabled: open && !connectors });
  const entries = connectors ?? catalogQuery.data?.connectors ?? [];

  const [step, setStep] = useState<"pick" | "configure">(initialSelection ? "configure" : "pick");
  const [selection, setSelection] = useState<ConnectorCatalogEntry | "custom" | null>(initialSelection);
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [category, setCategory] = useState("");
  const [advancedOpen, setAdvancedOpen] = useState(initialAdvancedOpen);

  const [kind, setKind] = useState<ConnectorKind>("header");
  const [name, setName] = useState("");
  const [host, setHost] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpTransport, setMcpTransport] = useState<"streamable-http" | "sse">("streamable-http");
  const [headerName, setHeaderName] = useState("Authorization");
  const [headerPrefix, setHeaderPrefix] = useState("Bearer ");
  const [queryParam, setQueryParam] = useState("");
  const [envName, setEnvName] = useState("");
  const [secret, setSecret] = useState("");
  const [userFields, setUserFields] = useState<Record<string, string>>({});
  const [oauthClientId, setOauthClientId] = useState("");
  const [oauthClientSecret, setOauthClientSecret] = useState("");
  const [oauthAuthorizeUrl, setOauthAuthorizeUrl] = useState("");
  const [oauthTokenUrl, setOauthTokenUrl] = useState("");
  const [oauthScopes, setOauthScopes] = useState("");
  const [logoUrl, setLogoUrl] = useState("");

  const filtered = useMemo(
    () => filterConnectorCatalog(entries, query, kindFilter, category),
    [entries, query, kindFilter, category],
  );

  const reset = () => {
    setStep(initialSelection ? "configure" : "pick");
    setSelection(initialSelection);
    setQuery("");
    setKindFilter("all");
    setCategory("");
    setAdvancedOpen(initialAdvancedOpen);
    setKind("header");
    setName("");
    setHost("");
    setMcpUrl("");
    setMcpTransport("streamable-http");
    setHeaderName("Authorization");
    setHeaderPrefix("Bearer ");
    setQueryParam("");
    setEnvName("");
    setSecret("");
    setUserFields({});
    setOauthClientId("");
    setOauthClientSecret("");
    setOauthAuthorizeUrl("");
    setOauthTokenUrl("");
    setOauthScopes("");
    setLogoUrl("");
  };

  const applyPreset = (entry: ConnectorCatalogEntry) => {
    setSelection(entry);
    setKind(entry.kind === "mcp" ? "mcp" : "api_key");
    setName(entry.name);
    setHost(entry.host ?? "");
    setMcpUrl(entry.endpoint ?? "");
    setMcpTransport(entry.mcp_transport ?? "streamable-http");
    setHeaderName(entry.header_name ?? "");
    setHeaderPrefix(entry.header_prefix ?? "");
    setQueryParam(entry.query_param ?? "");
    setEnvName(entry.env_name ?? "");
    setSecret("");
    setUserFields({});
    setOauthClientId("");
    setOauthClientSecret("");
    setOauthAuthorizeUrl("");
    setOauthTokenUrl("");
    setOauthScopes("");
    setLogoUrl("");
    setAdvancedOpen(initialAdvancedOpen);
    setStep("configure");
  };

  const applyCustom = () => {
    setSelection("custom");
    setKind("header");
    setName("");
    setHost("");
    setMcpUrl("");
    setMcpTransport("streamable-http");
    setHeaderName("Authorization");
    setHeaderPrefix("Bearer ");
    setQueryParam("");
    setEnvName("");
    setSecret("");
    setUserFields({});
    setLogoUrl("");
    setAdvancedOpen(true);
    setStep("configure");
  };

  const handleOpen = (next: boolean) => {
    if (!next) reset();
    onOpenChange(next);
  };

  const preset = selection && selection !== "custom" ? selection : null;
  const isCustom = selection === "custom";
  const customMcpNone = isCustom && kind === "mcp" && !headerName.trim() && !queryParam.trim();
  const requiredUserFields = preset?.user_fields.filter((field) => field.required) ?? [];
  const userFieldsReady = requiredUserFields.every((field) => Boolean(userFields[field.id]?.trim()));
  const parsedLogo = parseConnectorLogoUrlInput(logoUrl);
  const customLogoError = connectorLogoParseError(parsedLogo);
  const customLogoReady = !isCustom || parsedLogo.ok;

  const canSubmit = (() => {
    if (isSubmitting) return false;
    if (preset) {
      if (!userFieldsReady) return false;
      if (connectorNeedsOAuthClient(preset)) {
        return Boolean(oauthClientId.trim() && oauthClientSecret);
      }
      return connectorNeedsSecret(preset) ? Boolean(secret) : true;
    }
    if (!isCustom) return false;
    if (!customLogoReady) return false;
    if (!name.trim()) return false;
    if (kind === "mcp") {
      if (!mcpUrl.trim()) return false;
      if (customMcpNone) return true;
      return Boolean(secret);
    }
    if (!host.trim()) return false;
    if (kind === "oauth") {
      return Boolean(oauthClientSecret && oauthAuthorizeUrl.trim() && oauthTokenUrl.trim());
    }
    return Boolean(secret);
  })();

  const handleSubmit = () => {
    if (!canSubmit) return;
    if (preset) {
      const input: AddAccessGroupIntegrationInput = {
        groupName,
        catalog_id: preset.id,
      };
      if (connectorNeedsSecret(preset)) input.secret = secret;
      if (connectorNeedsOAuthClient(preset)) {
        input.oauth_client_id = oauthClientId.trim();
        input.oauth_client_secret = oauthClientSecret;
      }
      if (Object.values(userFields).some((value) => value.trim())) {
        input.user_fields = Object.fromEntries(
          Object.entries(userFields).filter(([, value]) => value.trim()),
        );
      }
      if (advancedOpen) {
        if (host.trim()) input.host = host.trim();
        if (mcpUrl.trim()) input.mcp_url = mcpUrl.trim();
        if (preset.kind === "mcp") input.mcp_transport = mcpTransport;
        if (headerName.trim()) input.header_name = headerName.trim();
        input.header_prefix = headerPrefix;
        if (queryParam.trim()) input.query_param = queryParam.trim();
        if (envName.trim()) input.env_name = envName.trim();
      }
      onSubmit(input);
      return;
    }
    onSubmit({
      groupName,
      name: name.trim().slice(0, 80),
      kind,
      host: kind === "mcp" ? undefined : host.trim(),
      mcp_url: kind === "mcp" ? mcpUrl.trim() : undefined,
      mcp_transport: kind === "mcp" ? mcpTransport : undefined,
      header_name: headerName.trim() || undefined,
      header_prefix: headerPrefix || undefined,
      query_param: queryParam.trim() || undefined,
      env_name: envName.trim() || undefined,
      logo_url: parsedLogo.ok ? (parsedLogo.value ?? "") : undefined,
      ...(kind === "oauth"
        ? {
            oauth_client_id: oauthClientId.trim() || undefined,
            oauth_client_secret: oauthClientSecret,
            oauth_authorize_url: oauthAuthorizeUrl.trim(),
            oauth_token_url: oauthTokenUrl.trim(),
            oauth_scopes: oauthScopes.trim() || undefined,
          }
        : customMcpNone
          ? {}
          : { secret }),
    });
  };

  return (
    <Dialog open={open} onOpenChange={handleOpen}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto" data-testid="add-connector-dialog">
        <DialogHeader>
          <DialogTitle>{step === "pick" ? "Attach connector" : preset ? `Attach ${preset.name}` : "Custom connector"}</DialogTitle>
          <DialogDescription>
            {step === "pick"
              ? `Choose a pre-built connector for ${groupName}, or attach a custom API or remote MCP server.`
              : preset?.auth_scheme === "oauth"
                ? connectorNeedsOAuthClient(preset)
                  ? "This connector needs an OAuth app you create at the provider. Enter that app's client id and secret. Users authorize after attach."
                  : "No operator OAuth app is required. Users authorize after attach."
                : "Paste an API key or PAT. The secret stays in the vault and is never shown again."}
          </DialogDescription>
        </DialogHeader>

        {step === "pick" ? (
          <div className="space-y-3" data-testid="connector-picker">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Search connectors"
                data-testid="catalog-search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search connectors"
                className="pl-9"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              {(["all", "api", "mcp"] as const).map((value) => (
                <Button
                  key={value}
                  type="button"
                  size="sm"
                  variant={kindFilter === value ? "default" : "outline"}
                  data-testid={`catalog-kind-${value}`}
                  onClick={() => setKindFilter(value)}
                >
                  {value === "all" ? "All" : value === "api" ? "API" : "MCP"}
                </Button>
              ))}
              <Select value={category || "__all__"} onValueChange={(value) => setCategory(value === "__all__" ? "" : value)}>
                <SelectTrigger aria-label="Category" className="w-[180px]" data-testid="catalog-category">
                  <SelectValue placeholder="Category" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">All categories</SelectItem>
                  {CONNECTOR_CATEGORY_FILTERS.map((item) => (
                    <SelectItem key={item} value={item}>
                      {item}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid max-h-[40vh] gap-2 overflow-y-auto sm:grid-cols-2">
              {filtered.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  data-testid="catalog-preset"
                  data-catalog-id={item.id}
                  onClick={() => applyPreset(item)}
                  className="flex items-start gap-3 rounded-xl border border-border bg-card p-3 text-left hover:bg-muted/40"
                >
                  <ConnectorLogo name={item.name} logoUrl={item.logo_url} size="md" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-foreground">{item.name}</span>
                      <Badge variant="secondary">{item.kind === "mcp" ? "MCP" : "API"}</Badge>
                      <Badge variant="outline">{connectorAuthLabel(item)}</Badge>
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground">{item.category}</div>
                  </div>
                </button>
              ))}
              <button
                type="button"
                data-testid="catalog-custom"
                onClick={applyCustom}
                className="rounded-xl border border-dashed border-border bg-card p-3 text-left hover:bg-muted/40"
              >
                <div className="font-medium text-foreground">Custom</div>
                <div className="mt-1 text-xs text-muted-foreground">Unlisted API or remote MCP, including OAuth</div>
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3" data-testid="connector-configure">
            <Button type="button" variant="ghost" size="sm" data-testid="connector-back" onClick={() => setStep("pick")}>
              Back to registry
            </Button>
            {preset ? (
              <div className="flex items-center gap-3 rounded-xl border border-border bg-muted/30 p-3" data-testid="connector-preset-header">
                <ConnectorLogo name={preset.name} logoUrl={preset.logo_url} size="lg" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-foreground">{preset.name}</span>
                    <Badge variant="secondary">{preset.kind === "mcp" ? "MCP" : "API"}</Badge>
                    <Badge variant="outline">{connectorAuthLabel(preset)}</Badge>
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">{preset.category}</div>
                </div>
              </div>
            ) : null}
            {preset ? (
              requiredUserFields.map((field) => (
                  <div key={field.id} className="space-y-2">
                    <Label htmlFor={`connector-field-${field.id}`}>{field.label}</Label>
                    <Input
                      id={`connector-field-${field.id}`}
                      data-testid={`connector-field-${field.id}`}
                      value={userFields[field.id] ?? ""}
                      placeholder={field.placeholder}
                      onChange={(event) =>
                        setUserFields((current) => ({ ...current, [field.id]: event.target.value }))
                      }
                    />
                  </div>
                ))
            ) : (
                <>
                  <div className="space-y-2">
                    <Label htmlFor="add-connector-dialog-kind">Kind</Label>
                    <Select value={kind} onValueChange={(value) => setKind(value as ConnectorKind)}>
                      <SelectTrigger id="add-connector-dialog-kind" data-testid="connector-kind">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="header">Header</SelectItem>
                        <SelectItem value="api_key">API key</SelectItem>
                        <SelectItem value="oauth">OAuth</SelectItem>
                        <SelectItem value="mcp">MCP</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="connector-name">Name</Label>
                    <Input
                      id="connector-name"
                      data-testid="connector-name"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      placeholder="Firecrawl"
                    />
                  </div>
                  {kind === "mcp" ? (
                    <div className="space-y-2">
                      <Label htmlFor="connector-mcp-url">MCP URL</Label>
                      <Input
                        id="connector-mcp-url"
                        data-testid="connector-mcp-url"
                        value={mcpUrl}
                        onChange={(event) => setMcpUrl(event.target.value)}
                        placeholder="https://mcp.example.com/mcp"
                      />
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <Label htmlFor="connector-host">Host</Label>
                      <Input
                        id="connector-host"
                        data-testid="connector-host"
                        value={host}
                        onChange={(event) => setHost(event.target.value)}
                        placeholder="api.firecrawl.dev"
                      />
                    </div>
                  )}
                  <div className="flex items-start gap-3">
                    <ConnectorLogo
                      name={name || "Custom"}
                      logoUrl={parsedLogo.ok ? parsedLogo.value : null}
                      size="lg"
                    />
                    <div className="min-w-0 flex-1 space-y-2">
                      <Label htmlFor="connector-logo-url">Logo URL (optional)</Label>
                      <Input
                        id="connector-logo-url"
                        data-testid="connector-logo-url"
                        value={logoUrl}
                        onChange={(event) => setLogoUrl(event.target.value)}
                        placeholder="https://example.com/logo.svg"
                      />
                      {customLogoError ? (
                        <p className="text-xs text-destructive-text" data-testid="connector-logo-error">
                          {customLogoError}
                        </p>
                      ) : (
                        <p className="text-xs text-muted-foreground">HTTPS URL or /logos/connectors/&lt;slug&gt;.svg. Empty uses a monogram.</p>
                      )}
                    </div>
                  </div>
                </>
              )}

            {preset && connectorNeedsSecret(preset) ? (
              <div className="space-y-2">
                <Label htmlFor="connector-secret">API key or token</Label>
                <Input
                  id="connector-secret"
                  data-testid="connector-secret"
                  type="password"
                  autoComplete="off"
                  value={secret}
                  onChange={(event) => setSecret(event.target.value)}
                />
              </div>
            ) : null}

            {preset && connectorNeedsOAuthClient(preset) ? (
              <>
                <div className="space-y-2">
                  <Label htmlFor="connector-oauth-client">OAuth client id</Label>
                  <Input
                    id="connector-oauth-client"
                    data-testid="connector-oauth-client"
                    value={oauthClientId}
                    onChange={(event) => setOauthClientId(event.target.value)}
                    autoComplete="off"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="connector-oauth-secret">OAuth client secret</Label>
                  <Input
                    id="connector-oauth-secret"
                    data-testid="connector-oauth-secret"
                    type="password"
                    autoComplete="off"
                    value={oauthClientSecret}
                    onChange={(event) => setOauthClientSecret(event.target.value)}
                  />
                </div>
              </>
            ) : null}

            {isCustom && kind === "oauth" ? (
              <>
                <div className="space-y-2">
                  <Label htmlFor="connector-oauth-client">OAuth client id</Label>
                  <Input
                    id="connector-oauth-client"
                    value={oauthClientId}
                    onChange={(event) => setOauthClientId(event.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="connector-oauth-secret">OAuth client secret</Label>
                  <Input
                    id="connector-oauth-secret"
                    data-testid="connector-oauth-secret"
                    type="password"
                    autoComplete="off"
                    value={oauthClientSecret}
                    onChange={(event) => setOauthClientSecret(event.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="connector-oauth-authorize">Authorize URL</Label>
                  <Input
                    id="connector-oauth-authorize"
                    data-testid="connector-oauth-authorize"
                    value={oauthAuthorizeUrl}
                    onChange={(event) => setOauthAuthorizeUrl(event.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="connector-oauth-token">Token URL</Label>
                  <Input
                    id="connector-oauth-token"
                    data-testid="connector-oauth-token"
                    value={oauthTokenUrl}
                    onChange={(event) => setOauthTokenUrl(event.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="connector-oauth-scopes">Scopes</Label>
                  <Input
                    id="connector-oauth-scopes"
                    value={oauthScopes}
                    onChange={(event) => setOauthScopes(event.target.value)}
                  />
                </div>
              </>
            ) : null}

            {isCustom && kind !== "oauth" && !customMcpNone ? (
              <div className="space-y-2">
                <Label htmlFor="connector-secret">Secret</Label>
                <Input
                  id="connector-secret"
                  data-testid="connector-secret"
                  type="password"
                  autoComplete="off"
                  value={secret}
                  onChange={(event) => setSecret(event.target.value)}
                />
              </div>
            ) : null}

            <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen} data-testid="connector-advanced">
              <CollapsibleTrigger asChild>
                <Button type="button" variant="ghost" size="sm" data-testid="connector-advanced-toggle">
                  <ChevronDown className="mr-1.5 size-3.5" />
                  Advanced
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="space-y-3 pt-2">
                {advancedOpen ? (
                  <>
                    {preset ? (
                      <>
                        {preset.kind === "mcp" ? (
                          <>
                            <div className="space-y-2">
                              <Label htmlFor="connector-mcp-url">MCP URL</Label>
                              <Input
                                id="connector-mcp-url"
                                data-testid="connector-mcp-url"
                                value={mcpUrl}
                                onChange={(event) => setMcpUrl(event.target.value)}
                              />
                            </div>
                            <div className="space-y-2">
                              <Label htmlFor="add-connector-dialog-transport">Transport</Label>
                              <Select
                                value={mcpTransport}
                                onValueChange={(value) => setMcpTransport(value as "streamable-http" | "sse")}
                              >
                                <SelectTrigger id="add-connector-dialog-transport" data-testid="connector-mcp-transport">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="streamable-http">Streamable HTTP</SelectItem>
                                  <SelectItem value="sse">SSE</SelectItem>
                                </SelectContent>
                              </Select>
                            </div>
                          </>
                        ) : (
                          <div className="space-y-2">
                            <Label htmlFor="connector-host">Host</Label>
                            <Input
                              id="connector-host"
                              data-testid="connector-host"
                              value={host}
                              onChange={(event) => setHost(event.target.value)}
                            />
                          </div>
                        )}
                      </>
                    ) : kind === "mcp" ? (
                      <div className="space-y-2">
                        <Label htmlFor="add-connector-dialog-transport-2">Transport</Label>
                        <Select
                          value={mcpTransport}
                          onValueChange={(value) => setMcpTransport(value as "streamable-http" | "sse")}
                        >
                          <SelectTrigger id="add-connector-dialog-transport-2" data-testid="connector-mcp-transport">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="streamable-http">Streamable HTTP</SelectItem>
                            <SelectItem value="sse">SSE</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    ) : null}
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-2">
                        <Label htmlFor="connector-header-name">Header</Label>
                        <Input
                          id="connector-header-name"
                          data-testid="connector-header-name"
                          value={headerName}
                          onChange={(event) => setHeaderName(event.target.value)}
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="connector-header-prefix">Prefix</Label>
                        <Input
                          id="connector-header-prefix"
                          value={headerPrefix}
                          onChange={(event) => setHeaderPrefix(event.target.value)}
                        />
                      </div>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-2">
                        <Label htmlFor="connector-query">Query param</Label>
                        <Input
                          id="connector-query"
                          value={queryParam}
                          onChange={(event) => setQueryParam(event.target.value)}
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="connector-env">Env name</Label>
                        <Input
                          id="connector-env"
                          data-testid="connector-env-name"
                          value={envName}
                          onChange={(event) => setEnvName(event.target.value)}
                        />
                      </div>
                    </div>
                  </>
                ) : null}
              </CollapsibleContent>
            </Collapsible>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => handleOpen(false)}>
            Cancel
          </Button>
          {step === "configure" ? (
            <Button
              data-testid="add-connector-submit"
              disabled={!canSubmit || isSubmitting}
              onClick={handleSubmit}
            >
              Attach connector
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
