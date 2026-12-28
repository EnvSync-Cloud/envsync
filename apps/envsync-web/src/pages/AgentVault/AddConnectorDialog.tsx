import { useState } from "react";

import type { AddAccessGroupIntegrationInput } from "@/api/agent-vault.api";
import { Button } from "@/components/ui/button";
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

type ConnectorKind = AddAccessGroupIntegrationInput["kind"];

interface AddConnectorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groupName: string;
  isSubmitting: boolean;
  onSubmit: (input: AddAccessGroupIntegrationInput) => void;
}

export function AddConnectorDialog({
  open,
  onOpenChange,
  groupName,
  isSubmitting,
  onSubmit,
}: AddConnectorDialogProps) {
  const [kind, setKind] = useState<ConnectorKind>("header");
  const [name, setName] = useState("");
  const [host, setHost] = useState("");
  const [headerName, setHeaderName] = useState("Authorization");
  const [headerPrefix, setHeaderPrefix] = useState("Bearer ");
  const [queryParam, setQueryParam] = useState("");
  const [envName, setEnvName] = useState("");
  const [secret, setSecret] = useState("");
  const [oauthClientId, setOauthClientId] = useState("");
  const [oauthClientSecret, setOauthClientSecret] = useState("");
  const [oauthAuthorizeUrl, setOauthAuthorizeUrl] = useState("");
  const [oauthTokenUrl, setOauthTokenUrl] = useState("");
  const [oauthScopes, setOauthScopes] = useState("");

  const reset = () => {
    setKind("header");
    setName("");
    setHost("");
    setHeaderName("Authorization");
    setHeaderPrefix("Bearer ");
    setQueryParam("");
    setEnvName("");
    setSecret("");
    setOauthClientId("");
    setOauthClientSecret("");
    setOauthAuthorizeUrl("");
    setOauthTokenUrl("");
    setOauthScopes("");
  };

  const handleOpen = (next: boolean) => {
    if (!next) reset();
    onOpenChange(next);
  };

  const canSubmit =
    Boolean(name.trim() && host.trim()) &&
    (kind === "oauth"
      ? Boolean(oauthClientSecret && oauthAuthorizeUrl.trim() && oauthTokenUrl.trim())
      : Boolean(secret));

  const handleSubmit = () => {
    if (!canSubmit || isSubmitting) return;
    onSubmit({
      groupName,
      name: name.trim().slice(0, 80),
      kind,
      host: host.trim(),
      header_name: headerName.trim() || undefined,
      header_prefix: headerPrefix || undefined,
      query_param: queryParam.trim() || undefined,
      env_name: envName.trim() || undefined,
      ...(kind === "oauth"
        ? {
            oauth_client_id: oauthClientId.trim() || undefined,
            oauth_client_secret: oauthClientSecret,
            oauth_authorize_url: oauthAuthorizeUrl.trim(),
            oauth_token_url: oauthTokenUrl.trim(),
            oauth_scopes: oauthScopes.trim() || undefined,
          }
        : { secret }),
    });
  };

  return (
    <Dialog open={open} onOpenChange={handleOpen}>
      <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto" data-testid="add-connector-dialog">
        <DialogHeader>
          <DialogTitle>Attach connector</DialogTitle>
          <DialogDescription>
            Add a host and auth scheme to {groupName}. The secret stays in the vault and is never
            shown again.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-2">
            <Label>Kind</Label>
            <Select value={kind} onValueChange={(value) => setKind(value as ConnectorKind)}>
              <SelectTrigger data-testid="connector-kind">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="header">Header</SelectItem>
                <SelectItem value="api_key">API key</SelectItem>
                <SelectItem value="oauth">OAuth</SelectItem>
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
                placeholder="FIRECRAWL_API_KEY"
              />
            </div>
          </div>
          {kind === "oauth" ? (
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
          ) : (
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
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => handleOpen(false)}>
            Cancel
          </Button>
          <Button
            data-testid="add-connector-submit"
            disabled={!canSubmit || isSubmitting}
            onClick={handleSubmit}
          >
            Attach connector
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
