import type { Config } from 'tailwindcss'

// Brand tokens live as CSS vars in src/index.css (andrewmorgan.ai palette).
// color-mix keeps opacity modifiers (bg-warning/10, border-accent/20) working.
const c = (v: string) => `color-mix(in srgb, var(--${v}) calc(<alpha-value> * 100%), transparent)`

export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        background: c('background'),
        foreground: c('foreground'),
        card: { DEFAULT: c('card'), foreground: c('card-foreground') },
        popover: { DEFAULT: c('popover'), foreground: c('popover-foreground') },
        primary: { DEFAULT: c('primary'), foreground: c('primary-foreground'), strong: c('primary-strong') },
        secondary: { DEFAULT: c('secondary'), foreground: c('secondary-foreground') },
        muted: { DEFAULT: c('muted'), foreground: c('muted-foreground') },
        accent: { DEFAULT: c('accent'), foreground: c('accent-foreground'), muted: c('accent-muted') },
        destructive: { DEFAULT: c('destructive'), foreground: c('destructive-foreground') },
        success: c('success'),
        warning: c('warning'),
        info: c('info'),
        plum: c('plum'),
        border: { DEFAULT: c('border'), strong: c('border-strong') },
        input: c('input'),
        ring: c('ring'),
      },
      borderRadius: { lg: 'var(--radius)', xl: 'calc(var(--radius) + 0.25rem)', '2xl': 'calc(var(--radius) + 0.5rem)' },
      fontFamily: {
        sans: ['"IBM Plex Sans"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
    },
  },
  plugins: [],
} satisfies Config
