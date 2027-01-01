# Stormkeeper

A mobile-first 3D game for Android Chrome. Explore four storm-worn islands and clear out
what has settled there, with water, wind, ice, lightning, fire, space and earth, and take hold of the sea and the ground themselves.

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
clear (three with guardians), 14 chests (two on the sea bed, one under the grass) and 76 storm shards. Every 20 shards make your powers stronger, and some chests hold a
heart. Each time you grow in power, and for each guardian you beat, you choose one of three boons. There are 16 in all. Falling in a fight costs nothing but the walk back. Progress is kept on the device, in three slots if you like.

Left thumb moves, right thumb looks. At full tilt you skim over the sea. Hold jump to glide.

| Control | Key | Does |
|---|---|---|
| Big button, held | F | Pours the element in hand. Slide on the button to aim |
| Star, tapped | E | A quick burst |
| Star, held | E, held | The element's great power |
| Open hand, tapped | G | Takes the element up into the hand. Tapped again, throws it |
| Open hand, held | G, held | Takes hold of the world. Look about to steer, let go to finish. Its rim shows the strength left |
| Double arrow | Shift or Q | Dodge. Nothing can touch you in the first third of a second. Timed just as a blow lands, it slows time and readies your burst |
| Small element button | 1 to 7 | Press and slide to choose an element |
| Brackets, near a foe | R or Tab | Lock on |

| Element | Held | Burst | Great power | Second jump |
|---|---|---|---|---|
| Water | Torrent: pushes, soaks, puts out fire | Breakwater: a ring of water | Great wave | Geyser |
| Wind | Gale stream: shoves, and turns orbs around | Updraft: throws you and foes upward | Whirlwind | Skyward |
| Ice | Frost breath: slows, freezes, makes a road on the sea | Crystal crown | Deep freeze | Ice steps, twice |
| Lightning | Chain lightning: leaps between foes | Thunderclap: three bolts | Skybreaker | Flash dash |
| Fire | Flame breath: burns, melts ice, lights grass | Flare: a ring of flame | Phoenix: a bird that seeks a foe and bursts | Flame leap |
| Space | Star beam: makes foes heavy and slow | Falling stars: seven that seek | Black hole: drags everything in, then bursts | Blink |
| Earth | Rock shards: break and stagger | Groundswell: a ring of stone | Earthsplitter: spires along a crack | Stone step |

| Element | Open hand | On the other side of the shore |
|---|---|---|
| Water | Parts the sea down to its bed. Walk in, but mind it closing | On land, carries a hill of water and lets it go as a flood |
| Earth | Tears out a piece of ground, throws it, and leaves the crater | At sea, raises the bed into a road |
| Wind | Scours the land and whirls everything loose | At sea, presses a bowl into the water |
| Ice | A wave that freezes as it climbs, to run along | |
| Lightning | A bolt that stays, and burns a trench where it is dragged | At sea, blasts the water |
| Fire | Melts a pit, then blows, and leaves a small volcano | At sea, boils it, then blows |
| Space | Lifts soil, sea and foes, then drops them all at once | |

## In the hand

Tap the open hand and a piece of the element hangs over your palm. It comes along as you walk.

| Do this | Key or mouse | And it |
|---|---|---|
| Flick it | Drag and let go, or G | Flies. A faster flick goes further, and a bent one curves |
| Draw circles on it | | Winds up, for a harder throw |
| Rest a finger on it, hold the hand button, or spread two fingers | G held, or the wheel | Grows, up to three times the size |
| Tap an element beside it | 1 to 7 | Takes it in: a rock burns, then melts, water freezes, ice carries lightning |
| Shatter | C | Breaks into 40 pieces. Again draws them together |
| Tap a foe | | Is aimed at them |
| | Z | Falls apart |

While it flies, look about to steer it, flick up to hurry it, flick down (Z) to call it back, and tap (C) to burst it in the air.
A flat throw skips over the sea. A black hole pulls harder and further the bigger you make it, and a giant one takes trees, sea and ground with it.

## Kept journeys

The journey is written down every 20 seconds, when something is found, and when you leave. The Saves page in the menu has three slots to keep a copy in,
and restarts from the beginning. The journey you leave that way is set aside, so a restart can be undone.

The ground keeps its scars for a few minutes, then closes when you are not near. Trees come out by the roots and grow back.

Elements mix. Soaked foes take more from lightning, frozen ones shatter under a burst, whirlwinds take up water, frost and fire, and
a black hole fed with fire ends as a supernova. Hurt a guardian enough and it staggers: that is the time to strike.

A day lasts 12 minutes and ends in a night of stars, fireflies and bolder foes. Rest at the Heartstone, from the map, to skip ahead.

Cinder Isle lies to the north-west. Lava burns, but ice turns it to stone. Wake its three altars, each with the element it is made of,
to open the Kiln.

Tap the element button to swap back to the last one. Double tap the view to look ahead, and pinch to zoom.

With a controller: left stick moves, right stick looks, A jumps, B dodges, X or RT pours, Y bursts (hold for the great
power), LB and RB change element, LT tapped locks on and held is the open hand, R3 looks ahead, Start opens and closes the menu.

On a computer: WASD, mouse drag and space.
