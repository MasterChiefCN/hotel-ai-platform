// The phone and app badges share a fixed layer, independent of the moving silk.
const platforms = [
  { icon: 'fliggy', x: 141, y: 178, angle: -1, size: 94 },
  { icon: 'meituan', x: 625, y: 232, angle: 1, size: 94 },
  { icon: 'ctrip', x: 101, y: 457, angle: 2, size: 96 },
  { icon: 'douyin', x: 578, y: 544, angle: 3, size: 84 },
];

export function OtaArtwork() {
  return (
    <g transform="translate(270 30) scale(.5)">
      <defs>
        <path
          id="ota-rim"
          d="M295 39 L496 28 C524 26 538 46 533 78 L463 625 Q457 675 412 672 L213 654 Q174 650 181 597 L254 82 Q260 43 295 39Z"
        />
        <linearGradient id="ota-steel" x1="0" y1="0" x2=".12" y2="1">
          <stop stopColor="#686668" />
          <stop offset=".036" stopColor="#fffef9" />
          <stop offset=".064" stopColor="#48474a" />
          <stop offset=".112" stopColor="#a29f9b" />
          <stop offset=".23" stopColor="#edece9" />
          <stop offset=".36" stopColor="#969493" />
          <stop offset=".51" stopColor="#515153" />
          <stop offset=".68" stopColor="#d9d7d2" />
          <stop offset=".85" stopColor="#a4a29f" />
          <stop offset=".91" stopColor="#555454" />
          <stop offset=".96" stopColor="#fdfcf7" />
          <stop offset="1" stopColor="#797673" />
        </linearGradient>
        <linearGradient id="ota-bevel" x1="0" y1="0" x2="1" y2=".44">
          <stop stopColor="#484749" />
          <stop offset=".12" stopColor="#f7f6f3" />
          <stop offset=".26" stopColor="#979694" />
          <stop offset=".44" stopColor="#555458" />
          <stop offset=".68" stopColor="#e3e2dd" />
          <stop offset=".83" stopColor="#9f9e9d" />
          <stop offset="1" stopColor="#49484a" />
        </linearGradient>
        <clipPath id="ota-app-corners">
          <rect x="-50" y="-50" width="100" height="100" rx="23" />
        </clipPath>
        <filter id="ota-app-shadow" x="-30%" y="-30%" width="160%" height="175%">
          <feDropShadow dx="0" dy="4" stdDeviation="4" floodColor="#231f1b" floodOpacity=".18" />
        </filter>
      </defs>
      <g fill="none">
        <path
          d="M516 30 Q554 44 548 81 L479 631 Q473 685 421 682 L207 661 Q186 655 181 638 L410 664 Q447 671 455 619 L529 72 Q533 43 516 30Z"
          fill="url(#ota-steel)"
          stroke="#646366"
          strokeWidth="1"
        />
        <use href="#ota-rim" stroke="url(#ota-steel)" strokeWidth="13" />
        <use href="#ota-rim" stroke="#fff" strokeOpacity=".9" strokeWidth="9" />
        <use href="#ota-rim" stroke="url(#ota-bevel)" strokeWidth="7" />
        <use href="#ota-rim" stroke="url(#ota-steel)" strokeWidth="4" />
        <path
          d="M546 80 L477 631 Q471 675 434 680 M463 652 Q469 643 471 628 L541 76"
          stroke="white"
          strokeWidth="1.1"
          opacity=".58"
        />
        <path
          d="M537 87 l10 3 M470 608 l11 3 M246 96 l11 2 M176 595 l10 2"
          stroke="#595856"
          strokeWidth="3.5"
          opacity=".68"
        />
        <path d="M537 90 l10 3 M470 611 l11 3" stroke="white" strokeWidth="1.4" opacity=".7" />
        <rect
          x="525"
          y="186"
          width="7"
          height="94"
          rx="3.5"
          transform="rotate(7.3 528 186)"
          fill="url(#ota-steel)"
          stroke="#555456"
          strokeWidth="1.5"
        />
      </g>
      {platforms.map(({ icon, x, y, angle, size }) => (
        <g
          key={icon}
          transform={`translate(${x} ${y}) rotate(${angle}) skewX(-7) scale(${size / 100})`}
        >
          <g filter="url(#ota-app-shadow)">
            <image
              href={`/home/ota-${icon}.jpg`}
              x="-50"
              y="-50"
              width="100"
              height="100"
              clipPath="url(#ota-app-corners)"
            />
          </g>
        </g>
      ))}
    </g>
  );
}
