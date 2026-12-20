/** Design tokens. The default Tailwind palette is REPLACED (not extended) so no stock
 *  slate/indigo/emerald classes exist: every colour in the app comes from here.
 *  Colours are CSS variables holding "R G B" channels, set per palette in src/styles/index.css
 *  (html[data-palette='night'|'stone'|'paper']), so opacity modifiers like bg-raised/60 keep working. */
const v = (name) => `rgb(var(--c-${name}) / <alpha-value>)`;
/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    colors: {
      transparent: 'transparent',
      current: 'currentColor',
      // Surfaces, darkest to lightest on the dark palettes (paper inverts: raised is a slightly darker tint)
      canvas: v('canvas'),         // app background
      surface: v('surface'),       // cards, sidebar
      raised: v('raised'),         // hover, inputs, nested blocks
      overlay: v('overlay'),       // popovers, menus, selected segment
      // Lines
      line: v('line'),             // hairline borders
      'line-strong': v('line-strong'),
      // Text (every ink on every surface meets WCAG AA, see docs in styles/index.css)
      ink: v('ink'),               // primary text
      'ink-2': v('ink-2'),         // secondary
      'ink-3': v('ink-3'),         // tertiary / labels
      'ink-4': v('ink-4'),         // disabled, grid lines (decorative only)
      // One accent, used sparingly (primary button, focus ring, selection, today marker)
      accent: v('accent'),
      'accent-ink': v('accent-ink'), // text and icons on an accent fill
      // Status
      good: v('good'),
      warn: v('warn'),
      bad: v('bad'),
      // Module hues: core MODULE_COLORS in order, tuned per palette. Use hue() from components/ui for data colours.
      mod1: v('mod1'), mod2: v('mod2'), mod3: v('mod3'), mod4: v('mod4'), mod5: v('mod5'), mod6: v('mod6'), mod7: v('mod7'),
      white: '#FFFFFF', black: '#000000',
    },
    fontFamily: {
      sans: ['"Inter Variable"', 'Inter', 'system-ui', 'sans-serif'],
      mono: ['"JetBrains Mono Variable"', 'ui-monospace', 'monospace'],
      display: ['"Plus Jakarta Sans Variable"', '"Inter Variable"', 'system-ui', 'sans-serif'],
    },
    fontSize: {
      // tight scale: label, small, body, title, heading, display
      '2xs': ['12px', { lineHeight: '16px', letterSpacing: '0.01em' }],
      xs: ['13px', { lineHeight: '18px' }],
      sm: ['14px', { lineHeight: '20px' }],
      base: ['15px', { lineHeight: '22px' }],
      lg: ['17px', { lineHeight: '24px', letterSpacing: '-0.01em' }],
      xl: ['20px', { lineHeight: '26px', letterSpacing: '-0.015em' }],
      '2xl': ['26px', { lineHeight: '32px', letterSpacing: '-0.02em' }],
      '3xl': ['34px', { lineHeight: '40px', letterSpacing: '-0.025em' }],
    },
    borderRadius: { none: '0', sm: '6px', DEFAULT: '8px', md: '10px', lg: '14px', xl: '20px', full: '9999px' },
    extend: {
      boxShadow: {
        pop: 'var(--shadow-pop)',
        card: 'var(--shadow-card)',
      },
      transitionTimingFunction: { snappy: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
    },
  },
  plugins: [],
};
