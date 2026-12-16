// Thin wrapper around the Next.js CLI so the app accepts custom flags.
//
// Usage: node scripts/launch.mjs <dev|build|start> [next args...] [--rain-bg-uses-animation]
//
// --rain-bg-uses-animation  enables falling raindrops on rain-type forecast
//                           card backgrounds (off by default; drops park
//                           statically instead). It is consumed via the
//                           NEXT_PUBLIC_RAIN_BG_ANIMATION env var, so for
//                           production builds pass the flag to `npm run build`
//                           as well — values are baked in at build time.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const [command, ...rest] = process.argv.slice(2);

if (!command) {
  console.error('Usage: node scripts/launch.mjs <dev|build|start> [next args...] [--rain-bg-uses-animation]');
  process.exit(1);
}

const nextArgs = rest.filter((arg) => {
  if (arg === '--rain-bg-uses-animation') {
    process.env.NEXT_PUBLIC_RAIN_BG_ANIMATION = '1';
    return false;
  }
  return true;
});

const result = spawnSync(require.resolve('next/dist/bin/next'), [command, ...nextArgs], {
  stdio: 'inherit',
  env: process.env,
});
process.exit(result.status ?? 1);
