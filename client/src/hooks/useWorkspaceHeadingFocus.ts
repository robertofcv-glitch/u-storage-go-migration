import { useEffect, useRef } from "react";

/** Focus the destination after the mobile navigation drawer has retired. */
export function useWorkspaceHeadingFocus(section: string) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const focus = () => {
      if (document.querySelector('[role="dialog"]')) return;
      observer.disconnect();
      // Radix restores the drawer trigger in its deferred unmount cleanup.
      // Run after that cleanup so it cannot steal the destination's focus.
      timer = setTimeout(() => heading.current?.focus({ preventScroll: true }), 0);
    };
    const observer = new MutationObserver(focus);
    observer.observe(document.body, { childList: true, subtree: true });
    focus();
    return () => { observer.disconnect(); clearTimeout(timer); };
  }, [section]);
  return heading;
}
