import type { TasteBadgeDefinition } from "../../features/members/profile-taste-badges";

function BadgeButton({ badge, selected, onToggle }: {
  badge: TasteBadgeDefinition;
  selected: string[];
  onToggle: (badgeId: string) => void;
}) {
  return <button
    type="button"
    className="taste-onboarding__badge"
    aria-pressed={selected.includes(badge.id)}
    onClick={() => onToggle(badge.id)}
    style={{ minHeight: "44px" }}
  >
    <span aria-hidden="true">{selected.includes(badge.id) ? "✓" : "+"}</span>
    {badge.label}
  </button>;
}

export function OnboardingBadgeSection(input: {
  selectedCount: number;
  maximum: number;
  badges: TasteBadgeDefinition[];
  selected: string[];
  onToggle: (badgeId: string) => void;
  limitMessage?: string;
}) {
  const { selectedCount, maximum, badges, selected, onToggle, limitMessage } = input;
  return <div>
    <p className="taste-onboarding__selection">{selectedCount}/{maximum} 선택</p>
    <div className="taste-onboarding__badges">{badges.map((badge) =>
      <BadgeButton key={badge.id} badge={badge} selected={selected} onToggle={onToggle} />
    )}</div>
    {limitMessage && <p className="taste-onboarding__status" role="status">{limitMessage}</p>}
  </div>;
}
