import { useCallback, useRef, useState } from "react";

/**
 * Text prompt that works in Electron (`window.prompt()` throws "prompt() is not supported" there).
 * `const [ask, dialog] = usePrompt(); const name = await ask("Tag name");` — render `dialog` once.
 * Resolves to the entered text, or null if cancelled.
 */
export function usePrompt(): [(message: string, initial?: string) => Promise<string | null>, React.ReactNode] {
  const [state, setState] = useState<{ message: string; value: string } | null>(null);
  const resolver = useRef<((v: string | null) => void) | null>(null);
  const ask = useCallback((message: string, initial = "") => new Promise<string | null>((resolve) => {
    resolver.current?.(null);
    resolver.current = resolve;
    setState({ message, value: initial });
  }), []);
  const finish = (value: string | null) => { resolver.current?.(value); resolver.current = null; setState(null); };
  const dialog = state ? (
    <div className="modal-backdrop prompt-backdrop" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); finish(null); } }}>
      <form className="modal prompt-dialog" role="dialog" aria-modal="true" aria-label={state.message} onSubmit={(e) => { e.preventDefault(); finish(state.value.trim() ? state.value : null); }}>
        <label>{state.message}<input autoFocus value={state.value} onChange={(e) => setState({ ...state, value: e.target.value })} onFocus={(e) => e.currentTarget.select()} /></label>
        <div className="modal-actions"><button className="primary" disabled={!state.value.trim()}>OK</button><button type="button" onClick={() => finish(null)}>Cancel</button></div>
      </form>
    </div>
  ) : null;
  return [ask, dialog];
}
