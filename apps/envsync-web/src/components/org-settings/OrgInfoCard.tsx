import { Copy } from "lucide-react";
import { toast } from "sonner";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FormData, FormErrors } from "@/constants";
import { LogoUpload } from "./LogoUpload";

interface OrgInfoCardProps {
  formData: FormData;
  formErrors: FormErrors;
  hasUnsavedChanges: boolean;
  orgSlug?: string;
  onInputChange: (field: keyof FormData, value: string) => void;
  onLogoUpload: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onLogoRemove: () => void;
  onSaveChanges: () => void;
  onResetChanges: () => void;
  isSaving: boolean;
  logoPreview: string | null;
}

export const OrgInfoCard = ({
  formData,
  formErrors,
  hasUnsavedChanges,
  orgSlug,
  onInputChange,
  onLogoUpload,
  onLogoRemove,
  onSaveChanges,
  onResetChanges,
  isSaving,
  logoPreview,
}: OrgInfoCardProps) => {
  return (
    <Card className="bg-card text-card-foreground border-border rounded-xl">
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle className="text-foreground">
            Organization Information
          </CardTitle>
          {hasUnsavedChanges && (
            <span className="text-xs text-yellow-400 bg-yellow-400/10 px-2 py-1 rounded">
              Unsaved changes
            </span>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="org-name" className="text-foreground">
              Organization Name *
            </Label>
            <Input
              aria-invalid={Boolean(formErrors.name)}
              aria-describedby={formErrors.name ? "org-name-error" : undefined}
              id="org-name"
              value={formData.name}
              onChange={(e) => onInputChange("name", e.target.value)}
              className={`bg-card text-foreground ${
                formErrors.name ? "border-red-500" : ""
              }`}
              placeholder="Enter organization name"
            />
            {formErrors.name && (
              <p id="org-name-error" role="alert" className="text-red-400 text-sm">{formErrors.name}</p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="slug" className="text-foreground">
              Slug
            </Label>
            <div className="flex gap-2">
              <Input
                id="slug"
                value={orgSlug || ""}
                className="bg-card text-muted-foreground"
                disabled
                readOnly
              />
              <Button
                type="button"
                variant="outline"
                className="shrink-0 border-border"
                disabled={!orgSlug}
                onClick={() => {
                  if (!orgSlug) return;
                  void navigator.clipboard.writeText(orgSlug).then(
                    () => toast.success("Slug copied"),
                    () => toast.error("Could not copy the slug"),
                  );
                }}
              >
                <Copy className="mr-2 size-4" />
                Copy
              </Button>
            </div>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="contact-email" className="text-foreground">
              Contact Email
            </Label>
            <Input
              aria-invalid={Boolean(formErrors.contact_email)}
              aria-describedby={formErrors.contact_email ? "contact-email-error" : undefined}
              id="contact-email"
              type="email"
              value={formData.contact_email}
              onChange={(e) => onInputChange("contact_email", e.target.value)}
              className={`bg-card text-foreground ${
                formErrors.contact_email ? "border-red-500" : ""
              }`}
              placeholder="contact@yourorg.com"
            />
            {formErrors.contact_email && (
              <p id="contact-email-error" role="alert" className="text-red-400 text-sm">{formErrors.contact_email}</p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="website" className="text-foreground">
              Website
            </Label>
            <Input
              aria-invalid={Boolean(formErrors.website)}
              aria-describedby={formErrors.website ? "website-error" : undefined}
              id="website"
              type="url"
              value={formData.website}
              onChange={(e) => onInputChange("website", e.target.value)}
              className={`bg-card text-foreground ${
                formErrors.website ? "border-red-500" : ""
              }`}
              placeholder="https://yourorg.com"
            />
            {formErrors.website && (
              <p id="website-error" role="alert" className="text-red-400 text-sm">{formErrors.website}</p>
            )}
          </div>
        </div>

        <LogoUpload
          logoPreview={logoPreview}
          onLogoUpload={onLogoUpload}
          onLogoRemove={onLogoRemove}
          error={formErrors.logo_url}
          isUploading={isSaving}
        />

        <div className="flex gap-2">
          <Button
            
            onClick={onSaveChanges}
            disabled={isSaving || !hasUnsavedChanges}
          >
            {isSaving ? (
              <>
                <div className="w-4 h-4 mr-2 border-2 border-current border-t-transparent rounded-full animate-spin" />
                Saving...
              </>
            ) : (
              "Save Changes"
            )}
          </Button>
          {hasUnsavedChanges && (
            <Button
              variant="outline"
              onClick={onResetChanges}
            >
              Cancel Changes
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
};
