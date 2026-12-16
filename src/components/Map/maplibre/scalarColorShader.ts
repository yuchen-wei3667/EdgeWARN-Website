import type { Colormap } from '@/types';

const number = (value: number) => Number.isInteger(value) ? `${value}.0` : String(value);

/** Compile the existing threshold map into a balanced lookup (no quantized LUT). */
export function scalarColorFunction(colormap: Colormap | null): string {
    const thresholds = colormap?.thresholds ?? [];
    const color = (index: number) => {
        const t = thresholds[index];
        return `vec4(${[...t.rgb, t.alpha ?? 255].map(number).join(',')})`;
    };
    if (!thresholds.length) return 'vec4 scalarColor(float v) { return vec4(vec3(clamp(floor(v + 0.5), 0.0, 255.0) / 255.0), 1.0); }';
    const branch = (lo: number, hi: number): string => {
        if (lo === hi) {
            if (!colormap?.interpolate || lo === thresholds.length - 1) return `return ${color(lo)} / 255.0;`;
            const lower = number(thresholds[lo].value);
            const span = number(thresholds[lo + 1].value - thresholds[lo].value || 1);
            return `return floor(mix(${color(lo)}, ${color(lo + 1)}, clamp((v - ${lower}) / ${span}, 0.0, 1.0)) + 0.5) / 255.0;`;
        }
        const mid = Math.ceil((lo + hi) / 2);
        return `if (v < ${number(thresholds[mid].value)}) { ${branch(lo, mid - 1)} } else { ${branch(mid, hi)} }`;
    };
    return `vec4 scalarColor(float v) { ${branch(0, thresholds.length - 1)} }`;
}
