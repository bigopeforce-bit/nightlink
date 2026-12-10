// Generative editorial artwork for seeded listings. No photographs of real people are used.
// Each piece is a layered mesh-gradient composition rendered as SVG.

const PALETTES = [
  ['#2b0b3f', '#7c3aed', '#f472b6', '#fde68a'],
  ['#0b1b2b', '#0891b2', '#a78bfa', '#f0abfc'],
  ['#1a0b24', '#be185d', '#fb7185', '#fcd34d'],
  ['#0f0a1f', '#4c1d95', '#c084fc', '#67e8f9'],
  ['#241005', '#b45309', '#f472b6', '#fde68a'],
  ['#0a1410', '#047857', '#a3e635', '#fbcfe8'],
  ['#1b0a14', '#831843', '#c026d3', '#93c5fd'],
  ['#101020', '#1e40af', '#a78bfa', '#f9a8d4']
];

export function artSvg(index) {
  const [bg, a, b, c] = PALETTES[index % PALETTES.length];
  const seed = index * 37.7;
  const arcs = [0, 1, 2, 3].map((i) => {
    const r = 180 + i * 90 + (seed % 40);
    return `<circle cx="${450 + Math.sin(seed + i) * 30}" cy="${520 + Math.cos(seed + i) * 40}" r="${r}" fill="none" stroke="url(#line${index})" stroke-width="${i === 0 ? 1.6 : 0.7}" opacity="${0.55 - i * 0.1}"/>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 1100" width="900" height="1100" role="img" aria-label="Abstract artwork">
  <defs>
    <linearGradient id="line${index}" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${b}" stop-opacity=".9"/><stop offset="1" stop-color="${a}" stop-opacity="0"/>
    </linearGradient>
    <radialGradient id="g1_${index}" cx="50%" cy="50%" r="50%">
      <stop offset="0" stop-color="${a}" stop-opacity=".95"/><stop offset="1" stop-color="${a}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="g2_${index}" cx="50%" cy="50%" r="50%">
      <stop offset="0" stop-color="${b}" stop-opacity=".9"/><stop offset="1" stop-color="${b}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="g3_${index}" cx="50%" cy="50%" r="50%">
      <stop offset="0" stop-color="${c}" stop-opacity=".55"/><stop offset="1" stop-color="${c}" stop-opacity="0"/>
    </radialGradient>
    <filter id="blur${index}" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur stdDeviation="90"/>
    </filter>
    <filter id="grain${index}">
      <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="3" stitchTiles="stitch"/>
      <feColorMatrix type="saturate" values="0"/>
      <feComponentTransfer><feFuncA type="linear" slope="0.05"/></feComponentTransfer>
    </filter>
    <linearGradient id="shade${index}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#07060b" stop-opacity=".15"/>
      <stop offset=".62" stop-color="#07060b" stop-opacity=".25"/>
      <stop offset="1" stop-color="#07060b" stop-opacity=".95"/>
    </linearGradient>
  </defs>
  <rect width="900" height="1100" fill="${bg}"/>
  <g filter="url(#blur${index})">
    <ellipse cx="${300 + (seed % 60)}" cy="${300 + (seed % 90)}" rx="330" ry="330" fill="url(#g1_${index})"/>
    <ellipse cx="${640 - (seed % 50)}" cy="${520 + (seed % 70)}" rx="300" ry="300" fill="url(#g2_${index})"/>
    <ellipse cx="${430 + (seed % 40)}" cy="${820 - (seed % 60)}" rx="280" ry="280" fill="url(#g3_${index})"/>
    <ellipse cx="${180 + (seed % 30)}" cy="${760 + (seed % 40)}" rx="200" ry="220" fill="url(#g2_${index})" opacity=".5"/>
  </g>
  <g opacity=".5">${arcs}</g>
  <rect x="0" y="0" width="900" height="1100" fill="url(#shade${index})"/>
  <rect x="0" y="0" width="900" height="1100" filter="url(#grain${index})" opacity=".9"/>
</svg>`;
}

export const SEED_ART_COUNT = 8;
