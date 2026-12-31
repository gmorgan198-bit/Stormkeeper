# Stormkeeper

A mobile-first 3D game for Android Chrome. Protect the islands with water, wind, ice and lightning.

```
npm ci
npm run dev      # local server, also reachable from a phone on the same network
npm test         # unit tests
npm run build    # type check and production build
npm run smoke    # plays the build in an emulated phone (needs Playwright)
npm run bench    # CPU cost per update on a slowed processor (needs Playwright)
```

See [PLAN.md](PLAN.md) for the design and [PROGRESS.md](PROGRESS.md) for status and known gaps.

## How to play

Light three beacons, then break the giant wave. Left thumb moves, right thumb looks. At full tilt you skim over the sea.
Hold jump to glide. Sprint through gloomlings to scatter them.

| Power | Key | Does |
|---|---|---|
| Surge | 1 | Sends a wave across the sea, or drenches what is in front of you |
| Gale | 2 | Shoves everything ahead and lifts you |
| Frost | 3 | Freezes a floe to stand on, and makes stone brittle |
| Bolt | 4 | Strikes a target, shatters stone, spreads through water |

On a computer: WASD, mouse drag, space, and 1 to 4.
