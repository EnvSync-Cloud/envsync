import { useMemo } from "react";
import { Copy, Download, Loader2, ShieldCheck } from "lucide-react";
import { toast } from "sonner";

import { api } from "@/api";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

function copyToClipboard(value: string, label: string) {
  navigator.clipboard.writeText(value);
  toast.success(`${label} copied`);
}

function downloadText(filename: string, value: string) {
  const blob = new Blob([value], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function getStatusTone(status?: string) {
  return status?.toLowerCase() === "active"
    ? "border-border font-normal text-accent-ink"
    : "bg-white/[0.06] text-foreground ring-1 ring-white/10";
}

function getSerialPreview(serial?: string) {
  if (!serial) return "Unavailable";
  if (serial.length <= 18) return serial;
  return `${serial.slice(0, 10)}...${serial.slice(-8)}`;
}

export const MyCertificatesCard = () => {
  const { data, isLoading, error } = api.certificates.getMyCertificateBundle();

  const bundleText = useMemo(() => {
    if (!data) return "";

    return [
      "# EnvSync certificate bundle",
      "",
      data.root_ca_pem,
      "",
      data.member_certificate.cert_pem ?? "",
    ].join("\n");
  }, [data]);

  return (
    <Card className="border-border bg-card/70">
      <CardHeader className="space-y-3">
        <div className="flex items-center gap-3">
          <ShieldCheck className="size-4 shrink-0 text-muted-foreground" />
          <div>
            <CardTitle className="text-base text-foreground">My Certificates</CardTitle>
            <p className="text-sm text-muted-foreground">
              Public certificate metadata. Private keys stay on the server.
            </p>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            Loading certificate bundle...
          </div>
        ) : error || !data ? (
          <div className="rounded-lg border border-amber-700/40 bg-amber-950/30 px-3 py-2 text-sm text-amber-300">
            Certificate bundle unavailable right now.
          </div>
        ) : (
          <>
            <div className="space-y-3 rounded-2xl border border-border bg-card/70 p-4">
              <div data-testid="my-certs-status-row" className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className={cn("px-2.5 py-1", getStatusTone(data.member_certificate.status))}>
                    {data.member_certificate.status}
                  </Badge>
                  <Badge variant="outline" className="border-border px-2.5 py-1 font-normal text-foreground">
                    {data.member_certificate.metadata?.role_name ?? "System"}
                  </Badge>
                </div>
                <div className="text-sm text-muted-foreground">{getSerialPreview(data.member_certificate.serial_hex)}</div>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  data-testid="my-certs-copy-bundle"
                  variant="outline"
                  size="sm"
                  className="border-border text-foreground hover:bg-muted"
                  onClick={() => copyToClipboard(bundleText, "Certificate bundle")}
                >
                  <Copy className="mr-2 size-4" />
                  Copy bundle
                </Button>
                <Button
                  data-testid="my-certs-download-bundle"
                  variant="outline"
                  size="sm"
                  className="border-border text-foreground hover:bg-muted"
                  onClick={() => downloadText("envsync-certificate-bundle.pem", bundleText)}
                >
                  <Download className="mr-2 size-4" />
                  Download bundle
                </Button>
              </div>
            </div>

            <Accordion type="multiple" className="space-y-3">
              {[
                { label: "Root CA", value: data.root_ca_pem, filename: "envsync-root-ca.pem" },
                { label: "Member Cert", value: data.member_certificate.cert_pem ?? "", filename: "envsync-member-cert.pem" },
              ].map((entry) => (
                <AccordionItem
                  key={entry.label}
                  value={entry.label}
                  data-testid={
                    entry.label === "Root CA" ? "my-certs-section-root-ca" : "my-certs-section-member-cert"
                  }
                  className="overflow-hidden rounded-2xl border border-border bg-card/70 px-4"
                >
                  <AccordionTrigger className="py-4 text-left hover:no-underline">
                    <p className="text-sm font-medium text-foreground">{entry.label}</p>
                  </AccordionTrigger>
                  <AccordionContent className="space-y-3">
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        className="border-border text-muted-foreground hover:bg-muted"
                        onClick={() => copyToClipboard(entry.value, entry.label)}
                      >
                        <Copy className="mr-2 size-3" />
                        Copy
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="border-border text-muted-foreground hover:bg-muted"
                        onClick={() => downloadText(entry.filename, entry.value)}
                      >
                        <Download className="mr-2 size-3" />
                        Download
                      </Button>
                    </div>
                    <Textarea
                      aria-label={entry.filename}
                      readOnly
                      value={entry.value}
                      className="min-h-[140px] font-mono text-xs text-muted-foreground bg-card"
                    />
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          </>
        )}
      </CardContent>
    </Card>
  );
};
