import SiteNav from '@/components/Homepage/SiteNav';
import ProductList from '@/components/Products/ProductList';
import styles from '@/components/Products/products.module.css';
import { pageMetadata } from '@/config/site';

export const metadata = pageMetadata('/products');

export default function ProductsPage() {
  return (
    <div className={`ew-home ${styles.page} ${styles.shell}`}>
      <a className="ew-home-skip-link" href="#products-content">Skip to page content</a>
      <header>
        <SiteNav />
      </header>
      <main id="products-content" className={styles.main}>
        <header className={styles.head}>
          <h1 className={styles.title}>Select product</h1>
          <p className={styles.intro}>Advanced weather tools. Official warnings remain NWS products.</p>
        </header>
        <ProductList />
      </main>
    </div>
  );
}
