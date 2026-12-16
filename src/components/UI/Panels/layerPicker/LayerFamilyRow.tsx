'use client';

import { useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import styles from './layerPicker.module.css';
import type { LayerFamily, LayerProduct } from './buildLayerFamilies';
import type { OpacityBinding } from './layerBindings';
import { OpacityControl } from './OpacityControl';
import { TemperatureControl } from './TemperatureControl';
import { EchoTopControl } from './EchoTopControl';
import { PressureControl } from './PressureControl';

interface LayerFamilyRowProps {
    family: LayerFamily;
    /** The chips to show; height sliders keep the full available range while searching. */
    products: LayerProduct[];
    activeId: string | null;
    /** The product the switch brings back. */
    lastId: string | null;
    loading?: boolean;
    onSelect: (productId: string) => void;
    onClear: () => void;
    opacity?: OpacityBinding;
    /** Shown under the product control while the family is on. */
    extras?: ReactNode;
    /** The row cannot be switched on; this says why. */
    disabledReason?: string;
    /** Products this row may not choose, and why (the split view's other side shows them). */
    unavailable?: { ids: ReadonlySet<string>; reason: string };
    /** A search is running: the product chips stay open so matches are visible. */
    searching?: boolean;
}

/**
 * Products that are single-choice together. One click on a chip swaps the product; the switch turns the
 * family off and back on at its last product. Height families use a native range input; other families
 * use a radio group, where ← and → step through the chips.
 */
export function LayerFamilyRow({ family, products, activeId, lastId, loading, onSelect: select, onClear, opacity, extras, disabledReason, unavailable, searching }: LayerFamilyRowProps) {
    // A product the other side of the split shows is skipped: the chip is disabled and the sliders hold.
    const onSelect = (productId: string) => { if (!unavailable?.ids.has(productId)) select(productId); };
    const [showOpacity, setShowOpacity] = useState(false);
    const [showProducts, setShowProducts] = useState(false);
    const chipsId = useId();
    const folds = !family.control;
    const productsOpen = showProducts || !!searching;
    const heightId = useId();
    const on = activeId !== null;
    const current = on ? family.products.find((product) => product.id === activeId) : undefined;
    const resumeId = lastId && family.products.some((product) => product.id === lastId) ? lastId : family.products[0].id;
    const heightIndex = Math.max(0, family.products.findIndex((product) => product.id === (activeId ?? resumeId)));
    const heightProduct = family.products[heightIndex];
    const sliderValueText = family.control === 'day' ? heightProduct.shortLabel.replace(/^D/, 'Day ') : heightProduct.shortLabel;
    const tabbableId = [activeId, resumeId].find((id) => id && products.some((product) => product.id === id)) ?? products[0]?.id;

    const onChipKey = (event: KeyboardEvent<HTMLButtonElement>) => {
        const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
        if (!forward && event.key !== 'ArrowLeft' && event.key !== 'ArrowUp') return;
        const chips = Array.from(event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? []);
        const index = chips.indexOf(event.currentTarget) + (forward ? 1 : -1);
        const next = chips[Math.min(Math.max(index, 0), chips.length - 1)];
        event.preventDefault();
        if (!next || next === event.currentTarget) return;
        next.focus();
        onSelect(next.dataset.productId!);
    };

    const heading = (
        <>
            <span className={styles.familyName}>{family.name}</span>
            {current && (!family.control || family.control === 'height') && <span className={styles.current}>{current.label}</span>}
        </>
    );

    return (
        <div className={styles.family} data-on={on} data-family={family.id} data-fold={folds ? 'true' : undefined}>
            <button
                type="button"
                role="switch"
                aria-checked={on}
                aria-label={family.name}
                className={styles.familySwitch}
                disabled={!!disabledReason}
                onClick={() => (on ? onClear() : onSelect(resumeId))}
            >
                <span className={styles.track} data-on={on} data-loading={loading ? 'true' : undefined} aria-hidden="true" />
            </button>
            {on && opacity ? (
                <button type="button" className={styles.familyHead} aria-expanded={showOpacity} title="Adjust opacity" onClick={() => setShowOpacity((open) => !open)}>
                    {heading}
                </button>
            ) : (
                <div className={styles.familyHead}>{heading}</div>
            )}
            {folds && (
                <button
                    type="button"
                    className={styles.foldButton}
                    aria-expanded={productsOpen}
                    aria-controls={chipsId}
                    aria-label={`${family.name} products`}
                    onClick={() => setShowProducts((open) => !open)}
                >
                    <ChevronDown size={16} aria-hidden="true" />
                </button>
            )}
            {family.control === 'height' || family.control === 'day' ? (
                <div className={styles.familyBody}>
                    <div className={styles.opacity}>
                        <input
                            id={heightId}
                            type="range"
                            className={styles.opacityRange}
                            min={0}
                            max={family.products.length - 1}
                            step={1}
                            value={heightIndex}
                            aria-label={`${family.name} ${family.control === 'day' ? 'day' : 'height'}`}
                            aria-valuetext={sliderValueText}
                            onChange={(event) => onSelect(family.products[Number(event.target.value)].id)}
                        />
                        <output htmlFor={heightId} className={styles.opacityValue}>{sliderValueText}</output>
                    </div>
                </div>
            ) : family.control === 'temperature' ? (
                <div className={styles.familyBody}>
                    <TemperatureControl products={family.products} selectedId={activeId ?? resumeId} label={family.name} onSelect={onSelect} />
                </div>
            ) : family.control === 'reflectivity' ? (
                <div className={styles.familyBody}>
                    <EchoTopControl products={family.products} selectedId={activeId ?? resumeId} label={family.name} onSelect={onSelect} />
                </div>
            ) : family.control === 'pressure' ? (
                <div className={styles.familyBody}>
                    <PressureControl products={family.products} selectedId={activeId ?? resumeId} label={family.name} onSelect={onSelect} />
                </div>
            ) : (
                productsOpen && <div id={chipsId} className={styles.chips} role="radiogroup" aria-label={`${family.name} product`}>
                    {products.map((product) => {
                        const checked = product.id === activeId;
                        const taken = unavailable?.ids.has(product.id) ?? false;
                        return (
                            <button
                                key={product.id}
                                type="button"
                                role="radio"
                                aria-checked={checked}
                                tabIndex={product.id === tabbableId ? 0 : -1}
                                className={styles.chip}
                                disabled={!!disabledReason || taken}
                                data-last={!on && product.id === resumeId ? 'true' : undefined}
                                data-product-id={product.id}
                                title={taken && unavailable ? `${product.label}: ${unavailable.reason}` : product.label}
                                onClick={() => { if (!checked) onSelect(product.id); }}
                                onKeyDown={onChipKey}
                            >
                                {product.shortLabel}
                            </button>
                        );
                    })}
                </div>
            )}
            {disabledReason && <p className={styles.disabledNote} role="note">{disabledReason}</p>}
            {on && opacity && showOpacity && <div className={styles.familyBody}><OpacityControl opacity={opacity} label={family.name} /></div>}
            {on && extras && <div className={styles.familyBody}>{extras}</div>}
        </div>
    );
}
