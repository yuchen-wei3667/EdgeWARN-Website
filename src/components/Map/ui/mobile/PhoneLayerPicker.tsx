'use client';

import type { ComponentProps } from 'react';
import LayerPicker from '@/components/UI/Panels/layerPicker/LayerPicker';
import { floatingTokensClass } from '../floating';
import styles from './mapSheet.module.css';

/** The phone sheet's Layers panel: desktop's Map layers picker, with the window tokens and phone-sized targets. */
export function PhoneLayerPicker(props: ComponentProps<typeof LayerPicker>) {
    return (
        <div className={`${floatingTokensClass} ${styles.layers}`}>
            <LayerPicker {...props} />
        </div>
    );
}
