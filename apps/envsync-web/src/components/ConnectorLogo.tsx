import { useEffect, useState } from "react";

import {
  connectorLogoMode,
  connectorMonogramColor,
  connectorMonogramLetters,
} from "@/lib/connector-logo";
import { cn } from "@/lib/utils";

const SIZE_PX = { sm: 20, md: 28, lg: 36 } as const;

export type ConnectorLogoSize = keyof typeof SIZE_PX;

type ConnectorLogoProps = {
  name: string;
  logoUrl?: string | null;
  size?: ConnectorLogoSize;
  className?: string;
};

export function ConnectorLogo({ name, logoUrl, size = "md", className }: ConnectorLogoProps) {
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => {
    setImageFailed(false);
  }, [logoUrl]);

  const px = SIZE_PX[size];
  const mode = connectorLogoMode(logoUrl, imageFailed);
  const letters = connectorMonogramLetters(name);
  const color = connectorMonogramColor(name || logoUrl || "");

  return (
    <span
      data-testid="connector-logo"
      data-logo-mode={mode}
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-neutral-100 dark:bg-neutral-200",
        className,
      )}
      style={{ width: px, height: px }}
    >
      {mode === "image" ? (
        <img
          src={logoUrl ?? undefined}
          alt=""
          width={px}
          height={px}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="size-full object-contain p-0.5"
          onError={() => setImageFailed(true)}
        />
      ) : (
        <span
          data-testid="connector-monogram"
          className="flex size-full items-center justify-center font-semibold leading-none text-white"
          style={{ backgroundColor: color, fontSize: Math.max(9, Math.round(px * 0.38)) }}
        >
          {letters}
        </span>
      )}
    </span>
  );
}
