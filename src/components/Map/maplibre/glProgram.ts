/**
 * WebGL2 program setup shared by the raster layers and the radar volume views.
 * Neutral on purpose: it imports nothing, so every raster stack may use it
 * (see tests/shared-neutral-modules.test.mjs).
 */

function compileShader(gl: WebGL2RenderingContext, label: string, type: number, source: string): WebGLShader {
    const shader = gl.createShader(type);
    if (!shader) throw new Error(`${label}: unable to create shader`);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(shader);
        gl.deleteShader(shader);
        throw new Error(`${label}: shader compile failed: ${log}`);
    }
    return shader;
}

/**
 * Compile and link a vertex and fragment shader. `attribs[i]` is bound to
 * attribute location `i` before linking; `label` prefixes any error.
 */
export function linkGlProgram(
    gl: WebGL2RenderingContext,
    label: string,
    vertexSource: string,
    fragmentSource: string,
    attribs: readonly string[] = [],
): WebGLProgram {
    const program = gl.createProgram();
    if (!program) throw new Error(`${label}: unable to create program`);
    const vertex = compileShader(gl, label, gl.VERTEX_SHADER, vertexSource);
    const fragment = compileShader(gl, label, gl.FRAGMENT_SHADER, fragmentSource);
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    attribs.forEach((name, i) => gl.bindAttribLocation(program, i, name));
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        const log = gl.getProgramInfoLog(program);
        gl.deleteProgram(program);
        throw new Error(`${label}: program link failed: ${log}`);
    }
    return program;
}
