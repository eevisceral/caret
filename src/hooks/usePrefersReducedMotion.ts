import { useEffect, useState } from "react";

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => {
    if (typeof window === "undefined" || !window.matchMedia) {
      return false;
    }
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const h = () => {
      setReduced(mq.matches);
    };
    mq.addEventListener("change", h);
    return () => {
      mq.removeEventListener("change", h);
    };
  }, []);
  return reduced;
}
