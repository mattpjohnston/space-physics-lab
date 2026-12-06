import { createFileRoute } from "@tanstack/react-router";
import { OrbitalEssayLab } from "../../components/OrbitalEssayLab";

export const Route = createFileRoute("/labs/orbital-mechanics")({
  component: OrbitalEssayLab,
});
