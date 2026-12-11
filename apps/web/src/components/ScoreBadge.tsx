import { SCORE_BAND_LABEL, scoreBand } from "@/lib/format";

// A score with its band: soft tinted background, darker text in the same hue,
// and the band's name in words, so the colour is never the only signal.
// "large" is the big number on a scan's page; "small" fits lists and tables.
export function ScoreBadge({ score, size = "small" }: { score: number; size?: "small" | "large" }) {
  const band = scoreBand(score);
  return (
    <span className={`score-badge score-${band} score-badge-${size}`}>
      <span className="score-number">
        {score}
        <span className="score-out-of">/100</span>
      </span>
      <span className="score-band">{SCORE_BAND_LABEL[band]}</span>
    </span>
  );
}
