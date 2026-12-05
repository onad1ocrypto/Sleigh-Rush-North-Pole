export interface WebGLContextLike {
  RENDERER?: number;
  getParameter(pname: number): unknown;
  getExtension(name: string): unknown;
}

export interface CanvasLike {
  getContext(
    contextId: 'webgl2',
    options?: WebGLContextAttributes,
  ): WebGLContextLike | null;
  addEventListener?: (type: string, listener: (event: Event) => void) => void;
  removeEventListener?: (type: string, listener: (event: Event) => void) => void;
}

export interface AcquiredWebGL2Context {
  context: WebGLContextLike;
  isSoftwareGl: boolean;
  antialias: boolean;
}

export class WebGLUnavailableError extends Error {
  readonly reason: string;

  constructor(message: string, reason = '') {
    super(message);
    this.name = 'WebGLUnavailableError';
    this.reason = reason;
  }
}

export function isSoftwareRendererString(rendererName: string): boolean {
  return /SwiftShader|llvmpipe|softpipe|Software|Microsoft Basic Render/i.test(rendererName);
}

const CONTEXT_ATTEMPTS: ReadonlyArray<{
  antialias: boolean;
  attrs: WebGLContextAttributes | undefined;
}> = [
  {
    antialias: true,
    attrs: {
      alpha: true,
      depth: true,
      stencil: false,
      antialias: true,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
      failIfMajorPerformanceCaveat: false,
    },
  },
  {
    antialias: false,
    attrs: {
      alpha: true,
      depth: true,
      stencil: false,
      antialias: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      powerPreference: 'default',
      failIfMajorPerformanceCaveat: false,
    },
  },
  {
    antialias: false,
    attrs: {
      alpha: true,
      depth: true,
      stencil: false,
      antialias: false,
    },
  },
  {
    antialias: false,
    attrs: undefined,
  },
];

function detectSoftwareGlFromContext(gl: WebGLContextLike): boolean {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info') as
      | { UNMASKED_RENDERER_WEBGL: number }
      | null;
    if (ext && typeof ext.UNMASKED_RENDERER_WEBGL === 'number') {
      const gpu = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
      if (isSoftwareRendererString(gpu)) return true;
    }
    if (typeof gl.RENDERER === 'number') {
      const fallback = String(gl.getParameter(gl.RENDERER) || '');
      return isSoftwareRendererString(fallback);
    }
  } catch {
    // Ignore blocked debug renderer queries
  }
  return false;
}

/**
 * Acquires a single WebGL2 context on `canvas` without spawning extra throwaway probe contexts,
 * trying progressively relaxed attributes before throwing a clean `WebGLUnavailableError`.
 */
export function acquireWebGL2Context(canvas: CanvasLike): AcquiredWebGL2Context {
  let lastReason = '';
  const onCreationError = (event: Event) => {
    const status = (event as Event & { statusMessage?: string }).statusMessage;
    if (typeof status === 'string' && status.trim().length > 0) {
      lastReason = status.trim();
    }
  };

  canvas.addEventListener?.('webglcontextcreationerror', onCreationError);
  try {
    for (const attempt of CONTEXT_ATTEMPTS) {
      try {
        const gl = attempt.attrs
          ? canvas.getContext('webgl2', attempt.attrs)
          : canvas.getContext('webgl2');
        if (gl) {
          return {
            context: gl,
            isSoftwareGl: detectSoftwareGlFromContext(gl),
            antialias: attempt.antialias,
          };
        }
      } catch (err) {
        if (!lastReason && err instanceof Error && err.message) {
          lastReason = err.message;
        }
      }
    }
  } finally {
    canvas.removeEventListener?.('webglcontextcreationerror', onCreationError);
  }

  const baseMessage =
    'WebGL2 3D graphics context could not be created in this browser. Enable hardware acceleration or WebGL to launch Sleigh Rush.';
  throw new WebGLUnavailableError(
    lastReason ? `${baseMessage} (${lastReason})` : baseMessage,
    lastReason,
  );
}
