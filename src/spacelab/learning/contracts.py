"""Shared Socratic tutoring and Productive Failure contracts across labs."""

from typing import Literal

from pydantic import BaseModel, Field

EntryLens = Literal["physics", "space", "ml_estimation", "python_simulation"]


class AuthoritativeSource(BaseModel):
    """Canonical textbook, agency handbook, or mission archive citation."""

    title: str
    author_or_org: str
    url: str
    kind: Literal["textbook", "course", "handbook", "archive"]


class CrossLabLink(BaseModel):
    """Bidirectional link connecting a concept to the sibling lab's topic route."""

    target_project: Literal["f1-strategy-lab", "space-physics-lab"]
    topic_slug: str
    label: str
    why_visit: str
    url: str


class SubskillProgress(BaseModel):
    """Learner mastery level (0-5) for one curriculum subskill."""

    subskill_id: str
    label: str
    level: int = Field(ge=0, le=5)
    lens: EntryLens
    misconceptions: list[str] = Field(default_factory=list)


class SocraticContextPacket(BaseModel):
    """Structured state exported for `socratic-tutor` or an in-app tutor agent."""

    lab_id: str
    mission_id: str
    active_lens: EntryLens
    productive_failure_committed: bool
    learner_prediction: dict[str, float | str]
    simulation_state: dict[str, float | str]
    ground_truth: dict[str, float | str]
    subskills: list[SubskillProgress] = Field(default_factory=list)
    sources: list[AuthoritativeSource] = Field(default_factory=list)
    cross_lab_links: list[CrossLabLink] = Field(default_factory=list)
    prompt_question: str


def _format_kv_lines(values: dict[str, float | str]) -> list[str]:
    if not values:
        return ["- _(none)_"]
    return [f"- `{key}`: `{val}`" for key, val in values.items()]


def export_socratic_markdown(packet: SocraticContextPacket) -> str:
    """Format a Socratic context block, redacting ground truth before prediction commit."""
    lines = [
        f"### Socratic Context Packet: {packet.lab_id} / {packet.mission_id}",
        f"- **Active lens:** `{packet.active_lens}`",
        f"- **Productive failure committed:** `{packet.productive_failure_committed}`",
        "",
        "**Learner Prediction:**",
        *_format_kv_lines(packet.learner_prediction),
        "",
        "**Simulation State:**",
        *_format_kv_lines(packet.simulation_state),
        "",
    ]

    if packet.productive_failure_committed:
        lines.extend(["**Ground Truth:**", *_format_kv_lines(packet.ground_truth), ""])
    else:
        lines.extend(
            [
                "**Ground Truth:**",
                "- _[LOCKED until learner commits a prediction (Productive Failure gate)]_",
                "",
            ]
        )

    if packet.subskills:
        lines.append("**Subskill Mastery (0-5):**")
        for item in packet.subskills:
            notes = f" | notes: {', '.join(item.misconceptions)}" if item.misconceptions else ""
            lines.append(
                f"- `{item.subskill_id}` [{item.lens}] {item.label}: **{item.level}/5**{notes}"
            )
        lines.append("")

    if packet.sources:
        lines.append("**Authoritative Sources:**")
        for src in packet.sources:
            lines.append(f"- {src.title} ({src.author_or_org}) - {src.url}")
        lines.append("")

    if packet.cross_lab_links:
        lines.append("**Cross-Lab Bridges (Related First-Principles Topics):**")
        for link in packet.cross_lab_links:
            lines.append(
                f"- `{link.target_project}` / `{link.topic_slug}` - {link.label}: "
                f"{link.why_visit} ({link.url})"
            )
        lines.append("")

    lines.extend(["**Opening Socratic Prompt:**", packet.prompt_question])
    return "\n".join(lines)
