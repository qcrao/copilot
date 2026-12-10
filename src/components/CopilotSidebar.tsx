// src/components/CopilotSidebar.tsx
import React, { useCallback, useEffect, useRef } from "react";

interface CopilotSidebarProps {
  /** Docked as the right sidebar. When false (floating or minimized) this only
   * hosts the widget, so switching modes never remounts it. */
  docked: boolean;
  children: React.ReactNode;
  width?: number;
  onWidthChange?: (width: number) => void;
}

const DEFAULT_WIDTH_PX = 380;
const MIN_WIDTH_PX = 360;
const MAX_WIDTH_RATIO = 0.66; // at most 66% of viewport width

export const CopilotSidebar: React.FC<CopilotSidebarProps> = ({
  docked,
  children,
  width: initialWidth,
  onWidthChange,
}) => {
  // Use provided width or fallback to default
  const width = initialWidth ?? DEFAULT_WIDTH_PX;


  const isResizingRef = useRef<boolean>(false);
  const startXRef = useRef<number>(0);
  const startWidthRef = useRef<number>(width);

  // Apply right margin to the body to avoid overlapping Roam content
  useEffect(() => {
    document.body.style.marginRight = docked ? `${width}px` : "";
  }, [docked, width]);

  useEffect(() => {
    return () => {
      // On unmount, reset margin to avoid leaving the page shifted
      document.body.style.marginRight = "";
    };
  }, []);


  const handleMouseMove = useCallback((e: MouseEvent) => {
    if (!isResizingRef.current || !onWidthChange) return;
    const deltaX = startXRef.current - e.clientX; // dragging left increases width
    const nextWidthRaw = Math.max(
      MIN_WIDTH_PX,
      Math.min(
        Math.floor(startWidthRef.current + deltaX),
        Math.floor(window.innerWidth * MAX_WIDTH_RATIO)
      )
    );
    onWidthChange(nextWidthRaw);
  }, [onWidthChange]);

  const stopResizing = useCallback(() => {
    if (!isResizingRef.current) return;
    isResizingRef.current = false;
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
    window.removeEventListener("mousemove", handleMouseMove);
    window.removeEventListener("mouseup", stopResizing);
    window.removeEventListener("mouseleave", stopResizing);
    window.removeEventListener("blur", stopResizing);
  }, [handleMouseMove]);

  const startResizing = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    isResizingRef.current = true;
    startXRef.current = e.clientX;
    startWidthRef.current = width;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", stopResizing);
    window.addEventListener("mouseleave", stopResizing);
    window.addEventListener("blur", stopResizing);
  }, [handleMouseMove, stopResizing, width]);

  // Same element structure in every mode: only classes change, so React keeps
  // the widget (and its conversation) mounted.
  return (
    <div
      className={docked ? "roam-copilot-sidebar-container" : "roam-copilot-detached-host"}
      style={docked ? { width } : undefined}
    >
      {docked && (
        <div
          className="roam-copilot-sidebar-left-resize"
          title="Drag to resize"
          onMouseDown={startResizing}
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            bottom: 0,
            width: "8px",
            cursor: "col-resize",
            background: "transparent",
            zIndex: 10001,
            pointerEvents: "auto",
          }}
        />
      )}
      <div className={docked ? "roam-copilot-sidebar" : "roam-copilot-detached"}>{children}</div>
    </div>
  );
};

