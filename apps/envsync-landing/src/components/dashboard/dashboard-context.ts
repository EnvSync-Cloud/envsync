import { createContext, useContext } from "react";

import type { DashboardView } from "@/components/dashboard/views";
import type { RequestStatus } from "@/content/dashboard";

export interface Toast {
  title: string;
  text?: string;
  done?: boolean;
}

interface DashboardState {
  go: (view: DashboardView) => void;
  toast: (message: Toast) => void;
  /** For the controls that only do something in the real product. */
  later: () => void;
  statuses: Record<string, RequestStatus>;
  setStatus: (id: string, status: RequestStatus) => void;
}

export const DashboardContext = createContext<DashboardState | null>(null);

export function useDashboard() {
  const state = useContext(DashboardContext);
  if (!state) throw new Error("Dashboard parts only work inside <Dashboard>");
  return state;
}
