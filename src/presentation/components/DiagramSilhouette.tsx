import type { DiagramSilhouette } from "../../domain/services/DiagramDocument";

/**
 * A person's silhouette for a card of the relationship map, drawn in a
 * 52-unit circle centred on the origin. The shapes are drawn here by hand;
 * they stand for a kind of figure, not for anyone's likeness.
 */
export function Silhouette({ kind, ink }: { kind: DiagramSilhouette; ink: string }) {
  // Shoulders from the bottom of the circle up to `top`, `width` units to each side.
  const shoulders = (width: number, top: number) =>
    `M${-width},27 C${-width},${top + 8} ${-width * 0.55},${top} 0,${top} C${width * 0.55},${top} ${width},${top + 8} ${width},27 Z`;
  const solid = { fill: ink, fillOpacity: 0.9 }, soft = { fill: ink, fillOpacity: 0.45 }, light = { fill: "#fff", fillOpacity: 0.92 };
  switch (kind) {
    case "short":
      return (
        <g>
          <path d={shoulders(19, 7)} {...solid} />
          <circle cy="-6" r="9.2" {...soft} />
          <path d="M-10,-6.5 C-11.5,-19 11.5,-19 10,-6.5 C7,-12 -2,-13.5 -10,-6.5 Z" {...solid} />
        </g>
      );
    case "long":
      return (
        <g>
          <path d="M-11.5,-7 C-13.5,-21 13.5,-21 11.5,-7 L14,10 C8,12.5 -8,12.5 -14,10 Z" {...solid} />
          <path d={shoulders(18, 8)} {...solid} />
          <circle cy="-6" r="8.4" fill="#fff" />
          <circle cy="-6" r="8.4" {...soft} />
          <path d="M-8.6,-7 C-8.5,-15.5 8.5,-15.5 8.6,-7 C4.5,-11.5 -1.5,-12.5 -8.6,-7 Z" {...solid} />
        </g>
      );
    case "hood":
      return (
        <g>
          <path d={shoulders(22, 5)} {...solid} />
          <path d="M-14,10 C-18,-9 -9.5,-21 0,-21 C9.5,-21 18,-9 14,10 C8,5.5 -8,5.5 -14,10 Z" {...solid} />
          <ellipse cy="-5" rx="7.2" ry="8.8" fill="#fff" fillOpacity="0.38" />
        </g>
      );
    case "suit":
      return (
        <g>
          <path d={shoulders(20, 7)} {...solid} />
          <circle cy="-6" r="9.2" {...solid} />
          <path d="M-6.5,7.6 L0,16 L6.5,7.6 L3.4,7 L0,11.4 L-3.4,7 Z" {...light} />
          <path d="M0,12.6 L-2.3,21.5 L0,24.6 L2.3,21.5 Z" {...light} />
        </g>
      );
    case "student":
      return (
        <g>
          <path d={shoulders(14.5, 8.5)} {...solid} />
          <circle cy="-4" r="8" {...solid} />
          <path d="M-6,11 L-7.4,27 M6,11 L7.4,27" fill="none" stroke="#fff" strokeOpacity="0.85" strokeWidth="1.7" strokeLinecap="round" />
        </g>
      );
    default:
      return (
        <g>
          <path d={shoulders(19, 7)} {...solid} />
          <circle cy="-6" r="9.4" {...solid} />
        </g>
      );
  }
}
