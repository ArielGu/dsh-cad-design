// Axonometric sketch in drawing coordinates. x follows the storefront, y the side wall.
const point = (x: number, y: number, z: number) => [
  222 + x - y,
  90 + (x + y) * 0.37 - z,
]
const line = (
  x: number,
  y: number,
  z: number,
  X: number,
  Y: number,
  Z: number,
) => (
  <line
    x1={point(x, y, z)[0]}
    y1={point(x, y, z)[1]}
    x2={point(X, Y, Z)[0]}
    y2={point(X, Y, Z)[1]}
  />
)
const repeat = (n: number, f: (i: number) => React.ReactNode) =>
  Array.from({ length: n }, (_, i) => <g key={i}>{f(i)}</g>)
function box(
  x: number,
  y: number,
  z: number,
  w: number,
  d: number,
  h: number,
  front: string,
  side: string,
  top = '#fffcf5',
) {
  const p = (a: number, b: number, c: number) =>
    point(x + a, y + b, z + c).join(',')
  return (
    <g>
      <polygon
        fill={side}
        points={[p(w, 0, 0), p(w, d, 0), p(w, d, h), p(w, 0, h)].join(' ')}
      />
      <polygon
        fill={front}
        points={[p(0, d, 0), p(w, d, 0), p(w, d, h), p(0, d, h)].join(' ')}
      />
      <polygon
        fill={top}
        points={[p(0, 0, h), p(w, 0, h), p(w, d, h), p(0, d, h)].join(' ')}
      />
    </g>
  )
}
export function Pavilion() {
  return (
    <svg
      className="pavilion"
      viewBox="0 0 500 233"
      fill="none"
      stroke="#4e4b43"
      strokeWidth=".8"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="fade">
          <stop offset=".46" stopColor="white" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </radialGradient>
        <mask id="mask">
          <rect width="500" height="233" fill="url(#fade)" stroke="none" />
        </mask>
        <pattern
          id="hatch"
          width="3"
          height="3"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(32)"
        >
          <path d="M0 0V3" stroke="#504d43" strokeWidth=".8" />
        </pattern>
      </defs>
      <g mask="url(#mask)" stroke="#aca899" strokeWidth=".55">
        {repeat(28, (i) => (
          <>
            {line(-120, i * 16 - 160, 0, 350, i * 16 - 160, 0)}
            {line(i * 16 - 130, -200, 0, i * 16 - 130, 290, 0)}
          </>
        ))}
      </g>
      <g stroke="#a59c8f" strokeWidth=".65">
        {line(-56, 118, 0, 220, 118, 0)}
        {line(191, -73, 0, 191, 160, 0)}
        {line(-60, 99, 72, 224, 99, 72)}
        {line(172, -62, 72, 172, 149, 72)}
        <path
          strokeDasharray="3 4"
          d="M123 34V179M394 49V176M295 68V227M222 6V54M77 121L340 24"
        />
        <path d="M87 64h8m-4-4v8m314 57h10m-5-5v10M185 197h6m-3-3v6M119 42h8m-4-4v8" />
      </g>
      <path d="M109 132L227 88L437 150L294 207Z" fill="#e8e4da" stroke="none" />
      {box(-9, -6, 0, 194, 119, 3, '#eee9df', '#cac5b9')}
      {box(4, 4, 3, 162, 90, 60, '#f4f0e6', '#d4d0c3')}
      <g transform="matrix(1 .37 0 1 128 62.78)">
        <path fill="#ede9df" d="M4 0H166V59H4Z" />
        <path fill="#d6d3c9" d="M4 56L38 24H166V59H4Z" stroke="none" />
        <path
          d="M6 57L66 0M36 58L95 0M69 58L128 0M99 58L157 0M5 24H161M5 36H164"
          stroke="#959486"
          strokeWidth=".5"
        />
        <path
          d="M46 0L4 42V52L56 0M114 0L55 59H61L120 0M147 0L88 59H104L163 0"
          stroke="none"
          fill="white"
          opacity=".56"
        />
        <path d="M5 38H53V55H5Z" fill="#faf5ea" />
        <path d="M5 42H52M7 55V42M46 55V42" />
        {repeat(10, (i) => (
          <path d={'M' + (5 + i * 17) + ' 0v59'} strokeWidth="1.5" />
        ))}
        <path fill="#d8d5cc" d="M57 12H89V59H57Z" />
        <path d="M73 12V59M69 36V44M77 36V44" strokeWidth="1.3" />
      </g>
      {box(100, 91, 3, 63, 6, 57, '#f9e6d5', '#b66b45')}
      {repeat(21, (i) =>
        box(101 + i * 3, 96, 3, 1.3, 3, 54, '#e6773d', '#ad5029'),
      )}
      {box(165, 5, 3, 2, 87, 56, '#e6dfd2', '#bdbdb3')}
      {repeat(8, (i) =>
        box(167, 6 + i * 12, 3, 1.7, 1.6, 55, '#665f55', '#766e5e'),
      )}
      {box(165, 57, 3, 6, 37, 56, '#ac562f', '#f18a4c')}
      {box(165, 61, 3, 6, 30, 51, '#b8663a', 'url(#hatch)')}
      {box(-3, -3, 59, 177, 102, 12, '#fffaf0', '#e3dfd4')}
      {box(-3, -3, 71, 177, 102, 2, '#f6f1e8', '#dad4c6')}
      {box(4, 4, 73, 162, 88, 0.3, '#efe8dc', '#e8e4dc', '#f6f4ed')}
      <g stroke="#aca79c" strokeWidth=".46">
        {repeat(13, (i) => line(9 + i * 12, 4, 73.4, 9 + i * 12, 92, 73.4))}
        {repeat(6, (i) => line(4, 10 + i * 14, 73.4, 166, 10 + i * 14, 73.4))}
      </g>
      {box(16, 19, 74, 56, 35, 4, '#fdfaf2', '#cbc4b6')}
      {box(19, 22, 78, 50, 29, 0.4, '#fff', '#fff', '#e6e3da')}
      {repeat(4, (i) => line(29 + i * 10, 22, 78.5, 29 + i * 10, 51, 78.5))}
      <text
        transform="matrix(1 .37 0 1 140 69)"
        fontSize="8.5"
        letterSpacing="1.6"
        fill="#45423d"
        stroke="none"
        fontWeight="800"
      >
        DSH
      </text>
      {box(48, 99, 3, 49, 7, 1.5, '#e5e0d6', '#bdb7ab')}
      {box(48, 106, 3, 49, 5, 0.6, '#fff', '#c7c4ba')}
      <g stroke="#908b80" strokeWidth=".64">
        {line(-8, 135, 0, 190, 135, 0)}
        {line(0, 119, 0, 0, 140, 0)}
        {line(179, 119, 0, 179, 140, 0)}
        <path d="M83 143l8-6M262 209l8-6M391 82h6M393 150h6" />
      </g>
      <g fill="#e87840" stroke="none">
        <circle cx="87" cy="140" r="2" />
        <circle cx="266" cy="206" r="2" />
        <circle cx="394" cy="82" r="2" />
      </g>
    </svg>
  )
}
