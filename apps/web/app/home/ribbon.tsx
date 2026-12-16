import { AgentArtwork } from './agent-artwork';
import { OtaArtwork } from './ota-artwork';

// Source coordinates in the 760 × 428 artwork. Never sample a tile or the
// phone when moving the ribbon to a different slide.
const cuts = {
  agent: [
    {
      side: 'left',
      path: 'M-20 245 H235 L237 289 Q207 346 129 445 H-20Z',
      pivot: '238px 285px',
    },
    { side: 'right', path: 'M533 0 H760 V210 H530 L533 124Z', pivot: '525px 166px' },
  ],
  visual: [
    { side: 'left', path: 'M175 210 H250 L254 252 L249 308 H175Z', pivot: '253px 256px' },
    { side: 'right', path: 'M538 87 H611 V189 H544 L545 142 L532 135Z', pivot: '539px 133px' },
    { side: 'bottom', path: 'M240 353 H462 V407 H240Z', pivot: '425px 353px' },
  ],
  ota: [
    {
      side: 'left',
      path: 'M-20 284 C160 293 228 302 319 292 L354 292 V334 Q303 353 239 445 H-20Z',
      pivot: '350px 318px',
    },
    { side: 'right', path: 'M551 0 H760 V114 H551Z', pivot: '595px 113px' },
  ],
} as const;

// Extend each end underneath its foreground. Only the original background
// fades out, so the moving folds never hit a hard destination clip.
const ribbons = {
  agent: {
    source: 'ota',
    left: 'translate(269 271) matrix(.87 -.22 0 1.32 0 0) translate(-350 -318)',
    right: 'translate(508 170) matrix(0 -.88 -2 .68 0 0) translate(-595 -113)',
    clear: 'M-30 246 H274 L257 327 L170 460 H-30Z M501 -30 H790 V233 H529 L501 174Z',
    foreground:
      'M255 224 Q258 213 269 213 L321 212 Q336 211 334 224 L319 286 Q316 299 303 299 L252 298 Q236 298 238 284Z M448 123 Q450 114 461 113 L518 109 Q533 109 530 125 L523 186 Q521 198 509 199 L451 200 Q436 200 439 187Z M435 220 Q438 208 448 208 L505 207 Q521 207 518 226 L510 287 Q508 302 493 301 L432 300 Q418 300 422 286Z',
  },
  ota: {
    source: 'agent',
    left: 'translate(375 316) scale(1.5 .9) translate(-238 -285)',
    right: 'translate(585 134) matrix(0 -1.04 -.82 .1 0 0) translate(-525 -166)',
    clear: 'M-30 266 H392 L366 338 Q312 360 267 460 H-30Z M559 -30 H790 V160 H532Z',
    foreground:
      'M394 72 Q397 48 418 47 L520 41 Q548 41 545 74 L511 347 Q508 374 483 371 L377 361 Q354 359 357 332Z M293 240 Q295 227 307 227 L341 229 Q356 230 353 244 L348 278 Q346 292 334 291 L298 289 Q285 288 287 274Z M554 128 Q556 116 568 116 L604 116 Q616 118 614 132 L610 165 Q608 177 597 177 L561 176 Q549 175 550 162Z',
  },
} as const;

// Keep the photos in their original colors, separate from the warm glass and labels.
function VisualPhotos() {
  return (
    <>
      <defs>
        <clipPath id="home-visual-photos" transform="translate(240 40) scale(.5)">
          <path d="M189 77 L309 69 Q330 68 326 94 L312 194 Q309 211 288 212 L113 219 Q97 219 102 198 L116 102 Q119 113 136 111 L172 109 Q197 107 189 77Z" />
          <path d="M443 31 L570 24 Q592 24 588 50 L576 154 Q573 175 552 176 L367 186 Q347 187 352 163 L366 56 Q370 69 386 67 L428 65 Q453 62 443 31Z" />
          <path d="M129 256 L287 246 Q312 245 306 269 L291 379 Q289 392 268 394 L54 406 Q33 407 38 384 L53 278 Q56 291 77 289 L114 287 Q139 285 129 256Z" />
          <path d="M464 218 L583 211 Q605 210 601 233 L586 352 Q583 369 562 370 L350 382 Q327 383 333 360 L348 244 Q351 257 372 255 L449 251 Q476 250 464 218Z" />
          <path d="M149 440 L265 433 Q288 431 282 458 L267 561 Q264 578 245 578 L53 591 Q31 592 36 570 L53 463 Q57 477 77 475 L132 472 Q159 471 149 440Z" />
          <path d="M449 418 L611 409 Q637 408 631 437 L618 556 L310 569 L326 443 Q330 457 349 455 L434 451 Q461 449 449 418Z" />
        </clipPath>
      </defs>
      <image
        href="/home/visual.webp"
        width="760"
        height="428"
        preserveAspectRatio="none"
        clipPath="url(#home-visual-photos)"
        style={{ filter: 'saturate(1.2) contrast(1.06)' }}
      />
    </>
  );
}

export function ArtworkPalette() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }}>
      <defs>
        <filter
          id="home-palette"
          colorInterpolationFilters="sRGB"
          x="0"
          y="0"
          width="100%"
          height="100%"
        >
          <feColorMatrix
            in="SourceGraphic"
            result="cool"
            values="
            0 0 0 0 0
            0 0 0 0 0
            0 0 0 0 0
            -6 0 6 0 -0.035"
          />
          <feColorMatrix
            in="SourceGraphic"
            result="champagne"
            values="
            .74 .32 0 0 -.06
            .84 .34 0 0 -.18
            .99 .35 0 0 -.34
            0 0 0 1 0"
          />
          <feComposite in="champagne" in2="cool" operator="in" />
          <feComposite in2="SourceGraphic" operator="over" result="glass" />
          {/* Neutralize the remaining cool haze in the base artwork. Photos
              and brand icons are rendered separately, outside this filter. */}
          <feColorMatrix
            in="glass"
            values="
              .213 .715 .072 0 .003
              .213 .715 .072 0 0
              .213 .715 .072 0 -.005
              -96 0 96 0 0"
          />
          <feComposite in2="glass" operator="over" />
        </filter>
        {/* Fade the near-white image background without losing the silk highlights. */}
        <filter id="home-silk-isolate" colorInterpolationFilters="sRGB">
          <feColorMatrix
            values="1 0 0 0 0
                    0 1 0 0 0
                    0 0 1 0 0
                    -3 -4 -3 10 0"
          />
        </filter>
        {/* Isolate the warm folds so the neutral background stays unchanged at clip edges. */}
        <filter id="home-silk-tone" colorInterpolationFilters="sRGB">
          <feColorMatrix
            in="SourceGraphic"
            result="folds"
            values="0 0 0 0 0
                    0 0 0 0 0
                    0 0 0 0 0
                    12 0 -12 0 0"
          />
          <feComponentTransfer in="SourceGraphic">
            <feFuncR type="linear" slope=".55" intercept=".45" />
            <feFuncG type="linear" slope=".68" intercept=".32" />
            <feFuncB type="linear" slope=".77" intercept=".23" />
          </feComponentTransfer>
          <feComposite in2="folds" operator="in" />
          <feComposite in2="SourceGraphic" operator="over" />
        </filter>
      </defs>
    </svg>
  );
}

export function RibbonArtwork({ id }: { id: keyof typeof cuts }) {
  const pieces = cuts[id];
  const asset = 'art-' + id;
  const swap = id === 'visual' ? null : ribbons[id];
  const source = swap?.source ?? id;
  return (
    <svg className="home-artwork" data-ribbon={source} viewBox="0 0 760 428">
      <defs>
        <image
          id={asset}
          href={'/home/' + id + '.webp'}
          width="760"
          height="428"
          preserveAspectRatio="none"
          filter="url(#home-palette)"
        />
        {swap ? (
          <>
            <filter id={asset + '-feather'}>
              <feGaussianBlur stdDeviation="10" />
            </filter>
            <filter id={asset + '-soft-edge'}>
              <feGaussianBlur stdDeviation="5" />
            </filter>
            <mask
              id={asset + '-background'}
              maskUnits="userSpaceOnUse"
              x="0"
              y="0"
              width="760"
              height="428"
            >
              <rect width="760" height="428" fill="white" />
              <path d={swap.clear} fill="black" filter={'url(#' + asset + '-feather)'} />
            </mask>
            <clipPath id={asset + '-foreground'}>
              <path d={swap.foreground} />
            </clipPath>
          </>
        ) : (
          <clipPath id={asset + '-still'}>
            <path clipRule="evenodd" d={'M0 0H760V428H0Z ' + pieces.map((p) => p.path).join(' ')} />
          </clipPath>
        )}
        {id === 'agent' && (
          <>
            {/* The source blue channel retains the labels but has almost no
                contrast in the reflection. Use it for the unlit glass. */}
            <filter id="agent-clear-glass" colorInterpolationFilters="sRGB">
              <feColorMatrix
                values="
                0 0 .936 0 .002
                0 0 .936 0 0
                0 0 .936 0 -.005
                -9 0 9 0 0"
                result="clear"
              />
              <feColorMatrix
                in="SourceGraphic"
                values="
                0 0 0 0 0
                0 0 0 0 0
                0 0 0 0 0
                0 0 9 0 -7.4"
                result="bright"
              />
              <feComposite in="clear" in2="bright" operator="in" />
            </filter>
            <mask
              id="agent-reflection"
              maskUnits="userSpaceOnUse"
              x="0"
              y="0"
              width="760"
              height="428"
            >
              <path
                d="M230 288 C320 225 347 202 402 205 Q478 203 566 127"
                fill="none"
                stroke="white"
                strokeWidth="88"
                filter="url(#art-agent-feather)"
              />
            </mask>
            <clipPath id="agent-tiles">
              <path d={ribbons.agent.foreground} />
              <path d="M274 141 Q276 128 289 127 L341 123 Q354 123 351 138 L339 190 Q336 203 325 204 L270 206 Q257 205 261 191Z" />
              <path d="M360 132 Q363 120 375 119 L427 116 Q441 116 439 131 L429 187 Q428 201 414 201 L359 202 Q345 201 349 188Z" />
              <path d="M341 222 Q344 210 356 210 L411 209 Q426 209 423 223 L412 287 Q410 300 396 300 L338 299 Q325 299 329 284Z" />
            </clipPath>
            <g id="agent-glass" clipPath="url(#agent-tiles)">
              <use href="#art-agent" />
              <image
                href="/home/agent.webp"
                width="760"
                height="428"
                preserveAspectRatio="none"
                mask="url(#agent-reflection)"
                filter="url(#agent-clear-glass)"
              />
            </g>
            <linearGradient id="agent-silk-leading-edge" x1="0" y1="0" x2="0" y2="1">
              <stop stopColor="white" stopOpacity="0" />
              <stop offset=".15" stopColor="white" />
            </linearGradient>
            <mask
              id="agent-silk-rise"
              maskUnits="userSpaceOnUse"
              x="0"
              y="0"
              width="760"
              height="428"
            >
              <rect
                className="agent-silk-rise"
                y="-82"
                width="760"
                height="512"
                fill="url(#agent-silk-leading-edge)"
              />
            </mask>
          </>
        )}
        {cuts[source].map(({ side, path }) => (
          <clipPath key={side} id={asset + '-' + side}>
            <path d={path} />
          </clipPath>
        ))}
        {swap &&
          cuts[source].map(({ side, path }) => (
            <mask
              key={side}
              id={asset + '-fade-' + side}
              maskUnits="userSpaceOnUse"
              x="0"
              y="0"
              width="760"
              height="428"
            >
              <path
                d={path}
                fill="white"
                stroke="black"
                strokeWidth="9"
                filter={'url(#' + asset + '-soft-edge)'}
              />
            </mask>
          ))}
      </defs>
      {id === 'agent' ? (
        <use href="#agent-glass" style={{ filter: 'drop-shadow(0 6px 6px #45362012)' }} />
      ) : swap ? (
        <use href={'#' + asset} mask={'url(#' + asset + '-background)'} />
      ) : (
        <use href={'#' + asset} clipPath={'url(#' + asset + '-still)'} />
      )}
      {id === 'visual' && <VisualPhotos />}
      <g mask={id === 'agent' ? 'url(#agent-silk-rise)' : undefined}>
        {id === 'agent' && <use href="#art-agent" mask="url(#art-agent-background)" />}
        {cuts[source].map(({ side, pivot }) => (
          <g key={side} clipPath={swap ? undefined : 'url(#' + asset + '-' + side + ')'}>
            <g transform={swap && side !== 'bottom' ? swap[side] : undefined}>
              <g
                className={'home-silk silk-' + side}
                style={{ transformOrigin: pivot }}
                filter={swap ? 'url(#home-silk-isolate)' : undefined}
              >
                <use
                  href={'#art-' + source}
                  filter="url(#home-silk-tone)"
                  mask={swap ? 'url(#' + asset + '-fade-' + side + ')' : undefined}
                  clipPath={swap ? 'url(#' + asset + '-' + side + ')' : undefined}
                />
              </g>
            </g>
          </g>
        ))}
        {id === 'agent' && <use href="#art-agent" clipPath="url(#art-agent-foreground)" />}
      </g>
      {id === 'ota' && <use href="#art-ota" clipPath="url(#art-ota-foreground)" />}
      {id === 'agent' && <AgentArtwork />}
      {id === 'ota' && <OtaArtwork />}
    </svg>
  );
}
