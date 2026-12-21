/**
 * A page shown on the panel in the headset (`vr/panel/htmlPanel.ts`): it lives inside a canvas,
 * which also shows it in the window. The turntable moves through it as on any screen.
 */
import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { VR_PAGE } from '../../core/vr/panel';
import { PAGE_CANVAS_PROPS, PAGE_PROPS } from '../../vr/panel/htmlPanel';
import { useHeadsetNav } from '../menuNav';

export function VrPage(props: {
  /** The canvas to put on the panel; null = the page is going away. */
  onCanvas: (canvas: HTMLCanvasElement | null) => void;
  children: ComponentChildren;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { width, height, density } = VR_PAGE;
  const size = { width: `${width}px`, height: `${height}px` };
  useHeadsetNav();
  useLayoutEffect(() => {
    props.onCanvas(canvas.current);
    return () => props.onCanvas(null);
  }, []);
  return (
    <div class="vr-page">
      <canvas
        ref={canvas}
        width={width * density}
        height={height * density}
        style={size}
        {...PAGE_CANVAS_PROPS}
      >
        <div class="vr-page-body" style={size} {...PAGE_PROPS}>
          {props.children}
        </div>
      </canvas>
    </div>
  );
}
