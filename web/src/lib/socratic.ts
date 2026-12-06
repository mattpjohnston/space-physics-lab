export type EntryLens = "physics" | "space" | "ml_estimation" | "python_simulation";

export interface AuthoritativeSource {
  readonly title: string;
  readonly authorOrOrg: string;
  readonly url: string;
  readonly kind: "textbook" | "course" | "handbook" | "archive";
}

export interface CrossLabLink {
  readonly targetProject: "f1-strategy-lab" | "space-physics-lab";
  readonly topicSlug: string;
  readonly label: string;
  readonly whyVisit: string;
  readonly url: string;
}

export interface SubskillProgress {
  readonly subskillId: string;
  readonly label: string;
  readonly level: number;
  readonly lens: EntryLens;
  readonly misconceptions?: readonly string[];
}

export interface SocraticContextPacket {
  readonly labId: string;
  readonly missionId: string;
  readonly activeLens: EntryLens;
  readonly productiveFailureCommitted: boolean;
  readonly learnerPrediction: Readonly<Record<string, number | string>>;
  readonly simulationState: Readonly<Record<string, number | string>>;
  readonly groundTruth: Readonly<Record<string, number | string>>;
  readonly subskills: readonly SubskillProgress[];
  readonly sources: readonly AuthoritativeSource[];
  readonly crossLabLinks: readonly CrossLabLink[];
  readonly promptQuestion: string;
}

export const LAB1_SOURCES: readonly AuthoritativeSource[] = [
  {
    title: "Orbital Mechanics for Engineering Students",
    authorOrOrg: "Howard D. Curtis",
    url: "https://www.sciencedirect.com/book/9780081021330/orbital-mechanics-for-engineering-students",
    kind: "textbook",
  },
  {
    title: "Basics of Space Flight",
    authorOrOrg: "NASA / JPL",
    url: "https://science.nasa.gov/learn/basics-of-space-flight/",
    kind: "handbook",
  },
  {
    title: "JPL Horizons System",
    authorOrOrg: "NASA / JPL Solar System Dynamics",
    url: "https://ssd.jpl.nasa.gov/horizons/",
    kind: "archive",
  },
  {
    title: "Optimal State Estimation",
    authorOrOrg: "Dan Simon",
    url: "https://academic.csuohio.edu/simond/OptimalStateEstimation/",
    kind: "textbook",
  },
];

export const LAB1_CROSS_LAB_LINKS: readonly CrossLabLink[] = [
  {
    targetProject: "f1-strategy-lab",
    topicSlug: "labs/pit-strategy",
    label: "Linear Kalman tyre and fuel filter (M1-v2)",
    whyVisit:
      "Compare nonlinear orbital EKF and gravity-gradient Jacobians against linear online Bayesian Kalman filtering for tyre degradation.",
    url: "https://github.com/mattpjohnston/f1-strategy-lab",
  },
];

function formatKv(values: Readonly<Record<string, number | string>>): string[] {
  const entries = Object.entries(values);
  if (entries.length === 0) return ["- _(none)_"];
  return entries.map(([k, v]) => `- \`${k}\`: \`${v}\``);
}

export function exportSocraticMarkdown(packet: SocraticContextPacket): string {
  const lines = [
    `### Socratic Context Packet - ${packet.labId} / ${packet.missionId}`,
    `- **Active lens:** \`${packet.activeLens}\``,
    `- **Productive failure committed:** \`${packet.productiveFailureCommitted}\``,
    "",
    "**Learner Prediction:**",
    ...formatKv(packet.learnerPrediction),
    "",
    "**Simulation State:**",
    ...formatKv(packet.simulationState),
    "",
  ];

  if (packet.productiveFailureCommitted) {
    lines.push("**Ground Truth:**", ...formatKv(packet.groundTruth), "");
  } else {
    lines.push(
      "**Ground Truth:**",
      "- _[LOCKED until learner commits a prediction - Productive Failure gate]_",
      "",
    );
  }

  if (packet.subskills.length > 0) {
    lines.push("**Subskill Mastery (0-5):**");
    for (const s of packet.subskills) {
      const notes =
        s.misconceptions && s.misconceptions.length > 0
          ? ` | notes: ${s.misconceptions.join(", ")}`
          : "";
      lines.push(`- \`${s.subskillId}\` [${s.lens}] ${s.label}: **${s.level}/5**${notes}`);
    }
    lines.push("");
  }

  if (packet.sources.length > 0) {
    lines.push("**Authoritative Sources:**");
    for (const src of packet.sources) {
      lines.push(`- ${src.title} (${src.authorOrOrg}) - ${src.url}`);
    }
    lines.push("");
  }

  if (packet.crossLabLinks.length > 0) {
    lines.push("**Cross-Lab Bridges (Related First-Principles Topics):**");
    for (const link of packet.crossLabLinks) {
      lines.push(
        `- \`${link.targetProject}\` / \`${link.topicSlug}\` - ${link.label}: ${link.whyVisit} (${link.url})`,
      );
    }
    lines.push("");
  }

  lines.push("**Opening Socratic Prompt:**", packet.promptQuestion);
  return lines.join("\n");
}
