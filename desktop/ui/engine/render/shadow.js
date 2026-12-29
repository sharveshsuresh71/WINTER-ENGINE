/** WebGL2 directional depth shadow map. Render this before the colour pass. */
const VS = `#version 300 es\nlayout(location=0) in vec3 aPosition;uniform mat4 uModel;uniform mat4 uLightVP;void main(){gl_Position=uLightVP*uModel*vec4(aPosition,1.0);}`;
const FS = `#version 300 es\nprecision highp float;void main(){}`;
export class DirectionalShadowMap {
    constructor(gl, size = 1024) {
        this.gl = gl;
        this.size = size;
        const g = gl;
        const vs = compile(g, g.VERTEX_SHADER, VS), fs = compile(g, g.FRAGMENT_SHADER, FS), p = g.createProgram();
        if (!p)
            throw new Error('Could not create shadow program');
        g.attachShader(p, vs);
        g.attachShader(p, fs);
        g.linkProgram(p);
        g.deleteShader(vs);
        g.deleteShader(fs);
        if (!g.getProgramParameter(p, g.LINK_STATUS))
            throw new Error(g.getProgramInfoLog(p) || 'Shadow shader link failed');
        this.program = p;
        this.modelLoc = g.getUniformLocation(p, 'uModel');
        this.vpLoc = g.getUniformLocation(p, 'uLightVP');
        const tex = g.createTexture(), fb = g.createFramebuffer();
        if (!tex || !fb)
            throw new Error('Could not allocate shadow target');
        this.texture = tex;
        this.framebuffer = fb;
        g.bindTexture(g.TEXTURE_2D, tex);
        g.texImage2D(g.TEXTURE_2D, 0, g.DEPTH_COMPONENT24, size, size, 0, g.DEPTH_COMPONENT, g.UNSIGNED_INT, null);
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
        g.bindFramebuffer(g.FRAMEBUFFER, fb);
        g.framebufferTexture2D(g.FRAMEBUFFER, g.DEPTH_ATTACHMENT, g.TEXTURE_2D, tex, 0);
        g.drawBuffers([g.NONE]);
        g.readBuffer(g.NONE);
        const status = g.checkFramebufferStatus(g.FRAMEBUFFER);
        g.bindFramebuffer(g.FRAMEBUFFER, null);
        if (status !== g.FRAMEBUFFER_COMPLETE)
            throw new Error(`Shadow framebuffer incomplete: ${status}`);
    }
    render(draws, lightViewProjection) { const g = this.gl; const old = g.getParameter(g.FRAMEBUFFER_BINDING); const viewport = g.getParameter(g.VIEWPORT); g.bindFramebuffer(g.FRAMEBUFFER, this.framebuffer); g.viewport(0, 0, this.size, this.size); g.clear(g.DEPTH_BUFFER_BIT); g.enable(g.DEPTH_TEST); g.useProgram(this.program); g.uniformMatrix4fv(this.vpLoc, false, lightViewProjection); for (const d of draws) {
        g.uniformMatrix4fv(this.modelLoc, false, d.model);
        g.bindVertexArray(d.mesh.vao);
        g.drawElements(g.TRIANGLES, d.mesh.indexCount, d.mesh.indexType, 0);
    } g.bindVertexArray(null); g.bindFramebuffer(g.FRAMEBUFFER, old); g.viewport(viewport[0], viewport[1], viewport[2], viewport[3]); }
    dispose() { this.gl.deleteFramebuffer(this.framebuffer); this.gl.deleteTexture(this.texture); this.gl.deleteProgram(this.program); }
}
function compile(gl, type, source) { const s = gl.createShader(type); if (!s)
    throw new Error('Could not create shadow shader'); gl.shaderSource(s, source); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
    throw new Error(gl.getShaderInfoLog(s) || 'Shadow shader compile failed'); return s; }
