'use client';

import Image from 'next/image';
import Link from 'next/link';
import { SOON_META, type Product } from '@/config/products';
import { trackEvent } from '@/utils/analytics';
import { markHomeToMapTransition } from '@/utils/navigation/mapLaunchTransition';
import ProductIcon from './ProductIcon';
import styles from './products.module.css';

export default function ProductCard({ product }: { product: Product }) {
    const titleId = `product-${product.id}-title`;
    const descId = `product-${product.id}-desc`;
    const accent = styles[`accent-${product.category.toLowerCase()}`];

    const body = (
        <>
            <div className={`${styles.tile} ${accent}`}>
                {product.image
                    ? <Image src={product.image} alt="" fill sizes="9rem" className={styles.photo} />
                    : <ProductIcon name={product.icon} className={styles.glyph} />}
            </div>
            <div className={styles.body}>
                {product.status === 'soon' && <p className={styles.note}>{SOON_META}</p>}
                <h2 id={titleId} className={styles.name}>{product.name}</h2>
                <div className={styles.rule} aria-hidden="true" />
                <p id={descId} className={styles.description}>{product.description}</p>
            </div>
        </>
    );

    if (product.status === 'soon') {
        return <div className={`${styles.card} ${styles.soon}`}>{body}</div>;
    }

    return (
        <Link
            href={product.href}
            className={`${styles.card} ${styles.live}`}
            aria-labelledby={titleId}
            aria-describedby={descId}
            onClick={() => {
                trackEvent('products_open', { product: product.id, source: 'products_page' });
                if (product.launchIntro) markHomeToMapTransition();
            }}
        >
            {body}
        </Link>
    );
}
