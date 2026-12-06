import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

export interface SpaceTopBarProps {
  readonly activeRoute: "home" | "lab1" | "sandbox";
  readonly isDark: boolean;
  readonly onToggleTheme: () => void;
  readonly extraControls?: ReactNode;
}

export function SpaceTopBar(props: SpaceTopBarProps) {
  return (
    <header className="top-rail">
      <div className="brand-cluster">
        <Link to="/" className="brand-title">
          Principia Observatory
        </Link>
        <span className="brand-sub">Lab 01 · Orbital Mechanics</span>
      </div>

      <nav className="rail-controls" aria-label="Observatory navigation">
        <Link to="/" className="nav-link" data-active={props.activeRoute === "home"}>
          Observatory
        </Link>
        <Link
          to="/labs/orbital-mechanics"
          className="nav-link"
          data-active={props.activeRoute === "lab1"}
        >
          Essay Lab
        </Link>
        <Link to="/sandbox" className="nav-link" data-active={props.activeRoute === "sandbox"}>
          Flight Deck
        </Link>

        {props.extraControls}

        <button type="button" className="rail-btn" onClick={props.onToggleTheme}>
          {props.isDark ? "Paper Light" : "Observatory Dark"}
        </button>
      </nav>
    </header>
  );
}
