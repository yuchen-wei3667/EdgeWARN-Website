import { Sora } from 'next/font/google';

// The landing uses Sora's full weight axis (up to 800); the root layout's instance stops at 700.
// Shared by every page drawn in the landing's style (the homepage and the 404).
export const landingSora = Sora({ subsets: ['latin'], display: 'swap', variable: '--font-landing' });
