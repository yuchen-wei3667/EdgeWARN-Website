import { Radar, SquareDashed, type LucideIcon } from 'lucide-react';
import type { ProductIconName } from '@/config/products';

const ICONS: Record<ProductIconName, LucideIcon> = {
    'radar': Radar,
    'square-dashed': SquareDashed,
};

/** Decorative: the product's name and category carry all the meaning. */
export default function ProductIcon({ name, className }: { name: ProductIconName; className?: string }) {
    const Icon = ICONS[name];
    return <Icon className={className} strokeWidth={1.5} aria-hidden="true" />;
}
