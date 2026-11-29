export const spacing = {
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  10: 40,
  12: 48,
} as const;

export const radii = {
  small: 10,
  medium: 14,
  large: 20,
  sheet: 26,
  round: 999,
} as const;

export const touchTarget = {
  min: 48,
  gap: 8,
} as const;

export const motion = {
  press: 90,
  quick: 160,
  standard: 240,
  sheet: 320,
  effects: 180,
  pressScale: 0.97,
  spring: {
    dampingRatio: 1,
    duration: 280,
  },
  springGentle: {
    dampingRatio: 0.92,
    duration: 320,
  },
} as const;
