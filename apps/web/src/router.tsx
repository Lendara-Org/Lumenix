import { useSyncExternalStore, type ComponentProps, type MouseEvent } from "react";

function subscribe(notify: () => void) {
  window.addEventListener("popstate", notify);
  return () => {
    window.removeEventListener("popstate", notify);
  };
}

export function usePath(): string {
  return useSyncExternalStore(
    subscribe,
    () => window.location.pathname,
    () => "/",
  );
}

/** A link inside the app. Opening it in a new tab still works as usual. */
export function Link({ href, ...props }: ComponentProps<"a"> & { href: string }) {
  const follow = (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    window.history.pushState(null, "", href);
    window.dispatchEvent(new PopStateEvent("popstate"));
    const { hash } = window.location;
    if (hash) {
      // The section exists only after the new page renders.
      requestAnimationFrame(() => document.querySelector(hash)?.scrollIntoView());
    } else {
      window.scrollTo(0, 0);
    }
  };
  return <a href={href} onClick={follow} {...props} />;
}
