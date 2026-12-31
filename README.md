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
| Surge | 1 | Draws water up around you, then lets it go as a wall that curls and breaks, at sea or over land |
| Gale | 2 | Lifts you and raises a whirlwind that wanders off, whirling up whatever is loose, sea water included. Step into it to ride it |
| Frost | 3 | Freezes sea or land ahead of you. Walk on the ice until it opens into floes and melts. Makes stone brittle |
| Bolt | 4 | Charges for about a second, then strikes a target several times, shatters stone, lights dry grass and spreads through water |

Land and sea stay frozen, wet, burning or scorched for a while, and powers mix: try Gale over water, ice or fire, Bolt at a
whirlwind, a wave or wet ground, and Surge through ice.

On a computer: WASD, mouse drag, space, and 1 to 4.
