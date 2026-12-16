import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXTENSIONS = ['.ts', '.tsx', '/index.ts', '/index.tsx'];
const SRC_URL = pathToFileURL(path.join(ROOT, 'src') + path.sep).href;
/**
 * Source that plain type stripping cannot run: TypeScript that emits code (parameter properties, enums,
 * namespaces), and types imported from `@/types` without `import type`, which only a compiler can drop.
 */
const NEEDS_TRANSFORM = /constructor\s*\([^)]*\b(?:readonly|private|public|protected)\s|^\s*(?:export\s+)?(?:const\s+)?enum\s|^\s*(?:export\s+)?namespace\s|^import\s*\{[^}]*\}\s*from\s*'@\/types'/m;

function tryResolve(candidate) {
    if (existsSync(candidate)) {
        // Bundlers resolve directory imports to index files; plain Node
        // tries to read the directory itself (EISDIR).
        // A file beside a directory of the same name (`config/models.ts` and
        // `config/models/`) wins, as it does for bundlers.
        if (statSync(candidate).isDirectory()) {
            for (const suffix of EXTENSIONS) {
                if (existsSync(candidate + suffix)) return candidate + suffix;
            }
            return null;
        }
        return candidate;
    }
    for (const suffix of EXTENSIONS) {
        if (existsSync(candidate + suffix)) return candidate + suffix;
    }
    return null;
}

/**
 * Resolve bundler-style imports (`@/` alias, extensionless relatives) for
 * `node --test` with type stripping. Bundlers resolve these natively; plain
 * Node ESM resolution needs explicit file paths. Bare package specifiers
 * (including `@edgewarn/web-utils/*`) resolve via `nextResolve` from
 * `node_modules` and are passed through unchanged.
 */
export async function resolve(specifier, context, nextResolve) {
    try {
        return await nextResolve(specifier, context);
    } catch (error) {
        if (error?.code !== 'ERR_MODULE_NOT_FOUND' && error?.code !== 'ERR_UNSUPPORTED_DIR_IMPORT') throw error;

        let candidate = null;
        if (specifier.startsWith('@/')) {
            candidate = path.join(ROOT, 'src', specifier.slice(2));
        } else if (specifier.startsWith('./') || specifier.startsWith('../')) {
            const parentPath = fileURLToPath(context.parentURL);
            candidate = path.resolve(path.dirname(parentPath), specifier);
        } else if (/^next\/[\w-]+$/.test(specifier)) {
            // Next's subpath entry points (`next/server`, `next/cache`, ...) are plain
            // `.js` files with no `exports` map; bundlers add the extension, Node does not.
            return nextResolve(`${specifier}.js`, context);
        } else {
            throw error;
        }

        const found = tryResolve(candidate);
        if (!found) throw error;
        return { url: pathToFileURL(found).href, shortCircuit: true };
    }
}

/**
 * The few `src/` files that plain type stripping refuses are compiled with TypeScript instead (as a
 * bundler would), so their tests can load them. Every other file goes through Node's own stripping.
 */
export async function load(url, context, nextLoad) {
    if (url.startsWith(SRC_URL) && url.endsWith('.ts')) {
        const source = readFileSync(fileURLToPath(url), 'utf8');
        if (NEEDS_TRANSFORM.test(source)) {
            const { default: ts } = await import('typescript');
            const { outputText } = ts.transpileModule(source, {
                fileName: fileURLToPath(url),
                compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, inlineSourceMap: true, inlineSources: true },
            });
            return { format: 'module', shortCircuit: true, source: outputText };
        }
    }
    return nextLoad(url, context);
}
