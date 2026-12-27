// Program state helpers. A draw that switches the GL program must put the previous program back when it
// finishes, so the next pass does not inherit it. The Phase 3 lantern-before-ocean workaround existed
// because the ocean left its program bound.

/** Binds `program` and returns a function that restores whichever program was bound before. */
export function bindProgram(gl: WebGL2RenderingContext, program: WebGLProgram): () => void {
  const previous = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
  gl.useProgram(program);
  return () => gl.useProgram(previous);
}
