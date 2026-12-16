// Trace the glyphs in the original artwork, leaving the glass and labels warm.
const glyphs = [
  {
    id: 'plan',
    path: 'M142 102 Q145 92 158 92 L161 86 Q167 82 167 91 L191 90 Q194 80 200 84 L200 90 Q215 89 211 105 L204 141 Q202 154 190 154 L143 156 Q131 156 134 140Z',
    filter: 'hue-rotate(-48deg) saturate(.9)',
  },
  {
    id: 'rewrite',
    path: 'M307 138 L316 88 Q318 77 329 77 L370 74 L386 88 L384 99 Q394 94 395 106 L381 124 L378 137 Q376 147 365 147 L316 149 Q305 148 307 138Z',
    filter: 'hue-rotate(53deg) saturate(.88) contrast(1.12)',
  },
  {
    id: 'poster',
    path: 'M458 315 L464 278 Q466 269 476 269 Q477 259 484 259 L536 258 Q544 258 542 267 L542 271 Q553 271 549 282 L543 318 Q542 327 533 327 L530 332 Q526 337 516 337 L474 337 Q462 337 465 325 Q455 324 458 315Z',
    filter: 'saturate(1.12)',
  },
];

export function AgentArtwork() {
  return (
    <>
      {glyphs.map(({ id, path, filter }) => (
        <g key={id}>
          <clipPath id={'agent-' + id} transform="translate(220 95) scale(.5)">
            <path d={path} />
          </clipPath>
          <image
            href="/home/agent.webp"
            width="760"
            height="428"
            preserveAspectRatio="none"
            clipPath={'url(#agent-' + id + ')'}
            style={{ filter }}
          />
        </g>
      ))}
      <g transform="translate(484.5 145.5) rotate(-3) skewX(-10)">
        <rect x="-22" y="-17.7" width="44" height="36" rx="7" fill="#fff" />
        <image href="/home/wechat-channels.png" x="-17.5" y="-17.5" width="35" height="35" />
      </g>
    </>
  );
}
