import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { toast } from "sonner";

import { apiRequest } from "@/api/base";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export type AgentChangeItem = {
  id: string;
  app_id: string;
  env_type_id: string;
  key: string;
  operation: string;
  status: string;
  agent_client_id: string;
  created_at: string;
};

export function AgentChangeRequests({
  canReview,
  enabled,
}: {
  canReview: boolean;
  enabled: boolean;
}) {
  const queryClient = useQueryClient();
  const [values, setValues] = useState<Record<string, string>>({});
  const listed = useQuery({
    queryKey: ["mcp-agent-changes"],
    queryFn: () => apiRequest<{ items: AgentChangeItem[] }>("/api/mcp/change-requests"),
    enabled,
  });
  const items = listed.data?.items ?? [];

  const approve = useMutation({
    mutationFn: (input: { id: string; value: string }) =>
      apiRequest<{ id: string; status: string }>(`/api/mcp/change-requests/${input.id}/approve`, {
        method: "POST",
        body: JSON.stringify({ value: input.value }),
      }),
    onSuccess: () => {
      toast.success("Agent change applied to the product vault.");
      setValues({});
      queryClient.invalidateQueries({ queryKey: ["mcp-agent-changes"] });
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : "Failed to apply agent change"),
  });

  return (
    <Card data-testid="agent-change-requests" className="border-border bg-card/70">
      <CardContent className="pt-6">
        <h2 className="text-sm font-medium text-foreground">Agent secret changes</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          MCP agents stage a key without a value. Approving writes the secret you enter into the
          product vault.
        </p>
        {items.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">No agent changes yet.</p>
        ) : (
          <Table className="mt-4">
            <TableHeader>
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="text-muted-foreground">Key</TableHead>
                <TableHead className="text-muted-foreground">Operation</TableHead>
                <TableHead className="text-muted-foreground">Status</TableHead>
                <TableHead className="text-right text-muted-foreground">Approve</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow key={item.id} data-testid={`agent-change-row-${item.id}`}>
                  <TableCell className="font-mono text-foreground">{item.key}</TableCell>
                  <TableCell className="capitalize text-muted-foreground">{item.operation}</TableCell>
                  <TableCell>
                    <Badge variant="outline">{item.status}</Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    {item.status === "pending" && canReview ? (
                      <div className="flex items-center justify-end gap-2">
                        <Label className="sr-only" htmlFor={`agent-change-value-${item.id}`}>
                          Secret value
                        </Label>
                        <Input
                          id={`agent-change-value-${item.id}`}
                          type="password"
                          autoComplete="off"
                          data-testid={`agent-change-value-${item.id}`}
                          placeholder="Secret value"
                          value={values[item.id] ?? ""}
                          onChange={(event) =>
                            setValues((current) => ({ ...current, [item.id]: event.target.value }))
                          }
                          className="h-9 w-44 border-border bg-card font-mono text-xs"
                        />
                        <Button
                          size="sm"
                          data-testid={`agent-change-approve-${item.id}`}
                          disabled={approve.isPending || !(values[item.id] ?? "").trim()}
                          onClick={() =>
                            approve.mutate({ id: item.id, value: (values[item.id] ?? "").trim() })
                          }
                        >
                          <Check className="mr-1 size-4" />
                          Approve
                        </Button>
                      </div>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
