// Pip, the W9 cat: original character in a red home kit (number 9). Pure SVG string, no network.
// Parts the scene animates from live data: wheel spokes (#pipSpokeR/F, rotated by scene.js), rider group (bob / brake lean),
// tail, headlight beam (.pip-beam), speed lines (.pip-lines), tired face (.pip-tired), happy mouth (.pip-happy).
// Colours come from CSS variables so day and night themes can restyle it: --pip-fur, --pip-stripe, --pip-shirt, --pip-scooter.
export function catSVG() {
  return `<svg class="pip" viewBox="0 0 260 200" role="img" aria-label="Pip the cat on the scooter" focusable="false">
  <ellipse cx="132" cy="194" rx="96" ry="5" fill="#000" opacity=".12"/>
  <polygon class="pip-beam" points="190,68 262,40 262,116 190,84" fill="#FFE58A" opacity=".55"/>
  <g class="pip-lines" stroke="currentColor" stroke-opacity=".25" stroke-width="4" stroke-linecap="round"><line x1="8" y1="104" x2="30" y2="104"/><line x1="2" y1="128" x2="28" y2="128"/><line x1="12" y1="150" x2="32" y2="150"/></g>
  <g class="pip-body">
    <path d="M40 170 A23 23 0 0 1 82 156" fill="none" stroke="var(--pip-scooter)" stroke-width="5" stroke-linecap="round"/>
    <circle cx="62" cy="172" r="20" fill="#20262F"/><circle cx="62" cy="172" r="10" fill="#C9D1DB"/>
    <g id="pipSpokeR" stroke="#20262F" stroke-width="3" stroke-linecap="round"><line x1="53" y1="172" x2="71" y2="172"/><line x1="62" y1="163" x2="62" y2="181"/></g>
    <circle cx="202" cy="172" r="20" fill="#20262F"/><circle cx="202" cy="172" r="10" fill="#C9D1DB"/>
    <g id="pipSpokeF" stroke="#20262F" stroke-width="3" stroke-linecap="round"><line x1="193" y1="172" x2="211" y2="172"/><line x1="202" y1="163" x2="202" y2="181"/></g>
    <rect x="56" y="152" width="148" height="12" rx="6" fill="var(--pip-scooter)"/>
    <line x1="198" y1="158" x2="202" y2="172" stroke="var(--pip-scooter)" stroke-width="7" stroke-linecap="round"/>
    <line x1="198" y1="158" x2="178" y2="58" stroke="var(--pip-scooter)" stroke-width="9" stroke-linecap="round"/>
    <line x1="166" y1="57" x2="192" y2="52" stroke="#20262F" stroke-width="7" stroke-linecap="round"/>
    <circle class="pip-lamp" cx="187" cy="76" r="6.5" stroke="#20262F" stroke-width="2"/>
    <g class="pip-rider">
      <path class="pip-tail" d="M96 132 C 72 136, 58 114, 70 96 C 74 90, 80 92, 78 98" fill="none" stroke="var(--pip-fur)" stroke-width="7" stroke-linecap="round"/>
      <rect x="100" y="140" width="9" height="10" rx="2" fill="var(--pip-socks)"/><rect x="121" y="140" width="9" height="10" rx="2" fill="var(--pip-socks)"/>
      <ellipse cx="105" cy="151" rx="9" ry="4.5" fill="#16181D"/><ellipse cx="127" cy="151" rx="9" ry="4.5" fill="#16181D"/>
      <rect x="97" y="128" width="37" height="14" rx="6" fill="var(--pip-shorts)"/>
      <path d="M94 112 Q 94 98 114 98 Q 136 98 136 112 L 136 132 L 94 132 Z" fill="var(--pip-shirt)"/>
      <path d="M107 99 L 114 107 L 121 99" fill="none" stroke="var(--pip-num)" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
      <text x="108" y="128" font-family="Nunito, system-ui, sans-serif" font-size="15" font-weight="900" fill="var(--pip-num)">9</text>
      <path d="M134 108 Q 156 96 168 62" fill="none" stroke="var(--pip-fur)" stroke-width="8" stroke-linecap="round"/>
      <path d="M128 108 L 141 102" fill="none" stroke="var(--pip-shirt)" stroke-width="11" stroke-linecap="round"/>
      <circle cx="168" cy="58" r="6.5" fill="#F2EEE8"/>
      <path d="M100 66 L 104 38 L 120 56 Z" fill="var(--pip-fur)"/><path d="M104 60 L 106 46 L 114 56 Z" fill="#F7A9B8"/>
      <path d="M124 54 L 144 38 L 144 66 Z" fill="var(--pip-fur)"/><path d="M130 54 L 140 46 L 140 60 Z" fill="#F7A9B8"/>
      <circle cx="122" cy="76" r="26" fill="var(--pip-fur)"/>
      <path d="M113 52 L 115 60 M 121 51 L 121 59 M 129 52 L 127 60" stroke="var(--pip-stripe)" stroke-width="2.6" stroke-linecap="round"/>
      <ellipse cx="135" cy="87" rx="12.5" ry="9" fill="#F2EEE8"/>
      <g class="pip-eyes"><circle cx="124" cy="74" r="7" fill="#fff"/><circle cx="141" cy="72" r="6" fill="#fff"/><circle cx="126.5" cy="75" r="4" fill="#16181D"/><circle cx="143" cy="73" r="3.6" fill="#16181D"/><circle cx="127.8" cy="73.4" r="1.4" fill="#fff"/><circle cx="144.2" cy="71.4" r="1.3" fill="#fff"/></g>
      <path d="M141 82 L 147 82 L 144 86 Z" fill="#F07A93"/>
      <path d="M146 87 L 162 84 M 146 90 L 163 91" stroke="#5A6272" stroke-width="1.3" stroke-linecap="round"/>
      <g class="pip-tired"><path d="M117 74 A7 7 0 0 1 131 74 Z" fill="var(--pip-fur)"/><path d="M135 72 A6 6 0 0 1 147 72 Z" fill="var(--pip-fur)"/>
        <path d="M138 92 L 147 91" fill="none" stroke="#16181D" stroke-width="2.2" stroke-linecap="round"/><path d="M100 58 Q 105 67 100 72 Q 94 67 100 58 Z" fill="#7CC4FF"/></g>
      <path class="pip-happy" d="M137 89 Q 140 93 144 89 Q 147 93 150 89" fill="none" stroke="#16181D" stroke-width="2" stroke-linecap="round"/>
    </g>
  </g>
</svg>`;
}
