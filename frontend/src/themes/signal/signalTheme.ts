import {defineTheme} from '@astryxdesign/core/theme';
import {themePalette} from '@astryxdesign/core/palette';
import {neutralTheme} from '@astryxdesign/theme-neutral/built';

// Values from the supplied reference design (signal.css): [light, dark].
export const signalTheme = defineTheme({
  name: 'signal',
  extends: neutralTheme,
  palette: themePalette({
    accent: '#4263EB',
    neutral: '#17243B',
    success: '#16B8A6',
    warning: '#F2B75D',
    danger: '#FF806B',
    info: '#4263EB',
    vibrancy: 55,
    recipe: 'astryx-oklch-v2',
  }),
  // Families of the reference design; set here so the touch-screen adaptation inherited from neutral keeps them.
  typography: {
    scale: {base: 14, ratio: 1.2},
    body: {family: 'Inter', fallbacks: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'},
    heading: {family: 'Sora', fallbacks: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', weights: {3: 'bold', 4: 'bold'}},
    code: {family: 'IBM Plex Mono', fallbacks: 'ui-monospace, Consolas, monospace'},
  },
  tokens: {
    '--color-accent': ['#4263EB', '#7893FF'],
    '--color-on-accent': ['#FFFFFF', '#0E172B'],
    '--color-text-accent': ['#2E4FD8', '#A9BAFF'],
    '--color-background-body': ['#F4F6FC', '#0E172B'],
    '--color-background-surface': ['#FFFFFF', '#17243B'],
    '--color-background-card': ['#FFFFFF', '#17243B'],
    '--color-background-popover': ['#FFFFFF', '#17243B'],
    '--color-background-muted': ['#EEF1FA', '#1B2A46'],
    '--color-text-primary': ['#17243B', '#EEF1FA'],
    '--color-text-secondary': ['#44537A', '#C4CEE6'],
    '--color-border': ['#D9E0F0', '#2A3B5E'],
    '--color-border-control': ['#C4CEE6', '#3A4E75'],
    '--color-border-emphasized': ['#C4CEE6', '#3A4E75'],
    '--radius-element': '8px',
    '--radius-container': '12px',
    '--radius-page': '18px',
    '--shadow-low': ['0 1px 2px rgba(23,36,59,.05), 0 12px 32px rgba(23,36,59,.08)', '0 1px 2px rgba(0,0,0,.2), 0 14px 34px rgba(0,0,0,.28)'],
    '--shadow-med': ['0 1px 2px rgba(23,36,59,.05), 0 12px 32px rgba(23,36,59,.08)', '0 1px 2px rgba(0,0,0,.2), 0 14px 34px rgba(0,0,0,.28)'],
    '--shadow-high': ['0 18px 50px rgba(23,36,59,.16)', '0 20px 56px rgba(0,0,0,.42)'],
  },
});
