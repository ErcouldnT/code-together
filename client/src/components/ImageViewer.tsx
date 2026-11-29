import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { t } from "../i18n";

const MIN_SCALE = 1;
const MAX_SCALE = 8;
/** Movement under this many pixels still counts as a tap. */
const TAP_SLOP = 8;
const SWIPE = 60;

interface Props {
  images: string[];
  start: number;
  onClose: () => void;
}

interface View { scale: number; x: number; y: number }

/**
 * A document's pictures, one at a time, over everything else.
 *
 * Only the picture moves: the controls sit on their own fixed layer and the
 * page underneath neither scrolls nor zooms — wheel, pinch and Safari's own
 * gesture events are all taken while this is open. Tapping the picture (or
 * the dark around it) without dragging closes it again.
 */
export default function ImageViewer({ images, start, onClose }: Props) {
  const [index, setIndex] = useState(start);
  const [view, setView] = useState<View>({ scale: 1, x: 0, y: 0 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const stage = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    startX: number; startY: number; moved: boolean; at: number;
    pinch?: { distance: number; scale: number; cx: number; cy: number; x: number; y: number };
    pan?: { x: number; y: number; px: number; py: number };
  } | null>(null);

  const reset = useCallback(() => setView({ scale: 1, x: 0, y: 0 }), []);
  const go = useCallback((step: number) => {
    setIndex((i) => (i + step + images.length) % images.length);
    reset();
  }, [images.length, reset]);

  /** Zoom to `scale`, keeping the point (cx, cy) — relative to the centre — where it is. */
  const zoomAt = useCallback((scale: number, cx: number, cy: number, from: View = viewRef.current) => {
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
    if (next === MIN_SCALE) return setView({ scale: 1, x: 0, y: 0 });
    const ratio = next / from.scale;
    setView({ scale: next, x: cx - (cx - from.x) * ratio, y: cy - (cy - from.y) * ratio });
  }, []);

  // The page behind must not scroll or zoom while this is open.
  useEffect(() => {
    const body = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const block = (event: Event) => event.preventDefault();
    // Safari's pinch-to-zoom of the whole page.
    document.addEventListener("gesturestart", block);
    document.addEventListener("gesturechange", block);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      else if (event.key === "ArrowRight") go(1);
      else if (event.key === "ArrowLeft") go(-1);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = body;
      document.removeEventListener("gesturestart", block);
      document.removeEventListener("gesturechange", block);
      document.removeEventListener("keydown", onKey);
    };
  }, [go, onClose]);

  // Wheel (and trackpad pinch, which arrives as ctrl+wheel) zooms the picture
  // at the cursor. Not passive, so the browser's own zoom never happens.
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const box = element.getBoundingClientRect();
      const cx = event.clientX - box.left - box.width / 2;
      const cy = event.clientY - box.top - box.height / 2;
      zoomAt(viewRef.current.scale * Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015)), cx, cy);
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  const centre = (x: number, y: number) => {
    const box = stage.current!.getBoundingClientRect();
    return { cx: x - box.left - box.width / 2, cy: y - box.top - box.height / 2 };
  };

  const onPointerDown = (event: React.PointerEvent) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const v = viewRef.current;
    if (pointers.current.size === 1) {
      gesture.current = { startX: event.clientX, startY: event.clientY, moved: false, at: Date.now(), pan: { x: v.x, y: v.y, px: event.clientX, py: event.clientY } };
    }
    else if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const { cx, cy } = centre((a.x + b.x) / 2, (a.y + b.y) / 2);
      gesture.current = { ...(gesture.current ?? { startX: 0, startY: 0, at: 0 }), moved: true, pan: undefined, pinch: { distance: Math.hypot(a.x - b.x, a.y - b.y), scale: v.scale, cx, cy, x: v.x, y: v.y } };
    }
  };

  const onPointerMove = (event: React.PointerEvent) => {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const g = gesture.current;
    if (!g) return;
    if (Math.hypot(event.clientX - g.startX, event.clientY - g.startY) > TAP_SLOP) g.moved = true;

    if (g.pinch && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const { cx, cy } = centre((a.x + b.x) / 2, (a.y + b.y) / 2);
      const from = { scale: g.pinch.scale, x: g.pinch.x + (cx - g.pinch.cx), y: g.pinch.y + (cy - g.pinch.cy) };
      zoomAt(g.pinch.scale * Math.hypot(a.x - b.x, a.y - b.y) / g.pinch.distance, cx, cy, from);
    }
    else if (g.pan && viewRef.current.scale > 1) {
      setView({ ...viewRef.current, x: g.pan.x + event.clientX - g.pan.px, y: g.pan.y + event.clientY - g.pan.py });
    }
  };

  const onPointerUp = (event: React.PointerEvent) => {
    pointers.current.delete(event.pointerId);
    const g = gesture.current;
    if (pointers.current.size > 0) {
      // One finger left after a pinch: carry on as a pan from here.
      const [rest] = [...pointers.current.values()] as [{ x: number; y: number }];
      if (g) gesture.current = { ...g, pinch: undefined, pan: { x: viewRef.current.x, y: viewRef.current.y, px: rest.x, py: rest.y } };
      return;
    }
    gesture.current = null;
    if (!g) return;
    const dx = event.clientX - g.startX;
    if (!g.moved) onClose();
    else if (!g.pinch && viewRef.current.scale === 1 && Math.abs(dx) > SWIPE && images.length > 1) go(dx < 0 ? 1 : -1);
  };

  const src = images[index];

  return createPortal(
    <div className="viewer" role="dialog" aria-modal="true" aria-label={t("viewer.label")}>
      <div
        ref={stage}
        className="viewer-stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <img
          src={src}
          alt=""
          draggable={false}
          className="viewer-image"
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
        />
      </div>

      {/* Fixed, outside the transformed picture: never zooms with it. */}
      <div className="viewer-controls">
        <span className="viewer-count">{`${index + 1} / ${images.length}`}</span>
        <button type="button" className="viewer-button viewer-close" aria-label={t("viewer.close")} onClick={onClose}>×</button>
        {images.length > 1 && (
          <>
            <button type="button" className="viewer-button viewer-prev" aria-label={t("viewer.prev")} onClick={() => go(-1)}>‹</button>
            <button type="button" className="viewer-button viewer-next" aria-label={t("viewer.next")} onClick={() => go(1)}>›</button>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
