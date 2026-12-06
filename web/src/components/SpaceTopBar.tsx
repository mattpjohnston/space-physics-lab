import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

export interface SpaceTopBarProps {
  readonly activeRoute: "home" | "lab1" | "sandbox";
  readonly isDark: boolean;
  readonly onToggleTheme: () => void;
  readonly extraControls?: ReactNode;
}

const ROUTE_SUBTITLES: Record<SpaceTopBarProps["activeRoute"], string> = {
  home: "Curriculum Guide",
  lab1: "Unit 1 Motion, Gravity & Orbits",
  sandbox: "Radar & Transfer Sandbox",
};

export function SpaceTopBar(props: SpaceTopBarProps) {
  return (
    <header className="top-rail">
      <div className="brand-cluster">
        <Link to="/" className="brand-title">
          Principia Observatory
        </Link>
        <span className="brand-sub">{ROUTE_SUBTITLES[props.activeRoute]}</span>
      </div>

      <nav className="rail-controls" aria-label="Observatory navigation">
        <Link
          to="/"
          className="nav-link"
          data-active={props.activeRoute === "home"}
          aria-current={props.activeRoute === "home" ? "page" : undefined}
        >
          Guide
        </Link>
        <Link
          to="/labs/orbital-mechanics"
          className="nav-link"
          data-active={props.activeRoute === "lab1"}
          aria-current={props.activeRoute === "lab1" ? "page" : undefined}
        >
          Unit 1 Orbits
        </Link>
        <Link
          to="/sandbox"
          className="nav-link"
          data-active={props.activeRoute === "sandbox"}
          aria-current={props.activeRoute === "sandbox" ? "page" : undefined}
        >
          Sandbox
        </Link>

        {props.extraControls}

        <button type="button" className="rail-btn" onClick={props.onToggleTheme}>
          {props.isDark ? "Paper Light" : "Observatory Dark"}
        </button>
      </nav>
    </header>
  );
}
