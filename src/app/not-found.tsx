import type { Metadata } from 'next';
import { landingSora } from '@/components/Landing/landingFont';
import { MODEL_COUNT } from '@/config/site';
import NotFoundView from './NotFoundView';

// The view is a client component, so the 404's title lives here.
export const metadata: Metadata = { title: 'Page Not Found — EdgeWARN' };

export default function NotFound() {
  return <NotFoundView fontClassName={landingSora.variable} modelCount={MODEL_COUNT} />;
}
