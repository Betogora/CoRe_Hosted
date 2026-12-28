import React from "react";

export function useWidth(initial: number) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(initial);
  React.useLayoutEffect(() => {
    const frame = ref.current;
    if (!frame) return undefined;
    const measure = () => setWidth(Math.round(frame.clientWidth) || initial);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [initial]);
  return { ref, width };
}
