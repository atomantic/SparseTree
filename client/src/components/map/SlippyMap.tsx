import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { fitBounds, project, TILE_SIZE, type Bounds, type LatLng, type Point } from '../../lib/mercator';
import { usePanZoom, type PanZoom } from '../../lib/usePanZoom';

interface Tiles {
  url: string;
  attribution: ReactNode;
}

export interface SlippyPoint extends LatLng {
  id: string;
  label: string;
  color: string;
  diameter: number;
  favorite?: boolean;
}

export interface SlippyLine {
  from: LatLng;
  to: LatLng;
  color: string;
}

interface Size {
  width: number;
  height: number;
}

interface SlippyMapProps<T extends SlippyPoint> {
  tiles: Tiles;
  points: T[];
  lines: SlippyLine[];
  fitTo: Bounds | null;
  renderPopup: (point: T) => ReactNode;
}

const MAX_TILE_ZOOM = 19;

function centeredView(center: LatLng, zoom: number, size: Size): PanZoom {
  const point = project(center, zoom);
  return { x: size.width / 2 - point.x, y: size.height / 2 - point.y, k: 2 ** zoom };
}

function visibleTiles({ url }: Tiles, view: PanZoom, { width, height }: Size) {
  const zoom = Math.round(Math.log2(view.k));
  const tileCount = 2 ** zoom;
  const step = TILE_SIZE * view.k / tileCount;
  const firstColumn = Math.floor(-view.x / step) - 1;
  const lastColumn = Math.ceil((width - view.x) / step);
  const firstRow = Math.max(0, Math.floor(-view.y / step) - 1);
  const lastRow = Math.min(tileCount - 1, Math.ceil((height - view.y) / step));
  const retina = window.devicePixelRatio > 1 ? '@2x' : '';
  const tiles = [];

  for (let row = firstRow; row <= lastRow; row++) {
    for (let column = firstColumn; column <= lastColumn; column++) {
      const wrapped = ((column % tileCount) + tileCount) % tileCount;
      tiles.push({
        key: `${zoom}/${column}/${row}`,
        src: url.replace('{z}', String(zoom)).replace('{x}', String(wrapped)).replace('{y}', String(row))
          .replace('{s}', 'abc'[(wrapped + row) % 3]).replace('{r}', retina),
        left: view.x + column * step,
        top: view.y + row * step,
        size: step,
      });
    }
  }
  return tiles;
}

function nearestWorldX(x: number, anchor: number, worldWidth: number): number {
  return x + Math.round((anchor - x) / worldWidth) * worldWidth;
}

export function SlippyMap<T extends SlippyPoint>({ tiles, points, lines, fitTo, renderPopup }: SlippyMapProps<T>) {
  const viewport = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popupClose = useRef<HTMLButtonElement>(null);
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const [position, setPosition] = useState<PanZoom>({ x: 0, y: 0, k: 8 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const previous = useRef<{ size: Size; fitTo: Bounds | null }>(null);
  const { view, moveTo, zoomBy } = usePanZoom(viewport, {
    min: 1,
    max: 2 ** MAX_TILE_ZOOM,
    onChange: setPosition,
  });

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = element;
      setSize(last => last.width === width && last.height === height ? last : { width, height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!size.width || !size.height) return;
    const last = previous.current;
    previous.current = { size, fitTo };
    if (fitTo && fitTo !== last?.fitTo) {
      const { center, zoom } = fitBounds(fitTo, size.width, size.height);
      moveTo(centeredView(center, zoom, size));
    } else if (!last) {
      moveTo(centeredView({ lat: 30, lng: 0 }, 3, size));
    } else if (size !== last.size) {
      moveTo({
        k: view.current.k,
        x: view.current.x + (size.width - last.size.width) / 2,
        y: view.current.y + (size.height - last.size.height) / 2,
      });
    }
  }, [fitTo, moveTo, size, view]);

  const worldPoints = useMemo(() => points.map(point => ({ point, at: project(point, 0) })), [points]);
  const worldLines = useMemo(() => lines.map(line => ({
    color: line.color,
    from: project(line.from, 0),
    to: project(line.to, 0),
  })), [lines]);
  const selected = worldPoints.find(({ point }) => point.id === selectedId);
  const openId = selected?.point.id;

  useEffect(() => {
    if (openId !== undefined) popupClose.current?.focus({ preventScroll: true });
    else if (selectedId !== null) setSelectedId(null);
  }, [openId, selectedId]);

  const worldWidth = TILE_SIZE * position.k;
  const screenPoint = (at: Point): Point => ({
    x: nearestWorldX(position.x + at.x * position.k, size.width / 2, worldWidth),
    y: position.y + at.y * position.k,
  });
  const anchor = selected && screenPoint(selected.at);
  const popupWidth = Math.max(0, Math.min(304, size.width - 16));
  const popupBelow = anchor && anchor.y < size.height / 2;
  const popupOffset = anchor && selected
    ? (popupBelow ? anchor.y : size.height - anchor.y) + selected.point.diameter / 2 + 6
    : 0;
  const drawnTiles = size.width && size.height ? visibleTiles(tiles, position, size) : [];

  function closePopup() {
    setSelectedId(null);
    trigger.current?.focus({ preventScroll: true });
  }

  return (
    <div
      role="region"
      aria-label="Migration map"
      className="relative h-full w-full overflow-clip bg-app-bg"
      onKeyDown={event => {
        if (event.key !== 'Escape' || !selected) return;
        event.stopPropagation();
        closePopup();
      }}
    >
      <div ref={viewport} className="absolute inset-0 cursor-grab active:cursor-grabbing" onClick={() => setSelectedId(null)}>
        {drawnTiles.map(tile => (
          <img
            key={tile.key}
            src={tile.src}
            alt=""
            draggable={false}
            className="pointer-events-none absolute max-w-none select-none"
            style={{ left: tile.left, top: tile.top, width: tile.size, height: tile.size }}
          />
        ))}
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full">
          {worldLines.flatMap((line, index) => {
            const from = screenPoint(line.from);
            const toX = nearestWorldX(position.x + line.to.x * position.k, from.x, worldWidth);
            const toY = position.y + line.to.y * position.k;
            const first = Math.ceil(-Math.max(from.x, toX) / worldWidth);
            const last = Math.floor((size.width - Math.min(from.x, toX)) / worldWidth);
            const copies = [];
            for (let copy = first; copy <= last; copy++) {
              const offset = copy * worldWidth;
              copies.push(
                <line key={`${index}/${copy}`} x1={from.x + offset} y1={from.y} x2={toX + offset} y2={toY}
                  stroke={line.color} strokeWidth="1.5" strokeOpacity="0.5" strokeDasharray="4 4" />,
              );
            }
            return copies;
          })}
        </svg>
        {worldPoints.map(({ point, at }) => {
          const { x, y } = screenPoint(at);
          return (
            <button
              key={point.id}
              type="button"
              aria-label={point.label}
              aria-expanded={selectedId === point.id}
              className="absolute -translate-1/2 cursor-pointer rounded-full shadow-md focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-app-accent"
              style={{
                left: x,
                top: y,
                width: point.diameter,
                height: point.diameter,
                backgroundColor: point.color,
                border: `${point.favorite ? 3 : 2}px solid rgba(255,255,255,0.8)`,
              }}
              onFocus={() => {
                const radius = point.diameter / 2;
                if (x >= radius && x <= size.width - radius && y >= radius && y <= size.height - radius) return;
                moveTo({ k: position.k, x: position.x + size.width / 2 - x, y: position.y + size.height / 2 - y });
              }}
              onClick={event => {
                event.stopPropagation();
                trigger.current = event.currentTarget;
                setSelectedId(selectedId === point.id ? null : point.id);
              }}
            >
              {point.favorite && (
                <span aria-hidden="true" className="pointer-events-none absolute -top-2 left-1/2 -translate-x-1/2 text-[10px] leading-none">⭐</span>
              )}
            </button>
          );
        })}
      </div>

      {selected && anchor && (
        <div
          role="group"
          aria-label={`${selected.point.label} details`}
          className="absolute z-20 overflow-auto rounded-lg border border-app-border bg-app-card p-3 text-app-text shadow-lg"
          style={{
            width: popupWidth,
            maxHeight: Math.max(0, size.height - popupOffset - 8),
            left: Math.max(8, Math.min(size.width - popupWidth - 8, anchor.x - popupWidth / 2)),
            [popupBelow ? 'top' : 'bottom']: popupOffset,
          }}
        >
          <button
            ref={popupClose}
            type="button"
            aria-label="Close popup"
            className="float-right ml-2 cursor-pointer px-1 text-app-text-muted hover:text-app-text"
            onClick={closePopup}
          >×</button>
          {renderPopup(selected.point)}
        </div>
      )}

      <div className="absolute left-2 top-2 z-10 flex flex-col overflow-hidden rounded border border-app-border bg-app-card text-app-text shadow">
        <button type="button" aria-label="Zoom in" disabled={position.k >= 2 ** MAX_TILE_ZOOM}
          className="h-8 w-8 cursor-pointer border-b border-app-border hover:bg-app-hover disabled:opacity-50"
          onClick={() => zoomBy(2)}>+</button>
        <button type="button" aria-label="Zoom out" disabled={position.k <= 1}
          className="h-8 w-8 cursor-pointer hover:bg-app-hover disabled:opacity-50"
          onClick={() => zoomBy(0.5)}>−</button>
      </div>
      <div className="absolute bottom-0 right-0 z-30 max-w-full bg-app-card px-1 text-[11px] text-app-text [&_a:hover]:underline">
        {tiles.attribution}
      </div>
    </div>
  );
}
