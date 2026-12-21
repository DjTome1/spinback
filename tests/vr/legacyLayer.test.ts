import { afterEach, describe, expect, it } from 'vitest';
import { useLegacyWebXRLayer } from '../../src/vr/probe';

const g = globalThis as { XRWebGLBinding?: unknown };

describe('legacy WebXR layer', () => {
  afterEach(() => {
    delete g.XRWebGLBinding;
  });

  it('does nothing without WebXR', () => {
    expect(() => useLegacyWebXRLayer()).not.toThrow();
  });

  it('hides createProjectionLayer so Three.js uses XRWebGLLayer', () => {
    class Binding {}
    (Binding.prototype as { createProjectionLayer?: () => void }).createProjectionLayer = () => {};
    g.XRWebGLBinding = Binding;
    useLegacyWebXRLayer();
    expect('createProjectionLayer' in Binding.prototype).toBe(false);
  });
});
