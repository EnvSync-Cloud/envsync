export type HistoryResource = "config" | "key" | "secret";

export type RestoreState = {
  loadedRevision: number;
  conflictEditId: string | null;
  confirming: boolean;
};

export type RestoreEvent =
  | { type: "reset"; revision: number }
  | { type: "sync"; revision: number }
  | { type: "ask"; editId: string }
  | { type: "confirm"; editId: string; revision: number }
  | { type: "conflict"; editId: string }
  | { type: "locked" }
  | { type: "fresh-load"; revision: number }
  | { type: "cancel" }
  | { type: "restored" };

export type RestoreEffect =
  | { type: "none" }
  | { type: "blocked" }
  | { type: "send"; editId: string; revision: number };

export const HISTORY_CONFLICT_NOTICE =
  "This resource changed since it was loaded. Close history and open it again before restoring.";

export const HISTORY_JOB_NOTICE =
  "A rewrap is in progress. Restore is unavailable until it finishes.";

/** A refetch started before the conflict, or one that has not settled, does not clear it. */
export function historyReloadClearsConflict(reload: { required: number; completed: number }): boolean {
  return reload.required > 0 && reload.completed === reload.required;
}

/** A 409 adopts the live revision and drops the preview that authorized Commit. */
export function editorConflictPatch(
  current: { revision?: number } | null | undefined,
): { revision: number | null; clearPreview: true } {
  return {
    revision: typeof current?.revision === "number" ? current.revision : null,
    clearPreview: true,
  };
}

export function initialRestore(revision: number): RestoreState {
  return { loadedRevision: revision, conflictEditId: null, confirming: false };
}

/**
 * Confirm sends the revision captured at load. A conflict blocks the next
 * confirm until fresh-load. The revision on the confirm event is the live
 * prop, which a 409 parent may already have replaced, so it is never sent.
 */
export function reduceRestore(state: RestoreState, event: RestoreEvent): { state: RestoreState; effect: RestoreEffect } {
  switch (event.type) {
    case "reset":
      return { state: initialRestore(event.revision), effect: { type: "none" } };
    case "sync":
      if (state.conflictEditId || state.confirming || state.loadedRevision === event.revision) {
        return { state, effect: { type: "none" } };
      }
      return { state: { ...state, loadedRevision: event.revision }, effect: { type: "none" } };
    case "ask":
      if (state.conflictEditId) {
        return { state: { ...state, confirming: false }, effect: { type: "blocked" } };
      }
      return { state: { ...state, confirming: true }, effect: { type: "none" } };
    case "confirm":
      if (state.conflictEditId) {
        return { state: { ...state, confirming: false }, effect: { type: "blocked" } };
      }
      return {
        state: { ...state, confirming: true },
        effect: { type: "send", editId: event.editId, revision: state.loadedRevision },
      };
    case "conflict":
      return {
        state: { ...state, confirming: false, conflictEditId: event.editId },
        effect: { type: "none" },
      };
    case "locked":
      return { state: { ...state, confirming: false }, effect: { type: "none" } };
    case "fresh-load":
      return {
        state: { loadedRevision: event.revision, conflictEditId: null, confirming: false },
        effect: { type: "none" },
      };
    case "cancel":
      return { state: { ...state, confirming: false }, effect: { type: "none" } };
    case "restored":
      return { state: { ...state, confirming: false, conflictEditId: null }, effect: { type: "none" } };
    default:
      return { state, effect: { type: "none" } };
  }
}

export function historyListPath(resource: HistoryResource, id: string): string {
  if (resource === "secret") {
    return `/api/v1/manage/enterprise/org-secrets/${encodeURIComponent(id)}/edits`;
  }
  return `/api/v1/manage/kms/edits?resource=${encodeURIComponent(resource)}&id=${encodeURIComponent(id)}`;
}

export function historyRollbackPath(resource: HistoryResource, editId: string, resourceId: string): string {
  if (resource === "secret") {
    return `/api/v1/manage/enterprise/org-secrets/${encodeURIComponent(resourceId)}/edits/${encodeURIComponent(editId)}/rollback`;
  }
  return `/api/v1/manage/kms/edits/${encodeURIComponent(editId)}/rollback`;
}
