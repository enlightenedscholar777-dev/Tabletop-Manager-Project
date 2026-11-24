+// DM Mode values shared by the combat engine and API
+export const DM_MODES = ["hands-off", "balanced", "pedantic"] as const;
+export type DmMode = typeof DM_MODES[number];
+
+// Balanced adds damage per target across the action. Damage at or above 25% of max HP pauses for review
+export function needsAttackReview(
+    mode: DmMode,
+    attacks: readonly { targetId: string; hit: boolean; damage: number }[],
+    targetHp: (id: string) => { current: number; max: number },
+): boolean {
+    if (mode === "hands-off") return false;
+    if (mode === "pedantic") return true;
+
+    const damageByTarget = new Map<string, number>();
+    for (const attack of attacks) {
+        if (!attack.hit || attack.damage <= 0) continue;
+        const hp = targetHp(attack.targetId);
+        const total = (damageByTarget.get(attack.targetId) ?? 0) + attack.damage;
+        if (total >= hp.current || total >= hp.max / 4) return true;
+        damageByTarget.set(attack.targetId, total);
+    }
+    return false;
+}