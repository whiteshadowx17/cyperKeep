'use strict';

/**
 * Contrast audit across all five themes.
 *
 * The palettes below are the values the browser actually computes for each
 * theme (captured from the live app), so this measures what users really
 * see rather than what the stylesheet intended.
 *
 * Targets: 4.5:1 for body text, 3:1 for large text and UI boundaries.
 */

const THEMES = {
  cyber: {
    bg: [4, 7, 15], surface: [10, 15, 28], 'surface-2': [7, 12, 23], 'surface-3': [22, 32, 58],
    text: [216, 245, 255], 'text-dim': [127, 212, 232], 'text-faint': [74, 143, 168],
    accent: [0, 240, 255], 'accent-text': [0, 19, 24], 'accent-strong': [0, 240, 255], danger: [255, 77, 109],
    'note-default': [10, 15, 28], 'note-gray': [22, 29, 43], 'note-red': [42, 16, 36],
    'note-orange': [43, 26, 12], 'note-yellow': [38, 38, 14], 'note-green': [10, 36, 22],
    'note-teal': [10, 36, 41], 'note-blue': [12, 26, 52], 'note-purple': [28, 18, 54],
    'note-pink': [44, 16, 48], 'note-fg': [216, 245, 255],
  },
  google: {
    bg: [255, 255, 255], surface: [255, 255, 255], 'surface-2': [241, 243, 244], 'surface-3': [232, 234, 237],
    text: [32, 33, 36], 'text-dim': [95, 99, 104], 'text-faint': [128, 134, 139],
    accent: [244, 180, 0], 'accent-text': [60, 47, 0], 'accent-strong': [160, 96, 0], danger: [217, 48, 37],
    'note-default': [255, 255, 255], 'note-gray': [227, 227, 227], 'note-red': [242, 139, 130],
    'note-orange': [251, 188, 4], 'note-yellow': [253, 214, 99], 'note-green': [129, 201, 149],
    'note-teal': [120, 217, 236], 'note-blue': [168, 199, 250], 'note-purple': [195, 174, 252],
    'note-pink': [247, 168, 196], 'note-fg': [32, 33, 36],
  },
  midnight: {
    bg: [14, 17, 34], surface: [22, 26, 51], 'surface-2': [18, 22, 43], 'surface-3': [35, 40, 72],
    text: [228, 230, 245], 'text-dim': [154, 160, 196], 'text-faint': [107, 113, 150],
    accent: [107, 88, 240], 'accent-text': [255, 255, 255], 'accent-strong': [169, 156, 255], danger: [255, 107, 129],
    'note-default': [22, 26, 51], 'note-gray': [43, 48, 80], 'note-red': [74, 32, 56],
    'note-orange': [74, 51, 32], 'note-yellow': [71, 64, 32], 'note-green': [31, 61, 46],
    'note-teal': [27, 61, 71], 'note-blue': [34, 49, 79], 'note-purple': [50, 42, 85],
    'note-pink': [71, 37, 57], 'note-fg': [228, 230, 245],
  },
  paper: {
    bg: [239, 228, 208], surface: [251, 245, 233], 'surface-2': [233, 220, 195], 'surface-3': [219, 201, 169],
    text: [59, 47, 35], 'text-dim': [107, 91, 72], 'text-faint': [127, 109, 87],
    accent: [179, 84, 30], 'accent-text': [255, 248, 238], 'accent-strong': [148, 66, 15], danger: [168, 50, 42],
    'note-default': [251, 245, 233], 'note-gray': [221, 208, 182], 'note-red': [232, 180, 164],
    'note-orange': [232, 201, 154], 'note-yellow': [233, 220, 158], 'note-green': [185, 207, 174],
    'note-teal': [178, 208, 205], 'note-blue': [182, 200, 221], 'note-purple': [207, 192, 221],
    'note-pink': [227, 192, 204], 'note-fg': [59, 47, 35],
  },
  terminal: {
    bg: [6, 11, 6], surface: [11, 18, 11], 'surface-2': [8, 14, 8], 'surface-3': [22, 34, 22],
    text: [184, 255, 176], 'text-dim': [116, 199, 108], 'text-faint': [74, 128, 70],
    accent: [57, 255, 20], 'accent-text': [4, 16, 4], 'accent-strong': [57, 255, 20], danger: [255, 85, 85],
    'note-default': [11, 18, 11], 'note-gray': [22, 32, 15], 'note-red': [42, 20, 20],
    'note-orange': [42, 32, 16], 'note-yellow': [38, 42, 16], 'note-green': [15, 42, 18],
    'note-teal': [16, 38, 31], 'note-blue': [16, 32, 31], 'note-purple': [30, 20, 40],
    'note-pink': [38, 16, 41], 'note-fg': [184, 255, 176],
  },
};

function srgbToLinear(c) {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function luminance([r, g, b]) {
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

function contrast(fg, bg) {
  const l1 = luminance(fg);
  const l2 = luminance(bg);
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

let failures = 0;
let checks = 0;

function check(theme, label, fg, bg, min) {
  checks += 1;
  const ratio = contrast(fg, bg);
  const ok = ratio >= min;
  if (!ok) failures += 1;
  console.log(
    `  ${ok ? 'ok  ' : 'FAIL'} ${theme.padEnd(9)} ${label.padEnd(26)} ${ratio.toFixed(2).padStart(5)}:1  (need ${min})`
  );
}

console.log('\nContrast audit\n');

for (const [theme, v] of Object.entries(THEMES)) {
  check(theme, 'body text / bg', v.text, v.bg, 4.5);
  check(theme, 'dim text / bg', v['text-dim'], v.bg, 4.5);
  check(theme, 'faint text / bg', v['text-faint'], v.bg, 3);
  check(theme, 'body text / sidebar', v.text, v['surface-2'], 4.5);
  check(theme, 'dim text / sidebar', v['text-dim'], v['surface-2'], 4.5);
  check(theme, 'faint text / sidebar', v['text-faint'], v['surface-2'], 3);
  check(theme, 'accent-text / accent', v['accent-text'], v.accent, 4.5);
  // accent-strong is the variant used when the accent renders as text.
  check(theme, 'accent-strong / bg', v['accent-strong'], v.bg, 4.5);
  check(theme, 'accent-strong / surface', v['accent-strong'], v.surface, 4.5);
  check(theme, 'danger / bg', v.danger, v.bg, 3);

  for (const n of ['default', 'gray', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink']) {
    check(theme, `card text / ${n}`, v['note-fg'], v[`note-${n}`], 4.5);
  }
}

console.log(`\n  ${checks - failures}/${checks} checks passed\n`);
process.exit(failures === 0 ? 0 : 1);
