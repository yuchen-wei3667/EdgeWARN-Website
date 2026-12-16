import { PRODUCTS, orderedProducts } from '@/config/products';
import ProductCard from './ProductCard';
import styles from './products.module.css';

export default function ProductList() {
    return (
        <ul className={styles.stack}>
            {orderedProducts(PRODUCTS).map(product => (
                <li key={product.id}>
                    <ProductCard product={product} />
                </li>
            ))}
        </ul>
    );
}
