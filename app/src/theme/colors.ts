// fuzzy.fun color tokens. Sampled from the mascot render; text contrast checked against the background.
export const colors = {
  bg: '#03140A',
  bgGlow: '#082313',
  bgEdge: '#020C06',
  surface: '#0A2414',
  surfaceRaised: '#103220',
  border: '#1D4A2B',
  primary: '#46E824',
  primaryPressed: '#2FB81A',
  primarySoft: '#143E13',
  lime: '#B4F06A',
  gold: '#F0BE3C',
  danger: '#FF5C5C',
  text: '#EAF7E3',
  textSecondary: '#9CB8A3',
  textMuted: '#6E8C76',
  onPrimary: '#03140A',
} as const;

export const radius = { sm: 12, md: 18, lg: 26, pill: 999 } as const;

// Glow for the primary button. boxShadow works on Android with the New Architecture
// (React Native 0.76+); colored shadowColor/elevation glows are barely visible there.
export const glow = {
  boxShadow: '0 0 18px rgba(70, 232, 36, 0.55)',
} as const;

// Answer button states.
export const answer = {
  idle: { bg: colors.surface, border: colors.border },
  selected: { bg: colors.surfaceRaised, border: colors.lime },
  correct: { bg: colors.primarySoft, border: colors.primary },
  wrong: { bg: '#2A1414', border: colors.danger },
} as const;
