const VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPosition;
layout(location=1) in float aSize;
uniform mat4 uViewProjection;
uniform float uPointScale;
out float vLife;
void main(){ vec4 clip=uViewProjection*vec4(aPosition,1.0); gl_Position=clip; gl_PointSize=max(1.0,aSize*uPointScale/max(0.1,clip.w)); vLife=1.0; }`;
const FRAGMENT = `#version 300 es
precision highp float;
in float vLife;
uniform vec4 uColor;
out vec4 outColor;
void main(){ vec2 p=gl_PointCoord*2.0-1.0; float r=dot(p,p); if(r>1.0) discard; float soft=1.0-smoothstep(0.65,1.0,r); outColor=vec4(uColor.rgb,uColor.a*soft*vLife); }`;
/** WebGL2 GPU point-sprite renderer. Simulation remains deterministic in ParticleEmitter;
 * positions/sizes are streamed to a GPU buffer and rasterized in one draw call. */
export class GpuParticleRenderer {
    constructor(gl) {
        this.gl = gl;
        this.disposed = false;
        this.data = new Float32Array(0);
        const compile = (type, source) => {
            const shader = gl.createShader(type);
            if (!shader)
                throw new Error("Unable to allocate particle shader");
            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
                const message = gl.getShaderInfoLog(shader) ?? "particle shader compile failed";
                gl.deleteShader(shader);
                throw new Error(message);
            }
            return shader;
        };
        const vs = compile(gl.VERTEX_SHADER, VERTEX), fs = compile(gl.FRAGMENT_SHADER, FRAGMENT);
        const program = gl.createProgram();
        if (!program)
            throw new Error("Unable to allocate particle program");
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            const message = gl.getProgramInfoLog(program) ?? "particle program link failed";
            gl.deleteProgram(program);
            throw new Error(message);
        }
        const vao = gl.createVertexArray(), buffer = gl.createBuffer();
        if (!vao || !buffer)
            throw new Error("Unable to allocate particle buffers");
        this.program = program;
        this.vao = vao;
        this.buffer = buffer;
        const view = gl.getUniformLocation(program, "uViewProjection"), scale = gl.getUniformLocation(program, "uPointScale"), color = gl.getUniformLocation(program, "uColor");
        if (!view || !scale || !color)
            throw new Error("Particle shader uniforms are unavailable");
        this.viewLocation = view;
        this.scaleLocation = scale;
        this.colorLocation = color;
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.enableVertexAttribArray(0);
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 16, 0);
        gl.enableVertexAttribArray(1);
        gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 16, 12);
        gl.bindVertexArray(null);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }
    draw(particles, viewProjection, options = {}) {
        if (this.disposed)
            throw new Error("GpuParticleRenderer is disposed");
        if (particles.length === 0)
            return 0;
        if (viewProjection.length !== 16)
            throw new RangeError("viewProjection must contain 16 values");
        const gl = this.gl, needed = particles.length * 4;
        if (this.data.length < needed)
            this.data = new Float32Array(Math.max(needed, this.data.length * 2, 64));
        for (let i = 0; i < particles.length; i++) {
            const p = particles[i], o = i * 4;
            this.data[o] = p.position[0];
            this.data[o + 1] = p.position[1];
            this.data[o + 2] = p.position[2];
            this.data[o + 3] = Math.max(0.01, p.size);
        }
        const wasBlend = gl.isEnabled(gl.BLEND), wasDepthMask = gl.getParameter(gl.DEPTH_WRITEMASK);
        gl.useProgram(this.program);
        gl.bindVertexArray(this.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
        gl.bufferData(gl.ARRAY_BUFFER, this.data.subarray(0, needed), gl.DYNAMIC_DRAW);
        gl.uniformMatrix4fv(this.viewLocation, false, viewProjection);
        gl.uniform1f(this.scaleLocation, options.pointScale ?? 36);
        gl.uniform4fv(this.colorLocation, options.color ?? [1, 0.72, 0.28, 0.9]);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        gl.drawArrays(gl.POINTS, 0, particles.length);
        gl.depthMask(wasDepthMask);
        if (!wasBlend)
            gl.disable(gl.BLEND);
        gl.bindVertexArray(null);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        return 1;
    }
    dispose() { if (this.disposed)
        return; this.disposed = true; this.gl.deleteBuffer(this.buffer); this.gl.deleteVertexArray(this.vao); this.gl.deleteProgram(this.program); }
}
