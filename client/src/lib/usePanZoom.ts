import { useCallback, useEffect, useRef, type RefObject } from 'react';

export interface PanZoom {
  x: number;
  y: number;
  k: number;
}

interface Options {
  min: number;
  max: number;
  onChange: (view: PanZoom) => void;
}

type Point = { x: number; y: number };

function localPoint(element: HTMLElement | SVGSVGElement, event: MouseEvent): Point {
  if (element instanceof SVGSVGElement) {
    const matrix = element.getScreenCTM?.();
    if (matrix) {
      return new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    }
  }
  const box = element.getBoundingClientRect();
  return {
    x: event.clientX - box.left - element.clientLeft,
    y: event.clientY - box.top - element.clientTop,
  };
}

function viewportCenter(element: HTMLElement | SVGSVGElement): Point {
  if (element instanceof SVGSVGElement && element.hasAttribute('viewBox')) {
    const { x, y, width, height } = element.viewBox.baseVal;
    return { x: x + width / 2, y: y + height / 2 };
  }
  return { x: element.clientWidth / 2, y: element.clientHeight / 2 };
}

function ease(t: number): number {
  return t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
}

/** Wheel, drag, pinch, double-click and programmatic pan and zoom for a viewport. */
export function usePanZoom(
  viewport: RefObject<HTMLElement | SVGSVGElement | null>,
  { min, max, onChange }: Options,
) {
  const view = useRef<PanZoom>({ x: 0, y: 0, k: 1 });
  const frame = useRef(0);
  const notify = useRef(onChange);
  notify.current = onChange;

  const apply = useCallback((next: PanZoom) => {
    view.current = next;
    notify.current(next);
  }, []);

  const stop = useCallback(() => cancelAnimationFrame(frame.current), []);

  const moveTo = useCallback((target: PanZoom, duration = 0) => {
    stop();
    if (!duration || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      apply(target);
      return;
    }

    const from = view.current;
    const start = performance.now();
    const step = (now: number) => {
      const elapsed = Math.min(1, Math.max(0, (now - start) / duration));
      if (elapsed === 1) {
        apply(target);
        return;
      }
      const progress = ease(elapsed);
      const k = from.k * (target.k / from.k) ** progress;
      // Translation follows the same scale progress so a zoom anchor stays fixed.
      const share = target.k === from.k ? progress : (k - from.k) / (target.k - from.k);
      apply({
        x: from.x + (target.x - from.x) * share,
        y: from.y + (target.y - from.y) * share,
        k,
      });
      frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
  }, [apply, stop]);

  const scaled = useCallback((factor: number, point: Point): PanZoom => {
    const { x, y, k } = view.current;
    const next = Math.max(min, Math.min(max, k * factor));
    if (next === k) return view.current;
    return {
      x: point.x - (point.x - x) * next / k,
      y: point.y - (point.y - y) * next / k,
      k: next,
    };
  }, [min, max]);

  const zoomBy = useCallback((factor: number, duration = 200) => {
    const element = viewport.current;
    if (!element) return;
    const next = scaled(factor, viewportCenter(element));
    if (next !== view.current) moveTo(next, duration);
  }, [moveTo, scaled, viewport]);

  useEffect(() => {
    const current = viewport.current;
    if (!current) return;
    const element = current;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    function listen<K extends keyof GlobalEventHandlersEventMap>(
      type: K,
      listener: (event: GlobalEventHandlersEventMap[K]) => void,
      settings?: AddEventListenerOptions,
    ) {
      element.addEventListener(type, listener as EventListener, { ...options, ...settings });
    }
    const previousTouchAction = element.style.touchAction;
    const pointers = new Map<number, Point>();
    let moved = false;
    let suppressClick = false;
    let clickTimer: ReturnType<typeof setTimeout>;
    element.style.touchAction = 'none';

    function clearClickSuppression() {
      clearTimeout(clickTimer);
      suppressClick = false;
    }

    function wheel(event: WheelEvent) {
      const unit = event.deltaMode === 1 ? 0.05 : event.deltaMode ? 1 : 0.002;
      const factor = 2 ** (-event.deltaY * unit * (event.ctrlKey ? 10 : 1));
      const next = scaled(factor, localPoint(element, event));
      if (next === view.current) return;
      event.preventDefault();
      stop();
      apply(next);
    }

    function pointerDown(event: PointerEvent) {
      if (event.button || event.ctrlKey || pointers.size === 2) return;
      stop();
      if (pointers.size === 0) {
        clearClickSuppression();
        moved = false;
      }
      pointers.set(event.pointerId, localPoint(element, event));
    }

    function pointerMove(event: PointerEvent) {
      const before = pointers.get(event.pointerId);
      if (!before) return;
      const now = localPoint(element, event);
      const dx = now.x - before.x;
      const dy = now.y - before.y;
      if (dx === 0 && dy === 0) return;
      pointers.set(event.pointerId, now);
      moved = true;
      const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
      if (!other) {
        const { x, y, k } = view.current;
        apply({ x: x + dx, y: y + dy, k });
        return;
      }

      const distance = Math.hypot(before.x - other.x, before.y - other.y);
      const spread = Math.hypot(now.x - other.x, now.y - other.y);
      const next = scaled(distance > 0 ? spread / distance : 1, {
        x: (before.x + other.x) / 2,
        y: (before.y + other.y) / 2,
      });
      apply({ x: next.x + dx / 2, y: next.y + dy / 2, k: next.k });
    }

    function pointerEnd(event: PointerEvent) {
      if (!pointers.delete(event.pointerId) || pointers.size || !moved) return;
      suppressClick = true;
      // The compatibility click follows pointerup, sometimes with a touch delay.
      clickTimer = setTimeout(clearClickSuppression, event.pointerType === 'touch' ? 500 : 0);
    }

    function click(event: MouseEvent) {
      if (!suppressClick || event.detail === 0) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      clearClickSuppression();
    }

    function doubleClick(event: MouseEvent) {
      event.preventDefault();
      const next = scaled(event.shiftKey ? 0.5 : 2, localPoint(element, event));
      if (next !== view.current) moveTo(next, 250);
    }

    listen('wheel', wheel, { passive: false });
    listen('pointerdown', pointerDown);
    window.addEventListener('pointermove', pointerMove, options);
    window.addEventListener('pointerup', pointerEnd, options);
    window.addEventListener('pointercancel', pointerEnd, options);
    window.addEventListener('blur', () => pointers.clear(), options);
    listen('click', click, { capture: true });
    listen('dblclick', doubleClick);
    listen('dragstart', event => event.preventDefault());
    listen('selectstart', event => {
      if (pointers.size) event.preventDefault();
    });

    return () => {
      stop();
      clearClickSuppression();
      controller.abort();
      element.style.touchAction = previousTouchAction;
    };
  }, [apply, moveTo, scaled, stop, viewport]);

  return { view, moveTo, zoomBy };
}
