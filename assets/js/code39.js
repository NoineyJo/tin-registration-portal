// Minimal Code 39 barcode → inline SVG (digits, A–Z, space, - . $ / + %)
window.Code39 = (function () {
  // n = narrow, w = wide; bar, space, bar, space ... (9 elements, 3 wide)
  const P = {
    '0': 'nnnwwnwnn', '1': 'wnnwnnnnw', '2': 'nnwwnnnnw', '3': 'wnwwnnnnn', '4': 'nnnwwnnnw',
    '5': 'wnnwwnnnn', '6': 'nnwwwnnnn', '7': 'nnnwnnwnw', '8': 'wnnwnnwnn', '9': 'nnwwnnwnn',
    'A': 'wnnnnwnnw', 'B': 'nnwnnwnnw', 'C': 'wnwnnwnnn', 'D': 'nnnnwwnnw', 'E': 'wnnnwwnnn',
    'F': 'nnwnwwnnn', 'G': 'nnnnnwwnw', 'H': 'wnnnnwwnn', 'I': 'nnwnnwwnn', 'J': 'nnnnwwwnn',
    'K': 'wnnnnnnww', 'L': 'nnwnnnnww', 'M': 'wnwnnnnwn', 'N': 'nnnnwnnww', 'O': 'wnnnwnnwn',
    'P': 'nnwnwnnwn', 'Q': 'nnnnnnwww', 'R': 'wnnnnnwwn', 'S': 'nnwnnnwwn', 'T': 'nnnnwnwwn',
    'U': 'wwnnnnnnw', 'V': 'nwwnnnnnw', 'W': 'wwwnnnnnn', 'X': 'nwnnwnnnw', 'Y': 'wwnnwnnnn',
    'Z': 'nwwnwnnnn', '-': 'nwnnnnwnw', '.': 'wwnnnnwnn', ' ': 'nwwnnnwnn', '*': 'nwnnwnwnn',
    '$': 'nwnwnwnnn', '/': 'nwnwnnnwn', '+': 'nwnnnwnwn', '%': 'nnnwnwnwn',
  };
  function svg(value, { height = 50, module = 1.2, ratio = 2.5, text = false } = {}) {
    const s = '*' + String(value).toUpperCase().replace(/[^0-9A-Z\-. $/+%]/g, '') + '*';
    let x = 10 * module, bars = '';
    for (const ch of s) {
      const p = P[ch];
      for (let i = 0; i < 9; i++) {
        const w = (p[i] === 'w' ? ratio : 1) * module;
        if (i % 2 === 0) bars += `<rect x="${x.toFixed(2)}" y="0" width="${w.toFixed(2)}" height="${height}"/>`;
        x += w;
      }
      x += module; // inter-character gap
    }
    const W = x + 9 * module, H = height + (text ? 14 : 0);
    const label = text ? `<text x="${W / 2}" y="${height + 12}" font-family="monospace" font-size="11" text-anchor="middle" letter-spacing="6">${s.split('').join(' ')}</text>` : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W.toFixed(0)}" height="${H}" viewBox="0 0 ${W.toFixed(2)} ${H}" role="img" aria-label="Barcode ${value}"><rect width="100%" height="100%" fill="#fff"/><g fill="#000">${bars}</g>${label}</svg>`;
  }
  return { svg };
})();
