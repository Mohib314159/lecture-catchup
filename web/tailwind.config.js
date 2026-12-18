/** Design tokens. The default Tailwind palette is REPLACED (not extended) so no stock
 *  slate/indigo/emerald classes exist: every colour in the app comes from here. */
/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    colors: {
      transparent: 'transparent',
      current: 'currentColor',
      // Surfaces, darkest to lightest
      canvas: '#0B0C10',      // app background
      surface: '#111318',     // cards, sidebar
      raised: '#171A21',      // hover, inputs, nested cards
      overlay: '#1D212A',     // popovers, palette, selected
      // Lines
      line: '#22262F',        // hairline borders
      'line-strong': '#2E333D',
      // Text
      ink: '#E8EAEE',         // primary text
      'ink-2': '#A4AAB6',     // secondary
      'ink-3': '#6C7280',     // tertiary / labels
      'ink-4': '#474C57',     // disabled, grid lines
      // One accent, used sparingly (focus rings, primary button, today marker)
      accent: '#8B9CF7',
      'accent-ink': '#0B0C10',
      // Status
      good: '#5FC4A0',
      warn: '#E5B25D',
      bad: '#E8806F',
      // Module hues (match core/src/sample.ts MODULE_COLORS); prefer module.color from data
      mod1: '#8B9CF7', mod2: '#5FC4B4', mod3: '#E5B25D', mod4: '#E98A9B', mod5: '#B79AF2',
      white: '#FFFFFF', black: '#000000',
    },
    fontFamily: {
      sans: ['"Inter Variable"', 'Inter', 'system-ui', 'sans-serif'],
      mono: ['"JetBrains Mono Variable"', 'ui-monospace', 'monospace'],
    },
    fontSize: {
      // tight scale: label, small, body, title, heading, display
      '2xs': ['11px', { lineHeight: '14px', letterSpacing: '0.02em' }],
      xs: ['12px', { lineHeight: '16px' }],
      sm: ['13px', { lineHeight: '18px' }],
      base: ['14px', { lineHeight: '20px' }],
      lg: ['16px', { lineHeight: '22px', letterSpacing: '-0.01em' }],
      xl: ['20px', { lineHeight: '26px', letterSpacing: '-0.015em' }],
      '2xl': ['26px', { lineHeight: '32px', letterSpacing: '-0.02em' }],
      '3xl': ['34px', { lineHeight: '40px', letterSpacing: '-0.025em' }],
    },
    borderRadius: { none: '0', sm: '6px', DEFAULT: '8px', md: '10px', lg: '14px', full: '9999px' },
    extend: {
      boxShadow: {
        pop: '0 12px 32px -8px rgba(0,0,0,0.6), 0 0 0 1px #2E333D',
      },
      transitionTimingFunction: { snappy: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
    },
  },
  plugins: [],
};
