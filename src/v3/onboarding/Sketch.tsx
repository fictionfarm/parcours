/** Small original pen drawings; intentionally uneven, open contours. */
export type SketchKind = 'book' | 'cards' | 'talk' | 'focus' | 'speed' | 'headphones' | 'stairs' | 'magazine' | 'exam' | 'radio' | 'spark'
const drawings: Record<SketchKind, string[]> = {
  book: ['M9 13 Q22 8 31 15 L32 51 Q21 44 9 48 Z', 'M33 15 Q44 9 56 12 L54 47 Q43 44 32 51', 'M16 20 L25 19 M15 27 L26 27 M39 20 L50 19 M40 28 L49 27'],
  cards: ['M17 9 L52 13 L48 52 L14 48 Z', 'M11 17 L7 43 L14 46 M24 22 L42 24 M22 31 L39 32 M22 39 L32 40'],
  talk: ['M9 13 Q32 5 53 14 L54 39 Q44 47 28 42 L17 52 L18 41 Q8 37 9 13', 'M19 23 L44 23 M20 31 L36 32'],
  focus: ['M31 8 C58 8 59 51 32 54 C6 54 5 10 31 8', 'M31 18 C48 19 47 44 31 44 C15 44 18 19 31 18', 'M32 31 L52 9 M44 9 L53 8 L54 19'],
  speed: ['M11 43 Q7 17 32 13 Q53 13 56 40 M14 45 L51 46', 'M29 39 L43 24 M17 29 L21 31 M30 20 L30 24 M47 33 L51 32'],
  headphones: ['M10 33 Q9 9 31 10 Q54 9 54 32', 'M10 31 L18 30 L20 47 L11 49 Z M48 30 L55 32 L54 49 L46 46 Z', 'M22 26 Q29 20 35 26 M26 32 Q30 29 34 33'],
  stairs: ['M8 51 L8 40 L22 40 L22 29 L36 29 L36 18 L51 18 L52 9', 'M15 24 Q25 11 43 9 M35 5 L44 9 L40 18'],
  magazine: ['M12 8 L51 10 L53 53 L11 51 Z', 'M19 16 L44 17 M18 24 L33 23 L33 37 L18 38 Z M39 25 L46 25 M39 31 L47 32 M18 44 L44 45'],
  exam: ['M16 9 L49 11 L50 54 L14 52 Z', 'M24 7 L39 8 L39 16 L23 15 Z M21 27 L24 30 L30 23 M35 27 L43 28 M21 40 L25 43 L30 36 M35 40 L44 41'],
  radio: ['M9 25 L54 23 L55 49 L9 51 Z', 'M18 23 L43 7 M17 30 C32 29 33 44 19 45 C9 43 10 33 17 30', 'M37 31 L47 30 M38 39 L39 40 M46 39 L47 40'],
  spark: ['M30 8 L34 25 L51 29 L35 34 L31 53 L26 35 L10 30 L26 25 Z', 'M47 9 L49 17 M44 13 L54 13'],
}
export function Sketch({ kind, className = '' }: { kind: SketchKind; className?: string }) {
  return <svg className={`onboarding-sketch ${className}`} viewBox="0 0 64 64" fill="none" aria-hidden="true">
    <path d="M12 18 Q30 9 52 19 L49 47 Q29 54 13 44Z" fill="currentColor" opacity=".045" />
    {drawings[kind].map((d, i) => <path key={d} d={d} stroke="currentColor" strokeWidth={i === 0 ? '2.3' : '1.7'} strokeLinecap="round" strokeLinejoin="round" />)}
  </svg>
}
