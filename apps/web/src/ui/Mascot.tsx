import { useEffect, useId, useRef } from "react";

const BODY =
  "M120 48C123 30 137 19 145 24C151 28 143 43 137 51C171 56 200 89 200 136C200 184 165 208 120 208C75 208 40 184 40 136C40 88 71 53 107 49C108 35 115 25 121 28C125 30 121 41 120 48Z";

export type Mood = "awake" | "happy" | "blocked" | "asleep";

const COLORS: Record<Mood, [string, string, string]> = {
  awake: ["#F2A7D2", "#E49BE0", "#87CEDC"],
  happy: ["#F7D254", "#F3F475", "#E49BE0"],
  blocked: ["#FF7868", "#E49BE0", "#F7D254"],
  asleep: ["#87CEDC", "#C9BEDD", "#8E8798"],
};

interface MascotProps {
  mood?: Mood;
  /** Its eyes follow the pointer. */
  curious?: boolean;
  className?: string;
}

/** Decorative: the text beside it always says the same thing. */
export function Mascot({ mood = "awake", curious = false, className = "" }: MascotProps) {
  const id = useId();
  const ref = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (!curious) return;
    const look = (event: PointerEvent) => {
      const svg = ref.current;
      if (!svg) return;
      const box = svg.getBoundingClientRect();
      const x = event.clientX - box.x - box.width / 2;
      const y = event.clientY - box.y - box.height / 2;
      const distance = Math.hypot(x, y) || 1;
      const reach = Math.min(distance / 40, 9);
      svg.style.setProperty("--look-x", `${String((x / distance) * reach)}px`);
      svg.style.setProperty("--look-y", `${String((y / distance) * reach)}px`);
    };
    window.addEventListener("pointermove", look, { passive: true });
    return () => {
      window.removeEventListener("pointermove", look);
    };
  }, [curious]);

  return (
    <svg ref={ref} viewBox="0 0 240 240" className={`mascot ${className}`} aria-hidden="true">
      <defs>
        <linearGradient
          id={`${id}body`}
          x1="35"
          y1="25"
          x2="205"
          y2="215"
          gradientUnits="userSpaceOnUse"
        >
          {COLORS[mood].map((color, index) => (
            <stop key={color} offset={index / 2} stopColor={color} />
          ))}
        </linearGradient>
        <radialGradient id={`${id}rim`} cx="35%" cy="28%" r="70%">
          <stop offset="0" stopColor="#fff" stopOpacity=".58" />
          <stop offset=".55" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#080706" stopOpacity=".18" />
        </radialGradient>
        <linearGradient id={`${id}gloss`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".55" />
          <stop offset="1" stopColor="#fff" stopOpacity=".06" />
        </linearGradient>
        <filter id={`${id}velvet`} x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves="2" result="noise" />
          <feColorMatrix in="noise" type="saturate" values="0" result="grain" />
          <feComposite in="grain" in2="SourceAlpha" operator="in" result="clipped" />
          <feBlend in="clipped" in2="SourceGraphic" mode="soft-light" />
        </filter>
      </defs>
      <ellipse cx="122" cy="216" rx="62" ry="9" fill="#080706" fillOpacity=".12" />
      <g className="mascot-body">
        <path d={BODY} fill={`url(#${id}body)`} filter={`url(#${id}velvet)`} />
        <path d={BODY} fill={`url(#${id}rim)`} />
        <ellipse
          cx="86"
          cy="90"
          rx="24"
          ry="12"
          transform="rotate(-28 86 90)"
          fill={`url(#${id}gloss)`}
        />
        <Eyes mood={mood} />
      </g>
    </svg>
  );
}

function Eyes({ mood }: { mood: Mood }) {
  if (mood === "awake") {
    return (
      <g className="mascot-look">
        <g className="mascot-blink">
          <rect x="90" y="106" width="16" height="38" rx="8" />
          <rect x="128" y="106" width="16" height="38" rx="8" />
          <circle cx="95" cy="115" r="3" fill="#fff" />
          <circle cx="133" cy="115" r="3" fill="#fff" />
        </g>
      </g>
    );
  }
  const path = {
    happy: "M84 128C87 110 107 110 110 128M126 128C129 110 149 110 152 128",
    blocked: "M84 126H108M128 126H152",
    asleep: "M84 122C87 136 107 136 110 122M126 122C129 136 149 136 152 122",
  }[mood];
  return <path d={path} fill="none" stroke="#080706" strokeWidth="8" strokeLinecap="round" />;
}
