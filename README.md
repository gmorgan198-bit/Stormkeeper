# Stormkeeper

A mobile-first 3D game for Android Chrome. Explore three storm-worn islands and clear out
what has settled there, with water, wind, ice and lightning.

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

Wander. The bar at the top names somewhere worth going, and tapping it opens the map. There are 11 places to find, 6 camps to
clear (two with guardians), 9 chests and 64 storm shards. Every 20 shards make your powers stronger, and some chests hold a
heart. Falling in a fight costs nothing but the walk back. Progress is kept on the device.

Left thumb moves, right thumb looks. At full tilt you skim over the sea. Hold jump to glide.

| Control | Key | Does |
|---|---|---|
| Big button, held | F | Pours the element in hand. Slide on the button to aim |
| Star, tapped | E | A quick burst |
| Star, held | E, held | The element's great power |
| Small element button | 1 to 4 | Press and slide to choose an element |
| Brackets, near a foe | R or Tab | Lock on |

| Element | Held | Burst | Great power | Second jump |
|---|---|---|---|---|
| Water | Torrent: pushes, soaks, puts out fire | Breakwater: a ring of water | Great wave | Geyser |
| Wind | Gale stream: shoves, and turns orbs around | Updraft: throws you and foes upward | Whirlwind | Skyward |
| Ice | Frost breath: slows, freezes, makes a road on the sea | Crystal crown | Deep freeze | Ice steps, twice |
| Lightning | Chain lightning: leaps between foes | Thunderclap: three bolts | Skybreaker | Flash dash |

Elements mix. Soaked foes take more from lightning, frozen ones shatter under a burst, and whirlwinds take up water, frost and fire.

On a computer: WASD, mouse drag and space.
