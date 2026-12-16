import { ExpiringMap } from '@/utils/helpers/expiringMap';
import type { GoesTileKey } from '@/utils/goes/protocol';
import { buildMesh } from '@edgewarn/web-utils/goes/feed';
import type { PyramidGrid } from '@edgewarn/web-utils/goes';

interface MeshBuffers { vbo: WebGLBuffer; ibo: WebGLBuffer; count: number }

const MAX_MESHES = 96;

/** Warp meshes of GOES tile slots on the GPU, least recently used dropped past `MAX_MESHES`. Shared by both GOES layers. */
export class GoesMeshCache {
    private readonly meshes = new ExpiringMap<string, MeshBuffers>({ onExpire: mesh => {
        this.gl?.deleteBuffer(mesh.vbo);
        this.gl?.deleteBuffer(mesh.ibo);
    } });
    private gl: WebGL2RenderingContext | null = null;

    /** The mesh of `slot` on `grid`, built and uploaded on first use; null if a buffer cannot be created. */
    get(gl: WebGL2RenderingContext, grid: PyramidGrid, slot: GoesTileKey): MeshBuffers | null {
        this.gl = gl;
        const id = `${grid.id}|${slot.level}/${slot.tx}/${slot.ty}`;
        const cached = this.meshes.get(id);
        if (cached) {
            this.meshes.touch(id);
            return cached;
        }
        const mesh = buildMesh(grid, slot);
        const vbo = gl.createBuffer(), ibo = gl.createBuffer();
        if (!vbo || !ibo) return null;
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
        const buffers = { vbo, ibo, count: mesh.indices.length };
        this.meshes.set(id, buffers);
        while (this.meshes.size > MAX_MESHES) {
            const [oldId, old] = this.meshes.entries().next().value!;
            gl.deleteBuffer(old.vbo);
            gl.deleteBuffer(old.ibo);
            this.meshes.delete(oldId);
        }
        return buffers;
    }

    /** Delete every buffer (the context is still alive) and forget them. */
    deleteAll(gl: WebGL2RenderingContext): void {
        for (const mesh of this.meshes.values()) { gl.deleteBuffer(mesh.vbo); gl.deleteBuffer(mesh.ibo); }
        this.meshes.clear();
    }

    /** Forget every buffer without deleting (the context was lost). */
    clear(): void {
        this.meshes.clear();
    }
}
