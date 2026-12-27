const PATHS = {
  check: "M5 12.5l4.5 4.5L19 7.5",
  cross: "M6 6l12 12M18 6L6 18",
  arrow: "M4 12h16M14 6l6 6-6 6",
  lock: "M7 11V8a5 5 0 0110 0v3M5 11h14v9H5z",
  wallet: "M4 7h15v12H4zM4 7l11-3v3M15 13h4",
  swap: "M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4",
  pause: "M8 5v14M16 5v14",
  play: "M7 5l12 7-12 7z",
  out: "M8 16L18 6M9 6h9v9",
} as const;

export function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
