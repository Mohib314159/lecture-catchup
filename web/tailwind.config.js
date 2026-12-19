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
      canvas: '#070B14',      // app background (under the sky backdrop)
      surface: '#0E1320',     // cards, sidebar (rendered translucent over the sky via .card)
      raised: '#161C2B',      // hover, inputs, nested cards
      overlay: '#1C2335',     // popovers, palette, selected
      // Lines
      line: '#222A3B',        // hairline borders
      'line-strong': '#2F3850',
      // Text
      ink: '#EEF1F7',         // primary text
      'ink-2': '#A9B1C3',     // secondary
      'ink-3': '#8189A0',     // tertiary / labels
      'ink-4': '#454D63',     // disabled, grid lines
      // One accent, used sparingly (focus rings, primary button, today marker)
      accent: '#8B7CF6',       // violet, as in the reference dashboards (selected pills, heatmap, focus)
      'accent-ink': '#0B0C10',
      // Status
      good: '#3DD68C',         // progress ring green
      warn: '#F2B24C',
      bad: '#F0716A',
      // Module hues (match core/src/sample.ts MODULE_COLORS); prefer module.color from data
      mod1: '#8B9CF7', mod2: '#5FC4B4', mod3: '#E5B25D', mod4: '#E98A9B', mod5: '#B79AF2',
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
      xs: ['12px', { lineHeight: '16px' }],
      sm: ['13px', { lineHeight: '18px' }],
      base: ['14px', { lineHeight: '20px' }],
      lg: ['16px', { lineHeight: '22px', letterSpacing: '-0.01em' }],
      xl: ['20px', { lineHeight: '26px', letterSpacing: '-0.015em' }],
      '2xl': ['26px', { lineHeight: '32px', letterSpacing: '-0.02em' }],
      '3xl': ['34px', { lineHeight: '40px', letterSpacing: '-0.025em' }],
    },
    borderRadius: { none: '0', sm: '6px', DEFAULT: '8px', md: '12px', lg: '18px', xl: '22px', full: '9999px' },
    extend: {
      boxShadow: {
        pop: '0 12px 32px -8px rgba(0,0,0,0.6), 0 0 0 1px #2F3850',
        card: '0 1px 0 0 rgba(255,255,255,0.04) inset, 0 20px 40px -24px rgba(0,0,0,0.7)',
      },
      transitionTimingFunction: { snappy: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
    },
  },
  plugins: [],
};
