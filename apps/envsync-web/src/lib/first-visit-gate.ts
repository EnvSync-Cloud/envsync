export type FirstVisitGate = "setup" | "login" | "complete" | "stay";

export function firstVisitGate(input: {
  status: number;
  code?: string | null;
  firstVisit?: boolean;
}): FirstVisitGate {
  if (input.status === 409 && input.code === "FIRST_VISIT_COMPLETE") return "complete";
  if (input.status === 401 && input.code === "SETUP_TOKEN_INVALID") return "setup";
  if (input.status === 200 && input.firstVisit === true) return "setup";
  if (input.status === 200 && input.firstVisit === false) return "complete";
  return "stay";
}
