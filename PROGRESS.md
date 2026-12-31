# Progress

## Milestones

- [x] **1. Movement, touch joystick, follow camera, FPS and error display.** Floating joystick, look drag,
  jump, double jump and glide, sprint, camera that avoids terrain, FPS and draw-call readout, on-screen
  error panel, pause menu with low-quality toggle. Keyboard and mouse work too.
- [x] **2. Water with giant waves and buoyancy.** One wave function, written once and compiled for both the
  shader and physics. A test renders it on the GPU and compares: largest difference under 1 mm. Trochoidal swell,
  travelling giant waves, sheltered shallows, foam, shoreline wash, depth colour, light through crests. Crates,
  barrels, logs and buoys float, tilt and get carried. The player skims at speed and swims when slow.
- [x] **3. Four powers.** Surge raises a real wave that sweeps the sea and carries bodies, or drenches a cone on
  land. Gale shoves things and lifts the caster. Frost freezes a walkable floe and calms the water under it. Bolt
  seeks a target, blasts it, and spreads through water. Cooldowns show on the buttons.
- [x] **4. Destructible ruins.** 116 blocks on two islands. three-pinata cuts four block shapes at load; pieces become
  Rapier convex hulls. Blocks know what holds them up, so knocking out a column drops its lintel. Frost makes
  stone brittle. Hard landings shatter. All stone is one draw call; debris is capped and recycled.
- [x] **5. Creature and island challenge.** An original skinned model built from code: one mesh, 24 bones, ink outline,
  simulated scarf. Idle, run, sprint, skim, swim, jump, glide, four casts and a victory pose, all cross-faded.
  Challenge: light three beacons (Bolt, Frost, Gale) while gloomlings drain the Heartstone, then break a giant
  wave with Surge. Win, lose, rank, best time, replay. An automated run wins it with the real powers; another
  confirms that doing nothing loses in about two minutes.
- [x] **6. Polish and performance.** Synthesised sound, rain and lightning as the storm builds, vibration, title
  flight, installable full-screen app, shaders compiled before play starts. Resolution lowers itself when frame
  rate drops and recovers later. GitHub Pages workflow.

## Powers, second version

The first powers fired in one frame and were over in half a second. Each one now builds, releases, changes and leaves something behind.

- **Frost.** A front feathers across the water in 2.3 s with 30 interlocking plates hardening behind it. The sheet is
  slippery, cracks after 12 s, breaks into floating plates that tip underfoot, and melts by 24 s. On land it whitens grass
  and trees and pushes up crystals.
- **Surge.** Streams spiral up for a second, then a wall rises, throws its lip and collapses. At sea it rides on the shared
  wave function, so physics and drawing still agree. The crest shape of all travelling waves is rounder now.
- **Gale.** A whirlwind lives for 7.5 s, leans towards the turbine and gloomlings, combs the plants, takes loose bodies up,
  pulls stones off ruins, and becomes a waterspout over the sea.
- **Bolt.** Cloud and hand charge for 0.95 s, a dim leader steps down for 0.4 s, then four strokes share one channel.
  Current crawls over ground and nearby bodies, branches over water, and leaves a cooling scorch.
- The giant wave approaches a little slower, to allow for the longer casts.
- Fixed: the sky used to show through shallow water as a hard line off the beach.

## Living ground and combinations

Land and sea now remember what happens to them. A grid over the whole map holds ice, wetness, fire, scorching and electric
charge. Powers write to it, it changes by itself, and the drawing, the player and loose things all read the same values.

- **Ice, third version.** The 30 rigid plates are gone. The sea itself freezes: one continuous surface that joins the beach,
  carries weight, holds floating things fast, thins from its rim, opens into rounded floes and melts after about 27 s.
  It lifts out anyone it forms around, and swimmers can climb onto it. The old plates could not be climbed: a swimmer's feet are
  1.3 m under water, so their sides were a wall. The old test missed that because it dropped the player on from above.
  The new one swims up and runs across. Ice is also less slippery.
- **Whirlwind.** It raises a mound in the sea (part of the shared wave function, so things float up it), draws ropes of water
  up, rains it on land and drops the rest as it dies. It tears lumps out of ground and ice.
- **Fire.** Bolt lights dry grass. Fire spreads downwind, weakens as it goes, leaves ash, and the grass grows back. Water, frost and
  storm rain put it out. It harms gloomlings, not the player or the Heartstone.
- **Wetness.** Surge and rain soak the ground, thawed frost leaves it wet, and wet ground conducts Bolt.

| Combination | Made by |
|---|---|
| Waterspout, then Downpour | Gale over the sea |
| Blizzard | Gale over ice: freezes its path and what it touches |
| Firestorm | Gale through fire: spreads it |
| Thunder twister | Bolt at a whirlwind: it lashes out at whatever is near |
| Live wave | Bolt at a Surge: the crest carries current |
| Ice tide | Surge through ice: carries the pieces and the cold |
| Shatter | Bolt at ice: breaks a hole |
| Live ground | Bolt at wet land |
| Wildfire | Bolt at dry grass |
| Steam | Water or frost on fire |

## Problems met and what was done

- three-pinata leaves small holes in the caps of cylinders. Each piece is convex, so its surface is rebuilt from the
  convex hull of its points. A test checks that pieces add up to the whole block.

- The first finale was too hard: three hits were needed on one wave, and the automated player lost. Damage to the wave
  now carries over to its next attempt, and gloomlings drain more slowly.

- An early draft of the deploy workflow used action versions that depend on Node 20, which GitHub has since removed. It now
  uses the current ones.
- The build cannot change GitHub Pages settings from here, so switching Pages on is a manual step (below).

## Measurements

From `npm run bench`, desktop Chromium with the CPU slowed 4x, game logic and physics only:

| Scene | Median | 95th percentile | Worst |
|---|---|---|---|
| On the island | 5.7 ms | 8.1 ms | 9.9 ms |
| Storm with a giant wave and enemies | 6.6 ms | 8.2 ms | 9.9 ms |
| Ruins collapsing after one Bolt | 17.1 ms | 30.0 ms | 38.2 ms |
| All four powers at once | 11.6 ms | 16.9 ms | 25.4 ms |
| Grass fire with two whirlwinds | 8.7 ms | 12.3 ms | 14.6 ms |

The test machine was about three times slower for these than when milestone 6 was measured (1.8, 1.7 and 5.7 ms). The
earlier version, run again alongside, gave 4.4 to 5.9 ms idle, so idle cost is about unchanged. The first collision
between stones used to stall for about 140 ms while the browser compiled that physics; it now happens behind the title.

Drawing (measured before the new powers): about 40 draw calls and 200k triangles on high, 25 and 100k on low. Download: about 1.9 MB compressed, most
of it the physics engine.

## Publishing: steps for the repository owner

1. In the repository on GitHub: **Settings > Pages > Build and deployment > Source: GitHub Actions**.
2. Merge `claude/beautiful-sagan-0qjre7` into `main`. That push builds, tests and publishes.
3. Play at `https://gmorgan198-bit.github.io/Stormkeeper/`. If the merge came before step 1, open **Actions > Build and
   deploy** and re-run it.

## Could not test

- **A real phone.** Everything ran in desktop Chromium emulating one, with a software renderer. Touch events are real
  browser touch events, but frame rate, GPU time, heat and battery on Android are unknown. The CPU numbers above
  leave out drawing.
- **GPU driver differences.** Shaders ran on SwiftShader only, not on Adreno, Mali or PowerVR.
- **Sound.** The code runs without errors, but nobody has listened to it. Volumes and tone are guesses.
- **Vibration, full screen, Add to Home screen, and Android's edge-swipe back gesture** near the joystick.
- **Difficulty with a person playing.** The automated player teleports between beacons, a second test runs the route, and neither plays like a person. Enemy
  pressure and the finale need a human opinion.
- **Automatic resolution scaling** is unit tested, but not seen reacting to a real slow GPU.
- **The new powers on a real phone.** Their transparent layers fill much of the screen, which only a phone's GPU can judge.
  Ice, fire and wet ground add work for each pixel of sea and land they cover.
- **Whether the combinations are easy to find in play.** Tests cast them in the right order; a person has to discover them.

## Ideas for later

- More islands and challenges, a practice mode, control size and sensitivity settings.
