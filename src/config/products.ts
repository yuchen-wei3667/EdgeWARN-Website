/** The products listed on /products. Adding a product is one entry here. */

export type ProductCategory = 'Visualization' | 'Forecast' | 'Reference';

export type ProductIconName = 'radar' | 'square-dashed';

interface ProductBase {
    id: string;
    category: ProductCategory;
    name: string;
    description: string;
    icon: ProductIconName;
    /** A square picture for the tile; the icon is used when there is none. */
    image?: string;
}

export interface LiveProduct extends ProductBase {
    status: 'live';
    /** One fact the title cannot state, such as where the data comes from. */
    meta: string;
    href: string;
    /** Play the map's arrival intro when this product opens the map. */
    launchIntro?: true;
}

export interface SoonProduct extends ProductBase {
    status: 'soon';
}

export type Product = LiveProduct | SoonProduct;

export const SOON_META = 'Coming soon';

export const PRODUCTS: readonly Product[] = [
    {
        status: 'live',
        id: 'interactive-map',
        category: 'Visualization',
        name: 'Interactive map',
        description: 'Live radar, storm cells and NWS alerts, updating as new scans arrive. Watch severe weather unfold in real time.',
        meta: 'Live NOAA data',
        href: '/interactive-map',
        icon: 'radar',
        image: '/assets/products/interactive-map.jpg',
        launchIntro: true,
    },
    {
        status: 'live',
        id: 'models',
        category: 'Forecast',
        name: 'Model viewer',
        description: 'Step through forecast model fields by run and forecast hour, anywhere on the map.',
        meta: 'NOAA model runs',
        href: '/models',
        icon: 'square-dashed',
    },
];

/** Live products first, then coming soon, each group in catalog order. */
export function orderedProducts(products: readonly Product[] = PRODUCTS): Product[] {
    return [
        ...products.filter(product => product.status === 'live'),
        ...products.filter(product => product.status === 'soon'),
    ];
}
