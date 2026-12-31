const NAMES: Record<string, string> = { developer: "Developer", plus: "Plus+", enterprise: "Enterprise" };

/** No plan at all is the free one. */
export const planName = (plan: string | null) => NAMES[plan ?? "developer"] ?? plan!;
