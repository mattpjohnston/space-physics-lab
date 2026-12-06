import { createFileRoute } from "@tanstack/react-router";
import { OrbitsLab } from "../components/OrbitsLab";

export const Route = createFileRoute("/")({
  component: IndexRoute,
});

function IndexRoute() {
  return <OrbitsLab />;
}
