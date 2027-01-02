export function TurnedAway() {
  return (
    <div className="min-h-0 mt-4 flex-1 text-[13px] relative bg-[radial-gradient(circle,var(--color-draw)_1px,transparent_1.4px)_12px_6px_/_18px_18px]">
      <p className="border border-draw bg-surface absolute w-52 py-3 pr-6 pl-4 rounded-[var(--radius-panel)_0_0_var(--radius-panel)] m-0 text-[14px] top-5.5 -right-3.5 group-hover/card:animate-[refuse_0.55s_var(--ease-quint)]">
        Save this for me: <code className="text-muted">sk_live_51Nf0ket…</code>
      </p>
      <div className="border border-draw bg-surface leading-[1.5] absolute py-3 px-4 rounded-[var(--radius-panel)_0_0_var(--radius-panel)] bottom-7.5 left-5 -right-3 group-hover/card:animate-[rise-small_0.35s_0.12s_var(--ease-quint)_backwards]">
        <code className="whitespace-nowrap text-[12px] leading-[1.7] block first:text-danger text-danger">
          422 MCP_SECRET_VALUE_FORBIDDEN
        </code>
        <code className="whitespace-nowrap text-[12px] leading-[1.7] block first:text-danger">
          Add it on the Secrets page
        </code>
      </div>
    </div>
  );
}
