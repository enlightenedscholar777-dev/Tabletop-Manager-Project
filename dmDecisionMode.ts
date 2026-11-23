// Mode values are shared by combat engine and API validation
export const DM_MODES = ["hands-off", "balanced", "pedantic"] as const;
export type DmMode = typeof DM_MODES[number];

// Hands-off accepts action automatically; Pedantic reviews every attack action.
export function needsAttackReview(mode: DmMode, attacks: readonly {
    hit: boolean;
    damage: number;
    targetId: string;
}[], getTargetHp: (id: string) => { current: number; max: number }): boolean {
    if (mode === "hands-off") return false;
    if (mode === "pedantic") return true;

    // Balanced checks cumulative damage for each target
    const damageByTarget = new Map<string, number>();
    return attacks.some(attack => {
        if (!attack.hit || attack.damage <= 0) return false;
        const hp = getTargetHp(attack.targetId);
        const damage = (damageByTarget.get(attack.targetId) ?? 0) + attack.damage;
        damageByTarget.set(attack.targetId, damage);
        // Exactly 25% only needs review if it would defeat the target
        return damage >= hp.current || damage > hp.max / 4;
    });
}
