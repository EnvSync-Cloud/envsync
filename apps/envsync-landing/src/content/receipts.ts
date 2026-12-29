import type { Receipt } from "@/lib/receipt-chain";

export const RECEIPTS: Receipt[] = [
  {
    id: "a",
    at: "2026-01-12T11:38:00.000Z",
    action: "session",
    org: "kettle",
    who: "Priya",
    details: "Opened payments for an agent",
  },
  {
    id: "b",
    at: "2026-01-12T11:39:00.000Z",
    action: "inject",
    org: "kettle",
    who: "Agent",
    details: "Used a key for Stripe",
  },
  {
    id: "c",
    at: "2026-01-12T11:42:00.000Z",
    action: "change",
    org: "kettle",
    who: "Agent",
    details: "Asked to delete STRIPE_KEY_OLD",
  },
];
