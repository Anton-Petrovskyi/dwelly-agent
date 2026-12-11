// The page's one stylesheet: large type for a shared screen, one colour per row type on the full
// timeline, and one colour per person on every message (ours neutral, edged with the recipient's
// colour). Every tint keeps dark text at WCAG AA contrast or better.

/** Light background and strong edge per person, in the order person-colours.ts hands them out. */
const PERSON_TINTS: readonly { background: string; edge: string }[] = [
  { background: "#dceafb", edge: "#1b6ec2" }, // blue
  { background: "#fde6cc", edge: "#c26a00" }, // orange
  { background: "#ece0f7", edge: "#7b3fb0" }, // purple
  { background: "#dcf0de", edge: "#2e8540" }, // green
  { background: "#fbdde8", edge: "#b3245f" }, // pink
  { background: "#d3eff1", edge: "#00798c" }, // teal
  { background: "#f6efc6", edge: "#8a6d00" }, // yellow
  { background: "#ece2d6", edge: "#7a5230" }, // brown
];

/** Border styles for later passes through the palette (`pattern-1` … `pattern-3`). */
const PATTERNS = ["dashed", "dotted", "double"];

/** `person-N` sets a writer's tint and edge; `to-person-N` sets the edge of our message to them. */
const personRules = PERSON_TINTS.map(
  ({ background, edge }, index) =>
    `.person-${index} { --tint: ${background}; --edge: ${edge}; } .to-person-${index} { --to-edge: ${edge}; }`,
).join("\n");

const patternRules = PATTERNS.map(
  (style, index) =>
    `.pattern-${index + 1} { --edge-style: ${style}; } .to-pattern-${index + 1} { --to-edge-style: ${style}; }`,
).join("\n");

const PEOPLE_STYLE = `${personRules}
${patternRules}
.person-us { --tint: #eeeeee; --edge: #757575; } .person-none { --tint: #fff; --edge: #999; }
.legend { margin: 0 0 12px; } .legend-title { font-weight: 700; margin-right: 4px; }
.who { white-space: nowrap; }
.swatch { display: inline-block; width: 14px; height: 14px; margin-right: 6px; vertical-align: -1px; border-radius: 3px; background: var(--tint); border: 2px var(--edge-style, solid) var(--edge); }
`;

export const STYLE = `
body { font: 18px/1.5 system-ui, sans-serif; margin: 0; padding: 24px 32px; background: #fafafa; color: #1a1a1a; }
a { color: #0b5cad; }
h1 { font-size: 26px; margin: 0 0 8px; }
.stats { display: flex; flex-wrap: wrap; gap: 8px 24px; margin-bottom: 20px; color: #444; }
table { border-collapse: collapse; width: 100%; background: #fff; }
th, td { text-align: left; padding: 8px 12px; border-bottom: 1px solid #ddd; }
th { background: #eee; }
.flag { color: #b00020; font-weight: 700; }
h2 { font-size: 22px; margin: 0 0 8px; }
.needs-human { border-left: 8px solid #b00020; background: #fdecef; padding: 10px 14px; margin-bottom: 24px; }
.needs-human ul { margin: 0; padding-left: 18px; }
.row { background: #fff; border-left: 8px solid #999; margin: 6px 0; padding: 8px 14px; }
.row summary { cursor: pointer; }
.time { font-family: ui-monospace, monospace; color: #555; margin-right: 12px; }
.badge { display: inline-block; min-width: 84px; text-align: center; padding: 0 8px; margin-right: 12px; border-radius: 4px; color: #fff; font-size: 15px; background: #777; }
.in { border-color: #1b6ec2; } .in .badge { background: #1b6ec2; }
.out { border-color: #2e8540; } .out .badge { background: #2e8540; }
.decision { border-color: #7b3fb0; } .decision .badge { background: #7b3fb0; }
.llm { border-color: #c26a00; } .llm .badge { background: #c26a00; }
.outbox { border-color: #00798c; } .outbox .badge { background: #00798c; }
.error { border-color: #b00020; background: #fdecef; } .error .badge { background: #b00020; }
.msg { display: block; margin: 8px 0 2px; padding: 10px 14px; border-radius: 8px; white-space: pre-wrap; background: var(--tint); border-left: 6px var(--edge-style, solid) var(--edge); }
.msg.out { border-left: 6px var(--to-edge-style, solid) var(--to-edge, #999); }
.msg .subject, .bubble .subject { display: block; font-weight: 700; }
.case-nav { display: flex; flex-wrap: wrap; gap: 8px 20px; margin-bottom: 12px; }
.case-nav .active { font-weight: 700; padding: 0 8px; border-radius: 4px; background: #1a1a1a; color: #fff; }
.case-card { background: #fff; border: 1px solid #ddd; border-radius: 8px; padding: 12px 16px; margin-bottom: 12px; }
.case-card dl { display: flex; flex-wrap: wrap; gap: 4px 28px; margin: 0; }
.case-card dt { font-size: 14px; color: #666; } .case-card dd { margin: 0; font-weight: 600; }
.needs-person-line { margin-top: 10px; color: #b00020; } .needs-person-line ul { margin: 4px 0 0; }
.journey { display: flex; flex-wrap: wrap; gap: 4px; list-style: none; margin: 0 0 16px; padding: 0; }
.journey li { padding: 2px 10px; border-radius: 12px; font-size: 15px; }
.journey .done { color: #777; } .journey .next, .journey .end { color: #aaa; border: 1px dashed #ccc; }
.journey .current { font-weight: 700; background: #1b6ec2; color: #fff; }
.journey .current.needs-person { background: #b00020; }
.stage-cell { position: relative; cursor: help; }
.journey-pop { display: none; position: absolute; z-index: 2; left: 0; top: 100%; background: #fff; border: 1px solid #ccc; border-radius: 8px; padding: 8px; box-shadow: 0 4px 12px rgba(0,0,0,.15); }
.journey-pop .journey { flex-direction: column; margin: 0; white-space: nowrap; }
.stage-cell:hover .journey-pop, .stage-cell:focus-within .journey-pop { display: block; }
.thread { display: flex; flex-direction: column; gap: 10px; max-width: 1000px; }
.bubble { max-width: 70%; padding: 10px 14px; border-radius: 12px; border: 1px solid #ddd; }
.bubble .meta { font-size: 15px; color: #444; margin-bottom: 4px; }
.bubble .body { white-space: pre-wrap; }
.bubble.from { align-self: flex-start; background: var(--tint); border-left: 6px var(--edge-style, solid) var(--edge); }
.bubble.ours { align-self: flex-end; background: var(--tint); border-right: 6px var(--to-edge-style, solid) var(--to-edge, #999); }
.role { text-transform: uppercase; font-size: 13px; font-weight: 700; letter-spacing: .04em; }
.tag { margin-left: 8px; padding: 0 6px; border-radius: 4px; background: #555; color: #fff; font-size: 13px; }
.delivery-sent { color: #1e6b30; } .delivery-unknown, .delivery-failed { color: #b00020; font-weight: 700; }
.status-line { align-self: center; font-size: 15px; color: #555; text-align: center; }
.status-line code { font-size: 13px; color: #7b3fb0; } .flag-line { color: #b00020; font-weight: 700; }
.to-trace { margin-left: 8px; font-size: 13px; }
pre { background: #f1f1f1; padding: 10px; overflow-x: auto; font-size: 15px; white-space: pre-wrap; }
${PEOPLE_STYLE}`;
