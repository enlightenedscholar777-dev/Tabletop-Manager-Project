# Quick Combat statblock handoff

For the current Quick Combat test, the API reads YAML statblocks from the
`statblocks/` directory. Each statblock needs a role field:

```yaml
role: player
```

or:

```yaml
role: enemy
```

The Quick Combat initializer currently:

- selects the first two statblocks with `role: player`;
- selects the first statblock with `role: enemy`;
- creates two player instances and three enemy instances;
- assigns instance IDs `p1`, `p2`, `g1`, `g2`, and `g3`;
- rolls fresh initiative for every instance.

When the database replaces YAML, it should provide the same combat fields that
the current `MobPrototype` expects: `id`, `name`, `role`, HP, AC, speed,
abilities, action count, and an attack with attack-roll and damage-roll dice
expressions. The initializer can then be replaced with a database query without
changing the combat engine or web API contract.

The “first two” and “first enemy” behavior is intentionally temporary for this
sprint and should eventually be replaced by an encounter/party selection flow.
