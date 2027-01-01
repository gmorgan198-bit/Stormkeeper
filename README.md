# Stormkeeper

A mobile-first 3D game for Android Chrome. Explore four storm-worn islands and clear out
what has settled there, with water, wind, ice, lightning, fire and space.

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

Wander. The bar at the top names somewhere worth going, and tapping it opens the map. There are 13 places to find, 8 camps to
clear (three with guardians), 11 chests and 76 storm shards. Every 20 shards make your powers stronger, and some chests hold a
heart. Each time you grow in power, and for each guardian you beat, you choose one of three boons. There are 14 in all. Falling in a fight costs nothing but the walk back. Progress is kept on the device.

Left thumb moves, right thumb looks. At full tilt you skim over the sea. Hold jump to glide.

| Control | Key | Does |
|---|---|---|
| Big button, held | F | Pours the element in hand. Slide on the button to aim |
| Star, tapped | E | A quick burst |
| Star, held | E, held | The element's great power |
| Double arrow | Shift or Q | Dodge. Nothing can touch you in the first third of a second. Timed just as a blow lands, it slows time and readies your burst |
| Small element button | 1 to 6 | Press and slide to choose an element |
| Brackets, near a foe | R or Tab | Lock on |

| Element | Held | Burst | Great power | Second jump |
|---|---|---|---|---|
| Water | Torrent: pushes, soaks, puts out fire | Breakwater: a ring of water | Great wave | Geyser |
| Wind | Gale stream: shoves, and turns orbs around | Updraft: throws you and foes upward | Whirlwind | Skyward |
| Ice | Frost breath: slows, freezes, makes a road on the sea | Crystal crown | Deep freeze | Ice steps, twice |
| Lightning | Chain lightning: leaps between foes | Thunderclap: three bolts | Skybreaker | Flash dash |
| Fire | Flame breath: burns, melts ice, lights grass | Flare: a ring of flame | Phoenix: a bird that seeks a foe and bursts | Flame leap |
| Space | Star beam: makes foes heavy and slow | Falling stars: seven that seek | Black hole: drags everything in, then bursts | Blink |

Elements mix. Soaked foes take more from lightning, frozen ones shatter under a burst, whirlwinds take up water, frost and fire, and
a black hole fed with fire ends as a supernova. Hurt a guardian enough and it staggers: that is the time to strike.

A day lasts 12 minutes and ends in a night of stars, fireflies and bolder foes. Rest at the Heartstone, from the map, to skip ahead.

Cinder Isle lies to the north-west. Lava burns, but ice turns it to stone. Wake its three altars, each with the element it is made of,
to open the Kiln.

Tap the element button to swap back to the last one. Double tap the view to look ahead, and pinch to zoom.

With a controller: left stick moves, right stick looks, A jumps, B dodges, X or RT pours, Y bursts (hold for the great
power), LB and RB change element, LT locks on, R3 looks ahead, Start opens and closes the menu.

On a computer: WASD, mouse drag and space.
