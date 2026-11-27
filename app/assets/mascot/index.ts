// Mascot poses. Every image is 1024x1024 with the same body size and feet baseline,
// so poses can be swapped in place without the character jumping.
export const mascot = {
  idle: require('./idle.webp'),
  sleepy: require('./sleepy.webp'),
  curious: require('./curious.webp'),
  pointing: require('./pointing.webp'),
  thinking: require('./thinking.webp'),
  happy: require('./happy.webp'),
  cheer: require('./cheer.webp'),
  grumpy: require('./grumpy.webp'),
  sad: require('./sad.webp'),
  out: require('./out.webp'),
  win: require('./win.webp'),
} as const;

export type MascotPose = keyof typeof mascot;
