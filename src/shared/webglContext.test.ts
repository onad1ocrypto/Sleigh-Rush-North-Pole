import test from 'node:test';
import assert from 'node:assert/strict';
import {
  type CanvasLike,
  type WebGLContextLike,
  WebGLUnavailableError,
  acquireWebGL2Context,
  isSoftwareRendererString,
} from './webglContext';

test('isSoftwareRendererString recognizes SwiftShader, llvmpipe, softpipe, and Microsoft Basic Render', () => {
  assert.equal(isSoftwareRendererString('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))'), true);
  assert.equal(isSoftwareRendererString('llvmpipe (LLVM 15.0.6, 256 bits)'), true);
  assert.equal(isSoftwareRendererString('Microsoft Basic Render Driver'), true);
  assert.equal(isSoftwareRendererString('ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro)'), false);
});

test('acquireWebGL2Context falls back from high-performance to relaxed attributes on a single canvas', () => {
  const seenPowerPreferences: Array<string | undefined> = [];
  const fakeGl: WebGLContextLike = {
    RENDERER: 0x1f01,
    getExtension(name: string) {
      if (name === 'WEBGL_debug_renderer_info') {
        return { UNMASKED_RENDERER_WEBGL: 0x9246 };
      }
      return null;
    },
    getParameter(pname: number) {
      if (pname === 0x9246) return 'ANGLE (Google, SwiftShader Device)';
      return '';
    },
  };

  const fakeCanvas: CanvasLike = {
    getContext(_id, opts) {
      seenPowerPreferences.push(opts?.powerPreference);
      // Reject first high-performance request, succeed on default fallback
      if (opts?.powerPreference === 'high-performance') return null;
      return fakeGl;
    },
  };

  const acquired = acquireWebGL2Context(fakeCanvas);
  assert.deepEqual(seenPowerPreferences, ['high-performance', 'default']);
  assert.equal(acquired.context, fakeGl);
  assert.equal(acquired.isSoftwareGl, true);
  assert.equal(acquired.antialias, false);
});

test('acquireWebGL2Context throws WebGLUnavailableError with creation reason when all WebGL2 attempts fail', () => {
  let listeners: Array<(e: Event) => void> = [];
  const fakeCanvas: CanvasLike = {
    addEventListener(_type, listener) {
      listeners.push(listener);
    },
    removeEventListener(_type, listener) {
      listeners = listeners.filter((l) => l !== listener);
    },
    getContext() {
      const evt = { statusMessage: 'BindToCurrentSequence failed' } as unknown as Event;
      for (const l of listeners) l(evt);
      return null;
    },
  };

  assert.throws(
    () => acquireWebGL2Context(fakeCanvas),
    (err: unknown) =>
      err instanceof WebGLUnavailableError &&
      err.reason === 'BindToCurrentSequence failed' &&
      err.message.includes('WebGL2 3D graphics context could not be created'),
  );
  assert.equal(listeners.length, 0, 'creation error listener must be cleaned up');
});
