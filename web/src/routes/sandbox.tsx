import { createFileRoute } from "@tanstack/react-router";
import { OrbitsLab } from "../components/OrbitsLab";

export const Route = createFileRoute("/sandbox")({
  component: OrbitsLab,
});
